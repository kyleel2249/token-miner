const os = require("os");
const { ethers } = require("./common");
const { solve } = require("./miner");
const { detect } = require("../web/adapter");

// Mines every listed contract in parallel. Transactions are queued so one wallet's nonces never collide.
async function mineAll({ wallet, addresses, threads, log = console.log, rounds = Infinity, send }) {
  const miner = await wallet.getAddress();
  const unique = [...new Set(addresses.map(a => ethers.getAddress(a)))];
  const each = Math.max(1, Math.floor(threads / unique.length));
  let queue = Promise.resolve();
  const submit = fn => (queue = queue.catch(() => {}).then(fn));
  const solved = {};

  await Promise.all(unique.map(async address => {
    solved[address] = 0;
    let token, failures = 0;
    while (solved[address] < rounds && failures < 5) {
      try {
        token ||= await detect(ethers, address, wallet);
        if (!token) return log(`${address}: not mineable (no mining functions), skipped`);
        if ((await token.reward()) === 0n) return log(`${address}: supply exhausted`);
        const [challenge, target] = await Promise.all([token.challenge(), token.target()]);
        const nonce = await solve({ challenge, target, address: miner, threads: each,
          isStale: async () => (await token.challenge()) !== challenge });
        if (nonce === null) continue;
        const [method, args] = token.submit(nonce, challenge, miner);
        await submit(async () => {
          try { await (await send(token.contract, method, ...args)).wait(); }
          catch (e) { wallet.reset?.(); throw e; }
        });
        solved[address]++; failures = 0;
        log(`${address} (${token.kind}): reward claimed, ${solved[address]} total`);
      } catch (e) {
        failures++;
        log(`${address}: ${e.shortMessage || e.message} (attempt ${failures} of 5)`);
        await new Promise(r => setTimeout(r, 2000 * failures));
      }
    }
  }));
  return solved;
}
module.exports = { mineAll };

if (require.main === module) {
  const { env, signer, send } = require("./common");
  const addresses = (process.argv.length > 2 ? process.argv.slice(2) : env("TOKEN_ADDRESSES").split(",")).map(s => s.trim()).filter(Boolean);
  const threads = Number(process.env.THREADS) || Math.max(1, os.cpus().length - 1);
  require("./chains").ensureRpc().then(() => { const wallet = signer(); return require("./chains").verifyChain(wallet.provider).then(() => mineAll({ wallet, addresses, threads, send })); }).catch(e => { console.error(e.message); process.exit(1); });
}
