/* SIGMA mining console. Read-only view of the live dashboard state plus controls that press the app's own
   buttons. It never re-implements mining, signing, wallet or audit logic, so behaviour can't drift from app.js.
   Sources: globals owned by app.js (miningActive, currentTask, currentProof, signer, me) and the dashboard's
   own readouts (#miningState, #proofStatus, #log, #statBalance, #statRate, #amountMined, #siloAvailableGiB …). */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const view = $("view-mining");
  if (!view || document.getElementById("sxc")) return;
  const GIB = 1073741824, MIN_QUALITY = 70; // percent; mirrors SIGMA_MIN_QUALITY_BPS (7000) default in wrangler.toml
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---- guarded access to app.js state (top-level `let`s are visible to other classic scripts) ----
  const active = () => { try { return !!miningActive; } catch { return false; } };
  const task = () => { try { return currentTask || null; } catch { return null; } };
  const proofBox = () => { try { return currentProof || null; } catch { return null; } };
  const walletAddr = () => { try { return signer && me ? me : null; } catch { return null; } };
  const txt = id => (($(id) && $(id).textContent) || "").trim();
  const short = a => a && a.length > 12 ? a.slice(0, 6) + "…" + a.slice(-4) : a || "";
  const payout = () => { const v = (($("guestAddress") && $("guestAddress").value) || "").trim(); try { return ethers.isAddress(v) ? ethers.getAddress(v) : null; } catch { return null; } };

  // ---- markup (no inline style attributes: the site CSP blocks them; widths are set through CSSOM) ----
  const root = document.createElement("div");
  root.id = "sxc"; root.className = "sxc"; root.dataset.open = "0";
  root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", "SIGMA mining console");
  root.innerHTML = `
<div class="sxc-hud" id="sxcHud">
  <div class="sxc-row">
    <div class="sxc-cell wide"><span class="sxc-lbl">MINER</span><span class="sxc-val"><b id="sxcState">Stopped</b></span></div>
    <div class="sxc-cell"><span class="sxc-lbl">VERIFIED</span><span class="sxc-val"><b id="sxcVerified">—</b><i>GiB</i></span></div>
  </div>
  <div class="sxc-row"><div class="sxc-meter" role="img" aria-label="Delivery quality"><div class="sxc-meter-fill" id="sxcQFill"></div><div class="sxc-meter-mark" id="sxcQMark"></div>
    <div class="sxc-meter-lbl">QUALITY <b id="sxcQ">—</b> · MIN <b>${MIN_QUALITY}%</b></div></div></div>
  <div class="sxc-row">
    <div class="sxc-stat acc"><span class="sxc-lbl">AUDITS</span><span class="sxc-val"><b id="sxcAud">—</b></span></div>
    <div class="sxc-stat ok"><span class="sxc-lbl">REWARD/GiB</span><span class="sxc-val"><b id="sxcReward">—</b></span></div>
    <div class="sxc-stat"><span class="sxc-lbl">SIGMA</span><span class="sxc-val"><b id="sxcBal">—</b></span></div>
  </div>
  <div class="sxc-chain"><span class="sxc-tag">KAIA</span><span id="sxcWho">No wallet</span><span class="stake">TASK <b id="sxcLeft">—</b></span><span class="sxc-redeem" id="sxcProofTag">NO PROOF</span></div>
</div>
<button class="sxc-pause" id="sxcClose" type="button" aria-label="Close console">✕</button>
<div class="sxc-stage">
  <canvas class="sxc-field" id="sxcField" aria-hidden="true"></canvas><div class="sxc-vignette"></div>
  <div class="sxc-silo"><div class="sxc-silo-hex"><canvas class="sxc-gauge" id="sxcGauge" width="132" height="150" aria-hidden="true"></canvas>
    <div class="sxc-silo-read"><b id="sxcGaugeTxt">0%</b><span>OF 1 GiB</span></div></div>
    <div class="sxc-silo-meta"><div>IN SILO<b id="sxcSilo">—</b></div><div class="eq">RESERVED<b id="sxcRes">—</b></div></div></div>
  <div class="sxc-feed" aria-live="polite"><span class="k">NETWORK TASK</span><p id="sxcProofTxt">No open network task.</p><span class="k">LOG</span><p id="sxcLog">—</p></div>
  <div class="sxc-toast" id="sxcToast" role="status" data-show="0"></div>
  <div class="sxc-actions">
    <button class="sxc-btn primary pulse" id="sxcGo" type="button">START NODE</button>
    <div class="row"><button class="sxc-btn sxc-small primary" id="sxcSubmit" type="button" hidden>SUBMIT PROOF</button>
      <button class="sxc-btn sxc-small" id="sxcRenew" type="button" hidden>RENEW PROOF</button>
      <button class="sxc-btn sxc-small" id="sxcWallet" type="button">WALLET</button></div>
  </div>
</div>
<div class="sxc-sheet" id="sxcSheet" data-show="0" role="dialog" aria-label="Wallet">
  <div class="sxc-sheet-head"><h2>WALLET</h2><button class="sxc-ghost" id="sxcSheetClose" type="button">BACK</button></div>
  <div class="sxc-sheet-body">
    <div class="sxc-balance"><div class="big"><b id="sxcSheetBal">—</b><i>SIGMA</i></div><div class="sxc-note" id="sxcSheetWho">No wallet connected</div>
      <div class="sxc-split"><div>MINED<b id="sxcMined">—</b></div><div>IN SILO<b id="sxcSheetSilo">—</b></div><div>RESERVED<b id="sxcSheetRes">—</b></div></div></div>
    <button class="sxc-btn primary" id="sxcConnect" type="button">CONNECT WALLET</button>
    <label class="sxc-field-in"><span>PAYOUT ADDRESS (no wallet connection needed)</span><input id="sxcPayout" placeholder="0x… public address" autocomplete="off" spellcheck="false"></label>
    <p class="sxc-note">Paste only your public address, never a private key or recovery phrase. Rewards go to this address.</p>
    <button class="sxc-btn" id="sxcDash" type="button">OPEN FULL WALLET PAGE</button>
  </div>
</div>`;
  document.body.appendChild(root);
  const q = id => root.querySelector("#" + id);
  const E = Object.fromEntries(["sxcState","sxcVerified","sxcQFill","sxcQMark","sxcQ","sxcAud","sxcReward","sxcBal","sxcWho","sxcLeft","sxcProofTag","sxcClose","sxcField","sxcGauge","sxcGaugeTxt","sxcSilo","sxcRes","sxcProofTxt","sxcLog","sxcToast","sxcGo","sxcSubmit","sxcRenew","sxcWallet","sxcSheet","sxcSheetClose","sxcSheetBal","sxcSheetWho","sxcMined","sxcSheetSilo","sxcSheetRes","sxcConnect","sxcPayout","sxcDash","sxcHud"].map(i => [i, q(i)]));
  E.sxcQMark.style.left = MIN_QUALITY + "%";

  // ---- render from live state ----
  const set = (el, v) => { if (el.textContent !== v) el.textContent = v; };
  const mmss = s => { s = Math.max(0, Math.floor(s)); return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); };
  let gaugeFrac = 0;
  function render() {
    const t = task(), box = proofBox(), p = box && box.proof, on = active();
    const state = txt("miningState") || "Stopped";
    set(E.sxcState, state);
    set(E.sxcVerified, p ? (Number(p.verifiedBytes) / GIB).toFixed(3) : "—");
    const quality = p ? Number(p.qualityBps) / 100 : null;
    set(E.sxcQ, quality === null ? "—" : quality.toFixed(1) + "%");
    E.sxcQFill.style.width = (quality === null ? 0 : Math.min(100, quality)) + "%";
    E.sxcQFill.classList.toggle("below", quality !== null && quality < MIN_QUALITY);
    // Two auditor signatures exist only when the verifier has issued a proof; partial progress is not exposed by the API.
    set(E.sxcAud, p ? "2/2" : on ? "waiting" : "—");
    set(E.sxcReward, (txt("statRate") || "—").replace(" SIGMA / GiB", ""));
    set(E.sxcBal, (txt("statBalance") || "—").replace(" SIGMA", ""));
    const who = walletAddr() || (t && t.guest && t.wallet) || payout();
    set(E.sxcWho, who ? short(who) : "No wallet");
    set(E.sxcSheetWho, who ? (walletAddr() ? "Wallet connected: " : "Payout address: ") + who : "No wallet connected");
    set(E.sxcLeft, t && t.expiresAt ? mmss(t.expiresAt - Date.now() / 1000) : "—");
    const ready = !!($("submitProof") && !$("submitProof").hidden);
    set(E.sxcProofTag, ready ? "PROOF READY" : p ? "PROOF SIGNED" : "NO PROOF");
    E.sxcProofTag.classList.toggle("ready", ready || !!p);
    set(E.sxcProofTxt, txt("proofStatus") || "No open network task.");
    const lg = txt("log"); set(E.sxcLog, lg || "—"); E.sxcLog.className = /^Error/i.test(lg) ? "bad" : /confirmed/i.test(lg) ? "good" : "";
    E.sxcSubmit.hidden = !ready; E.sxcRenew.hidden = !!($("renewProof") ? $("renewProof").hidden : true);
    const start = $("startMiningButton"), busy = !!(start && start.disabled);
    E.sxcGo.textContent = on ? "STOP NODE" : "START NODE";
    E.sxcGo.classList.toggle("danger", on); E.sxcGo.classList.toggle("primary", !on); E.sxcGo.classList.toggle("pulse", !on && !busy);
    E.sxcGo.disabled = busy && !on;
    const num = v => /^[\d.,]+( GiB)?$/.test(v) ? v : "—";
    for (const id of ["sxcSilo", "sxcSheetSilo"]) set(E[id], num(txt("siloAvailableGiB")));
    for (const id of ["sxcRes", "sxcSheetRes"]) set(E[id], num(txt("siloReservedGiB")));
    set(E.sxcSheetBal, (txt("statBalance") || "—").replace(" SIGMA", ""));
    set(E.sxcMined, txt("amountMined") || "—");
    E.sxcConnect.hidden = !!walletAddr();
    gaugeFrac = p ? Math.min(1, Number(p.verifiedBytes) / GIB) : 0;
    set(E.sxcGaugeTxt, Math.round(gaugeFrac * 100) + "%");
    drawGauge();
  }

  // ---- canvases ----
  function drawGauge() {
    const c = E.sxcGauge, x = c.getContext("2d"), w = c.width, h = c.height, cx = w / 2, cy = h / 2, r = 58;
    x.clearRect(0, 0, w, h);
    const hex = (rad, from, to) => { x.beginPath(); for (let i = from; i <= to; i++) { const a = Math.PI / 3 * i - Math.PI / 2; x[i === from ? "moveTo" : "lineTo"](cx + rad * Math.cos(a), cy + rad * Math.sin(a)); } };
    hex(r, 0, 6); x.lineWidth = 6; x.strokeStyle = "rgba(47,243,255,.15)"; x.stroke();
    if (gaugeFrac > 0) { const sides = gaugeFrac * 6; x.lineWidth = 6; x.strokeStyle = "#2ff3ff"; x.lineCap = "round"; x.shadowColor = "#2ff3ff"; x.shadowBlur = 8;
      x.beginPath(); let left = sides;
      for (let i = 0; i < 6 && left > 0; i++) { const a0 = Math.PI / 3 * i - Math.PI / 2, a1 = Math.PI / 3 * (i + 1) - Math.PI / 2, f = Math.min(1, left);
        const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0), x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
        if (i === 0) x.moveTo(x0, y0); x.lineTo(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f); left -= 1; }
      x.stroke(); x.shadowBlur = 0; }
  }
  // Ambient grid: decorative only. It speeds up while a task is active and stops when closed, hidden or reduced-motion.
  let raf = 0, t0 = 0;
  function frame(ts) {
    raf = 0; if (!isOpen() || document.hidden) return;
    const c = E.sxcField, dpr = Math.min(2, window.devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const x = c.getContext("2d"); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    const speed = active() ? 0.04 : 0.01, off = ((ts - t0) * speed) % 40;
    x.strokeStyle = "rgba(38,120,190,.16)"; x.lineWidth = 1; x.beginPath();
    for (let gx = 0; gx <= W; gx += 40) { x.moveTo(gx, 0); x.lineTo(gx, H); }
    for (let gy = -40 + off; gy <= H; gy += 40) { x.moveTo(0, gy); x.lineTo(W, gy); }
    x.stroke();
    if (!reduce) raf = requestAnimationFrame(frame);
  }
  const startAnim = () => { if (!raf) { t0 = performance.now(); raf = requestAnimationFrame(frame); } };

  // ---- open / close / focus ----
  const isOpen = () => root.dataset.open === "1";
  let timer = 0, tick = 0, lastFocus = null;
  const behind = () => [document.querySelector(".app-shell"), $("mainPageNavigation")].filter(Boolean);
  function open() {
    if (isOpen()) return;
    lastFocus = document.activeElement;
    root.dataset.open = "1"; document.documentElement.classList.add("sxc-lock");
    behind().forEach(n => n.setAttribute("inert", ""));
    if ($("guestAddress")) E.sxcPayout.value = $("guestAddress").value;
    render(); timer = setInterval(render, 500); tick = setInterval(() => { const t = task(); if (t && t.expiresAt) set(E.sxcLeft, mmss(t.expiresAt - Date.now() / 1000)); }, 1000);
    startAnim(); E.sxcGo.focus({ preventScroll: true });
  }
  function close() {
    if (!isOpen()) return;
    root.dataset.open = "0"; E.sxcSheet.dataset.show = "0"; document.documentElement.classList.remove("sxc-lock");
    behind().forEach(n => n.removeAttribute("inert")); clearInterval(timer); clearInterval(tick);
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }
  let toastTimer = 0;
  function toast(msg, kind) { E.sxcToast.textContent = msg; E.sxcToast.className = "sxc-toast " + (kind || ""); E.sxcToast.dataset.show = "1"; clearTimeout(toastTimer); toastTimer = setTimeout(() => { E.sxcToast.dataset.show = "0"; }, 4200); }
  const sheet = on => { E.sxcSheet.dataset.show = on ? "1" : "0"; if (on) { render(); E.sxcSheetClose.focus({ preventScroll: true }); } else E.sxcWallet.focus({ preventScroll: true }); };

  // ---- controls: every action presses the app's own button ----
  E.sxcGo.addEventListener("click", () => {
    if (active()) { $("stopMiningButton").click(); toast("Stopping…", "warn"); return; }
    if (!walletAddr() && !payout()) { sheet(true); E.sxcPayout.focus(); toast("Connect a wallet or enter a payout address to start.", "warn"); return; }
    $("startMiningButton").click();   // existing handler: wallet flow or guest flow, whichever the app has installed
    toast("Requesting a network task…");
  });
  E.sxcSubmit.addEventListener("click", () => $("submitProof") && $("submitProof").click());
  E.sxcRenew.addEventListener("click", () => $("renewProof") && $("renewProof").click());
  E.sxcWallet.addEventListener("click", () => sheet(true));
  E.sxcSheetClose.addEventListener("click", () => sheet(false));
  E.sxcConnect.addEventListener("click", () => { const b = $("connect"); b ? b.click() : toast("Wallet connect is not available here.", "bad"); });
  E.sxcPayout.addEventListener("input", () => { const g = $("guestAddress"); if (g) { g.value = E.sxcPayout.value.trim(); g.dispatchEvent(new Event("input", { bubbles: true })); } });
  E.sxcDash.addEventListener("click", () => { close(); window.SIGMA_NAVIGATION && window.SIGMA_NAVIGATION.showPage("wallet"); });
  E.sxcClose.addEventListener("click", close);
  root.addEventListener("keydown", e => {
    if (e.key === "Escape") { e.preventDefault(); E.sxcSheet.dataset.show === "1" ? sheet(false) : close(); return; }
    if (e.key !== "Tab") return;
    const scope = E.sxcSheet.dataset.show === "1" ? E.sxcSheet : root;
    const f = [...scope.querySelectorAll("button:not([hidden]):not(:disabled),input,[tabindex]:not([tabindex='-1'])")].filter(n => n.offsetParent !== null);
    if (!f.length) return; const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && isOpen()) startAnim(); });

  // ---- entry point on the Mine tab ----
  const heading = view.querySelector(".page-heading");
  const btn = document.createElement("button");
  btn.type = "button"; btn.id = "openConsole"; btn.className = "primary-button full-button"; btn.textContent = "Open mining console";
  (view.querySelector(".sx-hud") || heading || view).after(btn);
  btn.addEventListener("click", open);
  window.SIGMA_CONSOLE = Object.freeze({ open, close });
})();
