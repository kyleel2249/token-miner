/* Scroll behaviour + motion for SIGMA. Progressive enhancement: if anything here fails, content stays visible. */
(() => {
  const root = document.documentElement;
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const SELECTOR = ".page-heading,.metric-card,.panel,.product-card,.wallet-balance-card,.notice-card,.demo-banner,.footer,.admin-event-card";

  // --- Reveal on scroll -----------------------------------------------------
  let io = null;
  if (!reduce && "IntersectionObserver" in window) {
    root.classList.add("js-motion");
    io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add("is-visible");
        io.unobserve(e.target);
      }
    }, { threshold: 0.08, rootMargin: "0px 0px -6% 0px" });
  }
  const tag = scope => {
    if (!io) return;
    const nodes = Array.from((scope || document).querySelectorAll(SELECTOR)).filter(n => !n.hasAttribute("data-reveal"));
    nodes.forEach((n, i) => {
      n.setAttribute("data-reveal", "");
      n.style.setProperty("--reveal-delay", Math.min(i % 6, 5) * 70 + "ms");
      io.observe(n);
    });
  };
  tag();
  // Elements rendered later by app.js / dashboard.js
  if (io && "MutationObserver" in window) {
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; tag(); });
    }).observe(document.querySelector("main") || document.body, { childList: true, subtree: true });
  }
  // Failsafe: never leave content hidden
  setTimeout(() => document.querySelectorAll("[data-reveal]:not(.is-visible)").forEach(n => {
    const r = n.getBoundingClientRect();
    if (r.top < innerHeight * 1.2) n.classList.add("is-visible");
  }), 2500);
  addEventListener("pageshow", () => root.classList.remove("modal-open"));

  // --- Progress bar, sticky shadow, back-to-top ----------------------------
  const bar = document.createElement("div");
  bar.className = "scroll-progress"; bar.setAttribute("aria-hidden", "true");
  bar.innerHTML = "<i></i>";
  const top = document.createElement("button");
  top.type = "button"; top.className = "to-top"; top.setAttribute("aria-label", "Back to top"); top.textContent = "↑";
  document.body.append(bar, top);
  const fill = bar.firstElementChild;
  const topbar = document.querySelector(".topbar");
  let ticking = false;
  const update = () => {
    ticking = false;
    const y = window.scrollY || root.scrollTop;
    const max = Math.max(1, root.scrollHeight - innerHeight);
    fill.style.transform = "scaleX(" + Math.min(1, y / max) + ")";
    topbar && topbar.classList.toggle("is-stuck", y > 6);
    top.classList.toggle("show", y > 480);
  };
  addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  addEventListener("resize", update, { passive: true });
  top.addEventListener("click", () => scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" }));
  update();

  // --- Page switch: return to top, re-run entrance on the new view ---------
  document.addEventListener("click", ev => {
    const btn = ev.target.closest && ev.target.closest("[data-view]");
    if (!btn) return;
    setTimeout(() => {
      scrollTo({ top: 0, behavior: "auto" });
      const active = document.querySelector(".view.active");
      if (active) { tag(active); active.querySelectorAll("[data-reveal]").forEach(n => io && io.observe(n)); }
      update();
    }, 30);
  });

  // --- Modal scroll lock (body can scroll again the moment a modal closes) --
  const syncModal = () => document.body.classList.toggle("modal-open", !!document.querySelector(".modal-backdrop.open"));
  if ("MutationObserver" in window) {
    new MutationObserver(syncModal).observe(document.body, { attributes: true, subtree: true, attributeFilter: ["class"] });
  }
})();
