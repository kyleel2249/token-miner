// Same network-data mining client as miner.js, but RELAYER_URL pays the KAIA gas for the proof.
// Gasless CPU nonce mining stays retired: no hashing happens here.
const { main } = require("./miner");
if (require.main === module) main({ gasless: true }).catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
module.exports = { miningMode: "network-data", cpuMiningEnabled: false };
