/**
 * Resumable protocol-v1 WebSocket client for MAIG live sessions.
 *
 * - versioned envelopes, ids and timestamps;
 * - heartbeat ping/pong and stale-connection detection;
 * - exponential backoff reconnect with resume from the last received `seq`;
 * - idempotent delivery (duplicate/low seq frames are ignored);
 * - bounded outbound queue while offline.
 */

export const LIVE_PROTOCOL_VERSION = 1;

export function wsUrlFromBase(baseUrl, sessionId, { role, token, since = 0 } = {}) {
  const u = new URL(String(baseUrl).replace(/\/+$/, ''));
  u.protocol = u.protocol === 'https:' ? 'wss:' : u.protocol === 'http:' ? 'ws:' : u.protocol;
  u.pathname = `${u.pathname.replace(/\/+$/, '')}/session/${encodeURIComponent(sessionId)}/ws`;
  u.searchParams.set('role', role);
  // Authentication travels in the first frame, never in a logged URL.
  if (since > 0) u.searchParams.set('since', String(since));
  return u.toString();
}

export function createLiveSocket({
  baseUrl,
  sessionId,
  role,
  token,
  WebSocketImpl = globalThis.WebSocket,
  fetchImpl = globalThis.fetch,
  onMessage = () => {},
  onStatus = () => {},
  onVehicle = () => {},
  onState = () => {},
  onEnded = () => {},
  heartbeatMs = 15000,
  staleAfterMs = 45000,
  maxBackoffMs = 15000,
  maxQueue = 32,
  random = Math.random,
  now = () => Date.now(),
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
} = {}) {
  let ws = null;
  let stopped = false;
  let ready = false;
  let lastSeq = 0;
  let attempt = 0;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let lastMessageAt = 0;
  const seenIds = new Set();
  const queue = [];
  let msgCounter = 0;

  function sendRaw(message) {
    if (ready && ws && ws.readyState === 1) {
      ws.send(JSON.stringify(message));
      return true;
    }
    if (message.type === 'vehicle') {
      if (queue.length >= maxQueue) queue.shift();
      queue.push(message);
    }
    return false;
  }

  function send(type, payload = {}) {
    msgCounter += 1;
    const message = {
      v: LIVE_PROTOCOL_VERSION,
      type,
      id: payload.id || `${role}-${now()}-${msgCounter}`,
      ts: now(),
      ...payload,
    };
    return sendRaw(message);
  }

  function acceptSeq(msg) {
    if (typeof msg.seq !== 'number') return true;
    if (msg.seq <= lastSeq) return false;
    lastSeq = msg.seq;
    return true;
  }

  function handleFrame(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || msg.v !== LIVE_PROTOCOL_VERSION || typeof msg.type !== 'string') return;
    lastMessageAt = now();
    if (msg.id && seenIds.has(msg.id)) return;
    if (msg.id) {
      seenIds.add(msg.id);
      if (seenIds.size > 500) seenIds.delete(seenIds.values().next().value);
    }
    if (msg.type === 'welcome' && !ready) welcomed();
    onMessage(msg);
    if (msg.type === 'welcome' || msg.type === 'snapshot' || msg.type === 'resync') {
      if (msg.state) {
        lastSeq = Math.max(lastSeq, msg.state.seq || 0);
        onState(msg.state);
        if (msg.state.vehicle) onVehicle(msg.state.vehicle);
        if (msg.state.status === 'ended') onEnded(msg.state);
      }
      return;
    }
    if (msg.type === 'vehicle') {
      if (acceptSeq(msg)) onVehicle(msg);
      return;
    }
    if (msg.type === 'state') {
      if (acceptSeq(msg) && msg.state) onState(msg.state);
      return;
    }
    if (msg.type === 'ended') {
      if (acceptSeq(msg)) {
        onEnded(msg);
        stopped = true;
        cleanup();
      }
    }
  }

  function cleanup() {
    if (reconnectTimer) clearTimeoutImpl(reconnectTimer);
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    reconnectTimer = null;
    heartbeatTimer = null;
    if (ws) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      } catch {
        // ignore
      }
    }
    ws = null;
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    const delay = Math.min(maxBackoffMs, 500 * 2 ** attempt) * (0.75 + random() * 0.5);
    attempt += 1;
    onStatus({ status: 'reconnecting', attempt, delay });
    reconnectTimer = setTimeoutImpl(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function connect() {
    if (stopped) return;
    let url;
    try {
      url = wsUrlFromBase(baseUrl, sessionId, { role, token, since: lastSeq });
    } catch {
      onStatus({ status: 'error', reason: 'invalid-url' });
      return;
    }
    onStatus({ status: 'connecting', attempt });
    try {
      ws = new WebSocketImpl(url);
    } catch {
      scheduleReconnect();
      return;
    }
    ws.onopen = async () => {
      const socket = ws;
      try {
        const credential = typeof token === 'function' ? await token() : token;
        if (ws !== socket || stopped) return;
        socket.send(JSON.stringify({ v: 1, type: 'auth', token: credential }));
      } catch {
        socket.close();
      }
    };
    ws.onmessage = (event) => handleFrame(event.data);
    ws.onclose = (event) => {
      ready = false;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = null;
      ws = null;
      if (event?.code === 1008) onStatus({ status: 'error' });
      if (!stopped) scheduleReconnect();
    };
    ws.onerror = () => onStatus({ status: 'error' });
  }

  function welcomed() {
    ready = true;
    attempt = 0;
    lastMessageAt = now();
    onStatus({ status: 'connected', resumedFrom: lastSeq });
    const fix = queue.pop();
    queue.length = 0;
    if (fix && now() - fix.fixTime < 30000) ws.send(JSON.stringify(fix));
    heartbeatTimer = setInterval(() => {
      if (now() - lastMessageAt > staleAfterMs) {
        try {
          ws?.close();
        } catch {
          /* ignore */
        }
        return;
      }
      sendRaw({ v: LIVE_PROTOCOL_VERSION, type: 'ping', id: `ping-${now()}`, ts: now() });
    }, heartbeatMs);
  }

  connect();
  return {
    send,
    getLastSeq: () => lastSeq,
    getStatus: () => (ws ? ws.readyState : -1),
    close() {
      stopped = true;
      cleanup();
      onStatus({ status: 'closed' });
    },
  };
}
