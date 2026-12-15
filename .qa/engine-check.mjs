import { evaluateJourneyProgress, JOURNEY_STATUS } from '../src/lib/journeyEngine.js';

const stop = { stopId: 's1', isCustom: true, title: { en: 'Test Stop' }, coordinates: { lat: 3.1579, lng: 101.7123 }, triggerRadiusMeters: 200 };
const second = { stopId: 's2', isCustom: true, title: { en: 'Second Stop' }, coordinates: { lat: 3.14, lng: 101.69 }, triggerRadiusMeters: 200 };
const stops = [stop, second];
const at = (metresNorth) => ({ lat: 3.1579 + metresNorth / 111320, lng: 101.7123, accuracy: 8 });
const status = (m) => {
  const r = evaluateJourneyProgress({ currentPos: at(m), stops, currentIndex: 0, visitedIds: new Set(['s1']), lang: 'en' });
  return r.currentStatus;
};

console.log('radius=200 (HERE <=80, APPROACHING <=200)');
for (const d of [800, 350, 201, 200, 150, 82, 80, 78, 40, 0]) console.log(`  ${String(d).padStart(4)} m -> ${status(d)}`);

const seq = [];
for (let i = 0; i < 30; i++) seq.push(status(78 + (i % 2 === 0 ? 0 : 6)));
const flips = seq.reduce((n, s, i) => (i && s !== seq[i - 1] ? n + 1 : n), 0);
console.log(`jitter +/-3 m around the 80 m HERE boundary over 30 fixes -> ${flips} status flips (no hysteresis)`);

const src = evaluateJourneyProgress.toString();
console.log('engine reads a timestamp:', /Date|now\(|timestamp/i.test(src));
console.log('app passes a fix timestamp:', /currentPos\s*[:,]/.test(src) ? 'currentPos only' : 'unknown');
