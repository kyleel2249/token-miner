// Gas-sponsoring relayer for MineToken. Miners find work and sign an EIP-712 message; the relayer pays gas
// and keeps the (miner-chosen, contract-capped) fee. The relayer key never signs anything for miners.
const http = require("http");
const { ethers } = require("ethers");

const MAX_FEE_BPS = 5000;
const ABI = [
  "function challenge() view returns (bytes32)", "function difficultyTarget() view returns (uint256)",
  "function currentReward() view returns (uint256)", "function name() view returns (string)",
  "function mineWithSig(address,uint256,uint256,uint256,bytes)",
  "function eip712Domain() view returns (bytes1,string,string,uint256,address,bytes32,uint256[])",
];
const bad = (status, error) => Object.assign(new Error(error), { status });

function createRelayer({ wallet, tokens, minFeeBps = 0, minBalance = 0n, maxGas = 400000n, maxPerMinerPerHour = 120,
  maxPerMinute = 60, maxDeadlineSeconds = 3600, now = () => Date.now() }) {
  if (!tokens?.length) throw new Error("Configure at least one token address in RELAYER_TOKENS");
  const allowed = new Map(tokens.map(t => [ethers.getAddress(t), new ethers.Contract(t, ABI, wallet)]));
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

  async function info(addr) {
    const c = token(addr);
    const [challenge, target, reward, domain, network] = await Promise.all([
      c.challenge(), c.difficultyTarget(), c.currentReward(), c.eip712Domain(), wallet.provider.getNetwork()]);
    return { token: await c.getAddress(), relayer: await wallet.getAddress(), chainId: Number(network.chainId),
      name: domain[1], version: domain[2], challenge, target: target.toString(), reward: reward.toString(),
      minFeeBps, maxFeeBps: MAX_FEE_BPS };
  }

  async function relay(body) {
    const c = token(body?.token);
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
  return { info, relay, address: () => wallet.getAddress() };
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
      if (req.method === "POST" && url.pathname === "/relay") {
        if (!String(req.headers["content-type"] || "").startsWith("application/json")) throw bad(415, "Send application/json");
        let size = 0; const chunks = [];
        for await (const ch of req) { if ((size += ch.length) > 4096) throw bad(413, "Body too large"); chunks.push(ch); }
        let body; try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw bad(400, "Invalid JSON"); }
        return send(200, await relayer.relay(body));
      }
      send(404, { error: "Not found" });
    } catch (e) { send(e.status || 500, { error: e.status ? e.message : "Internal error" }); }
  });
  return new Promise(r => server.listen(port, host, () => r(server)));
}

module.exports = { createRelayer, startServer, MAX_FEE_BPS };

if (require.main === module) {
  const { env, signer } = require("./common");
  const wallet = signer(process.env.RELAYER_PRIVATE_KEY ? "RELAYER_PRIVATE_KEY" : "PRIVATE_KEY");
  const tokens = env("RELAYER_TOKENS").split(",").map(s => s.trim()).filter(Boolean);
  const relayer = createRelayer({ wallet, tokens, minFeeBps: Number(process.env.RELAYER_MIN_FEE_BPS || 0),
    minBalance: ethers.parseEther(process.env.RELAYER_MIN_BALANCE || "0"),
    maxPerMinerPerHour: Number(process.env.RELAYER_MAX_PER_MINER_HOUR || 120) });
  startServer(relayer, { port: Number(process.env.RELAYER_PORT || 8787), host: process.env.RELAYER_HOST || "127.0.0.1",
    corsOrigin: process.env.RELAYER_CORS_ORIGIN || "" })
    .then(async s => console.log(`Relayer ${await relayer.address()} sponsoring ${tokens.length} token(s) on port ${s.address().port}`));
}
