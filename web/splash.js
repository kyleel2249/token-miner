(() => {
  const splash = document.getElementById("appSplash");
  if (!splash) return;
  let dismissed = false;
  const dismissSplash = () => {
    if (dismissed) return;
    dismissed = true;
    splash.classList.add("is-hidden");
    window.setTimeout(() => splash.remove(), 450);
  };
  window.addEventListener("load", dismissSplash, { once: true });
  window.setTimeout(dismissSplash, 6000);
  window.setTimeout(() => { splash.style.pointerEvents = "none"; }, 1200);
  document.addEventListener("DOMContentLoaded", () => window.setTimeout(dismissSplash, 1500), { once: true });
  if (document.readyState === "complete") dismissSplash();
})();

// Loaded after app.js and dashboard.js, which these extend. async=false keeps their order.
for (const src of ["guest-mining.js", "background.js"]) document.body.appendChild(Object.assign(document.createElement("script"), { src, async: false }));
