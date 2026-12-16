// Collective is intentionally restricted to Kaia mainnet and Kairos testnet.
const CHAINS = {
  kaia: { id: 8217, symbol: "KAIA", name: "Kaia Mainnet", explorer: "https://kaiascan.io",
    rpcs: ["https://public-en.node.kaia.io"] },
  kairos: { id: 1001, symbol: "KAIA", name: "Kaia Kairos Testnet", explorer: "https://kairos.kaiascan.io",
    testnet: true, rpcs: ["https://public-en-kairos.node.kaia.io"] },
};

async function probe(url, expectedId, { fetchFn = fetch, timeoutMs = 6000 } = {}) {
  try {
    const r = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }), signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return false;
    return Number(BigInt((await r.json()).result)) === expectedId;
  } catch { return false; }
}
async function resolveRpc(name, opts = {}) {
  const chain = CHAINS[String(name || "").toLowerCase()];
  if (!chain) throw new Error(`Unsupported CHAIN "${name}". Collective supports only kaia (8217) and kairos (1001).`);
  for (const url of chain.rpcs) if (await probe(url, chain.id, opts)) return url;
  throw new Error(`No bundled ${chain.name} RPC answered with chain ID ${chain.id}. Set RPC_URL to a Kaia endpoint.`);
}
async function ensureRpc(env = process.env, opts = {}) {
  const name = env.CHAIN && env.CHAIN.toLowerCase();
  if (!name || !CHAINS[name]) throw new Error('Set CHAIN=kaia or CHAIN=kairos. No other networks are supported.');
  if (env.RPC_URL) return env.RPC_URL;
  env.RPC_URL = await resolveRpc(name, opts);
  (opts.log || console.log)(`Using ${CHAINS[name].name} RPC ${env.RPC_URL}`);
  return env.RPC_URL;
}
async function verifyChain(provider, env = process.env) {
  const name = env.CHAIN && env.CHAIN.toLowerCase();
  if (!name || !CHAINS[name]) throw new Error('Set CHAIN=kaia or CHAIN=kairos. No other networks are supported.');
  const actual = Number((await provider.getNetwork()).chainId), expected = CHAINS[name].id;
  if (actual !== expected) throw new Error(`RPC_URL is on chain ${actual}, but CHAIN=${name} expects ${expected}. Check RPC_URL.`);
  return CHAINS[name];
}
module.exports = { CHAINS, verifyChain, resolveRpc, ensureRpc, probe };
