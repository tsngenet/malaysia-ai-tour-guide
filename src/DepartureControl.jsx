import React, {useEffect, useState} from 'react';
import QRCode from 'qrcode';
import {writeBatch, doc, onSnapshot, runTransaction, serverTimestamp, Timestamp, updateDoc} from 'firebase/firestore';
import {auth, db} from './lib/firebase.js';
import {serializePublishedTourStops} from './lib/tourSerialization.js';
import {ATTRACTIONS} from './data/attractions.js';
import {startDriverLocationPublisher, endLiveWorkerSession, getLiveWsBaseUrl} from './lib/liveVehicle.js';

export function DepartureControl({tour, uid}) {
  const [pointer,setPointer] = useState(null), [trip,setTrip] = useState(null);
  const [form,setForm] = useState(''), [busy,setBusy] = useState(false), [error,setError] = useState(''), [qr,setQr] = useState('');
  useEffect(() => {
    setPointer(null); setTrip(null);
    if (uid) return onSnapshot(doc(db,'driverDepartures',uid), s => setPointer(s.data() || null), e=>setError(e.message));
  }, [uid]);
  useEffect(() => {
    setTrip(null);
    if (pointer) return onSnapshot(doc(db,'departures',pointer.sessionId), s=>setTrip(s.data()), e=>setError(e.message));
  }, [pointer]);
  const liveSessionId = trip?.status === 'active' && pointer?.sessionId && trip?.driver === uid ? pointer.sessionId : null;
  useEffect(() => {
    if (!liveSessionId || !uid) return undefined;
    return startDriverLocationPublisher({ sessionId: liveSessionId, driverUid: uid, inviteToken: pointer?.invite || '', wsBaseUrl: getLiveWsBaseUrl() });
  }, [liveSessionId, uid, pointer?.invite]);
  const link = pointer && location.origin + '/passenger.html#join/' + pointer.invite;
  useEffect(()=>{
    let current=true; setQr('');
    if(link) QRCode.toDataURL(link).then(v=>{if(current)setQr(v)}).catch(e=>setError(e.message));
    return ()=>{current=false};
  },[link]);
  async function act(fn) {
    setError('');setBusy(true);
    try {await fn()} catch(e){setError(e.message)} finally {setBusy(false)}
  }
  async function start() {
    if (!uid || auth.currentUser?.uid !== uid) throw Error('Sign in as the driver to start a trip.');
    const url=form.trim();
    if(url && new URL(url).protocol!=='https:') throw Error('Use an HTTPS agency form link.');
    const stops=serializePublishedTourStops(tour.stops).map(stop=>{
      const place=ATTRACTIONS[stop.attractionId] || {};
      const titles={
        en: stop.title?.en || stop.poiRef?.name?.en || place.name?.en || 'Stop',
        ms: stop.title?.ms || stop.poiRef?.name?.ms || place.name?.ms || '',
        zh: stop.title?.zh || stop.poiRef?.name?.zh || place.name?.zh || '',
        yue: stop.title?.yue || stop.poiRef?.name?.yue || place.name?.yue || ''
      };
      const stories={
        en: stop.customNarration?.en || stop.poiRef?.summary?.en || place.narration?.en || '',
        ms: stop.customNarration?.ms || stop.poiRef?.summary?.ms || place.narration?.ms || '',
        zh: stop.customNarration?.zh || stop.poiRef?.summary?.zh || place.narration?.zh || '',
        yue: stop.customNarration?.yue || stop.poiRef?.summary?.yue || place.narration?.yue || ''
      };
      return {
        title: titles.en,
        story: stories.en,
        titles,
        stories,
        coordinates: stop.coordinates || place.coordinates || null
      };
    });
    if(!stops.length) throw Error('Add a stop first.');
    const identity=await auth.currentUser.getIdTokenResult();
    const agencyId=identity.claims.agencyId || '';
    const sessionId=crypto.randomUUID(), invite=crypto.randomUUID();
    const expiresAt=Timestamp.fromMillis(Date.now()+24*3600*1000);
    const own=doc(db,'driverDepartures',uid);
    await runTransaction(db,async tx=>{
      const prior=(await tx.get(own)).data();
      if(prior && (await tx.get(doc(db,'departures',prior.sessionId))).data()?.status==='active') return;
      const ref=doc(db,'departures',sessionId);
      tx.set(ref,{driver:uid,status:'active',index:0,count:stops.length,started:serverTimestamp(),agencyId,agency:identity.claims.agencyName || agencyId || 'MAIG',form:url});
      tx.set(doc(ref,'route','snapshot'),{title:tour.title?.en || 'Your journey',stops});
      tx.set(doc(db,'departureInvites',invite),{sessionId,expiresAt});
      tx.set(own,{sessionId,invite});
    });
  }
  if(!uid) return null;
  const active=trip?.status==='active';
  return <section><h3>Passenger departure</h3>{active ? <>
    <p>Stop {trip.index+1} of {trip.count}</p>{qr && <img width="152" height="152" alt="Scan to join this departure" src={qr}/>}
    <p><a href={link} target="_blank" rel="noreferrer">Open passenger invitation</a></p>
    <button type="button" disabled={busy || trip.index+1>=trip.count} onClick={()=>act(()=>updateDoc(doc(db,'departures',pointer.sessionId),{index:trip.index+1}))}>Next stop</button>
    <button type="button" disabled={busy} onClick={()=>act(async()=>{const wsBaseUrl=getLiveWsBaseUrl();if(wsBaseUrl){try{await endLiveWorkerSession({wsBaseUrl,sessionId:pointer.sessionId});}catch{/* Firestore end below still stops sharing */}}const batch=writeBatch(db);batch.update(doc(db,'departures',pointer.sessionId),{status:'ended',ended:serverTimestamp()});batch.update(doc(db,'departureInvites',pointer.invite),{ended:true});return batch.commit()})}>End trip</button>
    <p><a href={link+'?display=van'} target="_blank" rel="noreferrer">Open shared van display</a></p>
    </> : <><label>Agency feedback form (optional)<input type="url" value={form} onChange={e=>setForm(e.target.value)} placeholder="https://"/></label>
    <button type="button" disabled={busy} onClick={()=>act(start)}>Start passenger trip</button></>}
    {error && <p role="alert">{error}</p>}</section>;
}