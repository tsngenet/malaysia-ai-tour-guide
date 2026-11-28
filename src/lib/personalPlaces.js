import {distanceMetres} from './distance.js';
import {validFix} from './driverRecorder.js';
export const DEFAULT_LISTS=[['favorites','Favorites'],['attractions','Attractions'],['food','Food & restaurants'],['parking','Parking / pickup'],['toilets','Toilets'],['hotels','Hotels'],['work','Work'],['personal','Personal']].map(([id,name])=>({id,name}));
export const uidId=()=>globalThis.crypto?.randomUUID?.()||'id-'+Date.now()+'-'+Math.random().toString(36).slice(2);
export const newCollector=uid=>({version:1,uid,revision:0,lists:DEFAULT_LISTS.map(x=>({...x})),places:[],journeys:[],activeJourney:null});
const stamp=t=>new Date(t).toISOString();
const clean=(s,n)=>String(s||'').trim().slice(0,n);
export function coordinate(p){return p&&Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&Math.abs(p.lat)<=90&&Math.abs(p.lng)<=180&&(p.lat!==0||p.lng!==0)?{lat:p.lat,lng:p.lng}:null;}
export function nearbyPlaces(state,point,radius=100){
 const c=coordinate(point);if(!c)return [];
 return state.places.map(p=>({place:p,distance:distanceMetres(c.lat,c.lng,p.location.lat,p.location.lng)})).filter(x=>x.distance<=radius).sort((a,b)=>a.distance-b.distance);
}
export function addList(state,name){
 name=clean(name,60);if(!name)throw Error('Enter a list name.');
 if(state.lists.some(l=>l.name.toLowerCase()===name.toLowerCase()))throw Error('List already exists.');
 return {...state,lists:[...state.lists,{id:uidId(),name}]};
}
export function savePlace(state,input,now=Date.now()){
 const loc=coordinate(input.location);if(!loc)throw Error('A valid location is required.');
 if(!state.lists.some(l=>l.id===input.listId))throw Error('Choose a valid list.');
 const name=clean(input.name,120)||'Place '+(state.places.length+1);
 const existing=state.places.find(p=>p.id===input.id);
 if(input.id&&!existing)throw Error('Place not found.');
 const photos=input.photos||existing?.photos||[];
 if(photos.length>5)throw Error('Maximum five photos per place.');
 const place={id:existing?.id||uidId(),name,zh:clean(input.zh,120),listId:input.listId,location:loc,
 locationSource:input.locationSource||'map_pin',accuracy:Number.isFinite(input.accuracy)?input.accuracy:null,
 address:clean(input.address,240),note:clean(input.note,2000),phone:clean(input.phone,60),photos,
 createdAt:existing?.createdAt||stamp(now),updatedAt:stamp(now)};
 return {...state,places:existing?state.places.map(p=>p.id===place.id?place:p):[place,...state.places]};
}
export function startJourney(s,now=Date.now()){
 if(s.activeJourney)throw Error('A journey is already running.');
 return {...s,activeJourney:{id:uidId(),startedAt:stamp(now),samples:[],visits:[],events:[],openVisit:null}};
}
const change=(s,fn)=>{if(!s.activeJourney)throw Error('Start a journey first.');return {...s,activeJourney:fn(s.activeJourney)};};
export function trackEvent(s,kind,now=Date.now()){return s.activeJourney?change(s,j=>({...j,events:[...j.events,{kind,at:stamp(now)}]})):s;}
export function addSample(s,fix,now=Date.now()){
 const p=validFix(fix,now);const j=s.activeJourney;if(!p||!j||p.timestamp<Date.parse(j.startedAt)||j.samples.length>=5000)return s;
 const last=j.samples.at(-1);if(last&&(p.timestamp-last.timestamp<10000))return s;
 return change(s,j=>({...j,samples:[...j.samples,p]}));
}
// A possible dwell is evidence, not an automatically confirmed visit. Never bridge GPS gaps.
export function possibleStop(j,now=Date.now()){
 if(!j||j.openVisit||j.samples.length<3)return null;
 const last=j.samples.at(-1);if(!validFix(last,now)||last.accuracy>50)return null;let first=last,count=1;
 const floor=Math.max(Date.parse(j.startedAt),Date.parse(j.visits.at(-1)?.departedAt||j.startedAt),Date.parse(j.events.filter(e=>['hidden','paused','resumed'].includes(e.kind)).at(-1)?.at||j.startedAt));
 for(let i=j.samples.length-2;i>=0;i--){const p=j.samples[i];if(p.timestamp<floor||first.timestamp-p.timestamp>90000||distanceMetres(last.lat,last.lng,p.lat,p.lng)>70||p.accuracy>50||last.accuracy>50)break;first=p;count++;}
 if(count<3||last.timestamp-first.timestamp<180000)return null;
 return {location:coordinate(last),firstSeen:first.timestamp,lastSeen:last.timestamp,minutes:Math.floor((last.timestamp-first.timestamp)/60000)};
}
export function beginVisit(s,{name,placeId,location,observedFrom},now=Date.now()){
 return change(s,j=>{
 if(j.openVisit)throw Error('Finish the current stop first.');
 const place=s.places.find(p=>p.id===placeId),c=coordinate(location)||place?.location;
 if(!c)throw Error('Get a location or select a saved place.');
 if(place&&distanceMetres(c.lat,c.lng,place.location.lat,place.location.lng)>200)throw Error('This location is far from the selected saved place. Check the stop before confirming.');
 const possible=possibleStop(j,now);
 const observed=possible&&observedFrom===possible.firstSeen&&distanceMetres(c.lat,c.lng,possible.location.lat,possible.location.lng)<100;
 const at=observed?observedFrom:now;
 return {...j,openVisit:{id:uidId(),placeId:place?.id||null,name:clean(name,120)||place?.name||'Unnamed stop',zh:place?.zh||'',location:c,arrivedAt:stamp(at),basis:observed?'gps_dwell_confirmed':'manual'}};
 });
}
export function endVisit(s,now=Date.now()){
 return change(s,j=>{
 const v=j.openVisit;if(!v)throw Error('No open visit.');
 const elapsed=now-Date.parse(v.arrivedAt);if(elapsed<0)throw Error('Device clock moved backwards.');
 return {...j,openVisit:null,visits:[...j.visits,{...v,departedAt:stamp(now),minutes:Math.round(elapsed/60000)}]};
 });
}
export function finishJourney(s,now=Date.now()){
 if(!s.activeJourney)throw Error('No active journey.');
 if(s.activeJourney.openVisit)throw Error('Finish the current stop first.');
 return {...s,journeys:[{...s.activeJourney,endedAt:stamp(now)},...s.journeys],activeJourney:null};
}
export function visitStats(s,id){
 const visits=[...s.journeys,...(s.activeJourney?[s.activeJourney]:[])].flatMap(j=>j.visits).filter(v=>v.placeId===id);
 return {count:visits.length,average:visits.length?Math.round(visits.reduce((n,v)=>n+v.minutes,0)/visits.length):null};
}
export function journeySegments(j){
 const gaps=j.events.filter(e=>['hidden','paused','resumed'].includes(e.kind)).map(e=>Date.parse(e.at)).sort((a,b)=>a-b);let g=0,groups=[],group=[];
 for(const p of j.samples){const last=group.at(-1);while(g<gaps.length&&last&&gaps[g]<=last.timestamp)g++;if(last&&(p.timestamp-last.timestamp>90000||(g<gaps.length&&gaps[g]<=p.timestamp))){groups.push(group);group=[];}group.push(p);}if(group.length)groups.push(group);return groups;
}
export function journeyDistance(j){let metres=0;for(const group of journeySegments(j))for(let i=1;i<group.length;i++){const a=group[i-1],b=group[i],d=distanceMetres(a.lat,a.lng,b.lat,b.lng);if(d>Math.max(10,a.accuracy,b.accuracy))metres+=d;}return Math.round(metres)/1000;}
export function draftFromJourney(j,withCoordinates=false){
 if(!j.endedAt||!j.visits.length)throw Error('Finish a journey with at least one confirmed stop.');
 const start=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(j.visits[0].arrivedAt));
 const dayNumber=t=>Math.floor((Date.parse(t)+8*3600000)/86400000),firstDay=dayNumber(j.visits[0].arrivedAt);
 return {title:{en:'Recorded tour '+new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur'}).format(new Date(j.startedAt)),zh:''},startTime:start,destination:'Malaysia',stops:j.visits.map((v,i)=>({stopId:uidId(),day:Math.max(1,dayNumber(v.arrivedAt)-firstDay+1),isCustom:true,title:{en:v.name,zh:v.zh||''},durationMinutes:Math.max(5,v.minutes),...(withCoordinates&&coordinate(v.location)?{coordinates:coordinate(v.location)}:{} )}))};
}
export function placesCsv(s){
 const esc=v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
 return [['name','name_zh','list','lat','lng','address','note','phone','created_at'],...s.places.map(p=>[p.name,p.zh,s.lists.find(l=>l.id===p.listId)?.name,p.location.lat,p.location.lng,p.address,p.note,p.phone,p.createdAt])].map(r=>r.map(esc).join(',')).join('\r\n');
}
export function journeyGpx(j){
 const groups=journeySegments(j);
 return '<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Malaysia AI Tour Guide" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Private journey</name>'+groups.map(g=>'<trkseg>'+g.map(p=>'<trkpt lat="'+p.lat+'" lon="'+p.lng+'"><time>'+stamp(p.timestamp)+'</time></trkpt>').join('')+'</trkseg>').join('')+'</trk></gpx>';
}
