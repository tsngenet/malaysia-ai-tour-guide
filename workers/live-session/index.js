/**
 * MAIG live-session Cloudflare Worker (Durable Objects + WebSockets).
 *
 * Routes:
 *   GET  /health
 *   POST /session/:sessionId/create   { driverId, driverToken, inviteToken, currentIndex? }
 *   GET  /session/:sessionId/state?role=driver|passenger&token=...
 *   POST /session/:sessionId/end      { driverToken }
 *   GET  /session/:sessionId/ws?role=driver|passenger&token=...&since=<seq>  (WebSocket upgrade)
 *
 * Tokens never appear in URLs logged by the Worker (only passed to the DO).
 */
import { LiveSessionCore, LiveSessionError, PROTOCOL_VERSION } from './session-core.mjs';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS }
  });
}

export class LiveSession {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.core = new LiveSessionCore();
    this.loaded = false;
    this.ready = state.blockConcurrencyWhile(async () => {
      const saved = await state.storage.get('session');
      if (saved) this.core.restore(saved);
      this.loaded = true;
    });
    this.sockets = new Map();
  }

  async persist() {
    if (this.core.status === 'ended') {
      await this.state.storage.put('session', this.core.snapshotForStorage());
      await this.state.storage.deleteAlarm?.().catch?.(() => {});
      return;
    }
    await this.state.storage.put('session', this.core.snapshotForStorage());
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (path.endsWith('/create') && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'invalid-json' }, 400);
      }
      try {
        const state = this.core.create({
          sessionId: body.sessionId || url.pathname.split('/')[2],
          driverId: body.driverId,
          driverToken: body.driverToken,
          inviteToken: body.inviteToken,
          currentIndex: body.currentIndex,
          visitMinutes: body.visitMinutes
        });
        await this.persist();
        return json({ ok: true, state });
      } catch (err) {
        return this.errorResponse(err);
      }
    }

    if (path.endsWith('/end') && request.method === 'POST') {
      let body = {};
      try {
        body = await request.json();
      } catch {
        // fall through to auth error
      }
      try {
        const state = this.core.endByDriverToken(body.driverToken);
        await this.persist();
        return json({ ok: true, state });
      } catch (err) {
        return this.errorResponse(err);
      }
    }

    if (path.endsWith('/state') && request.method === 'GET') {
      const role = url.searchParams.get('role');
      const token = url.searchParams.get('token');
      try {
        this.core.authenticate(role, token);
        return json({ ok: true, state: this.core.getState() });
      } catch (err) {
        return this.errorResponse(err);
      }
    }

    if (path.endsWith('/ws')) {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return json({ error: 'websocket-upgrade-required' }, 426);
      }
      const role = url.searchParams.get('role');
      const token = url.searchParams.get('token');
      const sinceRaw = url.searchParams.get('since');
      const since = sinceRaw !== null && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : null;
      try {
        this.core.authenticate(role, token);
        if (this.core.connections.size >= this.core.limits.maxConnections) {
          throw new LiveSessionError('session-full', 503);
        }
      } catch (err) {
        return this.errorResponse(err);
      }
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      server.accept();
      const connId = `ws-${crypto.randomUUID()}`;
      const socket = server;
      let conn;
      try {
        conn = this.core.connect({ role, token, since, socket, connectionId: connId });
      } catch (err) {
        try { server.close(1008, err.code || 'denied'); } catch { /* ignore */ }
        return this.errorResponse(err);
      }
      this.sockets.set(connId, server);
      server.addEventListener('message', (event) => {
        const result = this.core.handleMessage(conn, event.data);
        if (result) this.state.waitUntil?.(this.persist().catch(() => {}));
      });
      const cleanup = () => {
        this.core.disconnect(connId);
        this.sockets.delete(connId);
      };
      server.addEventListener('close', cleanup);
      server.addEventListener('error', cleanup);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (path === '/' || path.endsWith('/health')) {
      return json({ ok: true, protocol: PROTOCOL_VERSION });
    }
    return json({ error: 'not-found' }, 404);
  }

  errorResponse(err) {
    if (err instanceof LiveSessionError) {
      return json({ error: err.code }, err.status);
    }
    return json({ error: 'internal-error' }, 500);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/health') return json({ ok: true, protocol: PROTOCOL_VERSION });
    const match = url.pathname.match(/^\/session\/([^/]+)\/(create|state|end|ws)$/);
    if (!match) return json({ error: 'not-found' }, 404);
    const sessionId = decodeURIComponent(match[1]);
    if (!sessionId || sessionId.length > 120) return json({ error: 'invalid-session-id' }, 400);
    if (!env.LIVE_SESSIONS) return json({ error: 'binding-missing' }, 503);
    const id = env.LIVE_SESSIONS.idFromName(sessionId);
    const stub = env.LIVE_SESSIONS.get(id);
    return stub.fetch(request);
  }
};
