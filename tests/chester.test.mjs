import test from 'node:test';
import assert from 'node:assert/strict';
import { readChesterPack } from '../src/lib/chesterArchive.js';
import { matchChester, tripMessages } from '../src/lib/chesterPack.js';
import { tripMessageClips } from '../src/lib/recordedNarration.js';
import { getRouteTemplateById } from '../src/data/routeTemplates.js';

const tracks = [
  'Batu Caves',
  'Istana Negara',
  'Masjid Negara',
  'Old Railway Station',
  'Petaling Street',
  'Kwai Chai Hong',
  'Dataran Merdeka',
  'Sultan Abdul Samad Building',
  'Menara Kuala Lumpur',
  'Petronas Twin Towers',
].map((name) => ({ name, kind: 'arrival' }));
const pack = [...tracks, ...['Welcome', 'Lunch', 'Farewell'].map((name) => ({ name, kind: 'announcement' }))];
const stops = getRouteTemplateById('kl-chester').stops;

test('Chester matches all 10 stops, preserves order changes and skips duplicates and unclear names', () => {
  assert.deepEqual(matchChester(stops, pack), tracks);
  assert.deepEqual(matchChester([...stops].reverse(), pack), [...tracks].reverse());
  assert.deepEqual(
    matchChester(
      [
        stops[0],
        stops[0],
        { title: { en: 'Tower' } },
        { title: { en: 'KL Tower' } },
        { title: { en: 'Batu Caves' }, poiRef: { sourceStatus: 'pending' } },
      ],
      pack,
    ),
    [null, null, null, tracks[8], null],
  );
  assert.equal(new Set(stops.map((s) => s.stopId)).size, 10);
});
test('Welcome mentions Batu Caves and is omitted when a different stop starts the trip', () => {
  assert.equal(tripMessages(pack, tracks).length, 3);
  assert.deepEqual(
    tripMessages(pack, [tracks[2]]).map((t) => t.name),
    ['Lunch', 'Farewell'],
  );
  assert.deepEqual(tripMessages(pack, [null]), []);
});
test('Only the exact private Cantonese messages play, with the correct welcome after reorder', () => {
  const route = {
    narrationMode: 'recorded-only',
    privateAudio: true,
    welcomeStopId: 'kl-batu',
    stops,
    announcements: {
      Welcome: { yue: '/narration/welcome.mp3' },
      Lunch: { yue: '/narration/lunch.mp3' },
      Farewell: { yue: 'https://invalid.example/test.mp3' },
    },
  };
  assert.deepEqual(
    tripMessageClips(route, 'yue').map((t) => t.name),
    ['Welcome', 'Lunch'],
  );
  assert.deepEqual(
    tripMessageClips({ ...route, stops: [...stops].reverse() }, 'yue').map((t) => t.name),
    ['Lunch'],
  );
  for (const language of ['en', 'zh', 'ms']) assert.deepEqual(tripMessageClips(route, language), []);
  assert.deepEqual(tripMessageClips({ ...route, privateAudio: false }, 'yue'), []);
});
test('Reject unrelated and changed ZIPs before decompressing', async () => {
  for (const size of [16, 5280786])
    await assert.rejects(readChesterPack(new Blob([new Uint8Array(size)])), /original MAIG/);
});
