import test from 'node:test';
import assert from 'node:assert/strict';
import {getRouteTemplateById} from '../src/data/routeTemplates.js';
import {calculateSchedule,getScheduleWarnings,createPublishedSnapshot} from '../src/lib/scheduleEngine.js';
import {serializeTourStops,serializePublishedTourStops} from '../src/lib/tourSerialization.js';
import {routeLinks,navigationLink} from '../src/lib/mapsLinks.js';
const tpl=getRouteTemplateById('tpl-ipoh-driver-pilot');
const schedule=(stops=tpl.stops,startTime=tpl.defaultStartTime)=>calculateSchedule({stops,startTime});
test('Ipoh pilot reproduces nine screenshot stops and 90-minute local drive sum',()=>{
  assert.equal(tpl.stops.length,9); assert.equal(new Set(tpl.stops.map(s=>s.stopId)).size,9);
  assert.equal(schedule().totalTravelMinutes,90);
  assert.equal(schedule().totalVisitMinutes,255);
  assert.equal(schedule().endTime,'16:15');
  assert.ok(!schedule().scheduledStops.some(s=>s.isTimingTentative));
  assert.match(tpl.title.zh,/\u6021\u4fdd/);
});
test('closing time warning responds to later departure',()=>{
  assert.ok(!getScheduleWarnings({schedule:schedule()}).warnings.some(w=>w.type==='closing_time'));
  assert.ok(getScheduleWarnings({schedule:schedule(tpl.stops,'11:00')}).warnings.some(w=>w.type==='closing_time'));
});
test('changed predecessor invalidates imported travel estimate and warns',()=>{
  const stops=[tpl.stops[0],tpl.stops[2],tpl.stops[1],...tpl.stops.slice(3)];
  const result=schedule(stops);
  assert.equal(result.scheduledStops[1].isTravelUnknown,true);
  assert.equal(result.scheduledStops[1].isTimingTentative,true);
  assert.ok(getScheduleWarnings({schedule:result}).warnings.some(w=>w.type==='unknown_travel'));
});
test('draft metadata round-trips but never enters public stop payload',()=>{
  const draft=serializeTourStops(tpl.stops);
  assert.equal(draft[1].manualTravelFromStopId,'ipoh-pilot-1');
  assert.equal(draft[8].closingTime,'16:30');
  const pub=serializePublishedTourStops([{...tpl.stops[0],notes:'private'},...draft.slice(1)]);
  assert.equal(pub[1].manualTravelMinutes,26);
  assert.ok(pub.every(s=>!('notes' in s)&&!('closingTime' in s)&&!('manualTravelFromStopId' in s)));
  const moved=serializePublishedTourStops([draft[2],draft[1]]);
  assert.ok(!('manualTravelMinutes' in moved[1]));
});
test('route links preserve stop order across mobile waypoint limit',()=>{
  const links=routeLinks(tpl.stops,'Ipoh');
  assert.deepEqual(links.map(r=>[r.fromIndex,r.toIndex]),[[0,4],[4,8]]);
  for (const link of links) {
    const u=new URL(link.url); assert.equal(u.hostname,'www.google.com');
    assert.ok((u.searchParams.get('waypoints')||'').split('|').length<=3);
  }
  assert.match(new URL(navigationLink(tpl.stops[1],'Ipoh')).searchParams.get('destination'),/Tasik Cermin 1/);
});
test('route links skip unknown points and do not cross day boundaries',()=>{
  const stops=[tpl.stops[0],{stopId:'unknown'},tpl.stops[1],{...tpl.stops[2],day:2},{...tpl.stops[3],day:2}];
  const links=routeLinks(stops,'Ipoh');
  assert.deepEqual(links.map(r=>[r.fromIndex,r.toIndex]),[[3,4]]);
});

