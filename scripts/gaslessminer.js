// Gasless CPU nonce mining is retired. Network-data proofs are verifier-attested and submitted
// through the SIGMA network proof flow; gasless staking actions remain available separately.
if (require.main === module) {
  console.error("Gasless CPU mining is disabled. Use independently verified network contribution proofs.");
  process.exit(1);
}
module.exports = { miningMode: "network-data", cpuMiningEnabled: false };
