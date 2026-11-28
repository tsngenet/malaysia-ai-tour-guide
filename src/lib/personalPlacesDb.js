import {newCollector} from './personalPlaces.js';
let dbPromise;
function open(){if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
 const r=indexedDB.open('mytguide-personal-collector-v1',1);
 r.onupgradeneeded=()=>{r.result.createObjectStore('owners',{keyPath:'uid'});r.result.createObjectStore('photos',{keyPath:'id'});};
 r.onsuccess=()=>resolve(r.result);r.onerror=()=>{dbPromise=null;reject(r.error);};r.onblocked=()=>{dbPromise=null;reject(Error('Close other app tabs to open storage.'));};
});return dbPromise;}
export async function readCollector(uid){
 if(!uid)throw Error('Sign in required.');
 const db=await open();return new Promise((resolve,reject)=>{const r=db.transaction('owners').objectStore('owners').get(uid);r.onsuccess=()=>resolve(r.result||newCollector(uid));r.onerror=()=>reject(r.error);});
}
export async function commitCollector(uid,next,expected,photos=[]){
 if(!uid||next.uid!==uid)throw Error('Owner mismatch.');
 const db=await open();return new Promise((resolve,reject)=>{
 const tx=db.transaction(photos.length?['owners','photos']:['owners'],'readwrite'),store=tx.objectStore('owners'),r=store.get(uid);let err;
 const saved={...next,revision:expected+1};
 r.onsuccess=()=>{if((r.result?.revision||0)!==expected){err=Error('Records changed in another tab. Reopen workspace.');tx.abort();return;}store.put(saved);for(const p of photos)tx.objectStore('photos').add({...p,uid});};
 tx.oncomplete=()=>resolve(saved);tx.onabort=()=>reject(err||tx.error||Error('Local save failed.'));tx.onerror=()=>reject(tx.error||Error('Local save failed.'));
 });
}
export async function readCollectorPhoto(uid,id){
 if(!uid)return null;const db=await open();return new Promise((resolve,reject)=>{const r=db.transaction('photos').objectStore('photos').get(id);r.onsuccess=()=>resolve(r.result?.uid===uid?r.result:null);r.onerror=()=>reject(r.error);});
}
