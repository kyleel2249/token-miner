// Known proof-of-work EVM chains. Chain IDs and algorithms were checked against the networks' own documentation.
// RPC endpoints and pools are deliberately not hard-coded: public ones change, and you should choose your own.
const CHAINS = {
  etc:   { id: 61,    symbol: "ETC",   name: "Ethereum Classic",        algo: "etchash" },
  mordor:{ id: 63,    symbol: "mETC",  name: "Mordor (ETC testnet)",    algo: "etchash", testnet: true },
  ethw:  { id: 10001, symbol: "ETHW",  name: "EthereumPoW",             algo: "ethash" },
  "ethw-testnet": { id: 10002, symbol: "ETHW", name: "EthereumPoW testnet", algo: "ethash", testnet: true },
};

// Refuses to continue if RPC_URL points at a different chain than the one you named (CHAIN=etc, or EXPECT_CHAIN_ID=61).
// This stops a mainnet deployment landing on the wrong network because of a copy-pasted RPC URL.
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
module.exports = { CHAINS, verifyChain };
