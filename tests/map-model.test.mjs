import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseQrPayload,
  qrTarget,
  normalizeStops,
  clusterStops,
  normalizeRouteGeometry,
  normalizeVehicle,
  vehicleFreshness,
  stopState,
  LIVE_STALE_MS,
  LIVE_LOST_MS
} from '../src/lib/mapModel.js';

test('QR payloads parse for departure invites, trip links, tours and manual codes', () => {
  assert.deepEqual(
    parseQrPayload('https://maig-staging.pages.dev/passenger.html#join/abc123'),
    { kind: 'departure', invite: 'abc123', raw: 'https://maig-staging.pages.dev/passenger.html#join/abc123' }
  );
  assert.deepEqual(
    parseQrPayload('https://maig-staging.pages.dev/passenger.html#trip/sess-1/uid-2'),
    { kind: 'session', mode: 'trip', sessionId: 'sess-1', uid: 'uid-2', raw: 'https://maig-staging.pages.dev/passenger.html#trip/sess-1/uid-2' }
  );
  assert.equal(parseQrPayload('MYTG-8812').code, 'MYTG-8812');
  assert.equal(parseQrPayload('https://example.com/?tour=kl-heritage').tourId, 'kl-heritage');
  assert.equal(parseQrPayload('').kind, 'empty');
});

test('QR target maps joins to passenger links and tours/codes back to the landing flow', () => {
  const origin = 'https://maig.example/';
  assert.deepEqual(
    qrTarget(parseQrPayload('https://x.test/passenger.html#join/inv 1'), origin),
    { redirect: 'https://maig.example/passenger.html#join/inv%201' }
  );
  assert.deepEqual(
    qrTarget(parseQrPayload('https://x.test/passenger.html#van/s1/u1'), origin),
    { redirect: 'https://maig.example/passenger.html#van/s1/u1' }
  );
  assert.deepEqual(qrTarget(parseQrPayload('mytg-8812'), origin), { tourCode: 'MYTG-8812' });
  assert.equal(qrTarget(parseQrPayload('not a code at all!!'), origin), null);
});

test('normalizeStops keeps order, numbers pins, and never invents coordinates', () => {
  const stops = normalizeStops(
    [
      { stopId: 'a', title: 'Dataran Merdeka', coordinates: { lat: 3.1478, lng: 101.6953 } },
      { stopId: 'b', attractionId: 'petronas', coordinates: { lat: 0, lng: 0 } },
      { stopId: 'c', coordinates: { lat: 3.1579, lng: 101.7116 } }
    ],
    (id) => (id === 'petronas' ? { name: 'Petronas Towers', coordinates: { lat: 3.1579, lng: 101.7116 } } : null)
  );
  assert.deepEqual(stops.map((s) => [s.order, s.number, s.id]), [[0, 1, 'a'], [1, 2, 'b'], [2, 3, 'c']]);
  assert.equal(stops[0].hasCoordinates, true);
  assert.equal(stops[1].title, 'Petronas Towers');
  const empty = normalizeStops([{ stopId: 'z', coordinates: { lat: 0, lng: 0 } }]);
  assert.equal(empty[0].hasCoordinates, false);
  assert.equal(empty[0].lat, null);
});

test('overlapping stops cluster, pinned current stop stays separate', () => {
  const near = (lat, lng) => ({ id: String(lat), lat, lng });
  const stops = [
    near(3.1478, 101.6953),
    near(3.14781, 101.69531),
    near(3.14782, 101.69529),
    near(3.2, 101.75)
  ];
  const clustered = clusterStops(stops, 12);
  assert.deepEqual(clustered.map((c) => c.count), [3, 1]);
  const pinned = clusterStops(stops, 12, { pinnedIds: ['3.14781'] });
  const pinnedCluster = pinned.find((c) => c.pinned);
  assert.equal(pinnedCluster.count, 1);
  assert.equal(pinnedCluster.stopIds[0], '3.14781');
  assert.equal(pinned.reduce((sum, c) => sum + c.count, 0), 4);
});

