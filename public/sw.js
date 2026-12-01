// The Vite build substitutes a content hash and the exact public app-shell file list.
const CACHE='mytguide-shell-__BUILD_HASH__';
const PRECACHE=/*__PRECACHE_START__*/['/index.html','/manifest.webmanifest','/favicon.svg']/*__PRECACHE_END__*/;
const STATIC=new Set(PRECACHE);
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(PRECACHE.map(url=>new Request(url,{cache:'reload',credentials:'omit'})))));
  // An update waits for existing tabs to close; do not replace a running recorder's app shell.
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(key=>(key.startsWith('mytguide-shell-')||key==='tour-guide-v3')&&key!==CACHE).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});
function passengerNavigation(path){
  return path==='/passenger.html'||path==='/passenger';
}
function appNavigation(path){
  return path==='/'||path==='/index.html'||/^\/(driver|operator|map|poi|review|place|live|tour|t)(\/.*)?$/.test(path);
}
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin)return;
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
