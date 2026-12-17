/* Builds the Node HUD in the Mine view and mirrors live values from existing dashboard elements.
   Read-only: it never writes to app state, so wallet/mining logic is untouched. */
(() => {
  const view = document.getElementById("view-mining");
  if (!view) return;
  const heading = view.querySelector(".page-heading");
  const cells = [
    { key: "state", label: "MINER", src: "miningState", wide: true, fallback: "Stopped" },
    { key: "rate", label: "DELIVERY", src: "rate", fallback: "—" },
    { key: "bal", label: "SIGMA BALANCE", src: "statBalance", fallback: "—" },
    { key: "reward", label: "REWARD / GiB", src: "statRate", fallback: "—" }
  ];
  const hud = document.createElement("div");
  hud.className = "sx-hud"; hud.setAttribute("role", "group"); hud.setAttribute("aria-label", "Node status");
  hud.innerHTML = cells.map(c => '<div class="sx-cell' + (c.wide ? " wide" : "") + '" data-k="' + c.key + '"><span class="sx-lbl">' + c.label +
    '</span><span class="sx-val">' + (c.key === "state" ? '<i class="sx-dot"></i>' : "") + '<span class="sx-t"></span></span></div>').join("");
  heading ? heading.after(hud) : view.prepend(hud);

  const sync = () => {
    for (const c of cells) {
      const el = document.getElementById(c.src);
      const text = ((el && el.textContent) || "").trim() || c.fallback;
      const cell = hud.querySelector('[data-k="' + c.key + '"]');
      const t = cell.querySelector(".sx-t");
      if (t.textContent !== text) t.textContent = text;
      if (c.key === "state") {
        const on = /min|activ|running|deliver|contribut/i.test(text) && !/stop|idle|not/i.test(text);
        cell.classList.toggle("ok", on); cell.classList.toggle("idle", !on);
      }
    }
  };
  sync();
  if ("MutationObserver" in window) {
    const mo = new MutationObserver(sync);
    for (const c of cells) { const el = document.getElementById(c.src); el && mo.observe(el, { childList: true, characterData: true, subtree: true }); }
  }
  setInterval(sync, 2000); // covers values assigned via .value/.textContent replacement
})();
