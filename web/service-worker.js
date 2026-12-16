const CACHE_NAME = "sigma-shell-v3";
const APP_SHELL = ["./", "./index.html", "./contributions.html", "./admin.html", "./contributions.js", "./admin.js", "./dashboard.js", "./reward-values.js", "./musd-payout.js", "./styles.css", "./style.css", "./app.js", "./adapter.js", "./config.js", "./firebase.js", "./worker.js", "./ethers.js", "./contracts.js", "./manifest.webmanifest", "./offline.html", "./assets/sigma-icon.svg", "./assets/sigma-icon-192.png"];
// Cloudflare Pages redirects /page.html to /page, and browsers reject a redirected response served to a navigation.
const unredirected = res => res.redirected ? new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers }) : res;
const precache = (cache, path) => fetch(path, { cache: "reload" }).then(res => res.ok ? cache.put(path, unredirected(res)) : null);
self.addEventListener("install", event => event.waitUntil(caches.open(CACHE_NAME).then(cache => Promise.allSettled(APP_SHELL.map(path => precache(cache, path)))).then(() => self.skipWaiting())));
self.addEventListener("activate", event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener("fetch", event => {
  const req = event.request, url = new URL(req.url);
  // API responses can be private or time-sensitive and are never cached.
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith(fetch(req).then(res => {
    // Each page is stored under its own URL, so one page can never replace another offline.
    if (res.ok) { const copy = unredirected(res.clone()); event.waitUntil(caches.open(CACHE_NAME).then(c => c.put(req, copy))); }
    return res;
  }).catch(async () => (await caches.match(req, { ignoreSearch: true }))
    || (req.mode === "navigate" && await caches.match(url.pathname.replace(/\/$/, "") + ".html"))
    || (req.mode === "navigate" ? caches.match("./offline.html") : Response.error())));
});
