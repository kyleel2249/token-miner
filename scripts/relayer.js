// Gas-sponsoring relayer for MineToken. Miners find work and sign an EIP-712 message; the relayer pays gas
// and keeps the (miner-chosen, contract-capped) fee. The relayer key never signs anything for miners.
const http = require("http");
const { ethers } = require("ethers");

const MAX_FEE_BPS = 5000;
const ABI = [
  "function challenge() view returns (bytes32)", "function difficultyTarget() view returns (uint256)",
  "function currentReward() view returns (uint256)", "function name() view returns (string)", "function symbol() view returns (string)",
  "function mineWithSig(address,uint256,uint256,uint256,bytes)",
  "function eip712Domain() view returns (bytes1,string,string,uint256,address,bytes32,uint256[])",
];
const bad = (status, error) => Object.assign(new Error(error), { status });

const FORWARDER_ABI = [
  "function execute((address from,address to,uint256 value,uint256 gas,uint48 deadline,bytes data,bytes signature) request) payable",
  "function verify((address from,address to,uint256 value,uint256 gas,uint48 deadline,bytes data,bytes signature) request) view returns (bool)",
  "function nonces(address) view returns (uint256)",
  "function eip712Domain() view returns (bytes1,string,string,uint256,address,bytes32,uint256[])",
];
const POOL_ABI = [
  "function trustedForwarder() view returns (address)", "function stakeToken() view returns (address)", "function rewardToken() view returns (address)",
  "function stake(uint256)", "function stakeWithPermit(uint256,uint256,uint8,bytes32,bytes32)", "function withdraw(uint256)",
  "function claim()", "function fund(uint256,uint256)", "function fundWithPermit(uint256,uint256,uint256,uint8,bytes32,bytes32)",
];
// Only user-level pool actions are sponsored. Ownership transfers and anything else are refused.
const SPONSORED = new Set(["stake", "stakeWithPermit", "withdraw", "claim", "fund", "fundWithPermit"]);

