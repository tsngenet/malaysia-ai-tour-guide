import React, {useEffect, useState} from 'react';
import QRCode from 'qrcode';
import {writeBatch, doc, getDocFromServer, onSnapshot, runTransaction, serverTimestamp, Timestamp} from 'firebase/firestore';
import {auth, db} from './lib/firebase.js';
import {serializePublishedTourStops} from './lib/tourSerialization.js';
import {ATTRACTIONS} from './data/attractions.js';
import {departureGpsReading, departureStopRadius, observeDepartureStop} from './lib/departureGps.js';

async function advanceStop(sessionId, index) {
  const ref = doc(db, 'departures', sessionId);
  await runTransaction(db, async transaction => {
    const trip = (await transaction.get(ref)).data();
    if (trip?.status === 'active' && trip.index === index && index + 1 < trip.count) {
      transaction.update(ref, {index: index + 1});
    }
  });
}

export function DepartureControl({tour, uid}) {
  const [pointer,setPointer] = useState(null), [trip,setTrip] = useState(null);
  const [form,setForm] = useState(''), [busy,setBusy] = useState(false), [error,setError] = useState(''), [qr,setQr] = useState('');
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [gpsMessage, setGpsMessage] = useState('');
  const [route, setRoute] = useState(null);
  const sessionId = pointer?.sessionId;
  const active = trip?.status === 'active';
  const index = trip?.index;
  const stop = route?.sessionId === sessionId ? route?.stops[index] : null;
  const hasNext = active && index + 1 < trip.count;

  useEffect(() => {
    if (!sessionId || !active || !gpsEnabled) return;
    let current = true;
    getDocFromServer(doc(db, 'departures', sessionId, 'route', 'snapshot')).then(snapshot => {
      if (!current) return;
      const stops = snapshot.data()?.stops;
      if (Array.isArray(stops)) setRoute({sessionId, stops});
      else setGpsMessage('The route is unavailable. Use Next stop.');
    }).catch(() => {
      if (current) setGpsMessage('Could not load the route for GPS. Use Next stop or try again.');
    });
    return () => { current = false; };
  }, [sessionId, active, gpsEnabled]);

  useEffect(() => {
    if (!gpsEnabled || !active || !stop) return;
    if (!navigator.geolocation || !stop.coordinates) {
      setGpsMessage('GPS is unavailable for this stop. Use Next stop.');
      return;
    }

    let observation = {};
    let updating = false;
    let current = true;
    setGpsMessage('Waiting for the driver’s GPS…');
    const watcher = navigator.geolocation.watchPosition(position => {
      if (!current || updating) return;
      const reading = departureGpsReading(stop, position);
      observation = observeDepartureStop(observation, reading);
      if (!reading) {
        setGpsMessage('Waiting for an accurate GPS fix…');
        return;
      }
      setGpsMessage(observation.arrived ? 'Arrived at the current stop.' :
        reading.approaching ? 'Approaching the current stop.' : 'GPS is following the current stop.');
      if (!observation.advance || !hasNext) return;

      updating = true;
      advanceStop(sessionId, index).catch(() => {
        if (!current) return;
        updating = false;
        observation = { ...observation, outsideSince: null };
        setGpsMessage('Could not sync the next stop. GPS will retry, or use Next stop.');
      });
    }, error => {
      if (!current) return;
      observation = observeDepartureStop(observation, null);
      setGpsMessage('GPS is unavailable. Use Next stop while it reconnects.');
      if (error.code === 1) setGpsEnabled(false);
    }, {enableHighAccuracy: true, maximumAge: 0, timeout: 15000});

    return () => {
      current = false;
      navigator.geolocation.clearWatch(watcher);
    };
  }, [gpsEnabled, active, sessionId, stop, index, hasNext]);

  useEffect(() => {
    setPointer(null); setTrip(null);
    if (uid) return onSnapshot(doc(db,'driverDepartures',uid), s => setPointer(s.data() || null), e=>setError(e.message));
  }, [uid]);
  useEffect(() => {
    setTrip(null);
    if (pointer) return onSnapshot(doc(db,'departures',pointer.sessionId), s=>setTrip(s.data()), e=>setError(e.message));
  }, [pointer]);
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
        coordinates: stop.coordinates || place.coordinates || null,
        triggerRadiusMeters: departureStopRadius({
          triggerRadiusMeters: stop.triggerRadiusMeters ?? place.triggerRadiusMeters
        })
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
  return <section><h3>Passenger departure</h3>{active ? <>
    <p>Stop {trip.index+1} of {trip.count}</p>{qr && <img width="152" height="152" alt="Scan to join this departure" src={qr}/>}
    <p><a href={link} target="_blank" rel="noreferrer">Open passenger invitation</a></p>
    <button type="button" disabled={busy || trip.index+1>=trip.count} onClick={()=>act(()=>advanceStop(sessionId, index))}>Next stop</button>
    <button type="button" aria-pressed={gpsEnabled} onClick={()=>{
      setRoute(null);
      setGpsMessage(gpsEnabled ? '' : 'Loading the route for GPS…');
      setGpsEnabled(!gpsEnabled);
    }}>{gpsEnabled ? 'Turn off GPS auto-advance' : 'Enable GPS auto-advance'}</button>
    {gpsMessage && <p role="status">{gpsMessage}</p>}
    <button type="button" disabled={busy} onClick={()=>act(()=>{const batch=writeBatch(db);batch.update(doc(db,'departures',pointer.sessionId),{status:'ended',ended:serverTimestamp()});batch.update(doc(db,'departureInvites',pointer.invite),{ended:true});return batch.commit()})}>End trip</button>
    <p><a href={link+'?display=van'} target="_blank" rel="noreferrer">Open shared van display</a></p>
    </> : <><label>Agency feedback form (optional)<input type="url" value={form} onChange={e=>setForm(e.target.value)} placeholder="https://"/></label>
    <button type="button" disabled={busy} onClick={()=>{setGpsEnabled(false);setGpsMessage('');act(start);}}>Start passenger trip</button></>}
    {error && <p role="alert">{error}</p>}</section>;
}