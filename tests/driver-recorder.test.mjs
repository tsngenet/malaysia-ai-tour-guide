import test from 'node:test';
import assert from 'node:assert/strict';
import {getRouteTemplateById} from '../src/data/routeTemplates.js';
import {createRecorderSession,recordArrival,recordDeparture,skipRecorderStop,appendGpsSample,isNearCurrentStop,validFix,recorderRemaining,createPhotoMetadata,updateVisitNote,attachPhoto} from '../src/lib/driverRecorder.js';
import {readPhotoGps} from '../src/lib/photoExif.js';
const t=Date.parse('2026-11-28T02:30:00Z');
const tpl=getRouteTemplateById('tpl-ipoh-driver-pilot');
const newSession=()=>createRecorderSession('synthetic-a',{...tpl,startTime:tpl.defaultStartTime},t);
const fix={lat:4.4754,lng:101.0878,accuracy:8,timestamp:t};
test('recorder freezes nine-stop route and records actual dwell independently',()=>{
 let s=newSession();
 assert.equal(s.stops.length,9);assert.equal(s.cursor,0);
 const start=recordArrival(s,fix,t);
 assert.equal(s.visits[0].status,'pending');
 assert.equal(start.visits[0].arrivalLocation.lat,fix.lat);
 assert.throws(()=>recordArrival(start,fix,t),/already/);
 s=recordDeparture(start,null,t+42*60000);
 assert.equal(s.cursor,1);assert.equal(s.visits[0].actualMinutes,42);
 assert.equal(s.visits[0].departureLocation,null);
 assert.throws(()=>recordDeparture(s,null,t),/arrival/);
});
test('skip is not a visit, final action closes session',()=>{
 let s=newSession();
 for(let i=0;i<9;i++)s=skipRecorderStop(s,t+i*60000);
 assert.ok(s.endedAt);assert.equal(s.cursor,9);assert.ok(s.visits.every(v=>v.status==='skipped'&&v.actualMinutes===null));
 assert.throws(()=>skipRecorderStop(s,t),/completed/);
});
test('GPS validates accuracy and freshness; samples are bounded and deduplicated',()=>{
 assert.ok(validFix(fix,t));
 assert.equal(validFix({...fix,accuracy:500},t),null);
 assert.equal(validFix(fix,t+100000),null);
 assert.equal(validFix({...fix,lat:0,lng:0},t),null);
 let s=newSession();assert.equal(isNearCurrentStop(s,fix,t),true);
 s=appendGpsSample(s,fix,t);
 assert.equal(appendGpsSample(s,{...fix,timestamp:t+2000},t+2000),s);
 s=appendGpsSample(s,{...fix,timestamp:t+31000},t+31000);
 assert.equal(s.samples.length,2);
});
test('photo metadata prefers EXIF, uses fresh GPS fallback and never fabricates coordinates',()=>{
 const file={name:'image.jpg',size:123,type:'image/jpeg'};
 assert.equal(createPhotoMetadata(file,{lat:4.6,lng:101.1},fix,t).location.source,'photo_exif');
 assert.equal(createPhotoMetadata(file,null,fix,t).location.source,'device_fix');
 assert.equal(createPhotoMetadata(file,null,fix,t+100000).location,null);
 let s=attachPhoto(updateVisitNote(newSession(),'private parking note'),createPhotoMetadata(file,null,null,t));
 assert.equal(s.visits[0].photos.length,1);assert.equal(s.visits[0].notes,'private parking note');
});
test('remaining time reflects actual arrival but remains a planned estimate',()=>{
 let s=newSession();
 assert.equal(recorderRemaining(s,t).minutes,345);
 s=recordArrival(s,null,t);
 assert.equal(recorderRemaining(s,t+15*60000).minutes,330);
});
test('missing or malformed JPEG EXIF never creates a GPS point',async()=>{
 assert.equal(await readPhotoGps(new File([new Uint8Array([255,216,255,217])],'empty.jpg',{type:'image/jpeg'})),null);
 assert.equal(await readPhotoGps(new File(['not JPEG'],'bad.jpg',{type:'image/jpeg'})),null);
 assert.equal(await readPhotoGps(new File(['anything'],'x.png',{type:'image/png'})),null);
});
test('JPEG little-endian EXIF GPS rationals decode correctly',async()=>{
 // Minimal synthetic APP1 TIFF with IFD0 GPS pointer and four GPS fields.
 const bytes=new Uint8Array(2+2+2+6+128+2);
 const d=new DataView(bytes.buffer);d.setUint16(0,0xffd8);d.setUint16(2,0xffe1);d.setUint16(4,136);
 bytes.set([69,120,105,102,0,0],6);
 const p=12;d.setUint16(p,0x4949);d.setUint16(p+2,42,true);d.setUint32(p+4,8,true);
 d.setUint16(p+8,1,true);d.setUint16(p+10,0x8825,true);d.setUint16(p+12,4,true);d.setUint32(p+14,1,true);d.setUint32(p+18,26,true);
 d.setUint16(p+26,4,true);
 function entry(i,tag,type,count,value){let x=p+28+i*12;d.setUint16(x,tag,true);d.setUint16(x+2,type,true);d.setUint32(x+4,count,true);d.setUint32(x+8,value,true)}
 entry(0,1,2,2,78);entry(1,2,5,3,80);entry(2,3,2,2,69);entry(3,4,5,3,104);
 for(const [at,values] of [[80,[4,30,0]],[104,[101,6,0]]])values.forEach((v,i)=>{d.setUint32(p+at+i*8,v,true);d.setUint32(p+at+i*8+4,1,true)});
 d.setUint16(bytes.length-2,0xffd9);
 const gps=await readPhotoGps(new File([bytes],'gps.jpg',{type:'image/jpeg'}));
 assert.deepEqual(gps,{lat:4.5,lng:101.1});
});
