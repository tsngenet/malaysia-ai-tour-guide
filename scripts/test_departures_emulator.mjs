import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {doc,writeBatch,setDoc,updateDoc,getDocFromServer,serverTimestamp,onSnapshot} from 'firebase/firestore';
const env=await initializeTestEnvironment({projectId:'demo-departures',firestore:{host:'127.0.0.1',port:8080,rules:readFileSync('firestore.rules','utf8')}});
const subscriptions=[];
try {
  const start=Date.now();
  const vans=await Promise.all(Array.from({length:10},async(_,i)=>{
    const driver='driver'+i, sid='trip'+i, invite='inv'+i;
    const db=env.authenticatedContext(driver).firestore(), ref=doc(db,'departures',sid);
    const batch=writeBatch(db);
    batch.set(ref,{driver,status:'active',index:0,count:2,started:serverTimestamp(),agencyId:'',agency:'MAIG',form:''});
    batch.set(doc(ref,'route','snapshot'),{stops:[{title:'A'},{title:'B'}]});
    batch.set(doc(db,'departureInvites',invite),{sessionId:sid});
    batch.set(doc(db,'driverDepartures',driver),{sessionId:sid,invite});
    await batch.commit();
    return {db,ref,sid,invite};
  }));
  const passengers=await Promise.all(Array.from({length:50},async(_,i)=>{
    const van=vans[Math.floor(i/5)],uid='guest'+i;
    const db=env.authenticatedContext(uid,{firebase:{sign_in_provider:'anonymous'}}).firestore(), ref=doc(db,'departures',van.sid);
    await setDoc(doc(ref,'members',uid),{invite:van.invite,joined:serverTimestamp()});
    assert((await getDocFromServer(doc(ref,'route','snapshot'))).exists());
    return {db,ref,uid};
  }));
  const updates=passengers.map(({ref},i)=>new Promise((resolve,reject)=>{
    const target=i<5?'ended':'active';
    subscriptions.push(onSnapshot(ref,s=>{if(s.data()?.status===target && (i<5 || s.data().index===1)) resolve()},reject));
  }));
  await Promise.all(vans.map((v,i)=>updateDoc(v.ref,i?{index:1}:{status:'ended',ended:serverTimestamp()})));
  const timeout=AbortSignal.timeout(30000);
  await Promise.race([Promise.all(updates),new Promise((_,reject)=>timeout.addEventListener('abort',()=>reject(Error('Update timeout'))))]);
  const p=passengers[0],rating=doc(p.ref,'ratings',p.uid);
  await assertFails(getDocFromServer(doc(p.ref,'route','snapshot')));
  await assertFails(getDocFromServer(doc(p.db,'departures',vans[1].sid)));
  await assertFails(updateDoc(doc(p.db,'departures',vans[1].sid),{index:0}));
  await setDoc(rating,{stars:4,comment:'  Original words.  ',submitted:serverTimestamp()});
  assert.equal((await getDocFromServer(rating)).data().comment,'  Original words.  ');
  await assertFails(updateDoc(rating,{stars:5}));
  await assertFails(updateDoc(doc(vans[0].ref,'ratings',p.uid),{comment:'Edited'}));
  console.log('PASS: 10 drivers, 50 joined passengers, isolated broadcasts, closed route, immutable feedback. Elapsed ms:',Date.now()-start);
} finally { subscriptions.forEach(unsub=>unsub());await env.cleanup(); }