function createRelayer({ wallet, tokens = [], pools = [], minFeeBps = 0, maxForwardGas = 600000n, minBalance = 0n, maxGas = 400000n, maxPerMinerPerHour = 120,
  maxPerMinute = 60, maxDeadlineSeconds = 3600, now = () => Date.now() }) {
  if (!tokens.length && !pools.length) throw new Error("Configure the Collective RELAYER_TOKENS and/or RELAYER_POOLS address.");
  if (tokens.length > 1 || pools.length > 1) throw new Error("Collective relayer accepts only one CLT token and one CLT pool.");
  const allowed = new Map(tokens.map(t => [ethers.getAddress(t), new ethers.Contract(t, ABI, wallet)]));
  const poolIface = new ethers.Interface(POOL_ABI);
  const allowedPools = new Map(pools.map(a => [ethers.getAddress(a), new ethers.Contract(a, POOL_ABI, wallet)]));
  const forwarders = new Map(); // pool address -> forwarder contract, read from the pool itself
  const forwarderFor = async addr => {
    if (!ethers.isAddress(addr || "")) throw bad(400, "Invalid pool address");
    const key = ethers.getAddress(addr), pool = allowedPools.get(key);
    if (!pool) throw bad(403, "Pool is not sponsored by this relayer");
    if (!forwarders.has(key)) {
      const [stakeAddress, rewardAddress] = await Promise.all([pool.stakeToken(), pool.rewardToken()]);
      if (stakeAddress.toLowerCase() !== rewardAddress.toLowerCase()) throw bad(422, "Pool must stake and reward only Collective (CLT).");
      const clt = new ethers.Contract(stakeAddress, ["function name() view returns(string)", "function symbol() view returns(string)"], wallet);
      if (await clt.name() !== "Collective" || await clt.symbol() !== "CLT") throw bad(422, "Pool is not a Collective (CLT) pool.");
      const f = await pool.trustedForwarder();
      if (f === ethers.ZeroAddress) throw bad(422, "Pool has no trusted forwarder");
      forwarders.set(key, new ethers.Contract(f, FORWARDER_ABI, wallet));
    }
    return forwarders.get(key);
  };
  const seen = new Map(), all = [];
  let queue = Promise.resolve();

  // Sliding-window limits protect the relayer's gas budget from a single miner or a flood
  function limit(miner) {
    const t = now(), cut = t - 3600000;
    while (all.length && all[0] < t - 60000) all.shift();
    const mine = (seen.get(miner) || []).filter(x => x > cut);
    if (all.length >= maxPerMinute) throw bad(429, "Relayer busy, retry shortly");
    if (mine.length >= maxPerMinerPerHour) throw bad(429, "Hourly limit for this miner reached");
    mine.push(t); all.push(t); seen.set(miner, mine);
  }
  const token = addr => {
    if (!ethers.isAddress(addr || "")) throw bad(400, "Invalid token address");
    const c = allowed.get(ethers.getAddress(addr));
    if (!c) throw bad(403, "Token is not sponsored by this relayer");
    return c;
  };
  async function assertCollective(c) {
    if (await c.name() !== "Collective" || await c.symbol() !== "CLT") throw bad(403, "Only Collective (CLT) is supported.");
  }

  async function info(addr) {
    const c = token(addr);
    await assertCollective(c);
    const [challenge, target, reward, domain, network] = await Promise.all([
      c.challenge(), c.difficultyTarget(), c.currentReward(), c.eip712Domain(), wallet.provider.getNetwork()]);
    if (Number(network.chainId) !== 8217 && Number(network.chainId) !== 1001) throw bad(403, "Collective relayer only supports Kaia and Kairos.");
    return { token: await c.getAddress(), relayer: await wallet.getAddress(), chainId: Number(network.chainId),
      name: domain[1], version: domain[2], challenge, target: target.toString(), reward: reward.toString(),
      minFeeBps, maxFeeBps: MAX_FEE_BPS };
  }

  async function relay(body) {
    const c = token(body?.token);
    await assertCollective(c);
    const [chain] = await Promise.all([wallet.provider.getNetwork()]);
    if (![8217n, 1001n].includes(chain.chainId)) throw bad(403, "Collective relayer only supports Kaia and Kairos.");
    if (!ethers.isAddress(body.miner || "")) throw bad(400, "Invalid miner address");
    if (!/^\d{1,78}$/.test(String(body.nonce))) throw bad(400, "Invalid nonce");
    if (!/^\d{1,5}$/.test(String(body.feeBps))) throw bad(400, "Invalid feeBps");
    if (!/^\d{1,12}$/.test(String(body.deadline))) throw bad(400, "Invalid deadline");
    if (!/^0x([0-9a-fA-F]{2}){1,2048}$/.test(body.signature || "")) throw bad(400, "Invalid signature");
    const miner = ethers.getAddress(body.miner), nonce = BigInt(body.nonce), feeBps = BigInt(body.feeBps), deadline = BigInt(body.deadline);
    if (feeBps > BigInt(MAX_FEE_BPS)) throw bad(400, "Fee above contract maximum");
    if (feeBps < BigInt(minFeeBps)) throw bad(402, `Fee below this relayer's minimum of ${minFeeBps} bps`);
    const sec = BigInt(Math.floor(now() / 1000));
    if (deadline < sec + 10n) throw bad(400, "Deadline too close or in the past");
    if (deadline > sec + BigInt(maxDeadlineSeconds)) throw bad(400, "Deadline too far in the future");

    limit(miner);
    // Free simulation: invalid, stale or badly signed work is rejected without spending any gas
    const args = [miner, nonce, feeBps, deadline, body.signature];
    let gas;
    try { gas = await c.mineWithSig.estimateGas(...args); }
    catch (e) { throw bad(422, e.reason || e.shortMessage || "Work or signature rejected"); }
    if (gas > maxGas) throw bad(422, "Gas estimate above relayer limit");
    return (queue = queue.catch(() => {}).then(async () => {
      if (minBalance > 0n && (await wallet.provider.getBalance(await wallet.getAddress())) < minBalance)
        throw bad(503, "Relayer is out of gas funds");
      try {
        const tx = await c.mineWithSig(...args, { gasLimit: gas + gas / 5n });
        const receipt = await tx.wait();
        return { txHash: receipt.hash, status: receipt.status };
      } catch (e) { wallet.reset?.(); throw bad(502, e.shortMessage || "Submission failed"); }
    }));
  }
  async function forwardInfo(pool, from) {
    const f = await forwarderFor(pool);
    if (!ethers.isAddress(from || "")) throw bad(400, "Invalid address");
    const [nonce, d] = await Promise.all([f.nonces(from), f.eip712Domain()]);
    return { nonce: nonce.toString(), domain: { name: d[1], version: d[2], chainId: Number(d[3]), verifyingContract: d[4] } };
  }

  async function forward(body) {
    const q = body?.request;
    if (!q || typeof q !== "object") throw bad(400, "Missing request");
    const network = await wallet.provider.getNetwork();
    if (network.chainId !== 8217n && network.chainId !== 1001n) throw bad(403, "Collective relayer only supports Kaia and Kairos.");
    const f = await forwarderFor(q.to);
    if (!ethers.isAddress(q.from || "")) throw bad(400, "Invalid from address");
    if (String(q.value) !== "0") throw bad(400, "Value transfers are not sponsored");
    if (!/^\d{1,9}$/.test(String(q.gas)) || !/^\d{1,12}$/.test(String(q.deadline))) throw bad(400, "Invalid gas or deadline");
    if (BigInt(q.gas) > maxForwardGas) throw bad(400, "Gas above relayer limit");
    if (!/^0x([0-9a-fA-F]{2}){4,2048}$/.test(q.data || "")) throw bad(400, "Invalid call data");
    if (!/^0x([0-9a-fA-F]{2}){1,2048}$/.test(q.signature || "")) throw bad(400, "Invalid signature");
    let parsed; try { parsed = poolIface.parseTransaction({ data: q.data }); } catch { parsed = null; }
    if (!parsed || !SPONSORED.has(parsed.name)) throw bad(403, "This action is not sponsored");
    const sec = BigInt(Math.floor(now() / 1000)), deadline = BigInt(q.deadline);
    if (deadline < sec + 10n) throw bad(400, "Deadline too close or in the past");
    if (deadline > sec + BigInt(maxDeadlineSeconds)) throw bad(400, "Deadline too far in the future");
    const req = { from: ethers.getAddress(q.from), to: ethers.getAddress(q.to), value: 0n, gas: BigInt(q.gas),
      deadline, data: q.data, signature: q.signature };

    limit(req.from);
    // Free simulation: wrong signer, stale nonce or a call that would revert costs the relayer nothing
    let gas;
    try { gas = await f.execute.estimateGas(req); }
    catch (e) { throw bad(422, e.reason || e.shortMessage || "Request rejected"); }
    return (queue = queue.catch(() => {}).then(async () => {
      if (minBalance > 0n && (await wallet.provider.getBalance(await wallet.getAddress())) < minBalance)
        throw bad(503, "Relayer is out of gas funds");
      try {
        const receipt = await (await f.execute(req, { gasLimit: gas + gas / 5n })).wait();
        return { txHash: receipt.hash, status: receipt.status, action: parsed.name };
      } catch (e) { wallet.reset?.(); throw bad(502, e.shortMessage || "Submission failed"); }
    }));
  }
  return { info, relay, forwardInfo, forward, address: () => wallet.getAddress() };
}

