// SIGMA and network-data holdings, shown in both the Wallet view and the Silo panel.
// Values are read from the Kaia chain and the silo ledger. The copy kept in this browser is only
// for display, so balances stay visible offline or disconnected; nothing is ever signed from it.
// Everything read from the network or from saved storage is validated before it is shown or kept.
(() => {
  const FIELDS = [
    ["sigma", "SIGMA in wallet"],
    ["mined", "Verified network data mined"],
    ["available", "Network data in silo"],
    ["reserved", "Reserved for delivery"],
    ["onchain", "On-chain silo record"]
  ];
  // Live readouts owned by app.js, mirrored into the Wallet view and the Silo panel.
  const MIRRORS = [
    ["overviewMining", "Network mining status"],
    ["amountMined", "Confirmed SIGMA mined"],
    ["proofStatus", "Network task"]
  ];
  const LAST = "sigma.holdings.last";
  const STORE_PREFIX = "sigma.holdings";
  const MINED_PREFIX = "sigma.holdings.mined:";
  const SIGMA_TEXT = /^[\d.,]+ SIGMA$/;
  const ZERO_TEXT = /^0(\.0+)? SIGMA$/;
  const base = String(window.APP_CONFIG?.apiBaseUrl || "").replace(/\/$/, "");
  const views = [];
  let connected = null, run = 0, serverStatus = null;

  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const valid = value => value && ethers.isAddress(value) ? ethers.getAddress(value) : null;
  const currentAddress = () => connected || valid(read(LAST)) || valid(read("sigma.payoutAddress"));
  const cacheKey = address => STORE_PREFIX + ":" + address.toLowerCase();
  // Only plain unsigned integers (uint256 fits in 78 digits) are accepted as balances or byte counts.
  const digits = value => /^\d{1,78}$/.test(String(value ?? "")) ? String(value) : undefined;
  function clean(values) {
    const out = {};
    for (const [field] of FIELDS) {
      const value = digits(values?.[field]);
      if (value !== undefined) out[field] = value;
    }
    return out;
  }
  function saved(address) {
    try {
      const data = JSON.parse(read(cacheKey(address)));
      return { token: valid(data?.token), updatedAt: Number.isFinite(data?.updatedAt) ? data.updatedAt : 0, values: clean(data?.values) };
    } catch { return { token: null, updatedAt: 0, values: {} }; }
  }

  const bytesText = raw => BigInt(raw).toLocaleString() + " bytes";
  const gibText = raw => (Number(raw) / 1073741824).toFixed(6) + " GiB";
  function format(field, raw) {
    if (raw === undefined || raw === null) return "—";
    try {
      const value = BigInt(raw);
      if (field === "sigma") return Number(ethers.formatEther(value)).toLocaleString(undefined, { maximumFractionDigits: 6 }) + " SIGMA";
      return value.toLocaleString() + " bytes (" + (Number(value) / 1073741824).toFixed(6) + " GiB)";
    } catch { return "—"; }
  }

  function mount(parent, before) {
    const panel = document.createElement("article");
    panel.className = "panel holdings-panel";
    const title = document.createElement("h2");
    title.textContent = "Your SIGMA and network data";
    const owner = document.createElement("p");
    owner.className = "fine-print";
    panel.append(title, owner);
    const cells = {}, mirrors = {};
    const addLine = (store, key, label) => {
      const line = document.createElement("div");
      line.className = "wallet-line";
      const name = document.createElement("span");
      name.textContent = label;
      store[key] = document.createElement("strong");
      line.append(name, store[key]);
      panel.append(line);
    };
    for (const [field, label] of FIELDS) addLine(cells, field, label);
    for (const [id, label] of MIRRORS) addLine(mirrors, id, label);
    const note = document.createElement("p");
    note.className = "fine-print";
    note.setAttribute("role", "status");
    const security = document.createElement("p");
    security.className = "fine-print";
    security.textContent = "Saved values are a display copy on this device only and are never used to sign anything. Silo credits and redemptions always need a fresh wallet signature that the server verifies.";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "secondary-button";
    clear.textContent = "Clear saved display data";
    clear.addEventListener("click", clearSaved);
    panel.append(note, security, clear);
    parent.insertBefore(panel, before);
    views.push({ owner, cells, mirrors, note });
  }

  // Keeps the silo panel's own readouts filled instead of showing dashes while disconnected or offline.
  function hydrateSilo(values, fresh) {
    const put = (id, text) => {
      const node = document.getElementById(id);
      if (!node) return;
      const empty = /^(—|Connect wallet to load|Provider fulfillment pending)?$/.test(node.textContent.trim());
      if (fresh || empty) node.textContent = text;
    };
    if (values?.available !== undefined) { put("siloAvailable", bytesText(values.available)); put("siloAvailableGiB", gibText(values.available)); }
    if (values?.reserved !== undefined) { put("siloReserved", bytesText(values.reserved)); put("siloReservedGiB", gibText(values.reserved)); }
    const status = document.getElementById("siloStatus");
    if (status && values?.available !== undefined && /^WALLET REQUIRED/.test(status.textContent)) status.textContent = "SAVED VIEW · CONNECT TO REDEEM";
  }

  function renderMirrors() {
    const address = currentAddress();
    for (const [id] of MIRRORS) {
      let text = (document.getElementById(id)?.textContent || "").trim().slice(0, 200) || "—";
      if (id === "amountMined" && address) {
        const key = MINED_PREFIX + address.toLowerCase();
        if (connected && SIGMA_TEXT.test(text) && !ZERO_TEXT.test(text)) write(key, text);
        else if (ZERO_TEXT.test(text) || text === "—") {
          const old = read(key);
          if (old && SIGMA_TEXT.test(old)) text = old + " (saved)";
        }
      }
      for (const view of views) view.mirrors[id].textContent = text;
    }
  }

  function render(address, values, message, fresh = false) {
    for (const view of views) {
      view.owner.textContent = address ? address : "No wallet yet";
      for (const [field] of FIELDS) view.cells[field].textContent = format(field, values?.[field]);
      view.note.textContent = message;
    }
    hydrateSilo(values, fresh);
    renderMirrors();
  }

  function clearSaved() {
    try { for (const key of [...Object.keys(localStorage)]) if (key.startsWith(STORE_PREFIX)) localStorage.removeItem(key); } catch {}
    update();
  }

  async function getJson(path) {
    const response = await fetch(base + path, { cache: "no-store", signal: AbortSignal.timeout(20000) });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error || "Service unavailable (HTTP " + response.status + ").");
    return data;
  }

  async function tokenAddress() {
    try { serverStatus = await getJson("/api/network/status"); } catch {}
    return valid(serverStatus?.tokenAddress) || valid(document.getElementById("token")?.value.trim());
  }

  async function chainValues(token, address) {
    const net = window.APP_CONFIG.networks[serverStatus?.chainId || 8217];
    const provider = new ethers.JsonRpcProvider(net.rpcUrl, net.chainIdDecimal, { staticNetwork: true });
    try {
      const contract = new ethers.Contract(token, [
        "function balanceOf(address) view returns (uint256)",
        "function bandwidthSilo() view returns (address)"
      ], provider);
      // A failed silo lookup must never hide the SIGMA balance, and the other way round.
      const [balance, silo] = await Promise.allSettled([contract.balanceOf(address), contract.bandwidthSilo()]);
      if (balance.status !== "fulfilled" && silo.status !== "fulfilled") throw balance.reason;
      const values = {};
      if (balance.status === "fulfilled") values.sigma = balance.value.toString();
      if (silo.status === "fulfilled" && silo.value !== ethers.ZeroAddress) {
        try {
          const record = new ethers.Contract(silo.value, ["function availableBytes(address) view returns (uint256)"], provider);
          values.onchain = (await record.availableBytes(address)).toString();
        } catch {}
      }
      return values;
    } finally { provider.destroy(); }
  }

  async function refresh() {
    const address = currentAddress(), ticket = ++run;
    if (!address) return render(null, null, "Connect your wallet, or mine to a payout address, to see your holdings.");
    write(LAST, address);
    const cache = saved(address);
    const since = () => new Date(cache.updatedAt).toLocaleString();
    render(address, cache.values, cache.updatedAt ? "Saved values from " + since() + ". Refreshing…" : "Loading…");
    // Offline, the token saved with the cached values is still the right one.
    const token = await tokenAddress() || cache.token || null;
    const values = { ...cache.values };
    // Balances saved for a different token contract must not be shown as this one's.
    if (token && cache.token && cache.token !== token) { delete values.sigma; delete values.onchain; }
    const [chain, ledger] = await Promise.allSettled([
      token ? chainValues(token, address) : Promise.reject(new Error("no token")),
      getJson("/api/silo/balance?wallet=" + address)
    ]);
    if (ticket !== run) return;
    if (chain.status === "fulfilled") Object.assign(values, clean(chain.value));
    if (ledger.status === "fulfilled") {
      Object.assign(values, clean({
        available: ledger.value.availableBytes,
        reserved: ledger.value.reservedBytes,
        mined: ledger.value.minedBytes
      }));
    }
    const fresh = chain.status === "fulfilled" || ledger.status === "fulfilled";
    const updatedAt = fresh ? Date.now() : cache.updatedAt;
    write(cacheKey(address), JSON.stringify({ values: clean(values), token, updatedAt }));
    let message = "Updated " + new Date(updatedAt || Date.now()).toLocaleTimeString() + ". SIGMA stays in your own wallet; the silo records your verified network data.";
    if (!token && serverStatus) message = "The SIGMA token contract is not configured yet, so on-chain balances cannot be read.";
    else if (chain.status === "rejected" || ledger.status === "rejected") {
      message = cache.updatedAt ? "Could not refresh everything. Showing saved values from " + since() + "." : "Could not load yet. Retrying automatically.";
    }
    render(address, values, message, ledger.status === "fulfilled");
  }

  function update() { refresh().catch(error => console.warn("Holdings refresh failed.", error)); }
  const wallet = document.getElementById("view-wallet");
  if (wallet) mount(wallet, document.getElementById("connect")?.nextSibling || wallet.firstChild);
  const silo = document.getElementById("bandwidthSiloPanel");
  if (silo) mount(silo, silo.querySelector(".silo-balance-grid"));
  // Mirror live mining readouts as they change.
  const watcher = new MutationObserver(renderMirrors);
  for (const [id] of MIRRORS) {
    const node = document.getElementById(id);
    if (node) watcher.observe(node, { childList: true, subtree: true, characterData: true });
  }
  // Silo actions change the ledger, so re-read it shortly after each one finishes.
  for (const id of ["siloConfirmCredit", "siloRedeem", "siloRefresh", "submitProof"]) {
    document.getElementById(id)?.addEventListener("click", () => { setTimeout(update, 5000); setTimeout(update, 20000); });
  }
  window.addEventListener("sigma:wallet", event => {
    connected = valid(event.detail.account);
    if (connected) write(LAST, connected);
    update();
  });
  window.addEventListener("sigma:holdings-refresh", event => {
    const address = valid(event.detail?.address);
    if (address && !connected) write(LAST, address);
    update();
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") update(); });
  window.addEventListener("online", update);
  setInterval(() => { if (document.visibilityState === "visible") update(); }, 30000);
  update();
})();
