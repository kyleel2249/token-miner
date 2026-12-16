// SIGMA and network-data holdings, shown in both the Wallet view and the Silo panel.
// Values are read from the Kaia chain and the silo ledger. The copy kept in this browser is only
// for display, so balances stay visible offline or disconnected; nothing is ever signed from it.
(() => {
  const FIELDS = [
    ["sigma", "SIGMA in wallet"],
    ["mined", "Verified network data mined"],
    ["available", "Network data in silo"],
    ["reserved", "Reserved for delivery"],
    ["onchain", "On-chain silo record"]
  ];
  const LAST = "sigma.holdings.last";
  const base = String(window.APP_CONFIG?.apiBaseUrl || "").replace(/\/$/, "");
  const views = [];
  let connected = null, run = 0, serverStatus = null;

  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const valid = value => value && ethers.isAddress(value) ? ethers.getAddress(value) : null;
  const currentAddress = () => connected || valid(read(LAST)) || valid(read("sigma.payoutAddress"));
  const cacheKey = address => "sigma.holdings:" + address.toLowerCase();
  function saved(address) {
    try { return JSON.parse(read(cacheKey(address))) || { values: {} }; } catch { return { values: {} }; }
  }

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
    const cells = {};
    for (const [field, label] of FIELDS) {
      const line = document.createElement("div");
      line.className = "wallet-line";
      const name = document.createElement("span");
      name.textContent = label;
      cells[field] = document.createElement("strong");
      line.append(name, cells[field]);
      panel.append(line);
    }
    const note = document.createElement("p");
    note.className = "fine-print";
    note.setAttribute("role", "status");
    panel.append(note);
    parent.insertBefore(panel, before);
    views.push({ owner, cells, note });
  }

  function render(address, values, message) {
    for (const view of views) {
      view.owner.textContent = address ? address : "No wallet yet";
      for (const [field] of FIELDS) view.cells[field].textContent = format(field, values?.[field]);
      view.note.textContent = message;
    }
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
      const [balance, silo] = await Promise.all([contract.balanceOf(address), contract.bandwidthSilo()]);
      const values = { sigma: balance.toString() };
      if (silo !== ethers.ZeroAddress) {
        const record = new ethers.Contract(silo, ["function availableBytes(address) view returns (uint256)"], provider);
        values.onchain = (await record.availableBytes(address)).toString();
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
    if (chain.status === "fulfilled") Object.assign(values, chain.value);
    if (ledger.status === "fulfilled") {
      values.available = ledger.value.availableBytes;
      values.reserved = ledger.value.reservedBytes;
      values.mined = ledger.value.minedBytes;
    }
    const fresh = chain.status === "fulfilled" || ledger.status === "fulfilled";
    const updatedAt = fresh ? Date.now() : cache.updatedAt;
    write(cacheKey(address), JSON.stringify({ values, token, updatedAt }));
    let message = "Updated " + new Date(updatedAt || Date.now()).toLocaleTimeString() + ". SIGMA stays in your own wallet; the silo records your verified network data.";
    if (!token && serverStatus) message = "The SIGMA token contract is not configured yet, so on-chain balances cannot be read.";
    else if (chain.status === "rejected" || ledger.status === "rejected") {
      message = cache.updatedAt ? "Could not refresh everything. Showing saved values from " + since() + "." : "Could not load yet. Retrying automatically.";
    }
    render(address, values, message);
  }

  const update = () => refresh().catch(error => console.warn("Holdings refresh failed.", error));
  const wallet = document.getElementById("view-wallet");
  if (wallet) mount(wallet, document.getElementById("connect")?.nextSibling || wallet.firstChild);
  const silo = document.getElementById("bandwidthSiloPanel");
  if (silo) mount(silo, silo.querySelector(".silo-balance-grid"));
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
