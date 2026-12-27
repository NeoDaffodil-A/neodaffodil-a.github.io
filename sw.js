const CACHE='mybank-v5';
const LOCAL=['./','index.html','style.css','app.js','manifest.json','icon-192.png','icon-512.png'];
const CDN=['cdn.tailwindcss.com','fonts.googleapis.com','fonts.gstatic.com'];
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const c=await caches.open(CACHE);
  await c.addAll(LOCAL);
  try{const r=new Request('https://cdn.tailwindcss.com',{mode:'no-cors'});await c.put(r,await fetch(r));}catch(_){}
  self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const k of await caches.keys()) if(k.startsWith('mybank-')&&k!==CACHE) await caches.delete(k);
  await clients.claim();
})()));
self.addEventListener('fetch',e=>{
  const req=e.request,u=new URL(req.url);
  const cdn=CDN.includes(u.hostname);
  if(req.method!=='GET'||(!cdn&&u.origin!==location.origin))return;
  e.respondWith((async()=>{
    const c=await caches.open(CACHE);
    if(cdn){const hit=await c.match(req);if(hit)return hit;}
    try{const res=await fetch(req);if(res.ok||res.type==='opaque')await c.put(req,res.clone());return res;}
    catch(err){const hit=await c.match(req);if(hit)return hit;throw err;}
  })());
});
