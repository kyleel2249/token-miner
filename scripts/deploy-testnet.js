// Explicit Kairos entry point. The shared deployer still verifies the live RPC chain ID.
if (process.env.CHAIN && process.env.CHAIN.toLowerCase() !== "kairos") {
  throw new Error("deploy:testnet requires CHAIN=kairos; refusing to override an explicit network choice.");
}
process.env.CHAIN = "kairos";
process.env.RPC_URL = process.env.RPC_URL || "https://public-en-kairos.node.kaia.io";
if (process.env.CONFIRM_MAINNET === "YES") {
  throw new Error("Kairos deployment cannot be combined with CONFIRM_MAINNET=YES.");
}
require("./deploy");
