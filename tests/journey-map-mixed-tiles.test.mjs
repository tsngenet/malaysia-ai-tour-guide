import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Exercise the exact events registered by JourneyMap's tile layer.
const source = readFileSync(new URL('../src/components/JourneyMap.jsx', import.meta.url), 'utf8');
const start = source.indexOf('    const tiles = L.tileLayer(');
const end = source.indexOf("    map.on('zoomend'", start);
assert.ok(start >= 0 && end > start, 'production tile setup found');
const attach = new Function('L', 'OSM_TILE_URL', 'OSM_ATTRIBUTION', 'setTileError', 'map', source.slice(start, end));
const failedA = {}, failedB = {}, healthy = {};

function harness() {
  let notice = false;
  const handlers = new Map();
  const layer = {
    on(events, callback) {
      for (const event of events.split(' ')) handlers.set(event, callback);
      return this;
    },
    addTo() { return this; }
  };
  attach({ tileLayer: () => layer }, 'example.invalid', '', v => { notice = v; }, {});
  return {
    fire(type, tile) { handlers.get(type)?.({ tile }); },
    notice: () => notice,
  };
}

for (const events of [
  [['tileerror', failedA], ['tileload', healthy]],
  [['tileload', healthy], ['tileerror', failedA]],
]) {
  const layer = harness();
  for (const event of events) layer.fire(...event);
  assert.equal(layer.notice(), true, 'notice survives either order of mixed results');
  layer.fire('tileerror', failedB);
  layer.fire('tileunload', failedA);
  assert.equal(layer.notice(), true, 'unloading one failure does not hide another');
  layer.fire('tileload', failedB);
  assert.equal(layer.notice(), false, 'notice clears when remaining failed tile recovers');
  layer.fire('tileerror', failedA);
  layer.fire('tileabort', failedA);
  assert.equal(layer.notice(), false, 'aborted obsolete tile does not leave a warning behind');
}

console.log('PASS JourneyMap mixed tile order, independent failures, unload, recovery and abort');
