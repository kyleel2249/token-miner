// Proof-of-work EVM chains. ETC and ETHW are MAINNETS and are the defaults. Mordor (ETC testnet) stays available by name only,
// for rehearsing a deployment. Chain IDs, algorithms, RPC and pool details were taken from each project's own documentation.
// Public endpoints go stale (etc.rivet.link was switched off in 2026), so the lists below are candidates: resolveRpc() uses the
// first one that answers AND reports the right chain ID. Set RPC_URL to your own node or provider to skip all of this.
const CHAINS = {
  etc: {
    id: 61, symbol: "ETC", name: "Ethereum Classic", algo: "etchash", explorer: "https://etc.blockscout.com",
    rpcs: ["https://etc.blockscout.com/api/eth-rpc", "https://rpc.ethereumclassic.net", "https://rpc.etcplanets.com", "https://ethereum-classic.drpc.org"],
    // 2Miners publishes these stratum addresses (plain TCP, port 1010); WoolyPooly is the fallback
    pools: ["etc.2miners.com:1010", "us-etc.2miners.com:1010", "asia-etc.2miners.com:1010", "pool.woolypooly.com:35000"],
  },
  ethw: {
    id: 10001, symbol: "ETHW", name: "EthereumPoW", algo: "ethash", explorer: "https://mainnet.ethwscan.com",
    rpcs: ["https://mainnet.ethereumpow.org"],
    pools: ["ethw.2miners.com:2020", "pool.woolypooly.com:3096"],
  },
  mordor: { id: 63, symbol: "mETC", name: "Mordor (ETC testnet)", algo: "etchash", testnet: true,
    rpcs: ["https://rpc.mordor.etccooperative.org"], pools: [] },
};

async function probe(url, expectedId, { fetchFn = fetch, timeoutMs = 6000 } = {}) {
  try {
    const r = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }), signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return false;
    return Number(BigInt((await r.json()).result)) === expectedId;
  } catch { return false; }
}

// First candidate that is reachable and on the right chain. Rejects with the full list tried, so nothing fails silently.
async function resolveRpc(name, opts = {}) {
  const chain = CHAINS[name];
  if (!chain) throw new Error(`Unknown CHAIN "${name}". Known: ${Object.keys(CHAINS).join(", ")}`);
  for (const url of chain.rpcs) if (await probe(url, chain.id, opts)) return url;
  throw new Error(`No bundled ${chain.name} RPC answered with chain ID ${chain.id} (tried ${chain.rpcs.join(", ")}). Set RPC_URL to your own node or provider.`);
}

// Fills in RPC_URL from CHAIN when you did not set one yourself. Call before creating a signer.
async function ensureRpc(env = process.env, opts = {}) {
  const name = env.CHAIN && env.CHAIN.toLowerCase();
  if (env.RPC_URL || !name) return env.RPC_URL || null;
  env.RPC_URL = await resolveRpc(name, opts);
  (opts.log || console.log)(`Using ${CHAINS[name].name} RPC ${env.RPC_URL}`);
  return env.RPC_URL;
}

// Refuses to continue if RPC_URL points at a different chain than the one you named (CHAIN=etc, or EXPECT_CHAIN_ID=61).
async function verifyChain(provider, env = process.env) {
  const name = env.CHAIN && env.CHAIN.toLowerCase();
  if (name && !CHAINS[name]) throw new Error(`Unknown CHAIN "${env.CHAIN}". Known: ${Object.keys(CHAINS).join(", ")}`);
  const expected = name ? CHAINS[name].id : env.EXPECT_CHAIN_ID ? Number(env.EXPECT_CHAIN_ID) : null;
  if (expected === null) return null;
  const actual = Number((await provider.getNetwork()).chainId);
  if (actual !== expected)
    throw new Error(`RPC_URL is on chain ${actual}, but ${name ? `CHAIN=${name}` : "EXPECT_CHAIN_ID"} expects ${expected}. Check RPC_URL.`);
  return name ? CHAINS[name] : { id: expected };
}
module.exports = { CHAINS, verifyChain, resolveRpc, ensureRpc, probe };
