const PREFIX='yohaku:'+self.registration.scope+':';
const CACHE=PREFIX+'1-0-0-rc-2';
const FILES=['./index.html','./manifest.json','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const requests=FILES.map(f=>new Request(new URL(f,self.registration.scope),{cache:'reload'}));
 const responses=await Promise.all(requests.map(r=>fetch(r)));
 if(responses.some(r=>!r.ok||r.redirected))throw Error('app files unavailable');
 if(!(await responses[0].clone().text()).includes('<title>余白 YOHAKU 1.0.0-rc.2</title>'))throw Error('app version mismatch');
 const cache=await caches.open(CACHE);await Promise.all(requests.map((r,i)=>cache.put(r,responses[i])));
})()));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==self.location.origin)return;
 if(e.request.mode==='navigate'&&e.request.url.startsWith(self.registration.scope)){e.respondWith((async()=>{const c=await caches.open(CACHE);try{const r=await fetch(e.request,{cache:'no-cache'});if(r.ok&&!r.redirected&&r.headers.get('content-type')?.includes('text/html')){const text=await r.clone().text();if(text.includes('<title>余白 YOHAKU 1.0.0-rc.2</title>'))await c.put('./index.html',r.clone());return r;}return r;}catch{return (await c.match('./index.html'))||Response.error();}})());return;}
 if(!FILES.some(f=>new URL(f,self.registration.scope).href===e.request.url))return;
 e.respondWith(caches.open(CACHE).then(c=>c.match(e.request)).then(r=>r||fetch(e.request)));
});
