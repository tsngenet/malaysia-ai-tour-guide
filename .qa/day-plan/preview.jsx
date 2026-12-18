import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {DayPlanEditor} from '../../src/components/DayPlanEditor.jsx';
import {StopWeather} from '../../src/components/StopWeather.jsx';
import {initialPlan,orderedStops,revisePlan} from '../../src/lib/dayPlan.js';
import {ATTRACTIONS} from '../../src/data/attractions.js';
import './preview.css';

const stops=['concubine-lane','kek-lok-tong','perak-tong'].map(id=>{
  const place=ATTRACTIONS[id];
  return {id,title:place.name.en,coordinates:place.coordinates,destination:place.destination};
});
function Preview(){
  const [plan,setPlan]=useState(()=>initialPlan([35,45,30]));
  const [lang,setLang]=useState('en');
  const list=orderedStops(stops,plan),current=list[plan.index];
  const ms=lang==='ms';
  return <main>
    <header><b>MAIG</b><span>Staging · Sample trip</span></header>
    <h1>Ipoh day plan</h1>
    <p>Try moving a stop earlier or shortening a visit. Share changes to update the passenger view on this page. No messages go to real passengers.</p>
    <div className="columns">
      <article><div className="label">Driver</div>
        <DayPlanEditor key={plan.revision} stops={stops} plan={plan} onSend={draft=>setPlan(revisePlan(plan,draft))}/>
        <button className="reset" type="button" onClick={()=>setPlan({...initialPlan([35,45,30]),revision:plan.revision+1})}>Reset sample trip</button>
      </article>
      <article aria-live="polite"><div className="label">Passenger preview
        <select aria-label="Passenger language" value={lang} onChange={e=>setLang(e.target.value)}><option value="en">English</option><option value="ms">Malay</option></select></div>
        <p>{ms?'Hentian':'Stop'} {plan.index+1} / {list.length}</p>
        <h2>{current.title}</h2>
        <StopWeather point={current.coordinates} minutes={current.durationMinutes} lang={lang}/>
        <ol>{list.map((s,i)=><li key={s.id} aria-current={i===plan.index?'step':undefined}>{s.title} · {s.durationMinutes} min</li>)}</ol>
      </article>
    </div>
  </main>;
}
createRoot(document.getElementById('root')).render(<Preview/>);
