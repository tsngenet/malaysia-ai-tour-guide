import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARRIVAL_EXIT_MARGIN_METRES,
  createArrivalState,
  evaluateJourneyProgress,
  JOURNEY_STATUS,
  resolveStopDetails
} from '../src/lib/journeyEngine.js';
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

// Arrival hysteresis: once inside a stop's immediate radius the HERE state must
// hold through small GPS jitter at the boundary, clear only on a genuine exit
// beyond the immediate radius plus a margin, and register again on a genuine
// return. The state is carried in an arrivalState object (created by
// createArrivalState) so the engine stays pure when none is passed.
function statusWithArrivalState(metres, state) {
  const pos = posAt(metres);
  return evaluateJourneyProgress({
    currentPos: pos,
    stops: [stop500],
    currentIndex: 0,
    arrivalState: state
  }).currentStatus;
}

// Several consecutive readings inside a stop are ONE arrival.
function countArrivals(statuses) {
  return statuses.filter(
    (s, i) => s === JOURNEY_STATUS.HERE && (i === 0 || statuses[i - 1] !== JOURNEY_STATUS.HERE)
  ).length;
}

test('boundary jitter holds HERE: consecutive in-radius readings are one arrival', () => {
  // The immediate radius is 150 m and the exit margin is 25 m, so a reading as
  // far as 175 m still holds HERE; past that the exit is genuine.
  assert.equal(ARRIVAL_EXIT_MARGIN_METRES, 25);
  const jitter = [149.9, 150.1, 148.9, 152.1, 149.9, 150.1, 174.9, 149.9];
  const state = createArrivalState();
  const statuses = jitter.map((m) => statusWithArrivalState(m, state));
  const arrivals = countArrivals(statuses);
  assert.equal(arrivals, 1, `jitter produced ${arrivals} arrivals: ${statuses.join(' -> ')}`);
  assert.equal(statuses[statuses.length - 1], JOURNEY_STATUS.HERE, 'the badge must still read HERE after the jitter');
});

test('a genuine exit clears HERE and a genuine return registers a second arrival', () => {
  const state = createArrivalState();
  // inside, inside, genuine exit past radius + margin, far away, genuine return
  const walk = [10, 20, 600, 700, 20];
  const statuses = walk.map((m) => statusWithArrivalState(m, state));
  assert.equal(statuses[2], JOURNEY_STATUS.UPCOMING, 'a 600 m reading must clear HERE');
  const arrivals = countArrivals(statuses);
  assert.equal(arrivals, 2, `expected arrival -> exit -> re-arrival, got ${statuses.join(' -> ')}`);
});

test('arrival state is scoped to the stop: the next stop starts a fresh arrival', () => {
  const stops = [customStop('a', ORIGIN.lat, ORIGIN.lng, 500), customStop('b', ORIGIN.lat + 0.02, ORIGIN.lng, 500)];
  const state = createArrivalState();
  const arrivedA = evaluateJourneyProgress({ currentPos: posAt(20), stops, currentIndex: 0, arrivalState: state });
  assert.equal(arrivedA.currentStatus, JOURNEY_STATUS.HERE);
  // 155.1 m from stop b is just outside b's immediate radius (150 m): without
  // per-stop state the held HERE from stop a would leak into this reading.
  const justOutsideB = { lat: ORIGIN.lat + 0.02 + 155.1 / M_PER_DEG_LAT, lng: ORIGIN.lng };
  const atB = evaluateJourneyProgress({ currentPos: justOutsideB, stops, currentIndex: 1, arrivalState: state });
  assert.equal(atB.currentStop.stopId, 'b');
  assert.equal(atB.currentStatus, JOURNEY_STATUS.APPROACHING, `stale HERE leaked into the next stop: ${atB.currentStatus}`);
});

test('a fresh arrivalState (tour change) forgets the previous journey', () => {
  const state = createArrivalState();
  statusWithArrivalState(10, state);
  assert.equal(state.here, true, 'the fixture did not arrive first');
  assert.equal(state.stopId, 's1');
  const fresh = createArrivalState();
  assert.equal(fresh.here, false);
  assert.equal(fresh.stopId, null);
});

test('main map advances on a measured exit inside the approach zone, never on GPS loss', async () => {
  const { shouldAdvanceAfterExit } = await import('../src/lib/journeyEngine.js');
  const a = { stopId: 'pickup', isCustom: true, coordinates: ORIGIN, triggerRadiusMeters: 500 };
  const stops = [a, { ...a, stopId: 'next' }];
  const arrivalState = createArrivalState();
  const at = (meters) => evaluateJourneyProgress({
    stops, currentPos: meters == null ? null : posAt(meters), arrivalState
  });
  assert.equal(shouldAdvanceAfterExit(at(10), 'pickup'), false);
  assert.equal(shouldAdvanceAfterExit(at(169), 'pickup'), false);
  const outside = at(190);
  assert.equal(outside.currentStatus, 'APPROACHING');
  assert.equal(shouldAdvanceAfterExit(outside, 'pickup'), true);
  assert.equal(shouldAdvanceAfterExit(outside, 'other'), false);
  assert.equal(shouldAdvanceAfterExit({ ...outside, nextStop: null }, 'pickup'), false);
  assert.equal(shouldAdvanceAfterExit(at(null), 'pickup'), false);
});
