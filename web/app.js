const API_BASE=(window.APP_CONFIG?.apiBaseUrl||location.origin).replace(/\/$/,"");
const apiUrl=path=>API_BASE+path;
const $ = id => document.getElementById(id);
const RELAYER = (window.APP_CONFIG && window.APP_CONFIG.relayerUrl || "").replace(/\/$/, "");

let signer, me, run = 0, queue = Promise.resolve();
const cancels = new Set();
const log = m => ($("log").textContent = m);
// The connect button lives on the Wallet page, so wallet messages must be visible there too.
const walletNotice = m => { if ($("walletNotice")) $("walletNotice").textContent = m; };
const fail = e => { const m = "Error: " + SIGMA_WALLET.errorMessage(e); log(m); walletNotice(m); };
// The web app calls its own origin; the Android app is built with apiBaseUrl pointing at the deployed site.
const API = String(window.APP_CONFIG?.apiBaseUrl || "").replace(/\/$/, "");
async function api(path, body) {
  if (!API && window.Capacitor?.isNativePlatform?.()) throw new Error("This app build has no SIGMA server address. Rebuild it with SIGMA_PUBLIC_URL set.");
  const response = await fetch(API + path, body
    ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    : { cache: "no-store" });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "The SIGMA service is unavailable (HTTP " + response.status + ").");
  return data;
}
if ($("connectionStatus")) $("connectionStatus").textContent = navigator.onLine ? "Online" : "Offline";

