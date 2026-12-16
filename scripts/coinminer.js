// Supervises a GPU miner program (lolMiner or T-Rex) mining native ETC or ETHW coins to YOUR wallet through a pool.
// This script does not hash anything itself: Etchash/Ethash need a multi-gigabyte DAG and a GPU, which JavaScript cannot do.
// Download the miner from its official release page, then point MINER_PATH at it.
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os");
const { ethers } = require("ethers");
const { CHAINS } = require("./chains");

const MINERS = {
  lolminer: (c) => ["--algo", c.algo.toUpperCase(), "--pool", c.pool, "--user", `${c.wallet}.${c.worker}`, ...(c.tls ? ["--tls", "on"] : [])],
  trex: (c) => ["-a", c.algo, "-o", `${c.tls ? "stratum+ssl" : "stratum+tcp"}://${c.pool}`, "-u", c.wallet, "-p", "x", "-w", c.worker],
};

// Pure function so it can be checked without a GPU. Throws on anything unsafe or malformed.
function buildCommand({ coin, miner, path, pool, wallet, worker, tls = false, extra = "" }) {
  const chain = CHAINS[(coin || "").toLowerCase()];
  if (!chain || chain.testnet) throw new Error("COIN must be etc or ethw (testnet coins have no value and are not mined with this tool)");
  if (!MINERS[(miner || "").toLowerCase()]) throw new Error(`MINER must be one of: ${Object.keys(MINERS).join(", ")}`);
  if (!path) throw new Error("Set MINER_PATH to the miner executable you downloaded");
  if (/^0x[0-9a-fA-F]{64}$/.test(wallet || ""))
    throw new Error("WALLET looks like a PRIVATE KEY. Never give one to a miner. Use your public address (0x followed by 40 characters).");
  if (!ethers.isAddress(wallet || "")) throw new Error("WALLET must be a valid public address (0x followed by 40 hex characters)");
  if (!/^[A-Za-z0-9.-]+:\d{2,5}$/.test(pool || "")) throw new Error("POOL must look like host:port, copied from your chosen pool's instructions");
  const w = (worker || os.hostname()).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || "rig";
  const args = MINERS[miner.toLowerCase()]({ algo: chain.algo, pool, wallet: ethers.getAddress(wallet), worker: w, tls });
  return { command: path, args: [...args, ...extra.split(/\s+/).filter(Boolean)], chain };
}

// Restarts the miner if it crashes (GPU driver resets are common). Never uses a shell, so no argument can inject commands.
function supervise({ command, args, log = console.log, maxRestarts = Infinity, backoffMs = 5000, stableMs = 300000, spawnFn = spawn }) {
  let restarts = 0, child, stopping = false;
  const stop = () => { stopping = true; child?.kill("SIGTERM"); };
  const done = new Promise(resolve => {
    const run = () => {
      const started = Date.now();
      child = spawnFn(command, args, { stdio: ["ignore", "inherit", "inherit"], shell: false });
      child.on("error", e => { log(`Could not start miner: ${e.message}`); resolve({ restarts, error: e.message }); });
      child.on("exit", (code, signal) => {
        if (stopping) return resolve({ restarts, stopped: true });
        if (Date.now() - started > stableMs) restarts = 0; // ran fine for a while: forgive earlier crashes
        if (restarts >= maxRestarts) { log("Miner keeps failing, giving up."); return resolve({ restarts, exitCode: code }); }
        restarts++;
        const wait = Math.min(backoffMs * 2 ** (restarts - 1), 60000);
        log(`Miner exited (${signal || code}). Restart ${restarts} in ${Math.round(wait / 1000)}s`);
        setTimeout(() => !stopping && run(), wait);
      });
    };
    run();
  });
  return { stop, done, restarts: () => restarts };
}
module.exports = { buildCommand, supervise, MINERS };

if (require.main === module) {
  const e = process.env;
  try {
    const { command, args, chain } = buildCommand({ coin: e.COIN, miner: e.MINER || "lolminer", path: e.MINER_PATH, pool: e.POOL,
      wallet: e.WALLET, worker: e.WORKER, tls: e.POOL_TLS === "1", extra: e.EXTRA_ARGS || "" });
    if (!fs.existsSync(command)) throw new Error(`MINER_PATH not found: ${command}`);
    console.log(`Mining ${chain.symbol} (${chain.algo}) to ${e.WALLET} via ${e.POOL}. Ctrl+C to stop.`);
    console.log("Rewards are paid by the pool to that address once its payout threshold is reached.");
    const s = supervise({ command, args });
    for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => s.stop());
    s.done.then(r => process.exit(r.error || r.exitCode ? 1 : 0));
  } catch (err) { console.error(err.message); process.exit(1); }
}