test('route geometry normalises OSRM lng/lat pairs to lat/lng', () => {
  assert.deepEqual(normalizeRouteGeometry([[101.69, 3.14], [101.70, 3.15]]), [[3.14, 101.69], [3.15, 101.70]]);
  assert.deepEqual(normalizeRouteGeometry('nope'), []);
});

test('vehicle freshness reports live, stale, lost and weak signal honestly', () => {
  const now = 1_000_000_000;
  const live = vehicleFreshness({ lat: 3.14, lng: 101.69, updatedAtMs: now - 1000, accuracy: 10 }, now);
  assert.equal(live.state, 'live');
  const stale = vehicleFreshness({ lat: 3.14, lng: 101.69, updatedAtMs: now - LIVE_STALE_MS - 1 }, now);
  assert.equal(stale.state, 'stale');
  const lost = vehicleFreshness({ lat: 3.14, lng: 101.69, updatedAtMs: now - LIVE_LOST_MS - 1 }, now);
  assert.equal(lost.state, 'lost');
  const weak = vehicleFreshness({ lat: 3.14, lng: 101.69, updatedAtMs: now - 500, accuracy: 140 }, now);
  assert.equal(weak.weakSignal, true);
  assert.equal(vehicleFreshness(null, now).state, 'none');
  assert.equal(normalizeVehicle({ lat: 0, lng: 0 }), null);
});

test('stopState marks visited, current and upcoming in itinerary order', () => {
  assert.equal(stopState(0, 1), 'visited');
  assert.equal(stopState(1, 1), 'current');
  assert.equal(stopState(2, 1), 'upcoming');
});

test('Pages route, Leaflet and saved geometry keep Malaysian points in the same order', async (t) => {
  const { onRequestPost } = await import('../functions/api/route.js');
  const { normalizeMapRoute, polylineLengthMeters } = await import('../src/lib/mapModel.js');
  const points = [[3.139, 101.6869], [3.148, 101.6869]];
  const osrm = [[101.6869, 3.139], [101.687, 3.144], [101.6869, 3.148]];
  let upstream;
  t.mock.method(globalThis, 'fetch', async (url) => {
    upstream = String(url);
    return Response.json({ routes: [{ geometry: { coordinates: osrm } }] });
  });
  const request = new Request('https://example.test/api/route', {
    method: 'POST', body: JSON.stringify({ points })
  });
  const response = await onRequestPost({ request });
  assert.equal(response.status, 200);
  assert.match(upstream, /101\.68690,3\.13900;101\.68690,3\.14800/);
  const route = normalizeMapRoute((await response.json()).geometry);
  assert.deepEqual(route, [points[0], [3.144, 101.687], points[1]]);
  assert.deepEqual(normalizeMapRoute(JSON.parse(JSON.stringify(route))), route);
  for (const coords of [route, points]) {
    const distance = polylineLengthMeters(coords);
    assert.ok(distance > 990 && distance < 1020);
  }
  assert.deepEqual(normalizeMapRoute([[3, 40], [4, 41]]), [[3, 40], [4, 41]]);
  assert.deepEqual(normalizeMapRoute([[3, 101], [91, 4], [4, 102]]), []);
  assert.deepEqual(normalizeMapRoute(null), []);
});

test('spoken and mobile overview questions use the selected map story only', async () => {
  const { stopOverviewForQuestion } = await import('../src/lib/guideQAFallback.js');
  const stop = { narration: 'The selected stop story' };
  for (const question of ["What's special about this stop?", 'What’s special about this stop?',
      'What is special about this stop?', 'Apa yang menarik di sini?']) {
    assert.equal(stopOverviewForQuestion(question, stop), stop.narration);
  }
  assert.equal(stopOverviewForQuestion('What is special about Batu Caves?', stop), '');
  assert.equal(stopOverviewForQuestion('What is special about this stop?', null), '');
});