let backgroundServiceActive = false;
let miningActive = false;
let lastFirebaseSyncAt = 0;
let lastFirebaseFingerprint = "";
let minedCache = { block: 0, amount: 0n, key: "" };
let scanInFlight = null;
function confirmedMinedAmount() {
  return (scanInFlight ||= scanMinedAmount().finally(() => { scanInFlight = null; }));
}
async function scanMinedAmount() {
  if (!signer || !me || !ethers.isAddress(($("token")?.value || "").trim())) return minedCache.amount;
  const tokenAddress = addr("token");
  const cacheKey = "sigma.confirmedMined:" + tokenAddress.toLowerCase() + ":" + me.toLowerCase();
  if (minedCache.key !== cacheKey) {
    minedCache = { block: 0, amount: 0n, key: cacheKey };
    try {
      const saved = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (saved && Number.isSafeInteger(saved.block) && /^\d+$/.test(String(saved.amount))) {
        minedCache.block = saved.block;
        minedCache.amount = BigInt(saved.amount);
      }
    } catch {}
  }
  const token = new ethers.Contract(tokenAddress, [
    "event NetworkContributionMined(bytes32 indexed taskId,address indexed miner,address indexed verifier,uint256 verifiedBytes,uint32 durationSeconds,uint16 qualityBps,uint256 reward,uint256 totalVerifiedBytes,uint256 referenceMusdMicros,uint256 referenceUsdtMicros)"
  ], signer);
  const latest = await signer.provider.getBlockNumber();
  if (latest <= minedCache.block) return minedCache.amount;
  const configuredStart = Number(window.APP_CONFIG?.sigmaTokenStartBlock || 0);
  const from = minedCache.block > 0 ? minedCache.block + 1 : (configuredStart > 0 ? configuredStart : Math.max(0, latest - 50000));
  // Public RPCs reject large ranges, so scan in chunks, halve on refusal and save progress as we go.
  let start = from, step = 5000, chunks = 0;
  while (start <= latest && chunks < 40) {
    const end = Math.min(latest, start + step - 1);
    let events;
    try { events = await token.queryFilter(token.filters.NetworkContributionMined(null, me), start, end); }
    catch (error) { if (step <= 100) throw error; step = Math.floor(step / 2); continue; }
    if (minedCache.key !== cacheKey) return minedCache.amount;
    for (const event of events) minedCache.amount += event.args.reward;
    minedCache.block = end; start = end + 1; chunks++;
    try { localStorage.setItem(cacheKey, JSON.stringify({ block: end, amount: minedCache.amount.toString() })); } catch {}
  }
  return minedCache.amount;
}
async function syncMiningPresence(status) {
  let mined = "0";
  try { mined = ethers.formatEther(await confirmedMinedAmount()); } catch {}
  const state = status || (miningActive ? "Network task active" : "Connected · idle");
  if ($("amountMined")) $("amountMined").textContent = mined + " SIGMA";
  if ($("connectionStatus")) $("connectionStatus").textContent = navigator.onLine ? "Online" : "Offline";
  const payload = { wallet: me, connectionStatus: navigator.onLine ? "online" : "offline", miningStatus: state, amountMined: mined };
  try {
    if (window.SIGMA_FIREBASE_READY) {
      const firebase = await window.SIGMA_FIREBASE_READY;
      const fingerprint = JSON.stringify(payload);
      if (fingerprint !== lastFirebaseFingerprint || Date.now() - lastFirebaseSyncAt >= 300000) {
        await firebase.saveMiningStatus(payload);
        lastFirebaseFingerprint = fingerprint;
        lastFirebaseSyncAt = Date.now();
      }
    }
  } catch (error) { console.warn("Firebase mining status sync failed.", error); }
  try {
    const native = window.Capacitor?.Plugins?.SigmaBackground;
    if (native && backgroundServiceActive) await native.update({ status: state, amountMined: mined, amountAtoms: minedCache.amount.toString(), lastScannedBlock: String(minedCache.block) });
  } catch (error) { console.warn("Android notification update failed.", error); }
  return mined;
}
async function startNativeBackgroundService() {
  const native = window.Capacitor?.Plugins?.SigmaBackground;
  if (!native) return;
  const tokenAddress = addr("token");
  const network = await signer.provider.getNetwork();
  const networkConfig = window.APP_CONFIG?.networks?.[Number(network.chainId)];
  if (!networkConfig) throw new Error("Unsupported Kaia network for background mining status.");
  const minedAtoms = await confirmedMinedAmount().catch(() => 0n);
  const eventTopic = ethers.id("NetworkContributionMined(bytes32,address,address,uint256,uint32,uint16,uint256,uint256,uint256,uint256)");
  await native.start({
    status: "Connected · network task pending",
    amountMined: ethers.formatEther(minedAtoms),
    amountAtoms: minedAtoms.toString(),
    tokenAddress,
    walletAddress: me,
    rpcUrl: networkConfig.rpcUrl,
    eventTopic,
    lastScannedBlock: String(minedCache.block),
    startBlock: String(window.APP_CONFIG.sigmaTokenStartBlock || 0)
  });
  backgroundServiceActive = true;
}

