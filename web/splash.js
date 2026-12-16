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
  if (document.readyState === "complete") dismissSplash();
})();

// Loaded after app.js and dashboard.js, which guest mining extends.
document.body.appendChild(Object.assign(document.createElement("script"), { src: "guest-mining.js" }));
