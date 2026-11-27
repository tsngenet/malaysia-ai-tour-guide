import { calculateSchedule } from './scheduleEngine.js';
import { resolveStopDetails } from './journeyEngine.js';
import { distanceMetres } from './distance.js';

const iso = t => new Date(t).toISOString();
const id = () => globalThis.crypto?.randomUUID?.() || `rec-${Date.now()}-${Math.random().toString(36).slice(2)}`;
export function createRecorderSession(uid, tour, now = Date.now()) {
  if(!uid || !tour?.stops?.length) throw new Error('A signed-in driver and at least one stop are required.');
  const schedule=calculateSchedule(tour);
  return {
    version:1, id:id(), uid, revision:0, tourId:tour.tourId || null,
    title:tour.title?.en || 'Tour', destination:tour.destination || 'Malaysia',
    startedAt:iso(now), endedAt:null, cursor:0,
    stops:schedule.scheduledStops.map((s,index)=>{
      const en=resolveStopDetails(s,'en'),zh=resolveStopDetails(s,'zh');
      return {index,stopId:s.stopId||String(index),title:{en:en.name,zh:zh.name},
        coordinates:en.coordinates||null,triggerRadiusMeters:en.triggerRadiusMeters||150,
        plannedArrival:s.arrivalTime,plannedDeparture:s.departureTime,
        visitMinutes:s.visitDurationMinutes,travelMinutes:s.travelMinutesFromPrev,
        travelUnknown:!!s.isTravelUnknown,closingTime:s.closingTime||null,
        day:s.day||1,sourceStop:{...s,notes:undefined}};
    }),
    visits:schedule.scheduledStops.map((_,index)=>({index,status:'pending',arrivedAt:null,departedAt:null,
      actualMinutes:null,arrivalLocation:null,departureLocation:null,notes:'',photos:[]})),
    samples:[],trackingEvents:[]
  };
}
export function validFix(fix, now=Date.now(), maxAge=90000) {
  if(!fix || !Number.isFinite(fix.lat)||!Number.isFinite(fix.lng)||
    Math.abs(fix.lat)>90||Math.abs(fix.lng)>180||(fix.lat===0&&fix.lng===0)||
    !Number.isFinite(fix.accuracy)||fix.accuracy<0||fix.accuracy>150||
    !Number.isFinite(fix.timestamp)||fix.timestamp>now+5000||now-fix.timestamp>maxAge) return null;
  return {lat:fix.lat,lng:fix.lng,accuracy:fix.accuracy,timestamp:fix.timestamp};
}
function replaceVisit(s,visit,extra={}) {
  return {...s,...extra,visits:s.visits.map((v,i)=>i===s.cursor?visit:v)};
}
function active(s) {
  if(s.endedAt||s.cursor>=s.visits.length) throw new Error('This tour is completed.');
  return s.visits[s.cursor];
}
export function recordArrival(s,fix,now=Date.now()) {
  const v=active(s);
  if(v.status!=='pending') throw new Error('Arrival is already recorded.');
  return replaceVisit(s,{...v,status:'arrived',arrivedAt:iso(now),arrivalLocation:validFix(fix,now)});
}
export function recordDeparture(s,fix,now=Date.now()) {
  const v=active(s);
  if(v.status!=='arrived') throw new Error('Record arrival first.');
  const elapsed=now-Date.parse(v.arrivedAt);
  if(elapsed<0) throw new Error('Device time changed. Check the clock before recording departure.');
  const next=s.cursor+1;
  return replaceVisit(s,{...v,status:'visited',departedAt:iso(now),actualMinutes:Math.round(elapsed/60000),
    departureLocation:validFix(fix,now)}, {cursor:next,endedAt:next===s.stops.length?iso(now):null});
}
export function skipRecorderStop(s,now=Date.now()) {
  const v=active(s);
  if(v.status!=='pending') throw new Error('An arrived stop must be departed rather than skipped.');
  const next=s.cursor+1;
  return replaceVisit(s,{...v,status:'skipped',skippedAt:iso(now)}, {cursor:next,endedAt:next===s.stops.length?iso(now):null});
}
export function updateVisitNote(s,note) {
  const v=active(s); return replaceVisit(s,{...v,notes:String(note||'').slice(0,2000)});
}
export function attachPhoto(s,photo) {
  const v=active(s);
  if(v.photos.length>=10) throw new Error('Maximum ten photos per stop in this local pilot.');
  return replaceVisit(s,{...v,photos:[...v.photos,photo]});
}
export function appendTrackingEvent(s,kind,now=Date.now()) {
  if(s.endedAt) return s;
  return {...s,trackingEvents:[...s.trackingEvents,{kind,at:iso(now)}]};
}
export function appendGpsSample(s,fix,now=Date.now()) {
  const sample=validFix(fix,now);
  if(!sample||s.endedAt||s.samples.length>=5000) return s;
  const previous=s.samples.at(-1);
  if(previous) {
    if(sample.timestamp<=previous.timestamp) return s;
    const distance=distanceMetres(previous.lat,previous.lng,sample.lat,sample.lng);
    if(sample.timestamp-previous.timestamp<30000 && distance<150) return s;
    // Never write more than one fix every five seconds.
    if(sample.timestamp-previous.timestamp<5000) return s;
  }
  return {...s,samples:[...s.samples,sample]};
}
export function isNearCurrentStop(s,fix,now=Date.now()) {
  const p=validFix(fix,now), stop=s.stops[s.cursor];
  const c=stop?.coordinates;
  if(!p||!Number.isFinite(c?.lat)||!Number.isFinite(c?.lng)||(c.lat===0&&c.lng===0))return false;
  const radius=Math.min(300,stop.triggerRadiusMeters||150);
  return distanceMetres(p.lat,p.lng,c.lat,c.lng)+p.accuracy<=radius;
}
export function recorderRemaining(s,now=Date.now()) {
  const visits=s.visits.slice(s.cursor);
  let minutes=0, unknown=false;
  for(let i=s.cursor;i<s.stops.length;i++) {
    const st=s.stops[i],v=s.visits[i];
    if(v.status==='arrived') minutes+=Math.max(0,st.visitMinutes-Math.floor((now-Date.parse(v.arrivedAt))/60000));
    else {minutes+=st.travelMinutes+st.visitMinutes;unknown ||= st.travelUnknown || (i===s.cursor&&s.visits[i-1]?.status==='skipped');}
    if(st.day!==s.stops[s.cursor]?.day) unknown=true;
  }
  return {remaining:visits.length,minutes,unknown,estimatedFinish:iso(now+minutes*60000)};
}
export function createPhotoMetadata(file,exif,fix,now=Date.now()) {
  const current=validFix(fix,now);
  return {id:id(),name:String(file.name||'photo').slice(0,200),mime:file.type,size:file.size,
    recordedAt:iso(now),location:exif?{...exif,source:'photo_exif'}:current?{...current,source:'device_fix'}:null};
}