for (const id of ["token", "pool"]) {
  // A saved value that is not a real address (for example from an older build) is discarded instead of blocking every action.
  try {
    const saved = (localStorage.getItem(id) || "").trim();
    if (saved && !ethers.isAddress(saved)) localStorage.removeItem(id);
    $(id).value = ethers.isAddress(saved) ? saved : "";
  } catch {}
  $(id).onchange = () => { try { localStorage.setItem(id, $(id).value.trim()); } catch {} stopMining(); };
}
function need() { if (!signer) throw new Error(me ? "Switch your wallet to Kaia: tap the connect button on the Wallet page." : "Connect your wallet first"); }
const FIELD_LABELS = { token: "SIGMA token", pool: "SIGMA staking pool" };
function addr(id) {
  const v = $(id).value.trim();
  if (ethers.isAddress(v)) return v;
  if (!v && id === "token") throw new Error("The SIGMA token address is not available yet. It fills in automatically once SIGMA_TOKEN_ADDRESS is configured on the server; until then deploy SIGMA or paste its address under Contract management.");
  throw new Error(`Enter a valid ${FIELD_LABELS[id] || id} address`);
}
// Returns the SIGMA token address and fills the token field with it. Order: a valid address already in the field,
// the server's configured SIGMA_TOKEN_ADDRESS, then the optional APP_CONFIG.sigmaTokenAddress. Returns null if none exists.
let tokenLookup = null;
function resolveToken() {
  const field = $("token");
  const typed = field.value.trim();
  if (ethers.isAddress(typed)) return Promise.resolve(typed);
  return (tokenLookup ||= (async () => {
    let found = null;
    try { found = (await api("/api/network/status")).tokenAddress; } catch {}
    if (!ethers.isAddress(found || "")) found = window.APP_CONFIG?.sigmaTokenAddress;
    if (!ethers.isAddress(found || "")) return null;
    found = ethers.getAddress(found);
    if (!ethers.isAddress(field.value.trim())) {
      field.value = found;
      field.dispatchEvent(new Event("input"));
      try { localStorage.setItem("token", found); } catch {}
    }
    return found;
  })().finally(() => { tokenLookup = null; }));
}
function contract(art, id) { need(); return new ethers.Contract(addr(id), art.abi, signer); }
const pool = () => contract(CONTRACTS.StakePool, "pool");
async function requireKaia() {
  const id = Number((await signer.provider.getNetwork()).chainId);
  if (![8217, 1001].includes(id)) throw new Error("Switch your wallet to Kaia Mainnet (8217) or Kairos Testnet (1001).");
  return id;
}
async function send(c, method, ...args) {
  const gas = await c[method].estimateGas(...args);
  return (await c[method](...args, { gasLimit: gas + 60000n })).wait();
}
const KAIA_CHAINS = [8217, 1001];
async function ensureKaiaNetwork() {
  const injected = SIGMA_WALLET.provider();
  // Stay on Kairos if the wallet is already there; only switch away from non-Kaia chains.
  if (KAIA_CHAINS.includes(Number(await injected.request({ method: "eth_chainId" })))) return;
  const net = window.APP_CONFIG?.networks?.[8217];
  if (!net) throw new Error("Kaia Mainnet configuration is missing.");
  await SIGMA_WALLET.switchChain({ chainId: net.chainId, chainName: net.name, nativeCurrency: net.nativeCurrency, rpcUrls: [net.rpcUrl], blockExplorerUrls: [net.explorerUrl] });
}
const short = address => address.slice(0, 6) + "…" + address.slice(-4);
let restoredFor = null;
function renderWallet(account, chain) {
  $("account").textContent = !account ? "Not connected" : short(account) + (chain ? " on Kaia chain " + chain : " · switch to Kaia");
  $("connect").textContent = !account ? "Connect MetaMask" : chain ? "Wallet connected" : "Switch to Kaia";
  window.dispatchEvent(new CustomEvent("sigma:wallet", { detail: { account: account || null, chainId: chain || null } }));
}
// On disconnect the mined and balance readouts stay visible; they are cleared only for a different account.
function forgetAccount(switching) {
  if (me && miningActive && !currentTask?.guest) stopMining();
  signer = null; me = undefined; restoredFor = null;
  minedCache = { block: 0, amount: 0n, key: "" };
  if ($("overviewStake")) $("overviewStake").textContent = "—";
  if (switching && $("statBalance")) $("statBalance").textContent = "—";
  $("stats").textContent = "Connect wallet and enter the SIGMA pool address.";
  if (switching && $("amountMined")) $("amountMined").textContent = "0 SIGMA";
}
// Reads the wallet's current account and chain without prompting, and updates the page in place.
async function readWallet() {
  const injected = SIGMA_WALLET.provider();
  if (!injected) return;
  bindWalletEvents(injected);
  const accounts = await injected.request({ method: "eth_accounts" });
  if (!accounts?.length) {
    if (me) { forgetAccount(); renderWallet(); walletNotice("Wallet disconnected."); }
    return;
  }
  const address = ethers.getAddress(accounts[0]);
  if (me && me !== address) forgetAccount(true);
  const chain = Number(await injected.request({ method: "eth_chainId" }));
  if (!KAIA_CHAINS.includes(chain)) {
    signer = null; me = address;
    renderWallet(address);
    return;
  }
  const provider = new ethers.BrowserProvider(injected, "any", { cacheTimeout: -1 });
  signer = await provider.getSigner(); me = address;
  renderWallet(address, chain);
  if (restoredFor !== address) { restoredFor = address; restoreTask(); }
  // The token address must be known before balances, mined totals and mining are read, so load it first.
  // Status sync and pool reads must not block or fail the connection itself.
  await resolveToken().catch(() => {});
  syncMiningPresence(miningActive ? "Network task active" : "Connected · idle").catch(() => {});
  refresh().catch(fail);
  refreshTokenStats().catch(() => {});
}
let walletQueue = Promise.resolve();
const syncWallet = () => (walletQueue = walletQueue.catch(() => {}).then(readWallet));
let boundProvider = null;
function bindWalletEvents(injected) {
  if (boundProvider === injected || !injected.on) return;
  boundProvider = injected;
  // No page reload: a reload would abort the Linea payout flow as soon as it switches chains.
  injected.on("accountsChanged", () => syncWallet().catch(fail));
  injected.on("chainChanged", () => syncWallet().catch(fail));
}
let connecting = false;
async function connect() {
  if (connecting) return;
  connecting = true;
  try {
    walletNotice("Looking for your wallet…");
    const injected = await SIGMA_WALLET.waitForProvider();
    if (!injected) {
      const m = "Opening MetaMask. If it is not installed, install MetaMask and open SIGMA in its browser.";
      log(m); walletNotice(m);
      await SIGMA_WALLET.openInMetaMask();
      return;
    }
    walletNotice("Approve the connection in your wallet…");
    await injected.request({ method: "eth_requestAccounts" });
    await ensureKaiaNetwork();
    await syncWallet();
    if (!signer) throw new Error("The wallet did not finish connecting. Unlock it and try again.");
    walletNotice("Wallet connected.");
  } finally { connecting = false; }
}
async function refresh() {
  if (!signer || !ethers.isAddress($("pool").value.trim())) return;
  const p = pool(), tokenAddress = await p.stakeToken();
  if (tokenAddress.toLowerCase() !== (await p.rewardToken()).toLowerCase()) throw new Error("Pool is not configured exclusively for SIGMA.");
  const t = new ethers.Contract(tokenAddress, CONTRACTS.MineToken.abi, signer);
  if (await t.name() !== "SIGMA" || await t.symbol() !== "SIGMA") throw new Error("Pool token is not SIGMA (SIGMA).");
  await t.totalVerifiedBytes();
  const [mine, earned, total] = await Promise.all([p.staked(me), p.earned(me), p.totalStaked()]);
  if ($("overviewStake")) $("overviewStake").textContent = ethers.formatEther(mine) + " SIGMA";
  $("stats").textContent = `Your stake ${ethers.formatEther(mine)} SIGMA · Earned ${ethers.formatEther(earned)} SIGMA · Total staked ${ethers.formatEther(total)} SIGMA`;
}
async function deploy(art, args, id) {
  need(); await requireKaia(); log("Confirm deployment in your wallet…");
  const c = await new ethers.ContractFactory(art.abi, art.bytecode, signer).deploy(...args);
  await c.waitForDeployment(); const address = await c.getAddress();
  if (id) { $(id).value = address; $(id).dispatchEvent(new Event("input")); try { localStorage.setItem(id, address); } catch {} log(`Deployed ${id}: ${address}`); }
  return address;
}
async function poolAction(action) {
  const p = pool(), tokenAddress = await p.stakeToken();
  if (tokenAddress.toLowerCase() !== (await p.rewardToken()).toLowerCase()) throw new Error("Only SIGMA staking pools are supported.");
  const t = new ethers.Contract(tokenAddress, CONTRACTS.MineToken.abi, signer);
  if (await t.name() !== "SIGMA" || await t.symbol() !== "SIGMA") throw new Error("This is not the SIGMA pool.");
  if (RELAYER && $("gasless").checked) {
    if (action === "claim" && (await p.earned(me)) === 0n) return log("Nothing to claim yet.");
    const units = action === "claim" ? 0n : ethers.parseEther($("amount").value.trim() || "0");
    if (action !== "claim" && units <= 0n) throw new Error("Enter an amount above 0");
    const seconds = Math.round(Number($("days").value) * 86400);
    if (action === "fund" && !(seconds > 0)) throw new Error("Enter the number of days");
    const out = await ADAPTER.poolGasless({ ethers, signer, relayerUrl: RELAYER, pool: p, action, amount: units, seconds });
    return log(`${action} confirmed gaslessly (${out.txHash.slice(0, 10)}…)`);
  }
  if (action === "claim") {
    if ((await p.earned(me)) === 0n) return log("Nothing to claim yet.");
    await send(p, "claim");
  } else {
    const units = ethers.parseEther($("amount").value.trim() || "0");
    if (units <= 0n) throw new Error("Enter an amount above 0");
    if (action === "withdraw") await send(p, "withdraw", units);
    else {
      const seconds = Math.round(Number($("days").value) * 86400);
      if (action === "fund" && !(seconds > 0)) throw new Error("Enter the number of days");
      await send(t, "approve", await p.getAddress(), units);
      await (action === "fund" ? send(p, "fund", units, seconds) : send(p, "stake", units));
    }
  }
  log(`${action} confirmed`);
}
function stopMining() {
  run++; miningActive = false; [...cancels].forEach(c => c());
  $("rate").textContent = "Stopped";
  $("rateDetail").textContent = "Stopped";
  $("overviewMining").textContent = "Stopped";
  $("miningState").textContent = "Stopped";
  const native = window.Capacitor?.Plugins?.SigmaBackground;
  if (native) native.stop().catch(() => {});
  backgroundServiceActive = false;
  if (me) syncMiningPresence("Stopped").catch(() => {});
}
async function startMining() {
  stopMining(); need(); await requireKaia();
  // Fills the token field from the server (or config) when it is empty or invalid; addr() then explains clearly if none exists.
  await resolveToken();
  const miningToken = new ethers.Contract(addr("token"), CONTRACTS.MineToken.abi, signer);
  if (await miningToken.name() !== "SIGMA" || await miningToken.symbol() !== "SIGMA") throw new Error("Only SIGMA can be used for network mining.");
  await miningToken.totalVerifiedBytes();
  const statusResponse = await fetch(apiUrl("/api/network/status"), { cache: "no-store" });
  const verifierStatus = await statusResponse.json().catch(() => ({}));
  if (!statusResponse.ok) throw new Error(verifierStatus.error || "Network mining service is unavailable.");
  if (!verifierStatus.verifierConfigured || !verifierStatus.auditorsConfigured) {
    $("rate").textContent = "Network mining is awaiting verifier and auditor configuration";
    throw new Error("CPU mining is disabled. Configure the SIGMA network verifier, token address and at least two independent auditor addresses before issuing network mining proofs.");
  }
  const challengeResponse = await fetch(apiUrl("/api/network/challenge"), {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: me })
  });
  const challenge = await challengeResponse.json();
  if (!challengeResponse.ok) throw new Error(challenge.error || "Could not create a network task challenge.");
  const signature = await signer.signMessage(challenge.message);
  const taskResponse = await fetch(apiUrl("/api/network/tasks"), {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: me, challengeId: challenge.challengeId, signature })
  });
  const task = await taskResponse.json();
  if (!taskResponse.ok) throw new Error(task.error || "Could not create a network contribution task.");
  $("rate").textContent = "Network task issued · awaiting verified delivery";
  $("rateDetail").textContent = "Awaiting independently audited network delivery";
  $("overviewMining").textContent = "Task pending";
  $("miningState").textContent = "Network task pending";
  miningActive = true;
  currentTask = { taskId: task.taskId, wallet: me, expiresAt: task.expiresAt, token: await miningToken.getAddress() };
  currentProof = null; currentRenewalMessage = null; currentRenewalIssuedAt = null;
  if (verifierStatus.auditorsSkipped) currentTask.direct = true;
  try { localStorage.setItem("sigma.task", JSON.stringify(currentTask)); } catch {}
  watchTask();
  await startNativeBackgroundService().catch(error => console.warn("Foreground service could not start.", error));
  await syncMiningPresence("Network task pending");
  if (verifierStatus.auditorsSkipped) {
    log("Mining started. This device sends data to the SIGMA server, which counts it and signs the proof. No auditors are involved.");
    startDelivery(currentTask);
  } else log("Network task " + task.taskId + " issued. A registered node must deliver the task and two independent auditors must attest the same measured bytes. No CPU hashing is performed and no reward is issued from self-reported traffic.");
}

