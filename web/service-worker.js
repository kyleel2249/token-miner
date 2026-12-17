const CACHE_NAME = "sigma-shell-v15-direct-mining";
const APP_SHELL = ["./", "./index.html", "./splash.js", "./motion.js", "./sigma-node.js", "./sigma-node.css", "./sigma-console.css", "./sigma-console.js", "./dashboard.js", "./vault.js", "./activity.js", "./reward-values.js", "./musd-payout.js", "./styles.css", "./style.css", "./wallet.js", "./holdings.js", "./delivery.js", "./update-manager.js", "./app.js", "./guest-mining.js", "./background.js", "./adapter.js", "./config.js", "./firebase.js", "./worker.js", "./ethers.js", "./contracts.js", "./manifest.webmanifest", "./offline.html", "./assets/sigma-icon.svg", "./assets/favicon.svg"];
self.addEventListener("install", event => event.waitUntil(caches.open(CACHE_NAME).then(cache => Promise.allSettled(APP_SHELL.map(path => cache.add(path)))).then(() => self.skipWaiting())));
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
// Tapping a SIGMA notification returns to the open app, or opens the miner.
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list =>
    list.length ? list[0].focus() : self.clients.openWindow("./#mining")));
});
