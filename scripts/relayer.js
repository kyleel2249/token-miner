// Pool-only gas sponsor for SIGMA staking. CPU/proof-of-work mining relay endpoints are retired.
const http = require("http");
const { ethers } = require("ethers");

const FORWARDER_ABI = [
  "function execute((address from,address to,uint256 value,uint256 gas,uint48 deadline,bytes data,bytes signature) request) payable",
  "function nonces(address) view returns (uint256)",
  "function eip712Domain() view returns (bytes1,string,string,uint256,address,bytes32,uint256[])",
];
const POOL_ABI = [
  "function trustedForwarder() view returns (address)",
  "function stakeToken() view returns (address)",
  "function rewardToken() view returns (address)",
  "function stake(uint256)",
  "function stakeWithPermit(uint256,uint256,uint8,bytes32,bytes32)",
  "function withdraw(uint256)",
  "function claim()",
  "function fund(uint256,uint256)",
  "function fundWithPermit(uint256,uint256,uint256,uint8,bytes32,bytes32)",
];
const SPONSORED = new Set(["stake", "stakeWithPermit", "withdraw", "claim", "fund", "fundWithPermit"]);
const bad = (status, error) => Object.assign(new Error(error), { status });

function createRelayer({
  wallet, pools = [], maxForwardGas = 600000n, minBalance = 0n,
  maxPerMinerPerHour = 120, maxPerMinute = 60, maxDeadlineSeconds = 3600,
  now = () => Date.now()
}) {
  if (!pools.length) throw new Error("Configure RELAYER_POOLS with the SIGMA staking pool address.");
  if (pools.length > 1) throw new Error("SIGMA relayer accepts only one SIGMA staking pool.");
  const poolIface = new ethers.Interface(POOL_ABI);
  const allowedPools = new Map(pools.map(address => [ethers.getAddress(address), new ethers.Contract(address, POOL_ABI, wallet)]));
  const forwarders = new Map();
  const forwarderFor = async address => {
    if (!ethers.isAddress(address || "")) throw bad(400, "Invalid pool address");
    const key = ethers.getAddress(address), pool = allowedPools.get(key);
    if (!pool) throw bad(403, "Pool is not sponsored by this relayer");
    if (!forwarders.has(key)) {
      const [stakeAddress, rewardAddress] = await Promise.all([pool.stakeToken(), pool.rewardToken()]);
      if (stakeAddress.toLowerCase() !== rewardAddress.toLowerCase()) throw bad(422, "Pool must stake and reward only SIGMA (SIGMA).");
      const sigma = new ethers.Contract(stakeAddress, ["function name() view returns(string)", "function symbol() view returns(string)"], wallet);
      if (await sigma.name() !== "SIGMA" || await sigma.symbol() !== "SIGMA") throw bad(422, "Pool is not a SIGMA (SIGMA) pool.");
      const forwarderAddress = await pool.trustedForwarder();
      if (forwarderAddress === ethers.ZeroAddress) throw bad(422, "Pool has no trusted forwarder");
      forwarders.set(key, new ethers.Contract(forwarderAddress, FORWARDER_ABI, wallet));
    }
    return forwarders.get(key);
  };

  const seen = new Map(), all = [];
  let queue = Promise.resolve();
  function limit(miner) {
    const time = now(), cutoff = time - 3600000;
    while (all.length && all[0] < time - 60000) all.shift();
    const mine = (seen.get(miner) || []).filter(value => value > cutoff);
    if (all.length >= maxPerMinute) throw bad(429, "Relayer busy, retry shortly");
    if (mine.length >= maxPerMinerPerHour) throw bad(429, "Hourly limit for this wallet reached");
    mine.push(time);
    all.push(time);
    seen.set(miner, mine);
  }

  async function forwardInfo(pool, from) {
    if (!ethers.isAddress(from || "")) throw bad(400, "Invalid wallet address");
    const forwarder = await forwarderFor(pool);
    const network = await wallet.provider.getNetwork();
    if (![8217n, 1001n].includes(network.chainId)) throw bad(403, "SIGMA relayer only supports Kaia and Kairos.");
    const [nonce, domain] = await Promise.all([forwarder.nonces(from), forwarder.eip712Domain()]);
    return {
      nonce: nonce.toString(),
      domain: { name: domain[1], version: domain[2], chainId: Number(domain[3]), verifyingContract: domain[4] }
    };
  }

  async function forward(body) {
    const request = body?.request;
    if (!request || typeof request !== "object") throw bad(400, "Missing forward request");
    const network = await wallet.provider.getNetwork();
    if (![8217n, 1001n].includes(network.chainId)) throw bad(403, "SIGMA relayer only supports Kaia and Kairos.");
    const forwarder = await forwarderFor(request.to);
    if (!ethers.isAddress(request.from || "")) throw bad(400, "Invalid sender address");
    if (String(request.value) !== "0") throw bad(400, "Value transfers are not sponsored");
    if (!/^\d{1,9}$/.test(String(request.gas)) || !/^\d{1,12}$/.test(String(request.deadline))) throw bad(400, "Invalid gas or deadline");
    if (BigInt(request.gas) > maxForwardGas) throw bad(400, "Gas above relayer limit");
    if (!/^0x([0-9a-fA-F]{2}){4,2048}$/.test(request.data || "")) throw bad(400, "Invalid call data");
    if (!/^0x([0-9a-fA-F]{2}){1,2048}$/.test(request.signature || "")) throw bad(400, "Invalid signature");

    let parsed;
    try { parsed = poolIface.parseTransaction({ data: request.data }); } catch { parsed = null; }
    if (!parsed || !SPONSORED.has(parsed.name)) throw bad(403, "This action is not sponsored");

    const seconds = BigInt(Math.floor(now() / 1000)), deadline = BigInt(request.deadline);
    if (deadline < seconds + 10n) throw bad(400, "Deadline too close or in the past");
    if (deadline > seconds + BigInt(maxDeadlineSeconds)) throw bad(400, "Deadline too far in the future");

    const signedRequest = {
      from: ethers.getAddress(request.from), to: ethers.getAddress(request.to),
      value: 0n, gas: BigInt(request.gas), deadline,
      data: request.data, signature: request.signature
    };
    limit(signedRequest.from);

    let estimate;
    try { estimate = await forwarder.execute.estimateGas(signedRequest); }
    catch (error) { throw bad(422, error.reason || error.shortMessage || "Forward request rejected"); }
    const executionGasLimit = estimate + estimate / 5n;
    if (executionGasLimit > maxForwardGas) throw bad(422, "Estimated gas plus safety margin exceeds the relayer limit");

    return (queue = queue.catch(() => {}).then(async () => {
      if (minBalance > 0n && await wallet.provider.getBalance(await wallet.getAddress()) < minBalance) {
        throw bad(503, "Relayer is out of gas funds");
      }
      try {
        const receipt = await (await forwarder.execute(signedRequest, { gasLimit: executionGasLimit })).wait();
        if (!receipt || receipt.status !== 1) throw new Error("Forwarded transaction was reverted");
        return { txHash: receipt.hash, status: receipt.status, action: parsed.name };
      } catch (error) {
        wallet.reset?.();
        throw bad(502, error.shortMessage || error.message || "Submission failed");
      }
    }));
  }

  return { forwardInfo, forward, address: () => wallet.getAddress() };
}

