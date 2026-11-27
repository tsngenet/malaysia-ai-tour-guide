import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPosterModel} from '../src/lib/posterModel.js';
import {createPublishedSnapshot} from '../src/lib/scheduleEngine.js';
import {getRouteTemplateById} from '../src/data/routeTemplates.js';
const template=getRouteTemplateById('tpl-ipoh-driver-pilot');
const tour={...template,startTime:template.defaultStartTime,code:'MYTG-TEST1234',driverUid:'private-uid',stops:template.stops.map(s=>({...s,notes:'private note',privatePhoto:'private file'}))};
test('draft poster has nine ordered bilingual rows and no passenger link',()=>{
  const m=buildPosterModel(tour);
  assert.equal(m.rows.length,9);assert.equal(m.startTime,'10:30');assert.equal(m.endTime,'16:15');
  assert.equal(m.rows[1].name,'Tasik Cermin 1, Ipoh');assert.match(m.rows[1].zh,/镜湖/);
  assert.equal(m.confirmed,false);assert.equal(m.passengerLink,'');assert.ok(!JSON.stringify(m).includes('private'));
});
test('only explicitly confirmed immutable published snapshot yields QR link',()=>{
  const snap=createPublishedSnapshot(tour,{passengerOrigin:'https://example.test'});
  assert.equal(buildPosterModel(snap).passengerLink,'');
  const m=buildPosterModel(snap,{confirmed:true});
  assert.equal(m.confirmed,true);assert.equal(m.passengerLink,'https://example.test/?tour=MYTG-TEST1234');
  assert.equal(m.rows[0].arrival,snap.stops[0].arrivalTime);
  assert.equal(buildPosterModel({...snap,passengerLink:'https://example.test/?tour=OTHER'},{confirmed:true}).confirmed,false);
});
test('changed leg is flagged tentative on draft poster',()=>{
  const stops=[tour.stops[0],tour.stops[2],tour.stops[1],...tour.stops.slice(3)];
  const m=buildPosterModel({...tour,stops});
  assert.equal(m.tentative,true);assert.ok(m.rows.some(r=>r.tentative));
});
