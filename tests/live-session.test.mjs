import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LiveSessionCore, LiveSessionError, PROTOCOL_VERSION } from '../workers/live-session/session-core.mjs';

function makeSocket() {
  const sent = [];
  const socket = {
    sent,
    bufferedAmount: 0,
    closed: null,
    send(text) {
      sent.push(JSON.parse(text));
    },
    close(code, reason) {
      socket.closed = { code, reason };
    }
  };
  return socket;
}

function setup(opts = {}) {
  let clock = 1000000;
  const core = new LiveSessionCore({ now: () => clock, ...opts });
  core.create({ sessionId: 'sess-1', driverId: 'driver-a', driverToken: 'driver-secret', inviteToken: 'invite-1' });
  return { core, tick: (ms = 1000) => { clock += ms; } };
}

function connect(core, role, token, opts = {}) {
  const socket = makeSocket();
  const conn = core.connect({ role, token, socket, ...opts });
  return { socket, conn };
}

test('two clients receive driver vehicle updates with versioned envelopes', () => {
  const { core, tick } = setup();
  const driver = connect(core, 'driver', 'driver-secret');
  const p1 = connect(core, 'passenger', 'invite-1');
  const p2 = connect(core, 'passenger', 'invite-1');
  tick();
  core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'v1', lat: 3.139, lng: 101.6869, heading: 90, speed: 8 }));
  const received = [p1.socket.sent, p2.socket.sent].map((list) => list.find((m) => m.type === 'vehicle'));
  for (const msg of received) {
    assert.equal(msg.v, PROTOCOL_VERSION);
    assert.equal(msg.lat, 3.139);
    assert.equal(msg.lng, 101.6869);
    assert.equal(msg.type, 'vehicle');
    assert.ok(typeof msg.seq === 'number' && msg.seq > 0);
    assert.ok(typeof msg.ts === 'number');
    assert.ok(msg.id);
  }
  assert.equal(received[0].seq, received[1].seq);
});

test('reconnect replays missed events from since seq and ignores duplicates', () => {
  const { core, tick } = setup();
  const driver = connect(core, 'driver', 'driver-secret');
  const p1 = connect(core, 'passenger', 'invite-1');
  tick();
  core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'a', lat: 3.1, lng: 101.6 }));
  const seenSeq = p1.socket.sent.at(-1).seq;
  core.disconnect(p1.conn.id);
  tick();
  core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'b', lat: 3.2, lng: 101.7 }));
  tick();
  core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'c', lat: 3.3, lng: 101.8 }));
  const p2 = connect(core, 'passenger', 'invite-1', { since: seenSeq });
  const vehicles = p2.socket.sent.filter((m) => m.type === 'vehicle');
  assert.deepEqual(vehicles.map((m) => m.lat), [3.2, 3.3]);
  assert.deepEqual(vehicles.map((m) => m.seq), [seenSeq + 1, seenSeq + 2]);
});

test('duplicate message ids are idempotent and do not advance state twice', () => {
  const { core, tick } = setup();
  const driver = connect(core, 'driver', 'driver-secret');
  const p1 = connect(core, 'passenger', 'invite-1');
  tick();
  const msg = JSON.stringify({ v: 1, type: 'vehicle', id: 'same-id', lat: 3.14, lng: 101.69 });
  core.handleMessage(driver.conn, msg);
  const seqAfterFirst = core.getState().seq;
  tick();
  core.handleMessage(driver.conn, msg);
  assert.equal(core.getState().seq, seqAfterFirst);
  assert.equal(p1.socket.sent.filter((m) => m.type === 'vehicle').length, 1);
  assert.equal(driver.socket.sent.at(-1).duplicate, true);
});

test('driver isolation: wrong token denied, passenger cannot publish or end', () => {
  const { core, tick } = setup();
  assert.throws(() => connect(core, 'driver', 'wrong-token'), (err) => err instanceof LiveSessionError && err.code === 'driver-token-invalid');
  assert.throws(() => connect(core, 'passenger', 'driver-secret'), (err) => err instanceof LiveSessionError && err.code === 'invite-token-invalid');
  const passenger = connect(core, 'passenger', 'invite-1');
  const driver = connect(core, 'driver', 'driver-secret');
  tick();
  core.handleMessage(passenger.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'x', lat: 3.1, lng: 101.6 }));
  assert.equal(core.getState().vehicle, null);
  core.handleMessage(passenger.conn, JSON.stringify({ v: 1, type: 'end', id: 'y' }));
  assert.equal(core.getState().status, 'active');
  const errors = passenger.socket.sent.filter((m) => m.type === 'error').map((m) => m.code);
  assert.deepEqual(errors, ['driver-only', 'driver-only']);
  assert.equal(driver.socket.sent.some((m) => m.type === 'ended'), false);
  assert.throws(() => core.endByDriverToken('invite-1'), (err) => err.code === 'driver-token-invalid');
});

test('second driver token cannot take over existing session', () => {
  const { core } = setup();
  assert.throws(
    () => core.create({ sessionId: 'sess-1', driverId: 'driver-b', driverToken: 'other', inviteToken: 'other-invite' }),
    (err) => err.code === 'session-exists' && err.status === 409
  );
  const same = core.create({ sessionId: 'sess-1', driverId: 'driver-a', driverToken: 'driver-secret', inviteToken: 'invite-1' });
  assert.equal(same.sessionId, 'sess-1');
});

