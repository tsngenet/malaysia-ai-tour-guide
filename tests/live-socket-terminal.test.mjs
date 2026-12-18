import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLiveSocket } from '../src/lib/liveSocket.js';

for (const type of ['welcome', 'snapshot', 'resync', 'state']) {
  test('terminal ' + type + ' closes the socket and suppresses stale GPS/reconnect', () => {
    let socket;
    let reconnects = 0;
    let ended = 0;
    const vehicle = [];
    const states = [];
    const messages = [];
    class FakeWS {
      constructor() { socket = this; this.readyState = 1; }
      send() {}
      close() { this.readyState = 3; this.onclose?.(); }
    }
    const client = createLiveSocket({
      baseUrl: 'https://live.example.test', sessionId: 'synthetic-test',
      role: 'passenger', token: 'synthetic-invite', WebSocketImpl: FakeWS,
      onVehicle: fix => vehicle.push(fix), onEnded: () => ended++,
      onState: state => states.push(state), onMessage: msg => messages.push(msg),
      setTimeoutImpl: () => { reconnects++; return 1; },
      clearTimeoutImpl: () => {}
    });
    try {
      socket.onopen();
      const receive = socket.onmessage;
      receive({ data: JSON.stringify({
        v: 1, type, seq: 4, id: 'terminal',
        state: { status: 'ended', seq: 4, vehicle: { lat: 1, lng: 2 } }
      }) });
      // Simulate a frame queued before transport shutdown.
      receive({ data: JSON.stringify({ v: 1, type: 'vehicle', id: 'late', seq: 5, lat: 1, lng: 2 }) });
      socket.onclose?.();
      assert.equal(ended, 1);
      assert.deepEqual(vehicle, []);
      assert.equal(states.length, 1);
      assert.equal(states[0].vehicle, null);
      assert.equal(messages.length, 1);
      assert.equal(messages[0].state.vehicle, null);
      assert.equal(socket.readyState, 3);
      assert.equal(reconnects, 0);
    } finally {
      client.close();
    }
  });
}
