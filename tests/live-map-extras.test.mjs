import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  distanceMetersBetween,
  estimateEtaSeconds,
  formatEta,
  formatRouteDistanceLabel,
  clusterStops
} from '../src/lib/mapModel.js';
import { createLiveSocket, wsUrlFromBase } from '../src/lib/liveSocket.js';

test('distance, ETA and route labels are computed from coordinates and speed', () => {
  const d = distanceMetersBetween({ lat: 3.139, lng: 101.6869 }, { lat: 3.148, lng: 101.6869 });
  assert.ok(d > 950 && d < 1050);
  assert.equal(distanceMetersBetween(null, { lat: 1, lng: 1 }), null);
  assert.equal(estimateEtaSeconds({ distanceMeters: 3000, speedMps: 10 }), 300);
  assert.equal(estimateEtaSeconds({ distanceMeters: 3000, speedMps: 0 }), null);
  assert.equal(formatEta(45), '<1 min');
  assert.equal(formatEta(600), '10 min');
  assert.equal(formatEta(3900), '1 h 5 min');
  assert.equal(formatRouteDistanceLabel(1200, true), 'Road route · 1.2 km');
  assert.equal(formatRouteDistanceLabel(1200, false), 'Direct fallback line · 1.2 km');
});

test('overlapping markers cluster and keep itinerary order', () => {
  const stops = [
    { id: 'a', lat: 3.139, lng: 101.6869, order: 1 },
    { id: 'b', lat: 3.13901, lng: 101.68691, order: 2 },
    { id: 'c', lat: 3.2, lng: 101.7, order: 3 }
  ];
  const clusters = clusterStops(stops, 14);
  assert.equal(clusters.length, 2);
  assert.ok(clusters.some((c) => c.count === 2 && c.stopIds.length === 2));
  const flat = clusters.flatMap((c) => c.stopIds);
  assert.deepEqual(flat, ['a', 'b', 'c']);
});

class FakeWS {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closed = false;
    FakeWS.instances.push(this);
  }
  open() { this.readyState = 1; this.onopen?.(); }
  deliver(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() { this.readyState = 3; if (!this.closed) { this.closed = true; this.onclose?.(); } }
}

test('resumable WebSocket client reconnects with since seq, dedupes and heartbeats', () => {
  FakeWS.instances = [];
  const statuses = [];
  const vehicles = [];
  const states = [];
  let ended = 0;
  let timers = [];
  const client = createLiveSocket({
    baseUrl: 'https://live.example.test',
    sessionId: 'sess/1',
    role: 'passenger',
    token: 'invite',
    WebSocketImpl: FakeWS,
    heartbeatMs: 100,
    staleAfterMs: 500,
    random: () => 0.5,
    setTimeoutImpl: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeoutImpl: (t) => { if (t) t.cleared = true; },
    onStatus: (s) => statuses.push(s.status),
    onVehicle: (v) => vehicles.push(v),
    onState: (s) => states.push(s),
    onEnded: () => { ended += 1; }
  });
  assert.equal(FakeWS.instances.length, 1);
  assert.ok(FakeWS.instances[0].url.startsWith('wss://live.example.test/session/sess%2F1/ws?role=passenger'));
  const ws1 = FakeWS.instances[0];
  ws1.open();
  assert.ok(!ws1.url.includes('invite'));
  assert.equal(ws1.sent[0].token,'invite');
  ws1.deliver({ v: 1, type: 'welcome', id: 'w1', seq: 0, state: { sessionId: 'sess/1', status: 'active', seq: 0, vehicle: null } });
  assert.equal(statuses.at(-1), 'connected');
  ws1.deliver({ v: 1, type: 'vehicle', id: 'e1', seq: 1, lat: 3.1, lng: 101.6 });
  ws1.deliver({ v: 1, type: 'vehicle', id: 'e1', seq: 1, lat: 3.1, lng: 101.6 });
  assert.equal(vehicles.length, 1);
  ws1.deliver({ v: 1, type: 'vehicle', id: 'e2', seq: 2, lat: 3.2, lng: 101.7 });
  assert.equal(vehicles.length, 2);
  ws1.onclose();
  const reconnect = timers.find((t) => !t.cleared);
  assert.ok(reconnect);
  reconnect.fn();
  assert.equal(FakeWS.instances.length, 2);
  assert.ok(FakeWS.instances[1].url.includes('since=2'));
  const ws2 = FakeWS.instances[1];
  ws2.open();
  ws2.deliver({ v: 1, type: 'vehicle', id: 'e3', seq: 3, lat: 3.3, lng: 101.8 });
  assert.equal(vehicles.length, 3);
  ws2.deliver({ v: 1, type: 'state', id: 's1', seq: 4, state: { status: 'active', seq: 4, vehicle: { lat: 3.4, lng: 101.9, at: 123 } } });
  assert.equal(states.length, 2);
  assert.equal(states.at(-1).status, 'active');
  ws2.deliver({ v: 1, type: 'ended', id: 'end1', seq: 5 });
  assert.equal(ended, 1);
  assert.equal(client.getLastSeq(), 5);
  ws2.deliver({ v: 99, type: 'vehicle', id: 'bad', seq: 6, lat: 9, lng: 9 });
  assert.equal(vehicles.length, 3);
});
