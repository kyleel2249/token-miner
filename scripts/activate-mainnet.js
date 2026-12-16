const { compile, signer, ethers } = require("./common");
const { verifyChain } = require("./chains");

const TOKEN = "0x59673B71aed164E9A52C15a8b11C22222FaDAD5e";
const SILO = "0xA9F437627A3D4e4D9A044f5Ea2fDe7e9E4ceEf06";
const POOL = "0xF3Ab0607ABB93870Ed998dBa8a367F9b5745A92A";
const FORWARDER = "0x0dD52376FC0f7C808cB901e9502283398a4c1377";

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const enabled = name => process.env[name] === "YES";

(async () => {
  if (process.env.CHAIN !== "kaia") throw new Error("This operations script is Mainnet-only: set CHAIN=kaia.");
  if (!process.env.RPC_URL) throw new Error("Set RPC_URL to a trusted Kaia Mainnet RPC endpoint.");
  const wallet = signer();
  const network = await verifyChain(wallet.provider);
  if (network.id !== 8217) throw new Error("Refusing to operate outside Kaia Mainnet (8217).");
  const owner = await wallet.getAddress();
  for (const [label, value] of [["NETWORK_VERIFIER_ADDRESS", process.env.NETWORK_VERIFIER_ADDRESS], ["SILO_OPERATOR_ADDRESS", process.env.SILO_OPERATOR_ADDRESS]]) {
    if (value && !ethers.isAddress(value)) throw new Error(label + " is not a valid EVM address.");
  }
  const art = compile();
  const token = new ethers.Contract(process.env.TOKEN_ADDRESS || TOKEN, art.MineToken.abi, wallet);
  const silo = new ethers.Contract(process.env.SILO_ADDRESS || SILO, art.SigmaBandwidthSilo.abi, wallet);
  const pool = new ethers.Contract(process.env.POOL_ADDRESS || POOL, art.StakePool.abi, wallet);
  const forwarderAddress = process.env.FORWARDER_ADDRESS || FORWARDER;

  for (const [label, address] of [["token", await token.getAddress()], ["silo", await silo.getAddress()], ["pool", await pool.getAddress()], ["forwarder", forwarderAddress]]) {
    if (!ethers.isAddress(address) || await wallet.provider.getCode(address) === "0x")
      throw new Error("Missing or invalid Mainnet contract: " + label);
  }

  const [tokenOwner, siloOwner, poolOwner, siloLink, siloToken, stakeToken, rewardToken, trustedForwarder,
    supply, maxSupply, miningReserve, ecosystemReserve, verifierNow, operatorNow, rewardRate, periodEnd] = await Promise.all([
    token.owner(), silo.owner(), pool.owner(), token.bandwidthSilo(), silo.sigmaToken(),
    pool.stakeToken(), pool.rewardToken(), pool.trustedForwarder(), token.totalSupply(),
    token.maxSupply(), token.miningReserveRemaining(), token.ecosystemReserveRemaining(),
    token.verifiers(process.env.NETWORK_VERIFIER_ADDRESS || ethers.ZeroAddress),
    silo.operators(process.env.SILO_OPERATOR_ADDRESS || ethers.ZeroAddress), pool.rate(), pool.periodEnd()
  ]);
  const checks = [
    ["token owner is connected wallet", same(tokenOwner, owner)],
    ["Silo owner is connected wallet", same(siloOwner, owner)],
    ["pool owner is connected wallet", same(poolOwner, owner)],
    ["token is linked to deployed Silo", same(siloLink, await silo.getAddress())],
    ["Silo points to SIGMA token", same(siloToken, await token.getAddress())],
    ["staking token is SIGMA", same(stakeToken, await token.getAddress())],
    ["reward token is SIGMA", same(rewardToken, await token.getAddress())],
    ["pool trusts deployed forwarder", same(trustedForwarder, forwarderAddress)],
    ["fixed supply cap is 21M", maxSupply === ethers.parseEther("21000000")],
    ["total supply does not exceed cap", supply <= maxSupply]
  ];
  for (const [label, ok] of checks) console.log((ok ? "PASS " : "FAIL ") + label);
  if (checks.some(([, ok]) => !ok)) throw new Error("Mainnet integrity preflight failed; no transactions sent.");

  console.log("\nMAINNET STATUS");
  console.log("Owner:", owner);
  console.log("Verifier:", process.env.NETWORK_VERIFIER_ADDRESS || "(not configured)", "currently authorized:", verifierNow);
  console.log("Gateway:", process.env.SILO_OPERATOR_ADDRESS || "(not configured)", "currently authorized:", operatorNow);
  console.log("Mining reserve:", ethers.formatEther(miningReserve), "SIGMA");
  console.log("Ecosystem reserve:", ethers.formatEther(ecosystemReserve), "SIGMA");
  console.log("Staking reward rate:", rewardRate.toString(), "period end:", periodEnd.toString());
  console.log("Total supply:", ethers.formatEther(supply), "/", ethers.formatEther(maxSupply));

  const changes = [];
  const verifier = process.env.NETWORK_VERIFIER_ADDRESS;
  if (verifier && !verifierNow) {
    if (!ethers.isAddress(verifier) || same(verifier, owner)) throw new Error("Verifier must be a valid, separately controlled address (not the deployer).");
    changes.push(["authorize verifier", () => token.setVerifier(ethers.getAddress(verifier), true), "CONFIRM_VERIFIER_AUTHORIZATION"]);
  }
  const operator = process.env.SILO_OPERATOR_ADDRESS;
  if (operator && !operatorNow) {
    if (!ethers.isAddress(operator) || same(operator, owner)) throw new Error("Gateway operator must be a valid, separately controlled address (not the deployer).");
    changes.push(["authorize bandwidth gateway", () => silo.setOperator(ethers.getAddress(operator), true), "CONFIRM_GATEWAY_AUTHORIZATION"]);
  }

  const rewardAmount = process.env.STAKING_REWARD_AMOUNT || "";
  const rewardDays = process.env.STAKING_REWARD_DAYS || "";
  if (rewardAmount || rewardDays) {
    if (!(Number(rewardAmount) > 0) || !(Number(rewardDays) > 0))
      throw new Error("Set both STAKING_REWARD_AMOUNT and STAKING_REWARD_DAYS to positive values.");
    const amount = ethers.parseUnits(rewardAmount, 18);
    if (amount > ecosystemReserve) throw new Error("Requested staking reward exceeds remaining ecosystem reserve.");
    const tokenAddress = await token.getAddress(), poolAddress = await pool.getAddress();
    changes.push(["release and fund staking rewards", async () => {
      const release = await token.releaseEcosystemReserve(owner, amount);
      await release.wait();
      const approve = await token.approve(poolAddress, amount);
      await approve.wait();
      const fund = await pool.fund(amount, BigInt(Math.floor(Number(rewardDays) * 86400)));
      return fund;
    }, "CONFIRM_STAKING_FUNDING"]);
  }

  if (!changes.length) {
    console.log("\nNo changes requested. This was a read-only preflight.");
    return;
  }
  console.log("\nPlanned transactions:", changes.map(x => x[0]).join("; "));
  if (!enabled("EXECUTE_MAINNET_OPERATIONS")) {
    console.log("DRY RUN: no transactions sent. Set EXECUTE_MAINNET_OPERATIONS=YES plus the matching per-operation confirmation variables to execute.");
    return;
  }
  for (const [label, action, confirmation] of changes) {
    if (!enabled(confirmation)) throw new Error("Missing " + confirmation + "=YES; refusing to execute " + label + ".");
    const tx = await action();
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error(label + " transaction did not confirm successfully.");
    console.log("CONFIRMED", label, receipt.hash);
  }
  console.log("\nRe-run npm run verify:deployment and this script to confirm final on-chain state.");
})().catch(error => {
  console.error("SIGMA Mainnet operations aborted:", error.shortMessage || error.message);
  process.exitCode = 1;
});