// ---- Auditor-free delivery ----
function startDelivery(task) {
  const bytes = Math.max(1, Number(window.APP_CONFIG.deliveryMB) || 32) * 1048576;
  const running = () => miningActive && currentTask?.taskId === task.taskId;
  const show = text => { if (running()) $("rate").textContent = $("rateDetail").textContent = $("miningState").textContent = text; };
  show("Mining started · sending data");
  if (running()) $("overviewMining").textContent = "Mining";
  SIGMA_DELIVERY.run({ url: apiUrl, wallet: task.wallet, taskId: task.taskId, running, progress: show, totalBytes: bytes })
    .then(done => { if (done && running()) { show("Delivery verified · proof ready"); return checkTask(); } })
    .catch(error => { if (running()) { show("Mining paused: " + error.message); fail(error); } });
}

// ---- Task tracking and proof submission ----
let currentTask = null, currentProof = null, currentRenewalMessage = null, currentRenewalIssuedAt = null, taskTimer = null;
function setProofUi(text, canSubmit, canRenew) {
  if ($("proofStatus")) $("proofStatus").textContent = text;
  if ($("submitProof")) $("submitProof").hidden = !canSubmit;
  if ($("renewProof")) $("renewProof").hidden = !canRenew;
}
function clearTask(text) {
  clearInterval(taskTimer); currentTask = currentProof = null; currentRenewalMessage = null; currentRenewalIssuedAt = null;
  try { localStorage.removeItem("sigma.task"); } catch {}
  setProofUi(text, false, false);
  window.dispatchEvent(new CustomEvent("sigma:holdings-refresh"));
}
function restoreTask() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem("sigma.task") || "null"); } catch {}
  if (saved?.wallet !== me && currentTask?.guest) return;
  clearInterval(taskTimer); currentTask = currentProof = null; currentRenewalMessage = null; currentRenewalIssuedAt = null;
  setProofUi("No open network task.", false, false);
  if (saved && saved.wallet === me) {
    currentTask = saved; watchTask();
    if (saved.direct && saved.expiresAt > Date.now() / 1000) { miningActive = true; startDelivery(saved); } // resume after a reload
  }
}
function watchTask() {
  clearInterval(taskTimer);
  checkTask().catch(error => setProofUi(error.message, false, false));
  taskTimer = setInterval(() => checkTask().catch(() => {}), 10000);
}
async function checkTask() {
  const task = currentTask;
  if (!task) return;
  const data = await api(`/api/network/tasks/status?wallet=${task.wallet}&taskId=${task.taskId}`);
  if (task !== currentTask) return;
  currentProof = data.proof ? { proof: data.proof, verifier: data.verifier, signature: data.signature } : null;
  currentRenewalMessage = data.renewalMessage || null; currentRenewalIssuedAt = data.renewalIssuedAt || null;
  if (data.proofStatus === "confirmed") { $("rateDetail").textContent = "Delivery verified and rewarded"; return clearTask("Proof confirmed on-chain."); }
  if (currentProof) $("rateDetail").textContent = "Delivery verified · submit the proof to receive SIGMA";
  else if (!task.direct) $("rateDetail").textContent = "Awaiting independently audited network delivery";
  if (currentProof) return setProofUi("Proof ready: " + data.proof.verifiedBytes.toLocaleString() + " verified bytes. Submit before " + new Date(data.proof.expiresAt * 1000).toLocaleTimeString() + ".", true, false);
  if (data.status === "expired" || data.status === "rejected") return clearTask("Task " + data.status + ". Start a new network contribution.");
  if (data.proofStatus === "expired" && task.wallet !== me) return setProofUi("The proof expired. Start a new network contribution.", false, false);
  if (data.proofStatus === "expired") return setProofUi("The proof expired. Renewing issues a new task that needs a fresh delivery.", false, true);
  setProofUi(task.direct ? "Delivering data for task " + task.taskId.slice(0, 10) + "…" : "Waiting for two auditors to attest task " + task.taskId.slice(0, 10) + "…", false, false);
}
async function submitProof() {
  need(); await requireKaia();
  if (!currentProof) throw new Error("No proof is ready yet.");
  const token = new ethers.Contract(currentTask.token, CONTRACTS.MineToken.abi, signer);
  const { proof, verifier, signature } = currentProof;
  await send(token, "submitNetworkProof", proof, verifier, signature);
  log("Proof confirmed. SIGMA reward transferred from the pre-minted reserve to your wallet.");
  clearTask("Proof confirmed on-chain.");
  $("overviewMining").textContent = "Reward confirmed"; $("miningState").textContent = "Reward confirmed";
  miningActive = false;
  await syncMiningPresence("Connected · idle");
  await refreshTokenStats();
}
async function renewProof() {
  need();
  if (!currentTask) throw new Error("There is no task to renew.");
  if (!currentRenewalMessage || !currentRenewalIssuedAt) {
    await checkTask();
    if (!currentRenewalMessage || !currentRenewalIssuedAt) throw new Error("No expired proof is ready to renew.");
  }
  const signature = await signer.signMessage(currentRenewalMessage);
  const renewed = await api("/api/network/renew", { wallet: currentTask.wallet, taskId: currentTask.taskId, issuedAt: currentRenewalIssuedAt, signature });
  currentTask = { ...currentTask, taskId: renewed.taskId, expiresAt: renewed.expiresAt };
  try { localStorage.setItem("sigma.task", JSON.stringify(currentTask)); } catch {}
  currentRenewalMessage = null; currentRenewalIssuedAt = null;
  const status = await api("/api/network/status");
  if (status.auditorsSkipped) { miningActive = true; startDelivery(currentTask); }
  await checkTask();
}