function startServer(relayer, { port = 8787, host = "127.0.0.1", corsOrigin = "" } = {}) {
  const server = http.createServer(async (request, response) => {
    const send = (status, body) => {
      const headers = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" };
      if (corsOrigin) { headers["access-control-allow-origin"] = corsOrigin; headers.vary = "origin"; }
      response.writeHead(status, headers);
      response.end(JSON.stringify(body));
    };
    try {
      if (request.method === "OPTIONS") {
        response.writeHead(204, corsOrigin ? {
          "access-control-allow-origin": corsOrigin,
          "access-control-allow-methods": "GET,POST",
          "access-control-allow-headers": "content-type",
          vary: "origin"
        } : {});
        return response.end();
      }
      const url = new URL(request.url, "http://localhost");
      if (request.method === "GET" && url.pathname === "/health") {
        return send(200, { ok: true, service: "SIGMA staking gas sponsor", relayer: await relayer.address() });
      }
      if (request.method === "GET" && url.pathname === "/forward-info") {
        return send(200, await relayer.forwardInfo(url.searchParams.get("pool"), url.searchParams.get("from")));
      }
      if (request.method === "POST" && url.pathname === "/forward") {
        if (!String(request.headers["content-type"] || "").startsWith("application/json")) throw bad(415, "Send application/json");
        let size = 0;
        const chunks = [];
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 4096) throw bad(413, "Body too large");
          chunks.push(chunk);
        }
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString()); }
        catch { throw bad(400, "Invalid JSON"); }
        return send(200, await relayer.forward(body));
      }
      return send(404, { error: "Not found" });
    } catch (error) {
      return send(error.status || 500, { error: error.status ? error.message : "Internal error" });
    }
  });
  return new Promise(resolve => server.listen(port, host, () => resolve(server)));
}

module.exports = { createRelayer, startServer };

if (require.main === module) (async () => {
  const { env, signer } = require("./common");
  await require("./chains").ensureRpc();
  const wallet = signer(process.env.RELAYER_PRIVATE_KEY ? "RELAYER_PRIVATE_KEY" : "PRIVATE_KEY");
  const pools = (process.env.RELAYER_POOLS || "").split(",").map(value => value.trim()).filter(Boolean);
  const relayer = createRelayer({
    wallet,
    pools,
    minBalance: ethers.parseEther(process.env.RELAYER_MIN_BALANCE || "0"),
    maxForwardGas: BigInt(process.env.RELAYER_MAX_FORWARD_GAS || "600000"),
    maxPerMinerPerHour: Number(process.env.RELAYER_MAX_PER_MINER_HOUR || 120),
    maxPerMinute: Number(process.env.RELAYER_MAX_PER_MINUTE || 60)
  });
  await require("./chains").verifyChain(wallet.provider);
  const server = await startServer(relayer, {
    port: Number(process.env.RELAYER_PORT || 8787),
    host: process.env.RELAYER_HOST || "127.0.0.1",
    corsOrigin: process.env.RELAYER_CORS_ORIGIN || ""
  });
  console.log(`SIGMA staking relayer ${await relayer.address()} sponsoring ${pools.length} pool(s) on port ${server.address().port}`);
})().catch(error => { console.error(error.message); process.exit(1); });
