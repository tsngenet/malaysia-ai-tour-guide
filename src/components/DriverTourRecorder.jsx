import React, {useEffect,useRef,useState} from 'react';
import {createRecorderSession,recordArrival,recordDeparture,skipRecorderStop,updateVisitNote,
  attachPhoto,appendGpsSample,appendTrackingEvent,validFix,isNearCurrentStop,recorderRemaining,createPhotoMetadata} from '../lib/driverRecorder.js';
import {listRecorderSessions,commitRecorderSession,readRecorderPhoto} from '../lib/recorderDb.js';
import {readPhotoGps} from '../lib/photoExif.js';
import {navigationLink} from '../lib/mapsLinks.js';
import {recordedTourContext,answerItineraryQuestion} from '../lib/itineraryAssistant.js';

const clock = value => value ? new Intl.DateTimeFormat('en-MY',{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value)) : '—';
const date = value => new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(value));
function download(blob,name) {
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
export function DriverTourRecorder({uid,tour,onClose}) {
  const [session,setSession]=useState(null),[history,setHistory]=useState([]);
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [tracking,setTracking]=useState(false),[fix,setFix]=useState(null),[gpsStatus,setGpsStatus]=useState('GPS is off');
  const [note,setNote]=useState(''),[now,setNow]=useState(Date.now());
  const [guideQuestion,setGuideQuestion]=useState(''),[guideReply,setGuideReply]=useState('');
  const current=useRef(null), queue=useRef(Promise.resolve()), alive=useRef(true), activeBusy=useRef(false);
  const choose=s=>{current.current=s;setSession(s);setNote(s?.visits[s.cursor]?.notes||'');};
  useEffect(()=>{
    alive.current=true;
    listRecorderSessions(uid).then(rows=>{
      if(!alive.current)return;
      setHistory(rows);choose(rows.find(s=>!s.endedAt)||null);setLoading(false);
    }).catch(e=>{if(alive.current){setError(e.message);setLoading(false)}});
    return ()=>{alive.current=false};
  },[uid]);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),15000);return()=>clearInterval(timer)},[]);
  useEffect(()=>{setNote(session?.visits[session.cursor]?.notes||'')},[session?.id,session?.cursor]);
  function apply(transform,photo=null) {
    const expectedId=current.current?.id;
    const work=queue.current.catch(()=>{}).then(async()=>{
      const old=current.current;
      if(!old||old.id!==expectedId)throw Error('Selected tour changed. Retry.');
      const next=transform(old);
      if(next===old)return old;
      const saved=await commitRecorderSession(uid,next,old.revision,photo);
      current.current=saved;
      if(alive.current){setSession(saved);setHistory(prev=>[saved,...prev.filter(x=>x.id!==saved.id)]);}
      return saved;
    });
    queue.current=work;
    return work;
  }
  async function run(fn) {
    if(activeBusy.current)return;
    activeBusy.current=true;setBusy(true);setError('');
    try{await fn()}catch(e){if(alive.current)setError(e.message||'Recording failed.')}
    finally{activeBusy.current=false;if(alive.current)setBusy(false)}
  }
  function backgroundSave(fn) {apply(fn).catch(e=>{if(alive.current){setError(e.message);setTracking(false);}})}
  useEffect(()=>{
    if(!tracking||!session?.id||session.endedAt)return;
    if(!navigator.geolocation){setGpsStatus('GPS unavailable');setTracking(false);return;}
    let watcher=null,disposed=false;
    function stopWatch(){if(watcher!==null){navigator.geolocation.clearWatch(watcher);watcher=null;}}
    function updateVisibility(){
      stopWatch();setFix(null);
      if(document.visibilityState!=='visible'){
        setGpsStatus('Paused: page hidden');backgroundSave(s=>appendTrackingEvent(s,'page_hidden'));return;
      }
      setGpsStatus('Waiting for accurate GPS');backgroundSave(s=>appendTrackingEvent(s,'foreground_tracking_started'));
      watcher=navigator.geolocation.watchPosition(p=>{
        if(disposed||document.visibilityState!=='visible')return;
        const raw={lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy,timestamp:p.timestamp};
        const good=validFix(raw);
        if(!good){setGpsStatus('Low accuracy or stale GPS; not saved');return;}
        setFix(good);setNow(Date.now());setGpsStatus('Foreground GPS active');
        backgroundSave(s=>appendGpsSample(s,good));
      },e=>{
        if(disposed)return;setFix(null);setGpsStatus(e.code===1?'Permission denied; manual recording still works':'GPS unavailable; manual recording still works');
        if(e.code===1)setTracking(false);
      },{enableHighAccuracy:true,maximumAge:15000,timeout:15000});
    }
    updateVisibility();
    document.addEventListener('visibilitychange',updateVisibility);
    return()=>{disposed=true;stopWatch();document.removeEventListener('visibilitychange',updateVisibility)};
  },[tracking,session?.id,session?.endedAt]);
  const start=()=>run(async()=>{
    const rows=await listRecorderSessions(uid);
    const ongoing=rows.find(s=>!s.endedAt);
    if(ongoing){choose(ongoing);setHistory(rows);return;}
    const saved=await commitRecorderSession(uid,createRecorderSession(uid,tour),null);
    choose(saved);setHistory([saved,...rows]);
  });
  const toggleTracking=()=>run(async()=>{
    if(tracking){setTracking(false);setFix(null);setGpsStatus('GPS is off');await apply(s=>appendTrackingEvent(s,'tracking_stopped'));}
    else{setTracking(true);}
  });
  const close=()=>run(async()=>{
    if(tracking){setTracking(false);await apply(s=>appendTrackingEvent(s,'recorder_closed'));}
    onClose();
  });
  const capture=async e=>{
    const file=e.target.files?.[0];e.target.value='';
    if(!file)return;
    await run(async()=>{
      if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12*1024*1024)throw Error('Choose a JPEG, PNG or WebP photo under 12 MB.');
      const index=current.current?.cursor;
      const exif=await readPhotoGps(file);
      const meta=createPhotoMetadata(file,exif,fix);
      await apply(s=>{if(s.cursor!==index)throw Error('Stop changed; select photo again.');return attachPhoto(s,meta);},{...meta,blob:file,stopIndex:index});
    });
  };
  const getPhoto=meta=>run(async()=>{
    const photo=await readRecorderPhoto(uid,meta.id);
    if(!photo)throw Error('Photo unavailable on this device.');
    download(photo.blob,meta.name);
  });
  const remaining=session?recorderRemaining(session,now):null;
  const guideContext=recordedTourContext(session,now);
  function askRoute(q){setGuideQuestion(q);setGuideReply(answerItineraryQuestion(q,guideContext)||'This offline route helper supports next stop, remaining itinerary, finish time and closing risks. Live traffic and venue facts are not available here.');}
  useEffect(()=>{setGuideReply('')},[session?.id,session?.cursor,session?.visits[session?.cursor]?.status]);
  const stop=session?.stops[session.cursor],visit=session?.visits[session.cursor];
  const done=session?.visits.filter(v=>v.status==='visited').length||0;
  const skipped=session?.visits.filter(v=>v.status==='skipped').length||0;
  const destination=stop?navigationLink(stop.sourceStop,session.destination):null;
  return <div className="operator-container driver-recorder">
    <header className="operator-header">
      <div><span className="operator-badge">DRIVER PRIVATE · LOCAL RECORDS</span><h1>My Tour Recorder</h1><p>Record only when parked or as a passenger.</p></div>
      <button type="button" className="btn-subtle" disabled={busy} onClick={close}>Back to planner</button>
    </header>
    <div className="operator-section-card">
      <p className="pilot-notice">Private on this browser, not cloud-synced or encrypted. GPS is opt-in, runs only while this view is visible, and may have gaps. Original photos remain private; avoid identifiable passenger photos without consent.</p>
      {loading&&<p role="status">Opening local records…</p>}
      {error&&<p role="alert" className="recorder-error">{error}</p>}
      {!session&&!loading&&<><h2>{tour.title?.en || 'Current itinerary'}</h2><p>{tour.stops.length} planned stops</p><button type="button" className="btn-primary" disabled={busy} onClick={start}>Start recording tour</button></>}
      {session&&<><h2>{session.title}</h2><p>{date(session.startedAt)} · Started {clock(session.startedAt)}</p>
      <div className="recorder-stats"><div><strong>{done}/{session.stops.length}</strong><span>Visited</span></div><div><strong>{skipped}</strong><span>Skipped</span></div><div><strong>{session.samples.length}</strong><span>GPS samples</span></div></div>
      {session.endedAt?<div><h3>Tour completed</h3><p>Finished {clock(session.endedAt)}. Records remain on this device.</p><button type="button" className="btn-primary" disabled={busy} onClick={()=>choose(null)}>Return to new tour</button></div>:
      <div className="recorder-current">
        <div className="recorder-row"><span>Stop {session.cursor+1} of {session.stops.length}</span><span>{visit.status==='arrived'?'ARRIVED':'UPCOMING'}</span></div>
        <h2>{stop.title.en}</h2><p>{stop.title.zh!==stop.title.en?stop.title.zh:''}</p>
        <p>Planned {stop.plannedArrival}–{stop.plannedDeparture} · {stop.visitMinutes} min</p>
        <p>Arrival: {clock(visit.arrivedAt)} · Estimated finish: {clock(remaining.estimatedFinish)} {remaining.unknown?'(tentative)':'(based on planned remaining durations)'}</p>
        {stop.closingTime&&<p>Entered closing time: {stop.closingTime} — reconfirm before visiting.</p>}
        {fix&&isNearCurrentStop(session,fix)&&visit.status==='pending'&&<p className="pilot-notice">GPS indicates you are near this stop. Confirm arrival when safe.</p>}
        <div className="recorder-row">
          {visit.status==='pending'?<><button className="btn-primary" disabled={busy} onClick={()=>run(()=>apply(s=>recordArrival(s,tracking?fix:null)))}>Mark arrival</button><button className="btn-secondary" disabled={busy} onClick={()=>run(()=>apply(skipRecorderStop))}>Skip stop</button></>:<button className="btn-primary" disabled={busy} onClick={()=>run(()=>apply(s=>recordDeparture(s,tracking?fix:null)))}>Mark departure</button>}
          {destination&&<a className="route-segment-link" href={destination} target="_blank" rel="noopener noreferrer">Navigate</a>}
        </div>
        <label className="form-label" htmlFor="rec-note">Private visit note</label>
        <textarea id="rec-note" className="form-input" value={note} maxLength={2000} rows={2} onChange={e=>setNote(e.target.value)}/>
        <button type="button" className="btn-secondary" disabled={busy} onClick={()=>run(()=>apply(s=>updateVisitNote(s,note)))}>Save note</button>
        <label className="form-label" htmlFor="rec-photo">Capture or choose a photo</label>
        <input id="rec-photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={busy} onChange={capture}/>
        <p className="recorder-muted">EXIF GPS is used when available; otherwise a fresh device fix, or location remains unknown.</p>
        {visit.photos.map(p=><div className="recorder-row" key={p.id}><span>{p.name} · {p.location?.source||'No GPS'}</span><button className="btn-subtle" disabled={busy} onClick={()=>getPhoto(p)}>Download</button></div>)}
      </div>}
      {!session.endedAt&&<div className="recorder-gps"><button type="button" className="btn-secondary" disabled={busy} onClick={toggleTracking}>{tracking?'Stop GPS recording':'Enable foreground GPS'}</button><p role="status">{gpsStatus}{fix?' · ±'+Math.round(fix.accuracy)+' m':''}</p>{session.samples.length>=5000&&<p role="alert">GPS sample limit reached. Manual visits still work.</p>}</div>}
      <div className="recorder-row"><button className="btn-secondary" onClick={()=>download(new Blob([JSON.stringify(session,null,2)],{type:'application/json'}),'tour-record-'+session.id+'.json')}>Export private JSON</button><span className="recorder-muted">Metadata and GPS only; original photos separately.</span></div>
      </>}
    </div>
    {session&&!session.endedAt&&<section className="operator-section-card"><h3>Ask Route Guide</h3><p className="recorder-muted">Offline itinerary calculation, not live AI. No private GPS or notes are sent anywhere.</p><div className="recorder-row">{['Next stop','Remaining itinerary','Estimated finish','Closing risks'].map(q=><button type="button" className="btn-secondary" key={q} onClick={()=>askRoute(q)}>{q}</button>)}</div><form onSubmit={e=>{e.preventDefault();askRoute(guideQuestion)}}><label htmlFor="route-guide-question">Ask about your remaining route</label><div className="recorder-row"><input id="route-guide-question" className="form-input" value={guideQuestion} onChange={e=>setGuideQuestion(e.target.value)} placeholder="What time will we finish?"/><button className="btn-primary" type="submit" disabled={!guideQuestion.trim()}>Ask</button></div></form>{guideReply&&<p role="status" className="route-guide-answer" style={{whiteSpace:'pre-wrap'}}>{guideReply}</p>}</section>}
    {session&&<section className="operator-section-card"><h3>Visit log</h3><ol className="recorder-log">{session.stops.map((s,i)=>{const v=session.visits[i];return <li key={i}><div><strong>{s.title.en}</strong><small>{v.status} · {v.actualMinutes===null?'—':v.actualMinutes+' min actual'}</small>{v.arrivedAt&&<small>{clock(v.arrivedAt)}–{clock(v.departedAt)}</small>}{v.notes&&<small>{v.notes}</small>}</div>{v.photos.map(p=><button key={p.id} type="button" className="btn-subtle" onClick={()=>getPhoto(p)}>Photo · {p.name}</button>)}</li>})}</ol></section>}
    {history.length>0&&<section className="operator-section-card"><h3>My tour history</h3>{history.map(s=><div className="recorder-row" key={s.id}><span>{s.title} · {date(s.startedAt)} · {s.endedAt?'Completed':'In progress'}</span><button type="button" className="btn-subtle" disabled={busy||tracking||(!session?.endedAt&&!!session&&session.id!==s.id)} onClick={()=>choose(s)}>Open</button></div>)}</section>}
  </div>;
}