// ---- Live token statistics (read-only; works without a wallet) ----
async function refreshTokenStats() {
  const value = $("token").value.trim();
  if (!$("statSupply") || !ethers.isAddress(value)) return;
  const net = window.APP_CONFIG.networks[window.APP_CONFIG.defaultChainId || 8217];
  const provider = signer ? signer.provider : new ethers.JsonRpcProvider(net.rpcUrl, net.chainIdDecimal, { staticNetwork: true });
  const t = new ethers.Contract(value, CONTRACTS.MineToken.abi, provider);
  const [supply, cap, bytes, rate, interval] = await Promise.all([t.totalSupply(), t.maxSupply(), t.totalVerifiedBytes(), t.currentReward(), t.halvingInterval()]);
  const gib = 1073741824n, era = interval * gib, toHalving = era - (bytes % era);
  const trim = n => Number(ethers.formatEther(n)).toLocaleString(undefined, { maximumFractionDigits: 4 });
  $("statSupply").textContent = `${trim(supply)} / ${trim(cap)} SIGMA`;
  $("statBytes").textContent = (Number(bytes * 1000n / gib) / 1000).toLocaleString() + " GiB";
  $("statRate").textContent = trim(rate) + " SIGMA / GiB";
  $("statHalving").textContent = (Number(toHalving * 10n / gib) / 10).toLocaleString() + " GiB";
  if (me && $("statBalance")) $("statBalance").textContent = trim(await t.balanceOf(me)) + " SIGMA";
}

