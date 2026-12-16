const $ = id => document.getElementById(id);
const RELAYER = (window.APP_CONFIG && window.APP_CONFIG.relayerUrl || "").replace(/\/$/, "");
if (RELAYER) $("gaslessBox").hidden = false;
let signer, me, run = 0, queue = Promise.resolve();
const cancels = new Set();
const log = m => ($("log").textContent = m);
const fail = e => log("Error: " + (e.shortMessage || e.message));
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
async function connect() {
  if (!window.ethereum) throw new Error("No browser wallet found. Install MetaMask or another EVM wallet.");
  const provider = new ethers.BrowserProvider(window.ethereum, "any", { cacheTimeout: -1 });
  await provider.send("eth_requestAccounts", []);
  signer = await provider.getSigner(); me = await signer.getAddress();
  const id = await requireKaia();
  $("account").textContent = `${me.slice(0, 6)}…${me.slice(-4)} on Kaia chain ${id}`;
  window.ethereum.on?.("accountsChanged", () => location.reload());
  window.ethereum.on?.("chainChanged", () => location.reload());
  await refresh();
}
async function refresh() {
  if (!signer || !ethers.isAddress($("pool").value.trim())) return;
  const p = pool(), tokenAddress = await p.stakeToken();
  if (tokenAddress.toLowerCase() !== (await p.rewardToken()).toLowerCase()) throw new Error("Pool is not configured exclusively for Collective.");
  const t = new ethers.Contract(tokenAddress, CONTRACTS.MineToken.abi, signer);
  if (await t.name() !== "Collective" || await t.symbol() !== "CLT") throw new Error("Pool token is not Collective (CLT).");
  const [mine, earned, total] = await Promise.all([p.staked(me), p.earned(me), p.totalStaked()]);
  $("stats").textContent = `Your stake ${ethers.formatEther(mine)} CLT · Earned ${ethers.formatEther(earned)} CLT · Total staked ${ethers.formatEther(total)} CLT`;
}
async function deploy(art, args, id) {
  need(); await requireKaia(); log("Confirm deployment in your wallet…");
  const c = await new ethers.ContractFactory(art.abi, art.bytecode, signer).deploy(...args);
  await c.waitForDeployment(); const address = await c.getAddress();
  if (id) { $(id).value = address; try { localStorage.setItem(id, address); } catch {} log(`Deployed ${id}: ${address}`); }
  return address;
}
async function poolAction(action) {
  const p = pool(), tokenAddress = await p.stakeToken();
  if (tokenAddress.toLowerCase() !== (await p.rewardToken()).toLowerCase()) throw new Error("Only Collective staking pools are supported.");
  const t = new ethers.Contract(tokenAddress, CONTRACTS.MineToken.abi, signer);
  if (await t.name() !== "Collective" || await t.symbol() !== "CLT") throw new Error("This is not the Collective pool.");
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
function solve(work, threads, contractChallenge, onHashes) {
  return new Promise((resolve, reject) => {
    const workers = [], base = BigInt(ethers.hexlify(ethers.randomBytes(16)));
    const finish = v => { workers.forEach(w => w.terminate()); clearInterval(timer); cancels.delete(stop); resolve(v); };
    const stop = () => finish(null); cancels.add(stop);
    const timer = setInterval(async () => { try { if ((await contractChallenge()) !== work.challenge) finish(null); } catch {} }, 3000);
    for (let i = 0; i < threads; i++) {
      const w = new Worker("worker.js");
      w.onmessage = ({ data }) => data.nonce ? finish(BigInt(data.nonce)) : onHashes(data.hashes);
      w.onerror = e => { finish(null); reject(new Error(e.message || "Worker failed")); };
      w.postMessage({ ...work, start: (base + BigInt(i)).toString(), step: threads }); workers.push(w);
    }
  });
}
async function relayerApi(path, body) {
  const r = await fetch(RELAYER + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Relayer returned ${r.status}`); return j;
}
async function claimGasless(t, nonce, challenge) {
  const fee = Number($("feePct").value);
  if (!(fee >= 0 && fee <= 25)) throw new Error("Relayer fee must be between 0 and 25 percent");
  const info = await relayerApi(`/info?token=${t.address}`);
  const feeBps = Math.max(Math.round(fee * 100), info.minFeeBps);
  if (feeBps > 2500) throw new Error("Relayer fee exceeds the 25% client limit");
  const d = await t.contract.eip712Domain(), chainId = (await signer.provider.getNetwork()).chainId;
  const deadline = Math.floor(Date.now() / 1000) + 600;
  const signature = await signer.signTypedData(ADAPTER.gaslessDomain(d[1], chainId, t.address), ADAPTER.GASLESS_TYPES,
    { miner: me, nonce, challenge, feeBps, deadline });
  return relayerApi("/relay", { token: t.address, miner: me, nonce: nonce.toString(), feeBps, deadline, signature });
}
function stopMining() { run++; [...cancels].forEach(c => c()); $("rate").textContent = "Stopped"; }
async function startMining() {
  stopMining(); need(); await requireKaia(); const id = run, address = addr("token"), threads = Math.max(1, (navigator.hardwareConcurrency || 2) - 1);
  const t = await ADAPTER.detect(ethers, address, signer);
  if (!t || await t.contract.name() !== "Collective" || await t.contract.symbol() !== "CLT") throw new Error("Only the deployed Collective (CLT) token can be mined.");
  let claimed = 0;
  while (id === run) {
    if ((await t.reward()) === 0n) { $("rate").textContent = "Collective supply fully mined."; return; }
    const [challenge, target] = await Promise.all([t.challenge(), t.target()]);
    let hashes = 0, started = Date.now();
    $("rate").textContent = `Collective mining · ${claimed} rewards`;
    const nonce = await solve({ challenge, target: target.toString(), address: me }, threads, t.challenge, h => {
      hashes += h; $("rate").textContent = `Collective · ${Math.round(hashes / ((Date.now() - started) / 1000 || 1))} H/s · ${claimed} rewards`;
    });
    if (id !== run) return;
    if (nonce === null) continue;
    const free = RELAYER && $("gasless").checked && t.gasless;
    $("rate").textContent = free ? "Solution found · sign to submit gaslessly" : "Solution found · confirm transaction";
    const [method, args] = t.submit(nonce, challenge, me);
    await (queue = queue.catch(() => {}).then(() => id !== run ? null : free ? claimGasless(t, nonce, challenge) : send(t.contract, method, ...args)));
    if (id !== run) return;
    claimed++; log(`Collective mining reward confirmed (${claimed})`);
  }
}
const on = (id, fn) => ($(id).onclick = async () => {
  const b = $(id); b.disabled = true;
  try { await fn(); await refresh(); } catch (e) { fail(e); } finally { b.disabled = false; }
});
on("connect", connect);
on("deployToken", async () => {
  const address = await deploy(CONTRACTS.MineToken, ["Collective", "CLT", ethers.parseEther("21000000"), ethers.parseEther("50"), 210000n, 60n, 22], "token");
  log(`Collective (CLT) deployed: ${address}`);
});
on("deployPool", async () => {
  const token = addr("token");
  const clt = new ethers.Contract(token, CONTRACTS.MineToken.abi, signer);
  if (await clt.name() !== "Collective" || await clt.symbol() !== "CLT") throw new Error("Only Collective (CLT) can be used for staking.");
  const forwarder = await deploy(CONTRACTS.MinerForwarder, [], null);
  const poolAddress = await deploy(CONTRACTS.StakePool, [token, token, me, forwarder], "pool");
  log(`Collective staking pool deployed: ${poolAddress}`);
});
for (const action of ["stake", "withdraw", "claim", "fund"]) on(action, () => poolAction(action));
$("start").onclick = () => startMining().catch(e => { stopMining(); fail(e); });
$("stop").onclick = stopMining;
setInterval(() => refresh().catch(() => {}), 15000);
