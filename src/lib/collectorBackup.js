import {coordinate,uidId} from './personalPlaces.js';
export const BACKUP_MAX_BYTES=48*1024*1024;
const MAX_JSON_BYTES=70*1024*1024;
const types=['image/jpeg','image/png','image/webp'];
const clean=(s,n)=>typeof s==='string'?s.slice(0,n):'';
const validId=s=>typeof s==='string'&&s.length>0&&s.length<=150&&/^[a-zA-Z0-9_-]+$/.test(s);
const iso=s=>typeof s==='string'&&s.length<=35&&Number.isFinite(Date.parse(s))?new Date(s).toISOString():null;
const check=(b,m)=>{if(!b)throw Error('Invalid backup: '+m);};
function unique(rows){return new Set(rows.map(x=>x.id)).size===rows.length;}
function encodeBytes(bytes){let out='';for(let i=0;i<bytes.length;i+=16384)out+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(out);}
export async function makeCollectorBackup(state,readPhoto){
 const ids=new Map();
 for(const p of state.places)for(const photo of p.photos)ids.set(photo.id,photo);
 let total=0;const photos=[];
 for(const meta of ids.values()){
 const p=await readPhoto(state.uid,meta.id);if(!p?.blob)throw Error('Missing photo '+meta.name+'. Export metadata separately if needed.');
 total+=p.blob.size;if(total>BACKUP_MAX_BYTES)throw Error('Photo backup exceeds 48 MB. Export metadata and individual originals instead.');
 photos.push({id:meta.id,name:meta.name,mime:meta.mime,size:p.blob.size,data:encodeBytes(new Uint8Array(await p.blob.arrayBuffer()))});
 }
 return {format:'mytguide-collector-backup-v1',createdAt:new Date().toISOString(),state,photos};
}
function normalizePhoto(p){
 check(validId(p?.id)&&types.includes(p.mime)&&Number.isInteger(p.size)&&p.size>=0&&p.size<=12*1024*1024,'photo metadata');
 return {id:p.id,name:clean(p.name,150)||'photo',mime:p.mime,size:p.size,exif:coordinate(p.exif)};
}
function normalizeVisit(v,open=false){
 const loc=coordinate(v?.location),arrivedAt=iso(v?.arrivedAt),departedAt=iso(v?.departedAt);
 check(validId(v?.id)&&loc&&arrivedAt,'visit');
 if(!open)check(departedAt&&Date.parse(departedAt)>=Date.parse(arrivedAt),'visit times');
 const basis=v.basis==='gps_dwell_confirmed'?'gps_dwell_confirmed':'manual';
 return {id:v.id,placeId:validId(v.placeId)?v.placeId:null,name:clean(v.name,120)||'Unnamed stop',zh:clean(v.zh,120),location:loc,arrivedAt,basis,...(open?{}:{departedAt,minutes:Math.round((Date.parse(departedAt)-Date.parse(arrivedAt))/60000)})};
}
function normalizeJourney(j,active=false){
 const startedAt=iso(j?.startedAt),endedAt=iso(j?.endedAt);
 check(validId(j?.id)&&startedAt&&(active||endedAt&&Date.parse(endedAt)>=Date.parse(startedAt)),'journey');
 check(Array.isArray(j.samples)&&j.samples.length<=5000&&Array.isArray(j.visits)&&j.visits.length<=2000&&Array.isArray(j.events)&&j.events.length<=10000,'journey size');
 let last=-Infinity;const samples=j.samples.map(p=>{const c=coordinate(p);check(c&&Number.isFinite(p.accuracy)&&p.accuracy>=0&&p.accuracy<=150&&Number.isFinite(p.timestamp)&&p.timestamp>last&&p.timestamp>=Date.parse(startedAt)&&p.timestamp<=Date.now()+300000,'GPS sample');last=p.timestamp;return {...c,accuracy:p.accuracy,timestamp:p.timestamp};});
 const visits=j.visits.map(v=>normalizeVisit(v));check(unique(visits),'duplicate visit IDs');
 const events=j.events.map(e=>{const at=iso(e?.at);check(at&&['hidden','paused','resumed'].includes(e.kind),'tracking event');return {kind:e.kind,at};});
 return {id:j.id,startedAt,...(active?{}:{endedAt}),samples,visits,events,openVisit:active&&j.openVisit?normalizeVisit(j.openVisit,true):null};
}
export async function parseCollectorBackup(file,uid){
 check(file&&file.size<=MAX_JSON_BYTES,'file exceeds 70 MB');let envelope;
 try{envelope=JSON.parse(await file.text());}catch{throw Error('Not a valid JSON backup.');}
 check(envelope?.format==='mytguide-collector-backup-v1','format');
 const s=envelope.state;check(s?.version===1&&s.uid===uid,'backup belongs to a different driver account');
 check(Array.isArray(s.lists)&&s.lists.length<=500&&Array.isArray(s.places)&&s.places.length<=10000&&Array.isArray(s.journeys)&&s.journeys.length<=2000&&Array.isArray(envelope.photos),'record counts');
 const lists=s.lists.map(l=>{check(validId(l?.id)&&clean(l.name,60).trim(),'list');return {id:l.id,name:clean(l.name,60).trim()};});check(unique(lists),'duplicate list IDs');
 const photoRefs=new Map();
 const places=s.places.map(p=>{const loc=coordinate(p?.location),createdAt=iso(p?.createdAt),updatedAt=iso(p?.updatedAt);check(validId(p?.id)&&loc&&createdAt&&updatedAt&&lists.some(l=>l.id===p.listId)&&Array.isArray(p.photos)&&p.photos.length<=5,'place');
 const photos=p.photos.map(normalizePhoto);for(const ph of photos){check(!photoRefs.has(ph.id),'duplicate photo reference');photoRefs.set(ph.id,ph);}
 return {id:p.id,name:clean(p.name,120)||'Unnamed place',zh:clean(p.zh,120),listId:p.listId,location:loc,locationSource:['device_fix','photo_exif','map_pin','manual_coordinates'].includes(p.locationSource)?p.locationSource:'manual_coordinates',accuracy:Number.isFinite(p.accuracy)&&p.accuracy>=0?p.accuracy:null,address:clean(p.address,240),note:clean(p.note,2000),phone:clean(p.phone,60),photos,createdAt,updatedAt};
 });check(unique(places),'duplicate place IDs');
 const journeys=s.journeys.map(j=>normalizeJourney(j));check(unique(journeys),'duplicate journey IDs');
 const activeJourney=s.activeJourney?normalizeJourney(s.activeJourney,true):null;
 check(!activeJourney||!journeys.some(j=>j.id===activeJourney.id),'journey active and completed');
 check(envelope.photos.length===photoRefs.size,'missing or extra photo entries');
 let total=0;const photos=[],seen=new Set();
 for(const p of envelope.photos){const meta=photoRefs.get(p?.id);check(meta&&!seen.has(p.id)&&p.mime===meta.mime&&p.size===meta.size&&typeof p.data==='string'&&p.data.length<=Math.ceil(p.size/3)*4,'photo data');seen.add(p.id);total+=p.size;check(total<=BACKUP_MAX_BYTES,'photo budget');
 let raw;try{raw=atob(p.data);}catch{throw Error('Invalid backup photo encoding.');}check(raw.length===p.size,'photo length');
 const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
 check(meta.mime==='image/jpeg'?bytes[0]===255&&bytes[1]===216:meta.mime==='image/png'?bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71:bytes[0]===82&&bytes[1]===73&&bytes[2]===70&&bytes[3]===70&&bytes[8]===87&&bytes[9]===69&&bytes[10]===66&&bytes[11]===80,'photo format');
 photos.push({...meta,blob:new Blob([bytes],{type:meta.mime})});
 }
 return {uid,lists,places,journeys,activeJourney,photos};
}
export function mergeCollectorBackup(current,backup){
 check(current.uid===backup.uid,'owner mismatch');
 const lists=current.lists.map(l=>({...l})),listMap=new Map(),places=[...current.places],journeys=[...current.journeys],photos=[],photoMap=new Map(backup.photos.map(p=>[p.id,p]));
 const report={places:0,journeys:0,lists:0,skippedPlaces:0,skippedJourneys:0,activeRestored:false,activeSkipped:false};
 for(const l of backup.lists){let match=lists.find(x=>x.name.toLowerCase()===l.name.toLowerCase());if(!match){match={...l,id:lists.some(x=>x.id===l.id)?uidId():l.id};lists.push(match);report.lists++;}listMap.set(l.id,match.id);}
 for(const p of backup.places){
 if(places.some(x=>x.id===p.id)){report.skippedPlaces++;continue;}
 const entries=p.photos.map(meta=>{const ph=photoMap.get(meta.id);check(ph,'missing photo payload');const id=uidId();photos.push({...ph,id});return {...meta,id};});
 places.push({...p,listId:listMap.get(p.listId),photos:entries});report.places++;
 }
 for(const j of backup.journeys){if(journeys.some(x=>x.id===j.id)||current.activeJourney?.id===j.id){report.skippedJourneys++;continue;}journeys.push(j);report.journeys++;}
 let activeJourney=current.activeJourney;
 if(backup.activeJourney){if(activeJourney||journeys.some(x=>x.id===backup.activeJourney.id))report.activeSkipped=true;else{activeJourney=backup.activeJourney;report.activeRestored=true;}}
 return {next:{...current,lists,places,journeys:journeys.sort((a,b)=>b.startedAt.localeCompare(a.startedAt)),activeJourney},photos,report};
}
