import test from 'node:test';
import assert from 'node:assert/strict';
import { createArrivalTracker } from '../src/lib/arrivalTracker.js';

const stop = {
  stopId: 's1',
  title: 'Dataran Merdeka',
  coordinates: { lat: 3.1478, lng: 101.6953 },
  triggerRadiusMeters: 500
};
const stops = [stop, { stopId: 's2', title: 'Petronas', coordinates: { lat: 3.1579, lng: 101.7116 }, triggerRadiusMeters: 500 }];

function offsetMetres(lat, lng, metresNorth) {
  return { lat: lat + metresNorth / 111320, lng };
}

test('arrival fires once through boundary jitter and departure fires only after a genuine exit', () => {
  const arrivals = [];
  const departures = [];
  const tracker = createArrivalTracker({
    onArrive: (s) => arrivals.push(s.stopId),
    onDepart: (s) => departures.push(s.stopId)
  });
  const at = (north) => tracker.evaluate({ currentPos: offsetMetres(3.1478, 101.6953, north), stops });

  at(20);
  assert.equal(arrivals.length, 1);
  // Jitter around the immediate radius boundary must not re-announce or depart.
  for (const m of [110, 140, 95, 135, 120, 139]) {
    at(m);
    assert.equal(arrivals.length, 1, `re-announced at ${m} m`);
    assert.equal(departures.length, 0, `departed at ${m} m`);
  }
  // Genuine exit past immediate radius + 25 m margin.
  at(180);
  assert.deepEqual(departures, ['s1']);
  // Return registers a fresh arrival? Announcement is per stop, so still once.
  at(10);
  assert.equal(arrivals.length, 1);
});

test('muted tracker suppresses announcements but still tracks arrivals', () => {
  const arrivals = [];
  const tracker = createArrivalTracker({ muted: true, onArrive: (s) => arrivals.push(s.stopId) });
  tracker.evaluate({ currentPos: { lat: 3.1478, lng: 101.6953 }, stops });
  assert.equal(arrivals.length, 0);
  assert.equal(tracker.isAnnounced('s1'), true);
  tracker.replay('s1');
  assert.equal(tracker.isAnnounced('s1'), false);
});

test('advancing to the next stop starts a fresh arrival', () => {
  const arrivals = [];
  const tracker = createArrivalTracker({ onArrive: (s) => arrivals.push(s.stopId) });
  tracker.evaluate({ currentPos: { lat: 3.1478, lng: 101.6953 }, stops, currentIndex: 0 });
  tracker.evaluate({ currentPos: { lat: 3.1579, lng: 101.7116 }, stops, currentIndex: 1 });
  assert.deepEqual(arrivals, ['s1', 's2']);
});