test('trip end clears vehicle immediately, broadcasts ended and closes sockets', () => {
  const { core, tick } = setup();
  const driver = connect(core, 'driver', 'driver-secret');
  const p1 = connect(core, 'passenger', 'invite-1');
  tick();
  core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'a', lat: 3.1, lng: 101.6 }));
  tick();
  core.endByDriverToken('driver-secret');
  const state = core.getState();
  assert.equal(state.status, 'ended');
  assert.equal(state.vehicle, null);
  assert.equal(p1.socket.sent.at(-1).type, 'ended');
  assert.equal(p1.socket.closed.reason, 'trip-ended');
  assert.equal(driver.socket.closed.reason, 'trip-ended');
});

test('backpressure, size limits, rate limits and connection limits are enforced', () => {
  const { core, tick } = setup({ limits: { maxPassengers: 2, maxConnections: 3, minDriverIntervalMs: 250, maxMessageBytes: 200 } });
  const driver = connect(core, 'driver', 'driver-secret');
  const p1 = connect(core, 'passenger', 'invite-1');
  const p2 = connect(core, 'passenger', 'invite-1');
  assert.throws(() => connect(core, 'passenger', 'invite-1'), (err) => err.code === 'session-full' && err.status === 503);
  tick();
  core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'ping', id: 'big', pad: 'x'.repeat(300) }));
  assert.equal(driver.socket.sent.at(-1).code, 'message-too-large');
  p1.socket.bufferedAmount = 100000;
  tick();
  core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'v', lat: 3.1, lng: 101.6 }));
  assert.equal(p1.socket.sent.filter((m) => m.type === 'vehicle').length, 0);
  assert.equal(p2.socket.sent.filter((m) => m.type === 'vehicle').length, 1);
  tick(50);
  core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'v2', lat: 3.2, lng: 101.7 }));
  assert.equal(driver.socket.sent.at(-1).code, 'rate-limited');
});

test('feedback after end is accepted and snapshot hides tokens', () => {
  const { core, tick } = setup();
  const p1 = connect(core, 'passenger', 'invite-1');
  tick();
  core.handleMessage(p1.conn, JSON.stringify({ v: 1, type: 'feedback', id: 'f1', rating: 5, comment: 'great trip' }));
  assert.equal(core.feedback.length, 1);
  assert.equal(core.feedback[0].rating, 5);
  const snap = JSON.stringify(core.snapshotForStorage());
  assert.ok(!JSON.stringify(core.getState()).includes('driver-secret'));
  assert.ok(!JSON.stringify(core.getState()).includes('invite-1'));
  assert.ok(snap.includes('driver-secret'));
});

for (const method of ['http', 'socket']) {
  test('ended session discards GPS history and never replays it (' + method + ')', () => {
    const { core, tick } = setup();
    const driver = connect(core, 'driver', 'driver-secret');
    tick();
    core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'gps', lat: 3.12345, lng: 101.65432 }));
    core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'stop', id: 'stop', index: 1 }));
    if (method === 'http') core.endByDriverToken('driver-secret');
    else core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'end', id: 'end' }));
    const passenger = connect(core, 'passenger', 'invite-1', { since: 0 });
    assert.deepEqual(passenger.socket.sent.map(m => m.type), ['welcome']);
    assert.equal(passenger.socket.sent[0].state.vehicle, null);
    assert.equal(passenger.socket.closed.reason, 'trip-ended');
    assert.deepEqual(core.snapshotForStorage().events, []);
    assert.equal(JSON.stringify(core.events).includes('3.12345'), false);
  });
}

test('restoring a legacy ended snapshot discards its stale GPS data', () => {
  const { core, tick } = setup();
  const driver = connect(core, 'driver', 'driver-secret');
  tick();
  core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'gps', lat: 3.12345, lng: 101.65432 }));
  const legacy = { ...core.snapshotForStorage(), status: 'ended', endedAt: 1001000 };
  const restored = new LiveSessionCore();
  restored.restore(legacy);
  assert.equal(restored.vehicle, null);
  assert.deepEqual(restored.events, []);
  const passenger = connect(restored, 'passenger', 'invite-1', { since: 0 });
  assert.deepEqual(passenger.socket.sent.map(m => m.type), ['welcome']);
  assert.deepEqual(restored.snapshotForStorage().events, []);
});

test('other session invite cannot read a trip or affect its state', () => {
  const { core, tick } = setup();
  const other = new LiveSessionCore();
  other.create({ sessionId: 'sess-2', driverId: 'driver-b', driverToken: 'other-driver', inviteToken: 'other-invite' });
  assert.throws(() => connect(core, 'passenger', 'other-invite'), e => e.code === 'invite-token-invalid');
  assert.throws(() => connect(other, 'driver', 'driver-secret'), e => e.code === 'driver-token-invalid');
  const p = connect(other, 'passenger', 'other-invite');
  const driver = connect(core, 'driver', 'driver-secret');
  tick();
  core.handleMessage(driver.conn, JSON.stringify({ v: 1, type: 'vehicle', id: 'gps', lat: 3.12345, lng: 101.65432 }));
  assert.equal(other.getState().vehicle, null);
  assert.deepEqual(p.socket.sent.map(m => m.type), ['welcome']);
});
