const { compile, ethers } = require("./common");
const { CHAINS, verifyChain } = require("./chains");

(async () => {
  const e = process.env;
  const chainName = (e.CHAIN || "").toLowerCase();
  if (!CHAINS[chainName]) throw new Error("Set CHAIN=kaia or CHAIN=kairos.");
  if (!e.RPC_URL) throw new Error("Set RPC_URL to the intended Kaia RPC endpoint.");

  const provider = new ethers.JsonRpcProvider(e.RPC_URL);
  const chain = await verifyChain(provider, e);
  const addresses = {
    token: ethers.getAddress(e.TOKEN_ADDRESS || ""),
    silo: ethers.getAddress(e.SILO_ADDRESS || ""),
    pool: ethers.getAddress(e.POOL_ADDRESS || ""),
    forwarder: ethers.getAddress(e.FORWARDER_ADDRESS || "")
  };

  for (const [label, address] of Object.entries(addresses)) {
    const code = await provider.getCode(address);
    if (code === "0x") throw new Error(`No contract bytecode at ${label} address ${address}`);
  }

  const artifacts = compile();
  const token = new ethers.Contract(addresses.token, artifacts.MineToken.abi, provider);
  const silo = new ethers.Contract(addresses.silo, artifacts.SigmaBandwidthSilo.abi, provider);
  const pool = new ethers.Contract(addresses.pool, artifacts.StakePool.abi, provider);
  const forwarder = new ethers.Contract(addresses.forwarder, artifacts.MinerForwarder.abi, provider);

  const [name, symbol, decimals, maxSupply, totalSupply, miningReserve, ecosystemReserve,
    siloLink, tokenOwner, siloToken, siloOwner, stakeToken, rewardToken, poolOwner,
    trustedForwarder, verifierConfigured, siloOperatorConfigured, stakingRate, stakingPeriodEnd] = await Promise.all([
    token.name(), token.symbol(), token.decimals(), token.maxSupply(), token.totalSupply(),
    token.miningReserveRemaining(), token.ecosystemReserveRemaining(), token.bandwidthSilo(),
    token.owner(), silo.sigmaToken(), silo.owner(), pool.stakeToken(), pool.rewardToken(),
    pool.owner(), pool.trustedForwarder(),
    token.verifiers(process.env.NETWORK_VERIFIER_ADDRESS || ethers.ZeroAddress),
    silo.operators(process.env.SILO_OPERATOR_ADDRESS || ethers.ZeroAddress),
    pool.rate(), pool.periodEnd()
  ]);

  const expectedCap = ethers.parseEther("21000000");
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const checks = [
    ["token name", name === "SIGMA"],
    ["token symbol", symbol === "SIGMA"],
    ["18 decimals", decimals === 18n],
    ["21M hard cap", maxSupply === expectedCap],
    ["total supply does not exceed cap", totalSupply <= expectedCap],
    ["mining reserve does not exceed original allocation", miningReserve <= ethers.parseEther("9450000")],
    ["ecosystem reserve does not exceed original allocation", ecosystemReserve <= ethers.parseEther("11550000")],
    ["token points to Silo", same(siloLink, addresses.silo)],
    ["Silo points to token", same(siloToken, addresses.token)],
    ["staking pool stake token is SIGMA", same(stakeToken, addresses.token)],
    ["staking pool reward token is SIGMA", same(rewardToken, addresses.token)],
    ["staking pool trusts configured forwarder", same(trustedForwarder, addresses.forwarder)],
    ["forwarder bytecode exists", (await provider.getCode(addresses.forwarder)) !== "0x"]
  ];

  for (const [label, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  console.log("NETWORK=" + chain.name);
  console.log("CHAIN_ID=" + chain.id);
  console.log("TOKEN_OWNER=" + tokenOwner);
  console.log("SILO_OWNER=" + siloOwner);
  console.log("POOL_OWNER=" + poolOwner);
  console.log("TOTAL_SUPPLY=" + ethers.formatEther(totalSupply));
  console.log("MINING_RESERVE_REMAINING=" + ethers.formatEther(miningReserve));
  console.log("ECOSYSTEM_RESERVE_REMAINING=" + ethers.formatEther(ecosystemReserve));
  console.log("MINING_VERIFIER_AUTHORIZED=" + verifierConfigured);
  console.log("BANDWIDTH_GATEWAY_AUTHORIZED=" + siloOperatorConfigured);
  console.log("STAKING_REWARDS_FUNDED=" + (stakingRate > 0n && stakingPeriodEnd > BigInt(Math.floor(Date.now() / 1000))));
  console.log("STAKING_REWARD_RATE=" + stakingRate.toString());
  console.log("STAKING_PERIOD_END=" + stakingPeriodEnd.toString());

  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) throw new Error(`${failed.length} deployment integrity check(s) failed.`);
  console.log("PASS all SIGMA deployment integrity checks");
})().catch(error => {
  console.error("SIGMA deployment verification failed:", error.shortMessage || error.message);
  process.exitCode = 1;
});
