import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateJourneyProgress, JOURNEY_STATUS, resolveStopDetails } from '../src/lib/journeyEngine.js';
import { distanceMetres } from '../src/lib/distance.js';

// A stop 500 m north of the origin: trigger radius 500 m, so the immediate
// ("you are here") radius is min(150, 500 * 0.4) = 150 m.
const ORIGIN = { lat: 3.1390, lng: 101.6869 };
const M_PER_DEG_LAT = 111194.9;

function customStop(id, lat, lng, radius) {
  return {
    stopId: id,
    isCustom: true,
    title: { en: `Stop ${id}` },
    coordinates: { lat, lng },
    triggerRadiusMeters: radius,
    customNarration: { en: '' }
  };
}

// A position `metres` north of ORIGIN, verified with the engine's own distance function.
function posAt(metres) {
  const pos = { lat: ORIGIN.lat + metres / M_PER_DEG_LAT, lng: ORIGIN.lng };
  const measured = distanceMetres(pos.lat, pos.lng, ORIGIN.lat, ORIGIN.lng);
  assert.ok(Math.abs(measured - metres) < 1, `fixture drifted: wanted ${metres} m, measured ${measured} m`);
  return pos;
}

const stop500 = customStop('s1', ORIGIN.lat, ORIGIN.lng, 500);

function statusAt(metres) {
  const pos = posAt(metres);
  const measured = distanceMetres(pos.lat, pos.lng, ORIGIN.lat, ORIGIN.lng);
  return { status: evaluateJourneyProgress({ currentPos: pos, stops: [stop500], currentIndex: 0 }).currentStatus, measured };
}

// Just inside and just outside each threshold. The exact boundary is asserted
// against the measured distance, because a fixture cannot land on 150.000000 m
// to the last bit and the engine compares with <=.
test('arrival thresholds: under 150 m is HERE, under 500 m is APPROACHING', () => {
  const cases = [
    [0, JOURNEY_STATUS.HERE],
    [149.9, JOURNEY_STATUS.HERE],
    [150.1, JOURNEY_STATUS.APPROACHING],
    [499.9, JOURNEY_STATUS.APPROACHING],
    [500.1, JOURNEY_STATUS.UPCOMING]
  ];
  for (const [nominal, expected] of cases) {
    const { status, measured } = statusAt(nominal);
    assert.equal(status, expected, `${nominal} m (measured ${measured.toFixed(3)} m) was ${status}`);
  }
});

test('the threshold comparison is inclusive: a distance equal to the radius still counts', () => {
  // Identical coordinates give an exact 0 m distance with an exact 0 m radius,
  // so this checks the <= comparison itself rather than a float near-miss.
  const zero = evaluateJourneyProgress({
    currentPos: { ...ORIGIN },
    stops: [{ ...stop500, triggerRadiusMeters: 0 }],
    currentIndex: 0
  });
  assert.equal(zero.currentStatus, JOURNEY_STATUS.HERE, '0 m from a 0 m radius stop must be HERE');
});

test('a smaller trigger radius shrinks the immediate radius with it', () => {
  const stop100 = customStop('s-tight', ORIGIN.lat, ORIGIN.lng, 100);
  const at = (m) => {
    const pos = posAt(m);
    return evaluateJourneyProgress({ currentPos: pos, stops: [stop100], currentIndex: 0 }).currentStatus;
  };
  // min(150, 100 * 0.4) = 40 m
  assert.equal(at(39.9), JOURNEY_STATUS.HERE);
  assert.equal(at(40.1), JOURNEY_STATUS.APPROACHING);
  assert.equal(at(99.9), JOURNEY_STATUS.APPROACHING);
  assert.equal(at(100.1), JOURNEY_STATUS.UPCOMING);
});

test('advancing the index activates the next stop and marks the previous one visited', () => {
  const stops = [customStop('a', ORIGIN.lat, ORIGIN.lng, 500), customStop('b', ORIGIN.lat + 0.02, ORIGIN.lng, 500)];
  const nearFirst = evaluateJourneyProgress({ currentPos: posAt(20), stops, currentIndex: 0 });
  assert.equal(nearFirst.currentStop.stopId, 'a');
  assert.equal(nearFirst.currentStatus, JOURNEY_STATUS.HERE);
  assert.equal(nearFirst.nextStop.stopId, 'b');

  const advanced = evaluateJourneyProgress({ currentPos: posAt(3000), stops, currentIndex: 1 });
  assert.equal(advanced.currentStop.stopId, 'b', 'the next stop did not activate');
  assert.equal(advanced.allStopsWithState[0].isVisited, true, 'the completed stop is not marked visited');
  assert.equal(advanced.nextStop, null);
});

test('the last stop reports COMPLETED once the index moves past the list', () => {
  const stops = [customStop('a', ORIGIN.lat, ORIGIN.lng, 500)];
  const done = evaluateJourneyProgress({ currentPos: posAt(10), stops, currentIndex: 1 });
  assert.equal(done.currentStatus, JOURNEY_STATUS.COMPLETED);
  assert.equal(done.nextStop, null);
});

test('resolveStopDetails falls back to a 500 m radius for custom stops without one', () => {
  const stop = { stopId: 'x', isCustom: true, title: { en: 'X' }, coordinates: ORIGIN };
  assert.equal(resolveStopDetails(stop, 'en').triggerRadiusMeters, 500);
});

// Known gap, tracked rather than hidden: the engine is stateless, so a passenger
// sitting on the boundary with GPS jitter alternates HERE / APPROACHING and any
// UI that announces on HERE would announce once per jitter sample. Hysteresis
// (for example "leave HERE only past radius + 25 m") is not implemented yet.
test('GPS jitter at the arrival boundary must not re-announce the same arrival', { todo: 'no hysteresis in evaluateJourneyProgress yet' }, () => {
  const jitter = [149.9, 150.1, 148.9, 152.1, 149.9, 150.1];
  const statuses = jitter.map((m) => statusAt(m).status);
  const arrivals = statuses.filter((s) => s === JOURNEY_STATUS.HERE).length;
  assert.equal(arrivals, 1, `jitter produced ${arrivals} HERE states: ${statuses.join(' -> ')}`);
});
