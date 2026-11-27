let dbPromise;
function open() {
  if(!globalThis.indexedDB) return Promise.reject(new Error('Local IndexedDB storage is unavailable.'));
  if(!dbPromise) dbPromise=new Promise((resolve,reject)=>{
    const req=indexedDB.open('mytguide-private-recorder-v1',1);
    req.onupgradeneeded=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains('sessions')) { const s=db.createObjectStore('sessions',{keyPath:'id'});s.createIndex('uid','uid');s.createIndex('activeUid','activeUid',{unique:true}); }
      if(!db.objectStoreNames.contains('photos')) db.createObjectStore('photos',{keyPath:'id'});
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>{dbPromise=null;reject(req.error||Error('Could not open local recorder.'))};
    req.onblocked=()=>{dbPromise=null;reject(Error('Recorder storage is blocked by another tab.'))};
  });
  return dbPromise;
}
export async function listRecorderSessions(uid) {
  if(!uid) return [];
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('sessions','readonly');
    const req=tx.objectStore('sessions').index('uid').getAll(uid);
    req.onsuccess=()=>resolve(req.result.filter(s=>s.uid===uid).sort((a,b)=>b.startedAt.localeCompare(a.startedAt)));
    req.onerror=()=>reject(req.error);
  });
}
/** Compare revision and commit session + optional photo together. No partial save. */
export async function commitRecorderSession(uid,next,expectedRevision=null,photo=null) {
  if(!uid||next.uid!==uid)throw Error('Recorder owner mismatch.');
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(photo?['sessions','photos']:['sessions'],'readwrite');
    const sessions=tx.objectStore('sessions'), req=sessions.get(next.id);
    let failure;
    const saved={...next,revision:expectedRevision===null?0:expectedRevision+1,activeUid:next.endedAt?undefined:uid};
    req.onsuccess=()=>{
      const old=req.result;
      if((expectedRevision===null&&old)||(expectedRevision!==null&&(!old||old.uid!==uid||old.revision!==expectedRevision))) {
        failure=Error('Tour changed in another tab. Close and reopen the recorder.');tx.abort();return;
      }
      sessions.put(saved);
      if(photo)tx.objectStore('photos').add({...photo,uid,sessionId:next.id});
    };
    tx.oncomplete=()=>resolve(saved);
    tx.onabort=()=>reject(failure||tx.error||Error('Local recording was not saved.'));
    tx.onerror=()=>reject(tx.error||Error('Local recording was not saved.'));
  });
}
export async function readRecorderPhoto(uid,id) {
  if(!uid)return null;
  const db=await open();
  return new Promise((resolve,reject)=>{
    const req=db.transaction('photos','readonly').objectStore('photos').get(id);
    req.onsuccess=()=>resolve(req.result?.uid===uid?req.result:null);
    req.onerror=()=>reject(req.error);
  });
}
