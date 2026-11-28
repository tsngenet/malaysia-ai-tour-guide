import test from 'node:test';
import assert from 'node:assert/strict';
import {newCollector,coordinate,savePlace,nearbyPlaces,addList,startJourney,addSample,possibleStop,trackEvent,beginVisit,endVisit,finishJourney,visitStats,draftFromJourney,placesCsv,journeyGpx,journeyDistance} from '../src/lib/personalPlaces.js';
const t=Date.parse('2026-11-28T02:00:00Z');
const p={lat:4.6,lng:101.1,accuracy:8,timestamp:t};
const newState=()=>newCollector('synthetic');
test('place records preserve ID and reject invalid coordinates, lists and >5 photos',()=>{
 let s=savePlace(newState(),{name:'Test',location:p,listId:'food',note:'Private'},t);
 const old=s.places[0];assert.equal(nearbyPlaces(s,{lat:4.6001,lng:101.1}).length,1);
 s=savePlace(s,{...old,name:'Edited'},t+1000);assert.equal(s.places.length,1);assert.equal(s.places[0].id,old.id);
 assert.equal(coordinate({lat:0,lng:0}),null);
 assert.throws(()=>savePlace(s,{location:{lat:90.1,lng:100},listId:'food'}),/valid location/);
 assert.throws(()=>savePlace(s,{location:p,listId:'wrong'}),/valid list/);
 assert.throws(()=>savePlace(s,{location:p,listId:'food',photos:Array(6).fill({})}),/five/);
});
test('custom lists reject duplicate name case-insensitively',()=>{
 const s=addList(newState(),'Best Food');assert.equal(s.lists.at(-1).name,'Best Food');
 assert.throws(()=>addList(s,'best food'),/exists/);
});
test('independent tracking ignores stale and too frequent GPS, confirms dwell and calculates visit duration',()=>{
 let s=startJourney(newState(),t);
 s=addSample(s,p,t);
 assert.equal(addSample(s,{...p,timestamp:t+5000},t+5000),s);
 assert.equal(addSample(s,p,t+120000),s);
 for(let i=1;i<=6;i++)s=addSample(s,{...p,timestamp:t+i*30000},t+i*30000);
 const c=possibleStop(s.activeJourney,s.activeJourney.samples.at(-1).timestamp);assert.equal(c.minutes,3);
 s=beginVisit(s,{name:'Test stop',location:p,observedFrom:c.firstSeen},t+180000);assert.equal(s.activeJourney.openVisit.basis,'gps_dwell_confirmed');
 assert.throws(()=>finishJourney(s,t+180000),/current stop/);
 s=endVisit(s,t+600000);assert.equal(s.activeJourney.visits[0].minutes,10);
 s=finishJourney(s,t+600000);assert.equal(s.activeJourney,null);assert.equal(s.journeys.length,1);
});
test('dwell does not cross tracking gaps or pause events',()=>{
 let s=startJourney(newState(),t);
 for(let i=0;i<=6;i++)s=addSample(s,{...p,timestamp:t+i*30000},t+i*30000);
 assert.ok(possibleStop(s.activeJourney,s.activeJourney.samples.at(-1).timestamp));s=trackEvent(s,'paused',t+181000);s=addSample(s,{...p,timestamp:t+300000},t+300000);
 assert.equal(possibleStop(s.activeJourney,s.activeJourney.samples.at(-1).timestamp),null);
 assert.equal(journeyDistance(s.activeJourney),0);
 assert.equal((journeyGpx(s.activeJourney).match(/<trkseg>/g)||[]).length,2);
});
test('repeat visits share one saved place and generate private-safe draft',()=>{
 let s=savePlace(newState(),{name:'Test',zh:'测试',location:p,listId:'food',note:'SECRET',phone:'PRIVATE'},t);
 const id=s.places[0].id;
 for(let i=0;i<2;i++){const start=t+i*3600000;s=startJourney(s,start);s=beginVisit(s,{placeId:id},start);s=endVisit(s,start+(20+i*10)*60000);s=finishJourney(s,start+40*60000);}
 assert.deepEqual(visitStats(s,id),{count:2,average:25});assert.equal(s.places.length,1);
 const d=draftFromJourney(s.journeys[0]);assert.equal(d.stops[0].durationMinutes,30);assert.equal(d.stops[0].title.zh,'测试');assert.ok(!d.stops[0].coordinates&&!JSON.stringify(d).includes('SECRET')&&!JSON.stringify(d).includes('PRIVATE'));
 assert.deepEqual(draftFromJourney(s.journeys[0],true).stops[0].coordinates,{lat:4.6,lng:101.1});
});
test('CSV quotes formulas and GPX retains samples without private notes',()=>{
 const s=savePlace(newState(),{name:'=1+1',listId:'food',location:p},t);assert.match(placesCsv(s),/"'=1\+1"/);
 let x=startJourney(s,t);x=addSample(x,p,t);assert.match(journeyGpx(x.activeJourney),/<trkpt lat="4.6" lon="101.1">/);
});

test('stale dwell is never presented and an incorrect saved-place association is rejected',()=>{
 let s=savePlace(newState(),{name:'Test',location:p,listId:'food'},t);s=startJourney(s,t);
 for(let i=0;i<=6;i++)s=addSample(s,{...p,timestamp:t+i*30000},t+i*30000);
 assert.equal(possibleStop(s.activeJourney,t+300000),null);
 assert.throws(()=>beginVisit(s,{placeId:s.places[0].id,location:{lat:4.7,lng:101.1}},t+180000),/far from/);
});
