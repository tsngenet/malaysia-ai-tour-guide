import { LiveSessionCore } from './session-core.mjs';
import { visitMinutes } from '../../src/lib/dayPlan.js';

// Only the MAIG staging app can connect from the browser. The identity check
// below runs independently for every connection, including reconnects.
const allowed = (origin) => /^https:\/\/(?:[a-z0-9-]+\.)?maig-staging\.pages\.dev$/.test(origin);
const json = (o, status = 200) => Response.json(o, { status, headers: { 'Cache-Control': 'no-store' } });
async function verify(env, sid, role, token, action = 'verify') {
  if (!['driver', 'passenger'].includes(role) || !token || typeof token !== 'string' || token.length > 6000)
    throw Error('denied');
  const driver = role === 'driver';
  const response = await fetch(env.MAIG_URL + '/rest/v1/rpc/' + (driver ? 'maig_driver' : 'maig_member'), {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/json',
      apikey: env.MAIG_KEY,
      ...(driver ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(driver ? { sid, action } : { sid, credential: token }),
  });
  if (!response.ok) throw Error('denied');
  const data = await response.json();
  if (driver && action === 'end' && data?.ended) return data;
  if (!driver && data?.status === 'ended') return data;
  if (!data?.route?.stops?.length || !(Date.parse(data.expires) > Date.now())) throw Error('denied');
  return data;
}

export class LiveSession {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.core = new LiveSessionCore();
    state.blockConcurrencyWhile(async () => {
      const snapshot = await state.storage.get('session');
      if (snapshot) {
        this.core.restore(snapshot);
        this.lastFix = snapshot.lastFix;
      }
    });
  }
  async persist() {
    const snapshot = this.core.snapshotForStorage();
    // Keep the current fix only. Reconnecting clients get an authoritative snapshot.
    await this.state.storage.put('session', { ...snapshot, events: [], lastFix: this.lastFix || 0 });
  }
  async finish() {
    if (this.core.status === 'active') this.core.endByDriverToken(this.core.driverToken);
    this.core.events = [];
    this.core.status = 'ended';
    await this.state.storage.deleteAll();
  }
  async alarm() {
    await this.finish();
  }
  async fetch(request) {
    const url = new URL(request.url),
      sid = url.pathname.split('/')[2];
    if (url.pathname.endsWith('/end') && request.method === 'POST') {
      try {
        await verify(
          this.env,
          sid,
          'driver',
          request.headers.get('Authorization')?.replace(/^Bearer /, ''),
          'end',
        );
        await this.finish();
        return json({ ended: true });
      } catch {
        return json({ error: 'Unable to end this trip' }, 403);
      }
    }
    if (!url.pathname.endsWith('/ws') || request.headers.get('Upgrade') !== 'websocket')
      return json({ error: 'Invalid request' }, 400);
    const role = url.searchParams.get('role');
    const pair = new WebSocketPair(),
      socket = pair[1];
    socket.accept();
    let conn,
      checking = false,
      expires = 0,
      lease;
    const deadline = setTimeout(() => socket.close(1008, 'Sign in first'), 15000);
    const cleanup = () => {
      clearTimeout(deadline);
      clearTimeout(lease);
      if (conn) this.core.disconnect(conn.id);
    };
    socket.addEventListener('close', cleanup);
    socket.addEventListener('error', cleanup);
    socket.addEventListener('message', async ({ data }) => {
      try {
        if (typeof data !== 'string' || data.length > 8192) throw Error();
        const msg = JSON.parse(data);
        if (!conn) {
          if (checking || msg.type !== 'auth') throw Error();
          checking = true;
          const trip = await verify(this.env, sid, role, msg.token);
          if (trip.status === 'ended') {
            socket.send(JSON.stringify({ v: 1, type: 'ended' }));
            socket.close(1000, 'Trip ended');
            return;
          }
          expires = Date.parse(trip.expires);
          if (this.core.status === 'none') {
            this.core.create({
              sessionId: sid,
              driverId: 'driver',
              driverToken: crypto.randomUUID(),
              inviteToken: crypto.randomUUID(),
              visitMinutes: trip.route.stops.map((s) => visitMinutes(s.durationMinutes)),
            });
            await this.state.storage.setAlarm(expires);
            await this.persist();
          }
          if (socket.readyState !== 1 || this.core.status !== 'active') throw Error();
          clearTimeout(deadline);
          conn = this.core.connect({
            role,
            token: role === 'driver' ? this.core.driverToken : this.core.inviteToken,
            socket,
          });
          // Recheck membership periodically, even if a driver ends via another device.
          lease = setTimeout(
            () => socket.close(1000, 'Renew session'),
            Math.min(300000, Math.max(1, expires - Date.now())),
          );
          return;
        }
        if (Date.now() >= expires || this.core.status !== 'active') throw Error();
        if (
          !['vehicle', 'plan', 'ping', 'snapshot'].includes(msg.type) ||
          (role !== 'driver' && !['ping', 'snapshot'].includes(msg.type))
        ) {
          socket.send(JSON.stringify(this.core.errorEnvelope('denied', msg.id, 403)));
          return;
        }
        if (
          msg.type === 'vehicle' &&
          (!Number.isFinite(msg.fixTime) ||
            msg.fixTime <= (this.lastFix || 0) ||
            msg.fixTime < Date.now() - 30000 ||
            msg.fixTime > Date.now() + 5000)
        ) {
          socket.send(JSON.stringify(this.core.errorEnvelope('stale-location', msg.id, 409)));
          return;
        }
        const seq = this.core.seq;
        this.core.handleMessage(conn, data);
        if (this.core.seq !== seq) {
          if (msg.type === 'vehicle') this.lastFix = msg.fixTime;
          await this.persist();
        }
      } catch {
        cleanup();
        socket.close(1008, 'Trip unavailable');
      }
    });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url),
      origin = request.headers.get('Origin') || '';
    const local = env.LOCAL_TEST === 'yes' && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin);
    if (url.pathname === '/health')
      return json({
        service: 'maig-live-staging',
        configured: !!(env.MAIG_KEY && env.MAIG_URL && env.LIVE_SESSIONS),
      });
    if (!local && !allowed(origin)) return json({ error: 'Origin denied' }, 403);
    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const match = url.pathname.match(/^\/session\/([a-f0-9-]{36})\/(end|ws)$/);
    if (!match || url.searchParams.has('token')) return json({ error: 'Invalid trip' }, 400);
    if (!env.MAIG_KEY || !env.MAIG_URL || !env.LIVE_SESSIONS) return json({ error: 'MAIG unavailable' }, 503);
    const stub = env.LIVE_SESSIONS.get(env.LIVE_SESSIONS.idFromName(match[1]));
    const response = await stub.fetch(request);
    if (response.status === 101) return response;
    return new Response(response.body, {
      status: response.status,
      headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  },
};