function startServer(relayer, { port = 8787, host = "127.0.0.1", corsOrigin = "" } = {}) {
  const server = http.createServer(async (req, res) => {
    const send = (status, obj) => {
      const h = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" };
      if (corsOrigin) { h["access-control-allow-origin"] = corsOrigin; h["vary"] = "origin"; }
      res.writeHead(status, h); res.end(JSON.stringify(obj));
    };
    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204, corsOrigin ? { "access-control-allow-origin": corsOrigin, "access-control-allow-methods": "GET,POST",
          "access-control-allow-headers": "content-type", vary: "origin" } : {}); return res.end();
      }
      const url = new URL(req.url, "http://x");
      if (req.method === "GET" && url.pathname === "/health") return send(200, { ok: true, relayer: await relayer.address() });
      if (req.method === "GET" && url.pathname === "/info") return send(200, await relayer.info(url.searchParams.get("token")));
      if (req.method === "GET" && url.pathname === "/forward-info")
        return send(200, await relayer.forwardInfo(url.searchParams.get("pool"), url.searchParams.get("from")));
      if (req.method === "POST" && (url.pathname === "/relay" || url.pathname === "/forward")) {
        if (!String(req.headers["content-type"] || "").startsWith("application/json")) throw bad(415, "Send application/json");
        let size = 0; const chunks = [];
        for await (const ch of req) { if ((size += ch.length) > 4096) throw bad(413, "Body too large"); chunks.push(ch); }
        let body; try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw bad(400, "Invalid JSON"); }
        return send(200, await (url.pathname === "/forward" ? relayer.forward(body) : relayer.relay(body)));
      }
      send(404, { error: "Not found" });
    } catch (e) { send(e.status || 500, { error: e.status ? e.message : "Internal error" }); }
  });
  return new Promise(r => server.listen(port, host, () => r(server)));
}

module.exports = { createRelayer, startServer, MAX_FEE_BPS };

if (require.main === module) (async () => {
  const { env, signer } = require("./common");
  await require("./chains").ensureRpc();
  const wallet = signer(process.env.RELAYER_PRIVATE_KEY ? "RELAYER_PRIVATE_KEY" : "PRIVATE_KEY");
  const list = v => (process.env[v] || "").split(",").map(s => s.trim()).filter(Boolean);
  const tokens = list("RELAYER_TOKENS"), pools = list("RELAYER_POOLS");
  if (tokens.length > 1 || pools.length > 1) throw new Error("Configure only one Collective token and one Collective pool.");
  const relayer = createRelayer({ wallet, tokens, pools, minFeeBps: Number(process.env.RELAYER_MIN_FEE_BPS || 0),
    minBalance: ethers.parseEther(process.env.RELAYER_MIN_BALANCE || "0"),
    maxPerMinerPerHour: Number(process.env.RELAYER_MAX_PER_MINER_HOUR || 120) });
  await require("./chains").verifyChain(wallet.provider)
    .then(() => startServer(relayer, { port: Number(process.env.RELAYER_PORT || 8787), host: process.env.RELAYER_HOST || "127.0.0.1",
      corsOrigin: process.env.RELAYER_CORS_ORIGIN || "" }))
    .then(async s => console.log(`Relayer ${await relayer.address()} sponsoring ${tokens.length} token(s) and ${pools.length} pool(s) on port ${s.address().port}`))
    .catch(e => { console.error(e.message); process.exit(1); });
})().catch(e => { console.error(e.message); process.exit(1); });
