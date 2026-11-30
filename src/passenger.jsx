import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {signInAnonymously} from 'firebase/auth';
import {writeBatch,doc,getDocFromServer,onSnapshot,setDoc,serverTimestamp} from 'firebase/firestore';
import {auth,db} from './lib/firebase.js';
import './passenger.css';
import {PassengerRouteMap} from './PassengerRouteMap.jsx';
import {AgencyInbox} from './AgencyInbox.jsx';

function Live({route,index}) {
  const [position,setPosition]=useState(null),[tracking,setTracking]=useState(false),[notice,setNotice]=useState('');
  const stop=route.stops[index];
  useEffect(()=>{
    if(!tracking || !navigator.geolocation) return;
    const watch=navigator.geolocation.watchPosition(p=>setPosition(p.coords),()=>{setNotice('Location unavailable. Your driver still controls the current stop.');setTracking(false)});
    return ()=>navigator.geolocation.clearWatch(watch);
  },[tracking]);
  useEffect(()=>()=>window.speechSynthesis?.cancel(),[index]);
  if(!stop)return <p>Waiting for the driver.</p>;
  const point=stop.coordinates;
  let distance=null;
  if(position && point){
    const rad=Math.PI/180;
    const a=Math.sin((point.lat-position.latitude)*rad/2)**2+Math.cos(position.latitude*rad)*Math.cos(point.lat*rad)*Math.sin((point.lng-position.longitude)*rad/2)**2;
    distance=12742*Math.asin(Math.sqrt(Math.min(1,a)));
  }
  return <><p>{route.title} · Stop {index+1} of {route.stops.length}</p><h1>{stop.title}</h1><p>{stop.story}</p>
    {stop.story && window.speechSynthesis && <button onClick={()=>{speechSynthesis.cancel();speechSynthesis.speak(new SpeechSynthesisUtterance(stop.story))}}>Listen to this stop</button>}
    {point && <p><a target="_blank" rel="noreferrer" href={'https://www.google.com/maps/search/?api=1&query='+point.lat+','+point.lng}>View stop on map</a></p>}
    {point && !tracking && <button onClick={()=>setTracking(true)}>Show distance from me</button>}
    {distance!==null && <p>{distance.toFixed(1)} km away</p>}<p>{notice}</p>
    <PassengerRouteMap stops={route.stops} index={index}/><details><summary>Journey stops</summary><ol>{route.stops.map((s,i)=><li key={i}>{s.title}</li>)}</ol></details></>;
}

function Feedback({trip,sid,uid}) {
  const [stars,rate]=useState(''),[comment,edit]=useState(''),[sent,done]=useState(false),[busy,lock]=useState(false),[message,say]=useState('');
  const ref=doc(db,'departures',sid,'ratings',uid);
  useEffect(()=>{let alive=true;getDocFromServer(ref).then(s=>{if(alive)done(s.exists())}).catch(()=>{});return ()=>{alive=false}},[sid,uid]);
  const expired=Date.now() >= trip.ended.toMillis()+7*86400000;
  async function submit(e){
    e.preventDefault();lock(true);
    try{const value={stars:Number(stars),comment,submitted:serverTimestamp()};
      const batch=writeBatch(db);batch.set(ref,value);
      if(trip.agencyId)batch.set(doc(db,'agencyFeedback',trip.agencyId,'responses',sid+'_'+uid),{...value,sessionId:sid,passenger:uid,driver:trip.driver});
      await batch.commit();done(true)}
    catch{say('Could not submit. Check your connection or reopen this link to check your response.')}finally{lock(false)}
  }
  return <><h1>Trip complete</h1>{sent?<p>Thank you. Your feedback has been recorded.</p>:expired?<p>The feedback window has closed.</p>:<>
    <p>You have seven days to rate your driver. Save this link and reopen it in this browser.</p>
    <button onClick={()=>navigator.clipboard.writeText(location.href).then(()=>say('Feedback link copied.')).catch(()=>say('Bookmark this page to return later.'))}>Copy feedback link</button>
    {trip.form?<p><a href={trip.form} target="_blank" rel="noreferrer">Open agency feedback form</a></p>:<form onSubmit={submit}>
    <label>How would you rate your driver?<select required value={stars} onChange={e=>rate(e.target.value)}><option value="">Choose a rating</option>{[1,2,3,4,5].map(n=><option key={n}>{n}</option>)}</select></label>
    <label>Comment (optional)<textarea maxLength={3000} value={comment} onChange={e=>edit(e.target.value)}/></label>
    <p>{trip.agencyId ? trip.agency : 'MAIG operators'} receive your original rating and comment for this departure.</p><button disabled={busy}>Send feedback</button></form>}</>}<p role="status">{message}</p></>;
}

