// CPU proof-of-work mining has been retired. SIGMA issuance now requires an independently
// attested network contribution signed by the configured network verifier.
if (require.main === module) {
  console.error("CPU mining is disabled. SIGMA rewards require verified network-data proofs; configure the network node and auditor service.");
  process.exit(1);
}
module.exports = { miningMode: "network-data", cpuMiningEnabled: false };
