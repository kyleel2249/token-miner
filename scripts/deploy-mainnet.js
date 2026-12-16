// Explicit Mainnet entry point. Mainnet always requires a deliberate confirmation.
if (process.env.CHAIN && process.env.CHAIN.toLowerCase() !== "kaia") {
  throw new Error("deploy:mainnet requires CHAIN=kaia; refusing to override an explicit network choice.");
}
if (process.env.CONFIRM_MAINNET !== "YES") {
  throw new Error("Mainnet deployment blocked. Set CHAIN=kaia and CONFIRM_MAINNET=YES only after Kairos testing and independent review.");
}
process.env.CHAIN = "kaia";
process.env.RPC_URL = process.env.RPC_URL || "https://public-en.node.kaia.io";
require("./deploy");
