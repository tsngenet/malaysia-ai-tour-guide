import {calculateSchedule} from './scheduleEngine.js';
import {ATTRACTIONS} from '../data/attractions.js';

const text=(value,max=300)=>typeof value==='string'?value.trim().slice(0,max):'';
export function buildPosterModel(tour,{confirmed=false}={}) {
  const stops=Array.isArray(tour?.stops)?tour.stops:[];
  const frozen=confirmed&&tour.publicationStatus==='published'&&stops.every(s=>typeof s.arrivalTime==='string'&&typeof s.departureTime==='string');
  const schedule=frozen?{scheduledStops:stops,startTime:tour.scheduleSummary?.startTime||tour.startTime,endTime:tour.scheduleSummary?.endTime||stops.at(-1)?.departureTime}:calculateSchedule(tour||{});
  let passengerLink='';
  if(frozen&&tour.code&&tour.passengerLink){
    try{const u=new URL(tour.passengerLink);if(['https:','http:'].includes(u.protocol)&&u.searchParams.get('tour')===tour.code)passengerLink=u.href;}catch{}
  }
  return {
    title:{en:text(tour?.title?.en,160)||'Malaysia Tour',zh:text(tour?.title?.zh,100)},
    startTime:schedule.startTime,endTime:schedule.endTime,
    tentative:schedule.scheduledStops.some(s=>s.isTimingTentative||s.isTravelUnknown),
    confirmed:!!passengerLink,passengerLink,code:passengerLink?tour.code:'',
    rows:schedule.scheduledStops.map((s,i)=>{
      const a=ATTRACTIONS[s.attractionId];
      return {key:String(i),day:s.day||1,arrival:s.arrivalTime,departure:s.departureTime,
        name:text(s.title?.en||a?.name?.en,180)||'Stop '+(i+1),zh:text(s.title?.zh||a?.name?.zh,120),
        tentative:!!s.isTimingTentative,duration:s.visitDurationMinutes||s.durationMinutes||0,
        intro:text(a?.shortIntro?.en,140),introZh:text(a?.shortIntro?.zh,100)};
    })
  };
}