function Passenger(){
  const [view,set]=useState({status:'Connecting to your trip'});
  useEffect(()=>{
    let generation=0,unsubscribe=()=>{},interrupted=false,checking=false;
    async function connect(){
      const turn=++generation;unsubscribe();set({status:'Connecting to your trip'});
      const current=()=>turn===generation;
      if(document.hidden || !navigator.onLine){set({status:'Waiting for connection'});return}
      try{
        const [path,query]=location.hash.slice(1).split('?'),[mode,key,expectedUid]=path.split('/');
        if(!['join','trip','van'].includes(mode)||!key){set({status:'Ready for next trip'});return}
        await auth.authStateReady();
        const user=auth.currentUser || (await signInAnonymously(auth)).user;
        if(expectedUid && expectedUid!==user.uid){set({status:"Open this personal link in the browser you used to join."});return}
        let sid=key;const van=mode==='van'||query==='display=van';
        if(mode==='join'){
          const inv=await getDocFromServer(doc(db,'departureInvites',key));
          if(!inv.exists())throw Error('Invitation unavailable');
          sid=inv.data().sessionId;
          const member=doc(db,'departures',sid,'members',user.uid);
          if(!(await getDocFromServer(member)).exists()){
            if(inv.data().ended){if(current())set({status:van?'Ready for next trip':'Trip ended'});return}
            await setDoc(member,{invite:key,joined:serverTimestamp()});
          }
          if(!current())return;
          history.replaceState(null,'','#'+(van?'van':'trip')+'/'+sid+'/'+user.uid);
        }
        if(!current())return;
        let routePromise,seq=0;
        unsubscribe=onSnapshot(doc(db,'departures',sid),{includeMetadataChanges:true},async snap=>{
          const version=++seq;
          if(!current())return;
          if(snap.metadata.fromCache){routePromise=null;set({status:'Reconnecting'});return}
          const trip=snap.data();
          if(!trip || trip.status!=='active'){
            routePromise=null;
            set(trip?.status==='ended' && !van?{status:'ended',trip,sid,uid:user.uid}:{status:'Ready for next trip'});return;
          }
          try{
            routePromise ??= getDocFromServer(doc(db,'departures',sid,'route','snapshot')).then(s=>s.data());
            const route=await routePromise;
            if(current() && version===seq && route)set({status:'live',route,index:trip.index});
          }catch{routePromise=null;if(current()&&version===seq)set({status:'Trip unavailable'})}
        },()=>{if(current())set({status:'Trip unavailable'})});
      }catch{if(current())set({status:'Trip unavailable. Check your connection or ask your driver for the current QR code.'})}
    }
    async function checkConnection(){
      if(document.hidden || checking) return;
      checking=true;
      try {
        const response=await fetch('/passenger.html?connection', {method:'HEAD',cache:'no-store',signal:AbortSignal.timeout(5000)});
        if(!response.ok)throw Error('Offline');
        if(interrupted){interrupted=false;connect()}
      } catch {
        interrupted=true;generation++;unsubscribe();set({status:'Waiting for connection'});
      } finally {checking=false}
    }
    const timer=setInterval(checkConnection,15000);
    connect(); const events=['online','offline','hashchange','pageshow'];events.forEach(e=>window.addEventListener(e,connect));document.addEventListener('visibilitychange',connect);
    return ()=>{clearInterval(timer);generation++;unsubscribe();events.forEach(e=>window.removeEventListener(e,connect));document.removeEventListener('visibilitychange',connect)};
  },[]);
  return <main><header>Malaysia AI Interactive Guide</header>{view.status==='live'?<Live route={view.route} index={view.index}/>:view.status==='ended'?<Feedback {...view}/>:<h1 role="status">{view.status}</h1>}</main>;
}
createRoot(document.getElementById('root')).render(location.hash==='#agency'?<AgencyInbox/>:<Passenger/>);
