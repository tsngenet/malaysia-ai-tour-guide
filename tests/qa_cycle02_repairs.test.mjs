import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

// Import pure geodesic helpers directly from MapControls.jsx (strip JSX import/component or evaluate math)
const mapControlsSrc = fs.readFileSync(path.join(root, 'src', 'components', 'common', 'MapControls.jsx'), 'utf8');

function buildDistanceHelpers() {
  const mathOnly = mapControlsSrc
    .replace(/import React from 'react';\r?\n/, '')
    .replace(/export function MapControls[\s\S]*$/, '')
    .replace(/export function /g, 'function ');
  return new Function(`${mathOnly}; return { haversineMeters, computePolylineDistanceMeters, formatGeodesicDistance };`)();
}

test('Geodesic ruler distance matches known Malaysian geographic fixtures', () => {
  const { haversineMeters, computePolylineDistanceMeters, formatGeodesicDistance } = buildDistanceHelpers();
  const klcc = { lat: 3.1578, lng: 101.7118 };
  const batuCaves = { lat: 3.2379, lng: 101.6840 };
  const ipoh = { lat: 4.5975, lng: 101.0758 };

  const dKlccBatu = haversineMeters(klcc, batuCaves);
  assert.ok(dKlccBatu > 9000 && dKlccBatu < 9800, `KLCC -> Batu Caves should be ~9.4 km, got ${dKlccBatu}`);

  const totalMeters = computePolylineDistanceMeters([klcc, batuCaves, ipoh]);
  assert.ok(totalMeters > 170000 && totalMeters < 185000, `Multi-point total should be ~175 km, got ${totalMeters}`);
  assert.match(formatGeodesicDistance(totalMeters), /^\d+\.\d{2} km$/);
  assert.equal(formatGeodesicDistance(450), '450 m');
});

test('Public PoiMapView and Driver PersonalMap share georeferenced Leaflet MapControls and isolate ruler clicks', () => {
  const personalMap = fs.readFileSync(path.join(root, 'src', 'components', 'PersonalMap.jsx'), 'utf8');
  const poiMap = fs.readFileSync(path.join(root, 'src', 'components', 'PoiMapView.jsx'), 'utf8');

  for (const [name, src] of [['PersonalMap.jsx', personalMap], ['PoiMapView.jsx', poiMap]]) {
    assert.ok(src.includes("import L from 'leaflet'"), `${name} must use georeferenced Leaflet`);
    assert.ok(src.includes("from './common/MapControls.jsx'"), `${name} must use shared MapControls`);
    assert.ok(src.includes('L.control.scale({'), `${name} must render metric Leaflet scale bar`);
    assert.match(src, /metric:\s*true,\s*imperial:\s*false/, `${name} scale bar must be metric-only`);
  }

  // Verify ruler mode suppresses POI/state selection and POI creation
  assert.ok(personalMap.includes('if(handlers.current.measuring){setPoints(old=>[...old,e.latlng]);return;}handlers.current.onPick?.'));
  assert.ok(poiMap.includes('if (handlersRef.current.measuring) {'));
  assert.ok(!poiMap.includes('onCreatePoi'), 'Public PoiMapView must never create POIs');
});

test('QA-01 through QA-12 regression guards', () => {
  const appCss = fs.readFileSync(path.join(root, 'src', 'styles', 'app.css'), 'utf8');
  const poiCss = fs.readFileSync(path.join(root, 'src', 'styles', 'poi.css'), 'utf8');
  const mainJsx = fs.readFileSync(path.join(root, 'src', 'main.jsx'), 'utf8');
  const liveView = fs.readFileSync(path.join(root, 'src', 'components', 'LiveTourView.jsx'), 'utf8');
  const completeView = fs.readFileSync(path.join(root, 'src', 'components', 'JourneyCompleteView.jsx'), 'utf8');
  const poiMap = fs.readFileSync(path.join(root, 'src', 'components', 'PoiMapView.jsx'), 'utf8');

  // QA-01 & QA-10
  assert.ok(appCss.includes('@media (max-width: 640px)') && appCss.includes('.operator-header'));
  assert.ok(appCss.includes('.destinations-scroll-row') && appCss.includes('.categories-filter-row'));
  // QA-02 & QA-12
  assert.ok(appCss.includes('.app-shell:has(.poi-screen)') && appCss.includes('max-width: 1200px'));
  assert.ok(poiCss.includes('clamp(380px, 60dvh, 640px)'));
  assert.ok(poiCss.includes('left: 56px') && poiCss.includes('max-width: calc(100% - 145px)'));
  // QA-04
  assert.ok(appCss.includes('.welcome-hero-card .text-highlight') && appCss.includes('#FFD54F'));
  // QA-05
  assert.ok(appCss.includes('.btn-secondary') && appCss.includes('.btn-subtle') && appCss.includes('.filter-tab'));
  // QA-06
  assert.ok(poiMap.includes("title: '马来西亚半岛景点地图'") && poiMap.includes('{copy.title}'));
  // QA-07
  assert.ok(mainJsx.includes('setShowAsk(false);') && mainJsx.includes('setShowItinerary(false);'));
  // QA-08
  assert.ok(liveView.includes("else if (tabId === 'more') {\r\n      onOpenShare();") || liveView.includes("else if (tabId === 'more') {\n      onOpenShare();"));
  assert.ok(liveView.includes('currentStop.narration.length > 140'));
  // QA-09
  assert.ok(completeView.includes("exploredStops.length === 1 ? 'stop' : 'stops'"));
  assert.ok(mainJsx.includes('setVisitedStopIds(prev => new Set([...prev, journeyState.currentStop.stopId]))'));
  // QA-11
  assert.ok(appCss.includes('.review-metadata') && appCss.includes('gap: 8px 14px'));
});
