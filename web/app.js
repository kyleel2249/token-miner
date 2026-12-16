const $ = id => document.getElementById(id);
const ERC20 = ["function approve(address,uint256) returns (bool)", "function decimals() view returns (uint8)"];
const RELAYER = (window.APP_CONFIG && window.APP_CONFIG.relayerUrl || "").replace(/\/$/, "");
if (RELAYER) $("gaslessBox").hidden = false;
let signer, me, run = 0, queue = Promise.resolve();
const cancels = new Set();

const log = m => ($("log").textContent = m);
const fail = e => log("Error: " + (e.shortMessage || e.message));
for (const id of ["token", "pool", "extra"]) {
  try { $(id).value = localStorage.getItem(id) || ""; } catch {}
  $(id).onchange = () => { save(id); stopMining(); };
}
function save(id) { try { localStorage.setItem(id, $(id).value.trim()); } catch {} }

function need() { if (!signer) throw new Error("Connect your wallet first"); }
function addr(id) {
  const v = $(id).value.trim();
  if (!ethers.isAddress(v)) throw new Error(`Enter a valid ${id} address`);
  return v;
}
function contract(art, id) { need(); return new ethers.Contract(addr(id), art.abi, signer); }
const token = () => contract(CONTRACTS.MineToken, "token");
const pool = () => contract(CONTRACTS.StakePool, "pool");
// Headroom: rewards accrued between estimate and mining can add a storage write
async function send(c, method, ...args) {
  const gas = await c[method].estimateGas(...args);
  return (await c[method](...args, { gasLimit: gas + 60000n })).wait();
}

async function connect() {
  if (!window.ethereum) throw new Error("No browser wallet found. Install one such as MetaMask.");
  const provider = new ethers.BrowserProvider(window.ethereum, "any", { cacheTimeout: -1 });
  await provider.send("eth_requestAccounts", []);
  signer = await provider.getSigner();
  me = await signer.getAddress();
  $("account").textContent = `${me.slice(0, 6)}…${me.slice(-4)} on chain ${(await provider.getNetwork()).chainId}`;
  window.ethereum.on?.("accountsChanged", () => location.reload());
  window.ethereum.on?.("chainChanged", () => location.reload());
  await refresh();
}

async function refresh() {
  if (!signer || !ethers.isAddress($("pool").value.trim())) return;
  const p = pool();
  const st = new ethers.Contract(await p.stakeToken(), ERC20, signer), rw = new ethers.Contract(await p.rewardToken(), ERC20, signer);
  const [sd, rd, mine, earned, total] = await Promise.all([st.decimals(), rw.decimals(), p.staked(me), p.earned(me), p.totalStaked()]);
  $("stats").textContent = `Your stake ${ethers.formatUnits(mine, sd)} · Earned ${ethers.formatUnits(earned, rd)} · Total staked ${ethers.formatUnits(total, sd)}`;
}

async function deploy(art, args, id) {
  need();
  log("Confirm the deployment in your wallet…");
  const c = await new ethers.ContractFactory(art.abi, art.bytecode, signer).deploy(...args);
  await c.waitForDeployment();
  const address = await c.getAddress();
  if (id) { $(id).value = address; save(id); log(`Deployed ${id} at ${address}`); }
  return address;
}

async function poolAction(action) {
  const p = pool();
  if (RELAYER && $("gasless").checked) {
    // Gasless: sign (including the token approval when supported) and let the relayer pay
    if (action === "claim" && (await p.earned(me)) === 0n) return log("Nothing to claim yet. Wait for another block.");
    const t = new ethers.Contract(await p[action === "fund" ? "rewardToken" : "stakeToken"](), ERC20, signer);
    const units = action === "claim" ? 0n : ethers.parseUnits($("amount").value.trim() || "0", await t.decimals());
    if (action !== "claim" && units <= 0n) throw new Error("Enter an amount above 0");
    const seconds = Math.round(Number($("days").value) * 86400);
    if (action === "fund" && !(seconds > 0)) throw new Error("Enter the number of days");
    log("Sign in your wallet (no gas)…");
    const out = await ADAPTER.poolGasless({ ethers, signer, relayerUrl: RELAYER, pool: p, action, amount: units, seconds });
    return log(`${action} confirmed gaslessly (${out.txHash.slice(0, 10)}…)`);
  }
  if (action === "claim") {
    if ((await p.earned(me)) === 0n) return log("Nothing to claim yet. Wait for another block.");
    await send(p, "claim");
  } else {
    const t = new ethers.Contract(await p[action === "fund" ? "rewardToken" : "stakeToken"](), ERC20, signer);
    const units = ethers.parseUnits($("amount").value.trim() || "0", await t.decimals());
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
    const stop = () => finish(null);
    cancels.add(stop);
    const timer = setInterval(async () => {
      try { if ((await contractChallenge()) !== work.challenge) finish(null); } catch {}
    }, 3000);
    for (let i = 0; i < threads; i++) {
      const w = new Worker("worker.js");
      w.onmessage = ({ data }) => data.nonce ? finish(BigInt(data.nonce)) : onHashes(data.hashes);
      w.onerror = e => { finish(null); reject(new Error(e.message || "Worker failed")); };
      w.postMessage({ ...work, start: (base + BigInt(i)).toString(), step: threads });
      workers.push(w);
    }
  });
}

