import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderedStops } from '../src/lib/dayPlan.js';
import { recordedDepartureFields, recordedNarrationClip, stableRecordedStopId } from '../src/lib/recordedNarration.js';

const a = { stopId: 'route-batu-6d2d' };
const b = { stopId: 'route-pickup-89a8' };
const mode = 'recorded-only';
const approved = '/narration/batu-yue-approved.wav';

test('recorded publication retains only registered stable stop IDs and allowed clip URLs/languages', () => {
  const tour = { narrationMode: mode, recordedNarration: {
    [a.stopId]: { yue: approved, en: 'https://another.example/clip.mp3', ms: '/narration/../private/test.wav', zh: '/narration/other.mp3?key=bad', x: '/narration/other.wav' },
    unknown: { yue: approved },
    'stop-2': { yue: approved }
  } };
  assert.deepEqual(recordedDepartureFields(tour, [a, b, { stopId: 'stop-2' }, {}]), {
    narrationMode: mode, recordedNarration: { [a.stopId]: { yue: approved } }
  });
  assert.deepEqual(recordedDepartureFields({}, [a]), {});
});

test('playback resolves exact language and stable ID, independent of insert/reorder or duplicate names', () => {
  const route = { narrationMode: mode, stops: [b, { title: 'Batu' }, a], recordedNarration: { [a.stopId]: { yue: approved } } };
  assert.equal(recordedNarrationClip(route, a, 'yue').path, approved);
  assert.equal(recordedNarrationClip(route, a, 'en'), null);
  assert.equal(recordedNarrationClip(route, b, 'yue'), null);
  assert.equal(recordedNarrationClip(route, { title: 'Batu' }, 'yue'), null);
  assert.equal(recordedNarrationClip({ ...route, stops: [a, a] }, a, 'yue'), null);
  assert.equal(stableRecordedStopId({ stopId: 'stop-1' }), null);
  assert.equal(stableRecordedStopId({ id: b.stopId, stopId: a.stopId }), null);
});

test('Day Plan reorders ordinal transport IDs without moving a recording away from its stop', () => {
  const first = { id: 'stop-1', recordingStopId: 'route-batu-6d2d' };
  const second = { id: 'stop-2', recordingStopId: 'route-pickup-89a8' };
  const stops = orderedStops([first, second], { order: [1, 0], minutes: [15, 20] });
  assert.deepEqual(stops.map(s => s.id), ['stop-2', 'stop-1']);
  const route = { narrationMode: mode, stops, recordedNarration: { [first.recordingStopId]: { yue: approved } } };
  assert.equal(recordedNarrationClip(route, stops[0], 'yue'), null);
  assert.equal(recordedNarrationClip(route, stops[1], 'yue').path, approved);
});
