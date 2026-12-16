const os = require("os");
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");
const { ethers } = require("ethers");

if (!isMainThread) {
  const { challenge, address, target, start, step } = workerData;
  const limit = BigInt(target);
  const prefix = ethers.getBytes(ethers.solidityPacked(["bytes32", "address"], [challenge, address]));
  const buf = new Uint8Array(84);
  buf.set(prefix);
  let nonce = BigInt(start), n = 0;
  for (;;) {
    buf.set(ethers.getBytes(ethers.toBeHex(nonce, 32)), 52);
    if (BigInt(ethers.keccak256(buf)) <= limit) { parentPort.postMessage({ nonce: nonce.toString() }); break; }
    nonce += BigInt(step);
    if (++n % 5000 === 0) parentPort.postMessage({ hashes: 5000 });
  }
}

// Resolves with a nonce, or null if the on-chain challenge moved on
function solve({ challenge, address, target, threads, isStale, onHashes }) {
  return new Promise((resolve, reject) => {
    const workers = [];
    let done = false, timer;
    const finish = (fn, v) => {
      if (done) return;
      done = true; clearInterval(timer);
      workers.forEach(w => w.terminate()); fn(v);
    };
    const base = BigInt(ethers.hexlify(ethers.randomBytes(16)));
    for (let i = 0; i < threads; i++) {
      const w = new Worker(__filename, { workerData: { challenge, address, target: target.toString(), start: (base + BigInt(i)).toString(), step: threads } });
      w.on("message", m => m.nonce ? finish(resolve, BigInt(m.nonce)) : onHashes?.(m.hashes));
      w.on("error", e => finish(reject, e));
      workers.push(w);
    }
    if (isStale) timer = setInterval(() => isStale().then(s => s && finish(resolve, null)).catch(() => {}), 3000);
  });
}

async function main() {
  const { compile, env, signer, send } = require("./common");
  await require("./chains").ensureRpc();
  const wallet = signer(), address = await wallet.getAddress();
  await require("./chains").verifyChain(wallet.provider);
  const token = new ethers.Contract(env("TOKEN_ADDRESS"), compile().MineToken.abi, wallet);
  if (await token.name() !== "Collective" || await token.symbol() !== "CLT") throw new Error("Only Collective (CLT) can be mined by this application.");
  const threads = Number(process.env.THREADS) || Math.max(1, os.cpus().length - 1);
  console.log(`Mining as ${address} on ${threads} threads. Ctrl+C to stop.`);
  for (;;) {
    try {
      if ((await token.currentReward()) === 0n) return console.log("Supply fully mined.");
      const [challenge, target] = await Promise.all([token.challenge(), token.difficultyTarget()]);
      let hashes = 0; const t0 = Date.now();
      const nonce = await solve({ challenge, address, target, threads,
        onHashes: h => (hashes += h),
        isStale: async () => (await token.challenge()) !== challenge });
      if (nonce === null) { console.log("Someone else solved it, restarting."); continue; }
      const rate = Math.round(hashes / ((Date.now() - t0) / 1000 || 1));
      const receipt = await (await send(token, "mine", nonce)).wait();
      console.log(`Block reward claimed${hashes ? ` (~${rate} H/s)` : ""} tx ${receipt.hash}`);
    } catch (e) {
      console.error("Retrying:", e.shortMessage || e.message);
      wallet.reset();
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}

if (isMainThread) {
  module.exports = { solve };
  if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
}
