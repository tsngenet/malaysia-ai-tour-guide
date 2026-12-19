// The Vite build substitutes a content hash and the exact public app-shell file list.
const CACHE='mytguide-shell-__BUILD_HASH__';
const TILE_CACHE='mytguide-tiles-v1';
const TILE_MAX_ENTRIES=180;
const PRECACHE=/*__PRECACHE_START__*/['/index.html','/manifest.webmanifest','/favicon.svg']/*__PRECACHE_END__*/;
const STATIC=new Set(PRECACHE);
self.addEventListener('install',event=>{
  // Pages redirects HTML filenames to clean paths. Store the canonical response
  // under the build's key without following cross-origin login redirects.
  event.waitUntil(caches.open(CACHE).then(cache=>Promise.all(PRECACHE.map(async key=>{
    const url=key==='/index.html'?'/':key==='/passenger.html'?'/passenger':key;
    const response=await fetch(url,{cache:'reload',credentials:'same-origin',redirect:'error'});
    if(!response.ok)throw Error('Incomplete app shell');
    await cache.put(key,response);
  }))));
  // An update waits for existing tabs to close; do not replace a running recorder's app shell.
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(key=>(key.startsWith('mytguide-shell-')||key==='tour-guide-v3')&&key!==CACHE).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('message',event=>{
  if(event.data&&event.data.type==='SKIP_WAITING')self.skipWaiting();
  if(event.data&&event.data.type==='CLEAR_TILE_CACHE')event.waitUntil(caches.delete(TILE_CACHE));
});
function passengerNavigation(path){
  return path==='/passenger.html'||path==='/passenger';
}
function appNavigation(path){
  return path==='/'||path==='/index.html'||/^\/(driver|operator|map|poi|review|place|live|tour|t)(\/.*)?$/.test(path);
}
function isMapTile(url){
  return /(^|\.)tile\.openstreetmap\.org$/i.test(url.hostname)||/(^|\.)tile\.openstreetmap\.fr$/i.test(url.hostname);
}
async function trimTileCache(cache){
  const keys=await cache.keys();
  while(keys.length>TILE_MAX_ENTRIES){await cache.delete(keys.shift());}
}
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET')return;
  if(isMapTile(url)){
    event.respondWith((async()=>{
      const cache=await caches.open(TILE_CACHE);
      const cached=await cache.match(request);
      if(cached)return cached;
      try{
        const response=await fetch(request);
        if(response&&response.ok){await cache.put(request,response.clone());event.waitUntil(trimTileCache(cache));}
        return response;
      }catch{
        return new Response('',{status:504,statusText:'Offline tile'});
      }
    })());
    return;
  }
  if(url.origin!==self.location.origin)return;
  // Never intercept Firebase, APIs, location history, photo blobs, or arbitrary network responses.
  if(request.mode==='navigate'&&(passengerNavigation(url.pathname)||appNavigation(url.pathname))){
    const fallback=passengerNavigation(url.pathname)?'/passenger.html':'/index.html';
    event.respondWith(fetch(request).catch(async()=>{
      const cache=await caches.open(CACHE);
      return (await cache.match(fallback))||new Response('Offline. Open the app online once to install the app shell.',{status:503,headers:{'Content-Type':'text/plain'}});
    }));
    return;
  }
  if(url.search||!STATIC.has(url.pathname))return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    return (await cache.match(url.pathname))||fetch(request);
  })());
});
