const $ = id => document.getElementById(id);
const RELAYER = (window.APP_CONFIG && window.APP_CONFIG.relayerUrl || "").replace(/\/$/, "");

let signer, me, run = 0, queue = Promise.resolve();
const cancels = new Set();
const log = m => ($("log").textContent = m);
const fail = e => log("Error: " + (e.shortMessage || e.message));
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
    "event NetworkContributionMined(bytes32 indexed taskId,address indexed miner,address indexed verifier,uint256 verifiedBytes,uint32 durationSeconds,uint16 qualityBps,uint256 reward,uint256 totalVerifiedBytes,uint256 referenceMusdMicros)"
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
  const eventTopic = ethers.id("NetworkContributionMined(bytes32,address,address,uint256,uint32,uint16,uint256,uint256,uint256)");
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
  try { $(id).value = localStorage.getItem(id) || ""; } catch {}
  $(id).onchange = () => { try { localStorage.setItem(id, $(id).value.trim()); } catch {} stopMining(); };
}
function need() { if (!signer) throw new Error("Connect your wallet first"); }
function addr(id) { const v = $(id).value.trim(); if (!ethers.isAddress(v)) throw new Error(`Enter a valid ${id} address`); return v; }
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
async function switchToKaia() {
  const net = window.APP_CONFIG.networks[window.APP_CONFIG.defaultChainId || 8217];
  try { await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: net.chainId }] }); }
  catch (error) {
    if (error.code !== 4902) throw error;
    await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId: net.chainId, chainName: net.name, nativeCurrency: net.nativeCurrency, rpcUrls: [net.rpcUrl], blockExplorerUrls: [net.explorerUrl] }] });
  }
}
async function useWallet(provider) {
  signer = await provider.getSigner(); me = await signer.getAddress();
  const id = Number((await provider.getNetwork()).chainId);
  $("account").textContent = `${me.slice(0, 6)}…${me.slice(-4)} on Kaia chain ${id}`;
  if ($("networkName")) $("networkName").textContent = window.APP_CONFIG.networks[id]?.name || "Chain " + id;
  restoreTask();
}
function disconnectUi(reason) {
  stopMining(); signer = me = undefined;
  $("account").textContent = "Not connected";
  if ($("networkName")) $("networkName").textContent = "—";
  log(reason);
}
// Never reload the page on wallet events: the mUSD panel deliberately switches to Linea mid-flow.
let walletEventsBound = false;
function bindWalletEvents() {
  if (walletEventsBound || !window.ethereum?.on) return;
  walletEventsBound = true;
  const restore = async () => {
    const accounts = await window.ethereum.request({ method: "eth_accounts" });
    if (!accounts?.length) return disconnectUi("Wallet disconnected.");
    const provider = new ethers.BrowserProvider(window.ethereum, "any", { cacheTimeout: -1 });
    if (![8217n, 1001n].includes((await provider.getNetwork()).chainId)) return disconnectUi("Wallet is on another network. Connect again to return to Kaia.");
    await useWallet(provider); await refresh(); await syncMiningPresence(miningActive ? "Network task active" : "Connected · idle");
  };
  window.ethereum.on("accountsChanged", () => { stopMining(); restore().catch(fail); });
  window.ethereum.on("chainChanged", () => restore().catch(fail));
}
async function connect() {
  if (!window.ethereum) throw new Error("No browser wallet found. Install MetaMask or another EVM wallet.");
  const provider = new ethers.BrowserProvider(window.ethereum, "any", { cacheTimeout: -1 });
  await provider.send("eth_requestAccounts", []);
  if (![8217n, 1001n].includes((await provider.getNetwork()).chainId)) await switchToKaia();
  await useWallet(provider);
  await requireKaia();
  bindWalletEvents();
  await syncMiningPresence("Connected · idle");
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
  const status = await api("/api/network/status");
  if (!$("token").value.trim() && status.tokenAddress) { $("token").value = status.tokenAddress; $("token").dispatchEvent(new Event("input")); }
  const miningToken = new ethers.Contract(addr("token"), CONTRACTS.MineToken.abi, signer);
  if (await miningToken.name() !== "SIGMA" || await miningToken.symbol() !== "SIGMA") throw new Error("Only SIGMA can be used for network mining.");
  await miningToken.totalVerifiedBytes();
  if (!status.verifierConfigured || !status.auditorsConfigured) {
    $("rate").textContent = "Network mining is awaiting verifier and auditor configuration";
    throw new Error("CPU mining is disabled. Configure the SIGMA network verifier, token address and at least two independent auditor addresses before issuing network mining proofs.");
  }
  if (status.tokenAddress && status.tokenAddress !== ethers.getAddress(addr("token"))) throw new Error("This server issues proofs for a different SIGMA token (" + status.tokenAddress + ").");
  if (Number((await signer.provider.getNetwork()).chainId) !== status.chainId) throw new Error("Switch your wallet to Kaia chain " + status.chainId + " for network mining.");
  const challenge = await api("/api/network/challenge", { wallet: me });
  const signature = await signer.signMessage(challenge.message);
  const task = await api("/api/network/tasks", { wallet: me, challengeId: challenge.challengeId, signature });
  currentTask = { taskId: task.taskId, wallet: me, token: addr("token") };
  try { localStorage.setItem("sigma.task", JSON.stringify(currentTask)); } catch {}
  $("rate").textContent = "Network task issued · awaiting verified delivery";
  $("rateDetail").textContent = "Awaiting independently audited network delivery";
  $("overviewMining").textContent = "Task pending";
  $("miningState").textContent = "Network task pending";
  miningActive = true;
  watchTask();
  await startNativeBackgroundService().catch(error => console.warn("Foreground service could not start.", error));
  await syncMiningPresence("Network task pending");
  log("Network task " + task.taskId + " issued. A registered node must deliver the task and two independent auditors must attest the same measured bytes. No CPU hashing is performed and no reward is issued from self-reported traffic.");
}

