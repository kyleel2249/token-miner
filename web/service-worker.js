const CACHE_NAME = "sigma-shell-v3";
const APP_SHELL = ["./", "./index.html", "./dashboard.js", "./reward-values.js", "./musd-payout.js", "./styles.css", "./style.css", "./app.js", "./adapter.js", "./config.js", "./firebase.js", "./worker.js", "./ethers.js", "./contracts.js", "./manifest.webmanifest", "./offline.html", "./assets/sigma-icon.svg", "./assets/favicon.svg"];
self.addEventListener("install", event => event.waitUntil(caches.open(CACHE_NAME).then(cache => Promise.allSettled(APP_SHELL.map(path => cache.add(path)))).then(() => self.skipWaiting())));
self.addEventListener("activate", event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener("fetch", event => {
 const req=event.request,url=new URL(req.url);
 if(req.method!=="GET"||url.origin!==self.location.origin||url.pathname.startsWith("/api/")) return;
 if(req.mode==="navigate"){event.respondWith(fetch(req).then(res=>{if(res.ok)caches.open(CACHE_NAME).then(c=>c.put("./index.html",res.clone()));return res;}).catch(()=>caches.match("./index.html").then(r=>r||caches.match("./offline.html"))));return;}
 event.respondWith(fetch(req).then(res=>{if(res.ok)caches.open(CACHE_NAME).then(c=>c.put(req,res.clone()));return res;}).catch(()=>caches.match(req).then(r=>r||Response.error())));
});
