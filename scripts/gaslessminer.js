// Mines with no ETH: finds work locally, signs an EIP-712 message, and a relayer pays the gas.
// Needs only RELAYER_URL, TOKEN_ADDRESS and a signing key; no RPC node and no gas balance.
const os = require("os");
const { ethers } = require("ethers");
const { solve } = require("./miner");
const { GASLESS_TYPES, gaslessDomain } = require("../web/adapter");

async function api(url, opts) {
  const r = await fetch(url, opts), j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Relayer returned ${r.status}`);
  return j;
}

async function mineGasless({ wallet, relayerUrl, token, feeBps = 1000, maxFeeBps = 2500, threads, rounds = Infinity, log = console.log, signal }) {
  const miner = await wallet.getAddress(), base = relayerUrl.replace(/\/$/, "");
  if (feeBps > maxFeeBps) throw new Error(`MINER_FEE_BPS ${feeBps} exceeds your cap of ${maxFeeBps}`);
  let claimed = 0, failures = 0;
  while (claimed < rounds && !signal?.aborted && failures < 5) {
    try {
      const info = await api(`${base}/info?token=${token}`);
      if (info.name !== "Collective" || ![8217, 1001].includes(Number(info.chainId))) throw new Error("Gasless mining supports only Collective (CLT) on Kaia/Kairos.");
      if (BigInt(info.reward) === 0n) { log("Supply fully mined."); break; }
      // Never pay more than we chose, whatever the relayer advertises
      const fee = Math.max(feeBps, info.minFeeBps);
      if (fee > maxFeeBps) throw new Error(`Relayer requires ${info.minFeeBps} bps, above your cap of ${maxFeeBps}`);
      const nonce = await solve({ challenge: info.challenge, target: BigInt(info.target), address: miner, threads,
        isStale: async () => (await api(`${base}/info?token=${token}`)).challenge !== info.challenge });
      if (nonce === null) { log("Someone else solved it, restarting."); continue; }
      const deadline = Math.floor(Date.now() / 1000) + 600;
      const domain = gaslessDomain(info.name, info.chainId, info.token);
      const signature = await wallet.signTypedData(domain, GASLESS_TYPES,
        { miner, nonce, challenge: info.challenge, feeBps: fee, deadline });
      const out = await api(`${base}/relay`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, miner, nonce: nonce.toString(), feeBps: fee, deadline, signature }) });
      claimed++; failures = 0;
      log(`Reward claimed gaslessly (${claimed}), relayer fee ${fee / 100}%, tx ${out.txHash}`);
    } catch (e) {
      failures++;
      log(`Retrying (${failures} of 5): ${e.message}`);
      await new Promise(r => setTimeout(r, 2000 * failures));
    }
  }
  return claimed;
}
module.exports = { mineGasless };

if (require.main === module) {
  const { env } = require("./common");
  const wallet = new ethers.Wallet(env("MINER_PRIVATE_KEY"));
  console.log(`Gasless mining as ${wallet.address}. Ctrl+C to stop.`);
  mineGasless({ wallet, relayerUrl: env("RELAYER_URL"), token: env("TOKEN_ADDRESS"),
    feeBps: Number(process.env.MINER_FEE_BPS || 1000), maxFeeBps: Number(process.env.MINER_MAX_FEE_BPS || 2500),
    threads: Number(process.env.THREADS) || Math.max(1, os.cpus().length - 1) })
    .catch(e => { console.error(e.message); process.exit(1); });
}