const on = (id, fn) => ($(id).onclick = async () => {
  const b = $(id); b.disabled = true;
  try { await fn(); await refresh(); } catch (e) { fail(e); } finally { b.disabled = false; }
});
on("connect", connect);
// The token constructor takes (name, symbol, halvingGiB, minSessionSeconds, minQualityBps). Mining proofs are
// rejected until a bandwidth silo is attached, so the silo is deployed and linked in the same flow.
on("deployToken", async () => {
  const address = await deploy(CONTRACTS.MineToken, ["SIGMA", "SIGMA", 210000n, 60, 7000], "token");
  const sigma = new ethers.Contract(address, CONTRACTS.MineToken.abi, signer);
  // The reference economics are 1 SIGMA per verified GiB; stop if the deployed contract disagrees.
  if (await sigma.INITIAL_SIGMA_PER_GIB() !== ethers.parseEther("1")) throw new Error("The deployed token does not issue 1 SIGMA per verified GiB.");
  log(`SIGMA (SIGMA) deployed: ${address}. Confirm the bandwidth silo deployment next…`);
  const siloAddress = await deploy(CONTRACTS.SigmaBandwidthSilo, [address, me], null);
  log("Confirm linking the bandwidth silo to SIGMA in your wallet…");
  await send(sigma, "setBandwidthSilo", siloAddress);
  window.dispatchEvent(new CustomEvent("sigma:holdings-refresh"));
  log(`SIGMA (SIGMA) deployed: ${address} · bandwidth silo ${siloAddress} linked.`);
});
on("deployPool", async () => {
  await resolveToken();
  const token = addr("token");
  const sigma = new ethers.Contract(token, CONTRACTS.MineToken.abi, signer);
  if (await sigma.name() !== "SIGMA" || await sigma.symbol() !== "SIGMA") throw new Error("Only SIGMA (SIGMA) can be used for staking.");
  await sigma.totalVerifiedBytes();
  const forwarder = await deploy(CONTRACTS.MinerForwarder, [], null);
  const poolAddress = await deploy(CONTRACTS.StakePool, [token, token, me, forwarder], "pool");
  log(`SIGMA staking pool deployed: ${poolAddress}`);
});
for (const action of ["stake", "withdraw", "claim", "fund"]) on(action, () => poolAction(action));
on("refreshPool", async () => { need(); addr("pool"); });
on("submitProof", submitProof);
on("renewProof", renewProof);
if ($("gaslessRow")) $("gaslessRow").hidden = !RELAYER;
$("token").addEventListener("input", () => refreshTokenStats().catch(() => {}));
// Load the configured token address on page load, so it is present before the wallet connects.
resolveToken().catch(() => {});
refreshTokenStats().catch(() => {});
const startNetworkMining = () => startMining().catch(e => { stopMining(); fail(e); });
$("start").onclick = startNetworkMining;
$("startMiningButton").onclick = startNetworkMining;
$("stop").onclick = stopMining;
$("stopMiningButton").onclick = stopMining;
setInterval(() => {
  refresh().catch(() => {});
  refreshTokenStats().catch(() => {});
  if (me) syncMiningPresence(miningActive ? (navigator.onLine ? "Network task active" : "Offline · waiting for connection") : "Connected · idle").catch(() => {});
}, 30000);
window.addEventListener("online", () => { if (me) syncMiningPresence(miningActive ? "Network task active" : "Connected · idle").catch(() => {}); });
window.addEventListener("offline", () => { if (me) syncMiningPresence("Offline · waiting for connection").catch(() => {}); });
const restoreWallet = () => syncWallet().catch(() => {});
SIGMA_WALLET.waitForProvider(3000).then(injected => { if (injected) restoreWallet(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") restoreWallet(); });
window.addEventListener("pageshow", restoreWallet);
