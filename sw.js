const PREFIX='yohaku:'+self.registration.scope+':';
const CACHE=PREFIX+'1-0-0-rc-41';
const FILES=['./index.html','./manifest.json','./icon-192.png','./icon-512.png'];
const app=new URL('./index.html',self.registration.scope).href;
const root=new URL('./',self.registration.scope).href;
const version='<meta name="yohaku-version" content="1.0.0-rc.41">';
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const requests=FILES.map(f=>new Request(new URL(f,self.registration.scope),{cache:'reload'}));
 const responses=await Promise.all(requests.map(r=>fetch(r)));
 if(responses.some(r=>!r.ok||r.redirected))throw Error('app files unavailable');
 if(!(await responses[0].clone().text()).includes(version))throw Error('app version mismatch');
 const cache=await caches.open(CACHE);await Promise.all(requests.map((r,i)=>cache.put(r,responses[i])));
})()));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{if(e.request.method==='POST'&&e.request.url===shareAction50){e.respondWith(Promise.resolve(Response.redirect(app,303)));return;}if(e.request.method!=='GET'||new URL(e.request.url).origin!==self.location.origin)return;
 const u=new URL(e.request.url);u.search='';u.hash='';
 if(e.request.mode==='navigate'&&(u.href===app||u.href===root)){e.respondWith((async()=>{const c=await caches.open(CACHE);if(new URL(e.request.url).searchParams.has('share'))return (await c.match(app))||Response.error();const ac=new AbortController();const timer=setTimeout(()=>ac.abort(),4500);try{const r=await fetch(e.request,{cache:'no-cache',signal:ac.signal});if(!r.ok||r.redirected||!r.headers.get('content-type')?.includes('text/html'))return (await c.match(app))||r;const text=await r.clone().text();if(text.includes(version))await c.put(app,r.clone());else if(!(/<title>YOHAKU<\/title>/.test(text)&&/<meta name="yohaku-version" content="1\.0\.0(?:-rc\.\d+)?">/.test(text))&&!/<title>余白 YOHAKU 1\.0\.0(?:-rc\.\d+)?<\/title>/.test(text))return (await c.match(app))||r;return r;}catch{return (await c.match(app))||Response.error();}finally{clearTimeout(timer);}})());return;}
 if(!FILES.some(f=>new URL(f,self.registration.scope).href===e.request.url))return;
 e.respondWith(caches.open(CACHE).then(c=>c.match(e.request)).then(r=>r||fetch(e.request)));
});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil((async()=>{const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});const existing=windows.find(w=>{try{const u=new URL(w.url);u.search='';u.hash='';return u.href===app||u.href===root;}catch{return false;}});if(existing)return existing.focus();return self.clients.openWindow(app+'?open=payments');})());});

// Shared text never enters a network request, cache, IndexedDB or localStorage. One short-lived RAM ticket.
const shareAction50=new URL('./share',self.registration.scope).href;
// Optional background Web Push: fixed generic text, ignores any supplied payload.
self.addEventListener('push',e=>e.waitUntil(self.registration.showNotification('YOHAKU',{body:'今日の家計簿・支払い予定を確認してください。',tag:'yohaku-daily',icon:new URL('./icon-192.png',self.registration.scope).href,data:{open:'payments'}})));
