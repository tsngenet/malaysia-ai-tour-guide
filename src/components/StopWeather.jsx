import React,{useEffect,useState} from 'react';
import { describeWeather, forecastArea, malaysiaDay } from '../lib/stopWeather.js';
import '../styles/dayPlan.css';

export function StopWeather({point,destination,lang='en',minutes}) {
  const area = forecastArea(point,destination);
  const [info,setInfo] = useState(null);
  const [clock,setClock] = useState(Date.now);
  const [offline,setOffline] = useState(!navigator.onLine);
  const ms = lang === 'ms';
  const day = malaysiaDay(clock);
  useEffect(()=>{
    if (!area) return;
    let running = true, controller;
    async function refresh() {
      setClock(Date.now());
      setOffline(!navigator.onLine);
      controller?.abort();
      if (!navigator.onLine || document.hidden) return;
      const request = controller = new AbortController();
      const timer = setTimeout(()=>request.abort(),10000);
      try {
        const res = await fetch('/api/weather?area='+encodeURIComponent(area),{signal:request.signal,credentials:'same-origin',redirect:'error',referrerPolicy:'no-referrer'});
        const data = res.ok ? await res.json() : null;
        if (running && request===controller) setInfo(data?.area===area && data.day===malaysiaDay(Date.now()) && data.periods?.length===3 ? data : {area,unavailable:true});
      } catch {
        if (running && request===controller) setInfo({area,unavailable:true});
      } finally { clearTimeout(timer); }
    }
    refresh();
    const timer = setInterval(refresh,15*60000);
    const events = ['online','offline'];
    document.addEventListener('visibilitychange',refresh);
    events.forEach(e=>window.addEventListener(e,refresh));
    return ()=>{ running=false; document.removeEventListener('visibilitychange',refresh); clearInterval(timer); controller?.abort(); events.forEach(e=>window.removeEventListener(e,refresh)); };
  },[area]);
  const ready = !offline && info?.area===area && info.day===day && !!info.periods;
  return <aside className="day-weather" aria-label={ms?'Ramalan cuaca':'Weather forecast'}>
    {Number.isFinite(minutes) && <strong>{ms?'Tempoh lawatan':'Planned stay'} · {minutes} min</strong>}
    {ready ? <>
      <div>{ms?'Ramalan hari ini':'Today’s forecast'} · {info.name} {info.range && ' · '+info.range.join('–')+' °C'}</div>
      <div className="day-periods">{(ms?['Pagi','Petang','Malam']:['Morning','Afternoon','Night']).map((p,i)=>
        <div key={p}><b>{p}</b>{describeWeather(info.periods[i],lang)}</div>)}</div>
      <small><a href="https://developer.data.gov.my/realtime-api/weather" rel="noreferrer" target="_blank">MET Malaysia · data.gov.my</a> · {ms?'Untuk rujukan sahaja':'For reference only'}</small>
    </> : <div>{offline || !area || info?.area===area ? (ms?'Ramalan tidak tersedia':'Forecast unavailable') : (ms?'Memuatkan ramalan…':'Loading forecast…')}{area?' · '+area:''}</div>}
  </aside>;
}
