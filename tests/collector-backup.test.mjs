import test from 'node:test';
import assert from 'node:assert/strict';
import {newCollector,savePlace,startJourney,beginVisit,endVisit,finishJourney} from '../src/lib/personalPlaces.js';
import {makeCollectorBackup,parseCollectorBackup,mergeCollectorBackup} from '../src/lib/collectorBackup.js';
const p={lat:4.6,lng:101.1},blob=new Blob([new Uint8Array([137,80,78,71,13,10,26,10])],{type:'image/png'}),photo={id:'ph1',name:'test.png',mime:'image/png',size:blob.size};
test('full backup restores records and photos atomically with new photo IDs; repeat merge skips records',async()=>{
 let s=savePlace(newCollector('a'),{name:'Private cafe',listId:'food',location:p,photos:[photo]});
 s=startJourney(s);s=beginVisit(s,{placeId:s.places[0].id});s=endVisit(s);s=finishJourney(s);
 const pack=await makeCollectorBackup(s,async()=>({blob}));
 const parsed=await parseCollectorBackup(new Blob([JSON.stringify(pack)]),'a');
 const m=mergeCollectorBackup(newCollector('a'),parsed);
 assert.equal(m.report.places,1);assert.equal(m.report.journeys,1);assert.equal(m.photos.length,1);
 assert.notEqual(m.photos[0].id,'ph1');assert.equal(m.next.places[0].photos[0].id,m.photos[0].id);
 assert.equal(m.next.journeys[0].visits[0].placeId,m.next.places[0].id);
 const again=mergeCollectorBackup(m.next,parsed);assert.equal(again.report.skippedPlaces,1);assert.equal(again.report.skippedJourneys,1);assert.equal(again.photos.length,0);
 await assert.rejects(()=>parseCollectorBackup(new Blob([JSON.stringify(pack)]),'b'),/different driver/);
 pack.photos[0].data='aGVsbG8=';await assert.rejects(()=>parseCollectorBackup(new Blob([JSON.stringify(pack)]),'a'),/photo length/);
});
test('backup merge never replaces a conflicting active journey',async()=>{
 const a=startJourney(newCollector('a')),b=startJourney(newCollector('a'));
 const pack=await makeCollectorBackup(a,async()=>null);
 const parsed=await parseCollectorBackup(new Blob([JSON.stringify(pack)]),'a');
 const m=mergeCollectorBackup(b,parsed);
 assert.equal(m.next.activeJourney.id,b.activeJourney.id);assert.equal(m.report.activeSkipped,true);
});
