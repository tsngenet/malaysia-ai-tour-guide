/**
 * Protocol v1 core for MAIG live driver/passenger sessions.
 *
 * Pure state machine (no Cloudflare imports) so it can be unit tested in Node
 * and reused by the Durable Object wrapper in index.js.
 *
 * Guarantees:
 * - server-authoritative session state, monotonic `seq` on every broadcast;
 * - driver mutations require the per-session driverToken; passengers only the
 *   inviteToken; a second driver token can never take over a session;
 * - message ids are idempotent (duplicates are ignored);
 * - reconnect replays missed events from the bounded event log (`since` seq);
 * - bounded connections, message size, driver update rate and socket backpressure;
 * - ending a trip clears the shared location immediately and closes sockets.
 */

import { initialPlan, revisePlan } from '../../src/lib/dayPlan.js';
export const PROTOCOL_VERSION = 1;

export const DEFAULT_LIMITS = Object.freeze({
  maxPassengers: 50,
  maxConnections: 51,
  maxMessageBytes: 4096,
  eventLogSize: 200,
  dedupeSize: 500,
  minDriverIntervalMs: 250,
  maxBufferedBytes: 65536,
  heartbeatMs: 15000,
  feedbackLimit: 500,
  maxFeedbackChars: 500
});

export class LiveSessionError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function isFiniteInRange(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validateVehicle(msg, now) {
  const lat = msg.lat;
  const lng = msg.lng;
  if (!isFiniteInRange(lat, -90, 90) || !isFiniteInRange(lng, -180, 180)) {
    throw new LiveSessionError('invalid-position', 422);
  }
  if (lat === 0 && lng === 0) throw new LiveSessionError('invalid-position', 422);
  return {
    lat,
    lng,
    heading: isFiniteInRange(msg.heading, 0, 360) ? msg.heading : 0,
    accuracy: isFiniteInRange(msg.accuracy, 0, 100000) ? msg.accuracy : null,
    speed: isFiniteInRange(msg.speed, 0, 150) ? msg.speed : null,
    at: now
  };
}

function publicState(core) {
  return {
    v: PROTOCOL_VERSION,
    sessionId: core.sessionId,
    driverId: core.driverId,
    status: core.status,
    seq: core.seq,
    vehicle: core.status === 'active' ? core.vehicle : null,
    currentIndex: core.currentIndex,
    plan: core.status === 'active' ? core.plan : null,
    createdAt: core.createdAt,
    endedAt: core.endedAt,
    heartbeatMs: core.limits.heartbeatMs
  };
}

export class LiveSessionCore {
  constructor({ now = () => Date.now(), limits = {} } = {}) {
    this.now = now;
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    this.connections = new Map();
    this.events = [];
    this.seenIds = new Map();
    this.nextConnectionId = 1;
    this.feedback = [];
    this.sessionId = null;
    this.driverId = null;
    this.driverToken = null;
    this.inviteToken = null;
    this.status = 'none';
    this.seq = 0;
    this.vehicle = null;
    this.currentIndex = 0;
    this.plan = null;
    this.createdAt = 0;
    this.endedAt = null;
    this.lastDriverAt = -Infinity;
    this.eventCounter = 0;
  }

  create({ sessionId, driverId, driverToken, inviteToken, currentIndex = 0, visitMinutes }) {
    if (!sessionId || !driverId || !driverToken || !inviteToken) {
      throw new LiveSessionError('missing-session-fields', 400);
    }
    if (String(driverToken) === String(inviteToken)) {
      throw new LiveSessionError('tokens-must-differ', 400);
    }
    if (this.status !== 'none') {
      if (this.driverToken === driverToken && this.driverId === driverId) {
        return this.getState();
      }
      throw new LiveSessionError('session-exists', 409);
    }
    if (visitMinutes !== undefined) {
      try { this.plan = initialPlan(visitMinutes, currentIndex); }
      catch { throw new LiveSessionError('invalid-plan',422); }
    }
    this.sessionId = String(sessionId);
    this.driverId = String(driverId);
    this.driverToken = String(driverToken);
    this.inviteToken = String(inviteToken);
    this.currentIndex = Number.isInteger(currentIndex) && currentIndex >= 0 ? currentIndex : 0;
    this.status = 'active';
    this.createdAt = this.now();
    return this.getState();
  }

  snapshotForStorage() {
    return {
      v: PROTOCOL_VERSION,
      sessionId: this.sessionId,
      driverId: this.driverId,
      driverToken: this.driverToken,
      inviteToken: this.inviteToken,
      status: this.status,
      seq: this.seq,
      vehicle: this.vehicle,
      currentIndex: this.currentIndex,
      plan: this.plan,
      createdAt: this.createdAt,
      endedAt: this.endedAt,
      events: this.events.slice(-this.limits.eventLogSize)
    };
  }

  restore(data) {
    if (!data || typeof data !== 'object') return false;
    this.sessionId = data.sessionId;
    this.driverId = data.driverId;
    this.driverToken = data.driverToken;
    this.inviteToken = data.inviteToken;
    this.status = data.status;
    this.seq = data.seq || 0;
    this.vehicle = data.vehicle || null;
    this.currentIndex = data.currentIndex || 0;
    this.plan = data.plan ?? null;
    this.createdAt = data.createdAt || 0;
    this.endedAt = data.endedAt || null;
    this.events = Array.isArray(data.events) ? data.events.slice(-this.limits.eventLogSize) : [];
    return true;
  }

  getState() {
    const state = publicState(this);
    if (this.status === 'none') return state;
    return state;
  }

  authenticate(role, token) {
    if (this.status === 'none') throw new LiveSessionError('session-not-found', 404);
    if (role === 'driver') {
      if (!token || token !== this.driverToken) throw new LiveSessionError('driver-token-invalid', 403);
      if (this.status !== 'active') throw new LiveSessionError('session-ended', 410);
      return true;
    }
    if (role === 'passenger') {
      if (!token || token !== this.inviteToken) throw new LiveSessionError('invite-token-invalid', 403);
      return true;
    }
    throw new LiveSessionError('invalid-role', 400);
  }

  connect({ role, token, since = null, socket, connectionId = null }) {
    this.authenticate(role, token);
    if (this.connections.size >= this.limits.maxConnections) {
      throw new LiveSessionError('session-full', 503);
    }
    if (role === 'passenger') {
      let passengers = 0;
      for (const conn of this.connections.values()) if (conn.role === 'passenger') passengers += 1;
      if (passengers >= this.limits.maxPassengers) throw new LiveSessionError('session-full', 503);
    }
    const id = connectionId ?? `c${this.nextConnectionId++}`;
    const conn = { id, role, socket, connectedAt: this.now(), lastSeen: this.now() };
    this.connections.set(id, conn);

    this.sendTo(conn, {
      v: PROTOCOL_VERSION,
      type: 'welcome',
      id: this.nextEventId('welcome'),
      ts: this.now(),
      seq: this.seq,
      role,
      state: this.getState()
    });

    if (Number.isInteger(since) && since >= 0) {
      const oldest = this.events[0]?.seq ?? this.seq + 1;
      const missed = this.events.filter((ev) => ev.seq > since);
      if (since < this.seq && since + 1 < oldest) {
        this.sendTo(conn, {
          v: PROTOCOL_VERSION,
          type: 'resync',
          id: this.nextEventId('resync'),
          ts: this.now(),
          seq: this.seq,
          state: this.getState()
        });
      } else {
        for (const ev of missed) this.sendTo(conn, ev);
      }
    }
    if (this.status === 'ended') this.closeConnection(conn, 'trip-ended');
    return conn;
  }

  disconnect(connectionId) {
    this.connections.delete(connectionId);
  }

  handleMessage(conn, raw) {
    if (!conn || !this.connections.has(conn.id)) return null;
    conn.lastSeen = this.now();
    const text = typeof raw === 'string' ? raw : String(raw ?? '');
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > this.limits.maxMessageBytes) {
      return this.sendTo(conn, this.errorEnvelope('message-too-large'));
    }
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return this.sendTo(conn, this.errorEnvelope('invalid-json'));
    }
    if (!msg || typeof msg !== 'object') return this.sendTo(conn, this.errorEnvelope('invalid-message'));
    if (msg.v !== PROTOCOL_VERSION) return this.sendTo(conn, this.errorEnvelope('unsupported-version', msg.id));
    if (typeof msg.type !== 'string' || !msg.type) return this.sendTo(conn, this.errorEnvelope('missing-type', msg.id));
    const msgId = typeof msg.id === 'string' && msg.id.length <= 100 ? msg.id : null;
    if (msgId && this.seenIds.has(msgId)) {
      return this.sendTo(conn, {
        v: PROTOCOL_VERSION,
        type: 'ack',
        id: this.nextEventId('ack'),
        ts: this.now(),
        seq: this.seq,
        ackId: msgId,
        duplicate: true
      });
    }

    try {
      let result = null;
      if (msg.type === 'ping') {
        result = this.sendTo(conn, {
          v: PROTOCOL_VERSION,
          type: 'pong',
          id: this.nextEventId('pong'),
          ts: this.now(),
          seq: this.seq,
          echoId: msgId
        });
      } else if (msg.type === 'snapshot') {
        result = this.sendTo(conn, {
          v: PROTOCOL_VERSION,
          type: 'snapshot',
          id: this.nextEventId('snapshot'),
          ts: this.now(),
          seq: this.seq,
          state: this.getState()
        });
      } else if (msg.type === 'vehicle') {
        this.requireDriver(conn);
        this.requireActive();
        const now = this.now();
        if (now - this.lastDriverAt < this.limits.minDriverIntervalMs) {
          throw new LiveSessionError('rate-limited', 429);
        }
        const vehicle = validateVehicle(msg, now);
        this.lastDriverAt = now;
        this.vehicle = { ...vehicle, driverId: this.driverId };
        this.broadcast('vehicle', { ...this.vehicle, id: msgId });
        result = this.sendTo(conn, {
          v: PROTOCOL_VERSION,
          type: 'ack',
          id: this.nextEventId('ack'),
          ts: now,
          seq: this.seq,
          ackId: msgId
        });
      } else if (msg.type === 'plan') {
        this.requireDriver(conn);
        this.requireActive();
        try { this.plan = revisePlan(this.plan, msg.plan); }
        catch (e) { throw new LiveSessionError(e.message, e.message==='stale-plan'?409:422); }
        this.currentIndex = this.plan.index;
        this.broadcast('state', {state:this.getState(),id:msgId});
        result = this.sendTo(conn,{v:PROTOCOL_VERSION,type:'ack',id:this.nextEventId('ack'),
          ts:this.now(),seq:this.seq,ackId:msgId});
      } else if (msg.type === 'stop') {
        this.requireDriver(conn);
        this.requireActive();
        if (this.plan) throw new LiveSessionError('use-plan-revision',409);
        if (!Number.isInteger(msg.index) || msg.index < 0 || msg.index > 200) {
          throw new LiveSessionError('invalid-index', 422);
        }
        this.currentIndex = msg.index;
        this.broadcast('state', { state: this.getState(), id: msgId });
        result = this.sendTo(conn, {
          v: PROTOCOL_VERSION,
          type: 'ack',
          id: this.nextEventId('ack'),
          ts: this.now(),
          seq: this.seq,
          ackId: msgId
        });
      } else if (msg.type === 'end') {
        this.requireDriver(conn);
        if (this.status === 'active') {
          this.status = 'ended';
          this.endedAt = this.now();
          this.vehicle = null;
          this.broadcast('ended', { sessionId: this.sessionId, endedAt: this.endedAt, id: msgId });
          result = this.sendTo(conn, {
            v: PROTOCOL_VERSION,
            type: 'ack',
            id: this.nextEventId('ack'),
            ts: this.endedAt,
            seq: this.seq,
            ackId: msgId
          });
          this.closeAll('trip-ended');
        }
      } else if (msg.type === 'feedback') {
        if (this.status === 'none') throw new LiveSessionError('session-not-found', 404);
        const rating = Number(msg.rating);
        if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
          throw new LiveSessionError('invalid-rating', 422);
        }
        if (this.feedback.length >= this.limits.feedbackLimit) {
          throw new LiveSessionError('feedback-full', 429);
        }
        const comment = typeof msg.comment === 'string' ? msg.comment.slice(0, this.limits.maxFeedbackChars) : '';
        this.feedback.push({ role: conn.role, rating, comment, ts: this.now() });
        result = this.sendTo(conn, {
          v: PROTOCOL_VERSION,
          type: 'ack',
          id: this.nextEventId('ack'),
          ts: this.now(),
          seq: this.seq,
          ackId: msgId
        });
      } else {
        throw new LiveSessionError('unknown-type', 400);
      }
      if (msgId) {
        this.seenIds.set(msgId, true);
        if (this.seenIds.size > this.limits.dedupeSize) {
          const first = this.seenIds.keys().next().value;
          if (first) this.seenIds.delete(first);
        }
      }
      return result;
    } catch (err) {
      if (err instanceof LiveSessionError) {
        return this.sendTo(conn, this.errorEnvelope(err.code, msgId, err.status));
      }
      throw err;
    }
  }

  endByDriverToken(token) {
    if (!token || token !== this.driverToken) throw new LiveSessionError('driver-token-invalid', 403);
    if (this.status !== 'active') return this.getState();
    this.status = 'ended';
    this.endedAt = this.now();
    this.vehicle = null;
    this.broadcast('ended', { sessionId: this.sessionId, endedAt: this.endedAt });
    this.closeAll('trip-ended');
    return this.getState();
  }

  requireDriver(conn) {
    if (conn.role !== 'driver') throw new LiveSessionError('driver-only', 403);
  }

  requireActive() {
    if (this.status !== 'active') throw new LiveSessionError('session-ended', 410);
  }

  nextEventId(prefix) {
    this.eventCounter += 1;
    return `${prefix}-${this.seq}-${this.eventCounter}`;
  }

  errorEnvelope(code, replyTo = null, status = 400) {
    return {
      v: PROTOCOL_VERSION,
      type: 'error',
      id: this.nextEventId('err'),
      ts: this.now(),
      code,
      status,
      replyTo
    };
  }

  broadcast(type, payload = {}) {
    this.seq += 1;
    const { id: sourceId, ...rest } = payload;
    const event = {
      v: PROTOCOL_VERSION,
      type,
      id: this.nextEventId(type),
      ts: this.now(),
      seq: this.seq,
      ...rest,
      ...(typeof sourceId === 'string' && sourceId ? { sourceId } : {})
    };
    this.events.push(event);
    if (this.events.length > this.limits.eventLogSize) this.events.shift();
    for (const conn of this.connections.values()) this.sendTo(conn, event);
    return event;
  }

  sendTo(conn, message) {
    try {
      const socket = conn.socket;
      const buffered = Number(socket?.bufferedAmount ?? socket?.bufferedAmountBytes?.() ?? 0);
      if (buffered > this.limits.maxBufferedBytes) return { skipped: true, reason: 'backpressure' };
      socket.send(JSON.stringify(message));
      return { sent: true, seq: message.seq ?? this.seq };
    } catch {
      this.disconnect(conn.id);
      return { sent: false };
    }
  }

  closeConnection(conn, reason = 'closed') {
    this.connections.delete(conn.id);
    try {
      conn.socket.close(1000, reason);
    } catch {
      // ignore
    }
  }

  closeAll(reason = 'closed') {
    for (const conn of [...this.connections.values()]) this.closeConnection(conn, reason);
  }
}
