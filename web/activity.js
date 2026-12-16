// Activity timeline: mining proofs, silo credits, redemptions and provider fulfilments for the connected wallet.
// Each entry links to Kaiascan: on-chain items to their transaction, ledger-only items to the wallet page.
// A copy is kept on this device for display only, so the list stays visible offline or disconnected.
// Links are only ever built from an allowlist (Kaiascan and https evidence), never from raw saved text.
(() => {
  const base = String(window.APP_CONFIG?.apiBaseUrl || "").replace(/\/$/, "");
  const STORE = "sigma.activity:";
  const GROUPS = { proof: "proofs", credit: "silo", restore: "silo", adjustment: "silo", redemption: "redemptions", fulfilment: "redemptions" };
  const FILTERS = [["all", "All"], ["proofs", "Proofs"], ["silo", "Silo"], ["redemptions", "Redemptions"]];
  const EXPLORER = /^https:\/\/(kaiascan\.io|kairos\.kaiascan\.io)\/(tx\/0x[0-9a-fA-F]{64}|account\/0x[0-9a-fA-F]{40})$/;
  const views = [];
  let connected = null, events = [], filter = "all", loadedFor = null, run = 0, updatedAt = 0, message = "";

  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const valid = value => value && ethers.isAddress(value) ? ethers.getAddress(value) : null;
  const currentAddress = () => connected || valid(read("sigma.holdings.last")) || valid(read("sigma.payoutAddress"));

  function clean(item) {
    if (!item || typeof item !== "object" || !Object.hasOwn(GROUPS, item.type)) return null;
    const timestamp = Number(item.timestamp);
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return null;
    const text = (value, max) => typeof value === "string" ? value.slice(0, max) : "";
    const link = typeof item.explorerUrl === "string" && EXPLORER.test(item.explorerUrl) ? item.explorerUrl : null;
    let evidence = null;
    try {
      const url = new URL(item.evidenceUrl);
      if (url.protocol === "https:" && !url.username && !url.password) evidence = url.toString();
    } catch {}
    return {
      id: text(item.id, 200), type: item.type, status: text(item.status, 40),
      bytes: /^\d{1,16}$/.test(String(item.bytes ?? "")) ? String(item.bytes) : null,
      timestamp, explorerUrl: link, explorerKind: link && link.includes("/tx/") ? "tx" : "account",
      providerRef: text(item.providerRef, 160), evidenceUrl: evidence
    };
  }
  const cleanAll = list => (Array.isArray(list) ? list : []).map(clean).filter(Boolean)
    .sort((a, b) => b.timestamp - a.timestamp || (a.id < b.id ? 1 : -1)).slice(0, 100);
  function readCache(address) {
    try { return cleanAll(JSON.parse(read(STORE + address.toLowerCase()))?.events); } catch { return []; }
  }

  function title(item) {
    switch (item.type) {
      case "proof":
        return { confirmed: "Mining proof confirmed on-chain", signed: "Mining proof issued, awaiting submission", submitted: "Mining proof submitted", expired: "Mining proof expired" }[item.status] || "Mining proof";
      case "credit": return "Network data stored in silo";
      case "restore": return "Silo credits restored";
      case "adjustment": return "Silo adjustment";
      case "redemption": return "Redemption requested";
      case "fulfilment":
        return { fulfilling: "Provider is delivering your data", fulfilled: "Provider fulfilled the redemption", failed: "Redemption failed, credits restored", cancelled: "Redemption cancelled, credits restored" }[item.status] || "Provider update";
      default: return "Activity";
    }
  }

  function anchor(url, label) {
    const link = document.createElement("a");
    link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = label;
    return link;
  }

  function row(item) {
    const line = document.createElement("div");
    line.className = "silo-history-row";
    line.setAttribute("role", "listitem");
    const parts = [title(item)];
    if (item.bytes) parts.push(BigInt(item.bytes).toLocaleString() + " bytes (" + (Number(item.bytes) / 1073741824).toFixed(6) + " GiB)");
    if (item.providerRef) parts.push("ref " + item.providerRef);
    parts.push(new Date(item.timestamp * 1000).toLocaleString());
    const text = document.createElement("span");
    text.textContent = parts.join(" \u00b7 ");
    const links = document.createElement("span");
    if (item.explorerUrl) links.append(anchor(item.explorerUrl, item.explorerKind === "tx" ? "Kaiascan transaction \u2197" : "Kaiascan wallet \u2197"));
    if (item.evidenceUrl) links.append(" ", anchor(item.evidenceUrl, "Delivery evidence \u2197"));
    line.append(text, links);
    return line;
  }

  function render() {
    const shown = events.filter(item => filter === "all" || GROUPS[item.type] === filter);
    for (const view of views) {
      view.list.replaceChildren(...shown.map(row));
      if (!shown.length) {
        const empty = document.createElement("p");
        empty.className = "fine-print";
        empty.textContent = events.length ? "Nothing in this filter yet." : "No activity yet. Proofs, silo credits and redemptions will appear here.";
        view.list.append(empty);
      }
      for (const [key, button] of view.buttons) {
        button.className = key === filter ? "primary-button" : "secondary-button";
        button.setAttribute("aria-pressed", String(key === filter));
      }
      view.note.textContent = message;
    }
  }

  function mount(parent, before) {
    const panel = document.createElement("article");
    panel.className = "panel activity-panel";
    const heading = document.createElement("h2");
    heading.textContent = "Activity timeline";
    const intro = document.createElement("p");
    intro.className = "fine-print";
    intro.textContent = "Mining proofs, silo credits, redemptions and provider fulfilments, newest first. On-chain items link to their Kaiascan transaction; silo ledger entries are off-chain records and link to your wallet page.";
    const bar = document.createElement("div");
    bar.className = "heading-actions";
    const buttons = FILTERS.map(([key, label]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", () => { filter = key; render(); });
      bar.append(button);
      return [key, button];
    });
    const list = document.createElement("div");
    list.className = "silo-history";
    list.setAttribute("role", "list");
    const note = document.createElement("p");
    note.className = "fine-print";
    note.setAttribute("role", "status");
    const refreshButton = document.createElement("button");
    refreshButton.type = "button";
    refreshButton.className = "secondary-button";
    refreshButton.textContent = "Refresh activity";
    refreshButton.addEventListener("click", update);
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "secondary-button";
    clear.textContent = "Clear saved activity";
    clear.addEventListener("click", clearSaved);
    panel.append(heading, intro, bar, list, note, refreshButton, clear);
    parent.insertBefore(panel, before || null);
    views.push({ list, note, buttons });
  }

  function clearSaved() {
    try { for (const key of [...Object.keys(localStorage)]) if (key.startsWith(STORE)) localStorage.removeItem(key); } catch {}
    events = []; loadedFor = null;
    update();
  }

  async function refresh() {
    const address = currentAddress(), ticket = ++run;
    if (!address) { events = []; loadedFor = null; message = "Connect your wallet to see your activity."; return render(); }
    if (address !== loadedFor) {
      events = readCache(address); loadedFor = address;
      message = events.length ? "Showing saved activity. Refreshing\u2026" : "Loading\u2026";
      render();
    }
    try {
      const response = await fetch(base + "/api/silo/activity?wallet=" + address + "&limit=100", { cache: "no-store", signal: AbortSignal.timeout(20000) });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || !Array.isArray(data.events)) throw new Error(data?.error || "Activity service unavailable (HTTP " + response.status + ").");
      if (ticket !== run) return;
      events = cleanAll(data.events);
      updatedAt = Date.now();
      write(STORE + address.toLowerCase(), JSON.stringify({ events, updatedAt }));
      message = "Updated " + new Date(updatedAt).toLocaleTimeString() + ".";
    } catch (error) {
      if (ticket !== run) return;
      message = events.length ? "Could not refresh. Showing saved activity." : String(error?.message || "Could not load activity yet.");
    }
    render();
  }

  function update() { refresh().catch(error => console.warn("Activity refresh failed.", error)); }
  const wallet = document.getElementById("view-wallet");
  if (wallet) mount(wallet, wallet.querySelector(".wallet-shortcuts"));
  const silo = document.getElementById("bandwidthSiloPanel");
  if (silo) mount(silo, silo.querySelector(".silo-history"));
  if (!views.length) return;
  for (const id of ["siloConfirmCredit", "siloRedeem", "siloRefresh", "submitProof"]) {
    document.getElementById(id)?.addEventListener("click", () => { setTimeout(update, 5000); setTimeout(update, 20000); });
  }
  window.addEventListener("sigma:wallet", event => { connected = valid(event.detail.account); update(); });
  window.addEventListener("sigma:holdings-refresh", update);
  window.addEventListener("online", update);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") update(); });
  setInterval(() => { if (document.visibilityState === "visible") update(); }, 30000);
  update();
})();
