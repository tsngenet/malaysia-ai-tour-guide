import {calculateSchedule} from './scheduleEngine.js';
import {resolveStopDetails} from './journeyEngine.js';

const formatClock=ms=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(ms));
const localDate=ms=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms));
const closingMinutes=value=>/^([01]\d|2[0-3]):[0-5]\d$/.test(value||'')?Number(value.slice(0,2))*60+Number(value.slice(3)):null;
function clockMinutes(ms){const t=formatClock(ms);return Number(t.slice(0,2))*60+Number(t.slice(3));}
export function recordedTourContext(session,now=Date.now()){
  if(!session)return null;
  const first=session.stops[session.cursor],rows=[];let time=now,uncertain=false;
  for(let i=session.cursor;i<session.stops.length;i++){
    const s=session.stops[i],v=session.visits[i];const alreadyArrived=v.status==='arrived';
    if(s.day!==first?.day){rows.push({name:s.title.en,zh:s.title.zh,day:s.day,arrival:null,departure:null,uncertain:true,closingTime:s.closingTime||null,closingRisk:null});uncertain=true;continue;}
    if(!alreadyArrived){
      if(s.travelUnknown||i===session.cursor&&session.visits[i-1]?.status==='skipped')uncertain=true;
      time+=s.travelMinutes*60000;
    }
    const arrival=alreadyArrived?Date.parse(v.arrivedAt):time;
    const stay=alreadyArrived?Math.max(0,s.visitMinutes-(now-arrival)/60000):s.visitMinutes;
    time+=stay*60000;
    const c=closingMinutes(s.closingTime);
    const closingRisk=c!==null&&(localDate(time)!==localDate(now)||clockMinutes(time)>c);
    rows.push({name:s.title.en,zh:s.title.zh,day:s.day,arrival:formatClock(arrival),departure:formatClock(time),uncertain,closingTime:s.closingTime||null,closingRisk:c===null?null:closingRisk});
  }
  return {kind:'recorded',rows,arrived:session.visits[session.cursor]?.status==='arrived',uncertain,finish:rows.at(-1)?.departure||null,completed:!!session.endedAt};
}
export function plannedTourContext(tour,currentStop,language='en'){
  if(!tour?.stops?.length)return null;
  const currentIndex=Math.max(0,tour.stops.findIndex(s=>s.stopId===currentStop?.stopId));
  const schedule=tour.stops.every(s=>s.arrivalTime&&s.departureTime)?tour.stops:calculateSchedule(tour).scheduledStops;
  const rows=schedule.slice(currentIndex).map(s=>({name:resolveStopDetails(s,language)?.name||'Stop',day:s.day||1,arrival:s.arrivalTime,departure:s.departureTime,uncertain:!!(s.isTimingTentative||s.isTravelUnknown),closingTime:null,closingRisk:null}));
  return {kind:'planned',rows,arrived:false,uncertain:rows.some(r=>r.uncertain),finish:rows.at(-1)?.departure||null,completed:false};
}
export function answerItineraryQuestion(question,context,language='en'){
  if(!context)return null;
  const q=String(question||'').trim().toLowerCase().replace(/[?？.!。！]+$/,'');
  const zh=language==='zh'||/[\u4e00-\u9fff]/.test(q),rows=context.rows;
  const name=r=>zh?(r.zh||r.name):r.name;
  const planned=context.kind==='planned';
  const caveat=zh?(planned?'（原定行程，非实时交通）':'（根据记录及计划车程估算，非实时交通）'):(planned?' Based on the published plan, not live traffic.':' Based on your recorded progress and planned durations, not live traffic.');
  const tentative=context.uncertain?(zh?' 部分车程未知，时间仅供参考。':' Some travel legs are unknown or changed; times are tentative. '):'';
  if(/^(what (is|are) (our |the |my )?next (stop|destination)|where (do we go|are we going) next|next stop|next destination|下一站(是哪里|去哪)?|接下来去哪)$/.test(q)){
    const next=planned||context.arrived?rows[1]:rows[0];
    return next?(zh?'下一站：':'Next stop: ')+name(next)+(next.arrival?' · '+next.arrival:'')+caveat+tentative:(zh?'没有剩余下一站。':'There is no further stop on this itinerary.');
  }
  if(/^(remaining (stops|itinerary)|what (stops|places) (are )?(left|remaining)|what('?s| is) (left|remaining)|剩余行程|还有哪些景点)$/.test(q)){
    const rest=planned||context.arrived?rows.slice(1):rows;
    return (rest.length?rest.map((r,i)=>(i+1)+'. '+name(r)+(r.arrival?' · '+r.arrival:' · Day '+r.day)).join('\n'):(zh?'没有剩余景点。':'No remaining stops.'))+caveat+tentative;
  }
  if(/^(estimated finish|finish time|when (will|do) we finish|what time (will|do) we finish|几点结束|预计结束时间)$/.test(q)){
    if(context.completed)return zh?'本次行程已结束。':'This tour is complete.';
    return context.finish?(zh?'预计结束：':'Estimated finish: ')+context.finish+caveat+tentative:(zh?'无法可靠估算结束时间。':'A reliable finish time cannot be estimated.')+tentative;
  }
  if(/^(closing (time|times|risks|risk)|any closing time risks|can we finish before closing|关门时间|会不会来不及|关门风险)$/.test(q)){
    const checked=rows.filter(r=>r.closingTime),risks=checked.filter(r=>r.closingRisk===true);
    if(!checked.length)return zh?'当前行程没有已输入的关门时间。请向景点确认。':'No closing times are entered in this view. Verify hours with each venue.';
    if(risks.length)return risks.map(r=>name(r)+': '+(r.departure||'unknown')+' / '+r.closingTime).join('\n')+(zh?'\n预计离开可能晚于关门时间。请确认营业时间，并考虑缩短停留或调整路线。':'\nEstimated departure may exceed the entered closing time. Reconfirm hours and consider a shorter visit or a different order.')+caveat+tentative;
    return (zh?'已输入关门时间的景点目前没有发现明确冲突。':'No definite conflict found among stops with entered closing times.')+(zh?' 未输入及跨日时间仍需确认。':' Unentered hours and later days still need checking.')+caveat+tentative;
  }
  return null;
}
