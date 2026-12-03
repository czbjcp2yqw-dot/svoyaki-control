const VERSION = 'svoyaki-shell-v28';
const FILES = ['./','./styles.css?v=28','./app.mjs?v=28','./schedule.mjs?v=27','./calendar-pdf.mjs?v=28','./calendar-font.mjs','./manifest.webmanifest','./icon.png','./icon-512.png']
  .map(path=>new URL(path,self.registration.scope).href);
self.addEventListener('install', event => event.waitUntil(caches.open(VERSION).then(cache=>cache.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil((async()=>{
  const keys=await caches.keys();
  // One-time migration to personal-account login. Old open shells lack an update listener.
  const legacy=keys.some(key=>key.startsWith('svoyaki-shell-') && key!==VERSION);
  await Promise.all(keys.filter(key=>key.startsWith('svoyaki-shell-') && key!==VERSION).map(key=>caches.delete(key)));
  await self.clients.claim();
  if (legacy) {
    const windows=await self.clients.matchAll({type:'window'});
    await Promise.all(windows.filter(client=>client.url.startsWith(self.registration.scope)).map(async client=>{
      const url=new URL(client.url);
      url.hash='';
      url.searchParams.set('appVersion','28');
      try {await client.navigate(url.href);} catch {}
    }));
  }
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method!=='GET' || url.origin!==location.origin) return;
  const navigation=event.request.mode==='navigate' && url.href.startsWith(self.registration.scope);
  if (!navigation && !FILES.includes(url.href)) return;
  event.respondWith((async()=>{
    const cache=await caches.open(VERSION);
    const cacheKey=navigation ? FILES[0] : url.href;
    try {
      const response=await fetch(event.request,{cache:'no-store'});
      if(response.ok) event.waitUntil(cache.put(cacheKey,response.clone()));
      return response;
    } catch(error) {
      const saved=await cache.match(cacheKey);
      if(saved) return saved;
      throw error;
    }
  })());
});