async function relayerApi(path, body) {
  const r = await fetch(RELAYER + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Relayer returned ${r.status}`);
  return j;
}
// Signs (no gas, no transaction) and hands the solution to the relayer, which pays for it
async function claimGasless(t, nonce, challenge) {
  const fee = Number($("feePct").value);
  if (!(fee >= 0 && fee <= 25)) throw new Error("Relayer fee must be between 0 and 25 percent");
  const info = await relayerApi(`/info?token=${t.address}`);
  const feeBps = Math.max(Math.round(fee * 100), info.minFeeBps);
  if (feeBps > 2500) throw new Error(`Relayer requires ${info.minFeeBps / 100}%, above the 25% limit`);
  const d = await t.contract.eip712Domain(), chainId = (await signer.provider.getNetwork()).chainId;
  const deadline = Math.floor(Date.now() / 1000) + 600;
  const signature = await signer.signTypedData(ADAPTER.gaslessDomain(d[1], chainId, t.address), ADAPTER.GASLESS_TYPES,
    { miner: me, nonce, challenge, feeBps, deadline });
  return relayerApi("/relay", { token: t.address, miner: me, nonce: nonce.toString(), feeBps, deadline, signature });
}

function stopMining() { run++; [...cancels].forEach(c => c()); $("rate").textContent = "Stopped"; }

async function startMining() {
  stopMining(); need();
  const id = run;
  const typed = [$("token").value, ...$("extra").value.split(/[\s,]+/)].map(v => v.trim()).filter(Boolean);
  const bad = typed.find(v => !ethers.isAddress(v));
  if (bad) throw new Error(`Not a valid address: ${bad}`);
  const list = [...new Set(typed.map(v => ethers.getAddress(v)))];
  if (!list.length) throw new Error("Enter at least one token address");
  const threads = Math.max(1, Math.floor(((navigator.hardwareConcurrency || 2) - 1) / list.length));
  const status = {};
  const show = (a, text) => {
    if (id !== run) return;
    status[a] = `${a.slice(0, 6)}…${a.slice(-4)}: ${text}`;
    $("rate").textContent = Object.values(status).join("\n");
  };
  await Promise.all(list.map(async address => {
    let claimed = 0;
    try {
      const t = await ADAPTER.detect(ethers, address, signer);
      if (!t) return show(address, "not mineable, skipped");
      while (id === run) {
        if ((await t.reward()) === 0n) return show(address, "supply exhausted");
        const [challenge, target] = await Promise.all([t.challenge(), t.target()]);
        if (id !== run) return;
        let hashes = 0; const t0 = Date.now();
        show(address, `mining, ${claimed} claimed`);
        const nonce = await solve({ challenge, target: target.toString(), address: me }, threads, t.challenge, h => {
          hashes += h;
          show(address, `${Math.round(hashes / ((Date.now() - t0) / 1000 || 1))} H/s, ${claimed} claimed`);
        });
        if (id !== run) return;
        if (nonce === null) continue;
        const free = RELAYER && $("gasless").checked && t.gasless;
        show(address, free ? "solution found, sign in your wallet (no gas)" : "solution found, confirm in your wallet");
        const [method, args] = t.submit(nonce, challenge, me);
        // one wallet prompt at a time; skip work queued before Stop
        await (queue = queue.catch(() => {}).then(() => (id !== run ? null : free ? claimGasless(t, nonce, challenge) : send(t.contract, method, ...args))));
        if (id !== run) return;
        claimed++; log(`Block reward claimed (${claimed}) from ${address}`);
      }
    } catch (e) { show(address, `stopped: ${e.shortMessage || e.message}`); }
  }));
}

const on = (id, fn) => ($(id).onclick = async () => {
  const b = $(id); b.disabled = true;
  try { await fn(); await refresh(); } catch (e) { fail(e); } finally { b.disabled = false; }
});
on("connect", connect);
on("deployToken", () => {
  const bits = Number($("bits").value);
  if (!(bits >= 1 && bits <= 200)) throw new Error("Difficulty bits must be 1 to 200");
  return deploy(CONTRACTS.MineToken, [$("name").value, $("symbol").value, ethers.parseEther("21000000"), ethers.parseEther("50"), 210000n, 60n, bits], "token");
});
// The forwarder is what lets stakers use the pool without gas; the connected wallet owns the pool
async function deployPoolWithForwarder(stake, reward) {
  const forwarder = await deploy(CONTRACTS.MinerForwarder, [], null);
  return deploy(CONTRACTS.StakePool, [stake, reward, me, forwarder], "pool");
}
on("deployPool", () => {
  const reward = addr("token"), stake = $("stakeToken").value.trim() ? addr("stakeToken") : reward;
  return deployPoolWithForwarder(stake, reward);
});
for (const a of ["stake", "withdraw", "claim", "fund"]) on(a, () => poolAction(a));
$("start").onclick = () => startMining().catch(e => { stopMining(); fail(e); });
$("stop").onclick = stopMining;
setInterval(() => refresh().catch(() => {}), 15000);
