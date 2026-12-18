import React, {useState} from 'react';
import {visitMinutes} from '../lib/dayPlan.js';
import '../styles/dayPlan.css';

// Parent keys this editor by session and revision. A newer server revision
// supersedes unsent changes instead of applying them to a different route.
export function DayPlanEditor({stops, plan, onSend, busy=false}) {
  const [draft,setDraft] = useState(plan);
  const changed = draft !== plan && (plan.order.some((v,i)=>v!==draft.order[i]) ||
    plan.minutes.some((v,i)=>v!==draft.minutes[i]));
  function move(i, offset) {
    const order = [...draft.order];
    order.splice(i+offset,0,order.splice(i,1)[0]);
    setDraft({...draft,order});
  }
  function adjust(id,amount) {
    const minutes = [...draft.minutes];
    minutes[id] = visitMinutes(minutes[id]+amount);
    setDraft({...draft,minutes});
  }
  return <section className="day-editor">
    <h3>Today’s stops</h3>
    <p>Adjust while parked. Passengers see changes when you share them.</p>
    <ol>{draft.order.map((id,i)=>{
      const title = stops[id].title;
      const done = i < plan.index;
      return <li key={id}>
        <strong>{i+1}. {title}</strong>
        {done ? <span>Visited · {draft.minutes[id]} min</span> :
          <div className="day-tools">
            <button type="button" aria-label={'Move '+title+' earlier'} disabled={busy||i===plan.index} onClick={()=>move(i,-1)}>↑</button>
            <button type="button" aria-label={'Move '+title+' later'} disabled={busy||i===draft.order.length-1} onClick={()=>move(i,1)}>↓</button>
            <button type="button" aria-label={'Shorten '+title+' by five minutes'} disabled={busy||draft.minutes[id]<=5} onClick={()=>adjust(id,-5)}>−5</button>
            <output>{draft.minutes[id]} min</output>
            <button type="button" aria-label={'Extend '+title+' by five minutes'} disabled={busy||draft.minutes[id]>=360} onClick={()=>adjust(id,5)}>+5</button>
          </div>}
      </li>;
    })}</ol>
    <div className="day-actions">
      <button type="button" disabled={!changed||busy} onClick={()=>onSend(draft)}>Share changes</button>
      {changed ? <button type="button" disabled={busy} onClick={()=>setDraft(plan)}>Undo edits</button> :
        <button type="button" disabled={busy||plan.index+1>=stops.length} onClick={()=>onSend({...plan,index:plan.index+1})}>Next stop</button>}
    </div>
  </section>;
}
