// HARDHAT_CHAIN_ID lets tests run a local chain under a specific ID (e.g. 59144 for the payout worker).
module.exports = {
  solidity: "0.8.26",
  networks: { hardhat: process.env.HARDHAT_CHAIN_ID ? { chainId: Number(process.env.HARDHAT_CHAIN_ID) } : {} },
};
