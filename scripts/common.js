const fs = require("fs"), path = require("path"), solc = require("solc"), { ethers } = require("ethers");
const root = path.join(__dirname, "..");

function compile(extra = []) {
  const sources = {};
  for (const f of ["MineToken.sol", "StakePool.sol", "MinerForwarder.sol", ...extra])
    sources[f] = { content: fs.readFileSync(path.join(root, "contracts", f), "utf8") };
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: "Solidity", sources,
    settings: { evmVersion: "paris", optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } }
  }), { import: p => ({ contents: fs.readFileSync(require.resolve(p, { paths: [root] }), "utf8") }) }));
  const errors = (out.errors || []).filter(e => e.severity === "error");
  if (errors.length) throw new Error(errors.map(e => e.formattedMessage).join("\n"));
  const get = (f, n) => ({ abi: out.contracts[f][n].abi, bytecode: out.contracts[f][n].evm.bytecode.object });
  const result = { MineToken: get("MineToken.sol", "MineToken"), StakePool: get("StakePool.sol", "StakePool"),
    MinerForwarder: get("MinerForwarder.sol", "MinerForwarder") };
  for (const f of extra) { const n = path.basename(f, ".sol"); result[n] = get(f, n); }
  return result;
}

function env(name) {
  if (!process.env[name]) { console.error(`Missing environment variable ${name}`); process.exit(1); }
  return process.env[name];
}
const signer = (keyVar = "PRIVATE_KEY") => new ethers.NonceManager(new ethers.Wallet(env(keyVar), new ethers.JsonRpcProvider(env("RPC_URL"))));
module.exports = { compile, env, signer, ethers };

// Gas estimates are taken before time advances; rewards accrued by mining time can cost an extra storage write
async function send(contract, method, ...args) {
  const gas = await contract[method].estimateGas(...args);
  return contract[method](...args, { gasLimit: gas + 60000n });
}
module.exports.send = send;