import { getTourById, listDriverDrafts, saveTourToStore, publicTourView } from '../src/data/tours.js';
test('private drafts are only selectable for their owner, never via public tour code',()=>{
  const oldWindow=globalThis.window, oldStorage=globalThis.localStorage;
  const backing=new Map();
  globalThis.window={};
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>backing.get(k)||null,setItem:(k,v)=>backing.set(k,v)}});
  try {
    const legacy={tourId:'old-draft',driverUid:'driver-a',code:'OLD123',publicationStatus:'draft',stops:[]};
    localStorage.setItem('mytguide_tours_store_v1',JSON.stringify({'old-draft':legacy}));
    const own={tourId:'new-draft',driverUid:'driver-a',code:'NEW123',publicationStatus:'draft',stops:tpl.stops};
    assert.equal(saveTourToStore(own),true);
    assert.equal(getTourById('old-draft'),null);
    assert.equal(getTourById('OLD123'),null);
    assert.equal(getTourById('NEW123'),null);
    assert.equal(listDriverDrafts('driver-a').length,2);
    assert.equal(listDriverDrafts('driver-b').length,0);
    const pub={...own,tourId:'published-a',code:'PUB123',publicationStatus:'published',notes:'private',stops:[{...tpl.stops[0],notes:'private'}]};
    assert.equal(saveTourToStore(pub),true);
    const publicTour=getTourById('PUB123');
    assert.ok(publicTour);
    assert.ok(!('driverUid' in publicTour)&&!('notes' in publicTour)&&!('notes' in publicTour.stops[0]));
    assert.equal(publicTourView(own),null);
  } finally {
    if(oldWindow===undefined) delete globalThis.window; else globalThis.window=oldWindow;
    if(oldStorage===undefined) delete globalThis.localStorage; else Object.defineProperty(globalThis,'localStorage',{configurable:true,value:oldStorage});
  }
});

import {readFileSync} from 'node:fs';
import {entriesFromCsv,planImport} from '../src/poi/importer.js';
test('Ipoh candidates import as seven review-only entries without invented GPS',()=>{
 const entries=entriesFromCsv(readFileSync('data/poi/ipoh_driver_pilot.csv','utf8'));
 assert.equal(entries.length,7);
 assert.ok(entries.every(e=>e.errors.length===0&&e.poi.status==='needs_review'&&e.poi.location.lat==null&&e.poi.location.lng==null));
 assert.equal(new Set(entries.map(e=>e.candidateId)).size,7);
 const plan=planImport(entries,[],{namespace:'ipoh-driver-pilot-2026-11'});
 assert.ok(plan);
});

test('public serialization strips nested draft and unsupported rule fields',()=>{
 const raw={stopId:'test',durationMinutes:20,title:{en:'Name',zh:'中文',ja:'legacy',secret:'private'},coordinates:{lat:4.6,lng:101.1,private:'x'},heroVisual:{type:'photo',imageUrl:'https://example.test/photo.jpg',focalPoint:'center'},customNarration:{en:'draft note'},poiRef:{poiId:'abc',poiVersion:1,label:'Name',sourceStatus:'needs_review',name:{en:'Name',private:'secret'},summary:{en:'unreviewed'},state:'Perak',city:'Ipoh',snapshotAt:'date',coordinates:{lat:4.6,lng:101.1},durationBasis:'draft'}};
 const [pub]=serializePublishedTourStops([raw]);
 assert.deepEqual(pub.title,{en:'Name',zh:'中文'});
 assert.deepEqual(pub.poiRef,{poiId:'abc',poiVersion:1,label:'Name',sourceStatus:'needs_review',name:{en:'Name'},summary:{}});
 assert.ok(!pub.coordinates&&!pub.heroVisual&&!pub.customNarration);
 assert.equal(raw.poiRef.summary.en,'unreviewed');
 const [approved]=serializePublishedTourStops([{...raw,poiRef:{...raw.poiRef,sourceStatus:'approved'}}]);
 assert.deepEqual(approved.coordinates,{lat:4.6,lng:101.1});
 assert.deepEqual(approved.heroVisual,{type:'photo',imageUrl:'https://example.test/photo.jpg'});
 assert.deepEqual(approved.poiRef.summary,{en:'unreviewed'});
});

test('duplicate random draws do not repeat recent short codes', async (t) => {
  const { generateTourCode } = await import('../src/lib/scheduleEngine.js');
  t.mock.method(globalThis.crypto, 'getRandomValues', (buffer) => buffer.fill(17));
  const codes = Array.from({length: 100}, () => generateTourCode(new Date(2026, 11, 18)));
  assert.equal(new Set(codes).size, 100);
  assert.ok(codes.every(code => /^MYTG-20261218-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/.test(code)));
});
