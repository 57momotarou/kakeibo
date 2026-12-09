const PREFIX='yohaku:'+self.registration.scope+':';
const CACHE=PREFIX+'17-0';
const FILES=['./index.html','./manifest.json','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'}))))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==self.location.origin)return;
 if(e.request.mode==='navigate'&&e.request.url.startsWith(self.registration.scope)){e.respondWith((async()=>{const c=await caches.open(CACHE);try{const r=await fetch(e.request,{cache:'no-cache'});if(r.ok&&!r.redirected&&r.headers.get('content-type')?.includes('text/html')){const text=await r.clone().text();if(text.includes('<title>余白 YOHAKU 17.0</title>'))await c.put('./index.html',r.clone());return r;}return r;}catch{return (await c.match('./index.html'))||Response.error();}})());return;}
 if(!FILES.some(f=>new URL(f,self.registration.scope).href===e.request.url))return;
 e.respondWith(caches.open(CACHE).then(c=>c.match(e.request)).then(r=>r||fetch(e.request)));
});