// ---- Task tracking and proof submission ----
let currentTask = null, currentProof = null, taskTimer = null;
function setProofUi(text, canSubmit, canRenew) {
  if ($("proofStatus")) $("proofStatus").textContent = text;
  if ($("submitProof")) $("submitProof").hidden = !canSubmit;
  if ($("renewProof")) $("renewProof").hidden = !canRenew;
}
function clearTask(text) {
  clearInterval(taskTimer); currentTask = currentProof = null;
  try { localStorage.removeItem("sigma.task"); } catch {}
  setProofUi(text, false, false);
}
function restoreTask() {
  clearInterval(taskTimer); currentTask = currentProof = null;
  setProofUi("No open network task.", false, false);
  try {
    const saved = JSON.parse(localStorage.getItem("sigma.task") || "null");
    if (saved?.wallet === me) { currentTask = saved; watchTask(); }
  } catch {}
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
  if (currentProof) return setProofUi("Proof ready: " + data.proof.verifiedBytes.toLocaleString() + " verified bytes. Submit before " + new Date(data.proof.expiresAt * 1000).toLocaleTimeString() + ".", true, false);
  if (data.status === "expired" || data.status === "rejected") return clearTask("Task " + data.status + ". Start a new network contribution.");
  if (data.proofStatus === "confirmed") return clearTask("Proof confirmed on-chain.");
  $("rateDetail").textContent = "Delivery verified and rewarded";
  if (data.proofStatus === "expired") return setProofUi("The proof expired before submission. You can renew it for 24 hours.", false, true);
  setProofUi("Waiting for two auditors to attest task " + task.taskId.slice(0, 10) + "…", false, false);
}
async function submitProof() {
  need(); await requireKaia();
  if (!currentProof) throw new Error("No proof is ready yet.");
  const token = new ethers.Contract(currentTask.token, CONTRACTS.MineToken.abi, signer);
  const { proof, verifier, signature } = currentProof;
  if (RELAYER && $("gasless")?.checked) {
    const out = await ADAPTER.relayProof({ relayerUrl: RELAYER, token: currentTask.token, proof, verifier, signature });
    log("Proof confirmed gaslessly (" + out.txHash.slice(0, 10) + "…)");
  } else {
    await send(token, "submitNetworkProof", proof, verifier, signature);
    log("Proof confirmed. SIGMA reward minted to your wallet.");
  }
  clearTask("Proof confirmed on-chain.");
  $("overviewMining").textContent = "Reward confirmed"; $("miningState").textContent = "Reward confirmed";
  miningActive = false;
  await syncMiningPresence("Connected · idle");
  await refreshTokenStats();
}
async function renewProof() {
  need();
  if (!currentTask) throw new Error("There is no task to renew.");
  await api("/api/network/renew", { wallet: currentTask.wallet, taskId: currentTask.taskId });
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
on("deployToken", async () => {
  const address = await deploy(CONTRACTS.MineToken, ["SIGMA", "SIGMA", ethers.parseEther("21000000"), ethers.parseEther("50"), 210000n, 60, 7000], "token");
  log(`SIGMA (SIGMA) deployed: ${address}`);
});
on("deployPool", async () => {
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
if (window.ethereum) {
  window.ethereum.request({ method: "eth_accounts" }).then(async accounts => {
    if (!accounts?.length) return;
    const provider = new ethers.BrowserProvider(window.ethereum, "any", { cacheTimeout: -1 });
    if (![8217n, 1001n].includes((await provider.getNetwork()).chainId)) return;
    await useWallet(provider);
    bindWalletEvents();
    await syncMiningPresence("Connected · idle");
    await refresh().catch(() => {});
  }).catch(() => {});
}
