const { compile, signer, ethers } = require("./common");
const { verifyChain, ensureRpc } = require("./chains");

(async () => {
  const e = process.env;
  await ensureRpc();
  const w = signer();\n  const network = await verifyChain(w.provider);
  if (network.id === 8217 && e.CONFIRM_MAINNET !== "YES")
    throw new Error("Mainnet deployment blocked. Complete Kairos testing, then set CONFIRM_MAINNET=YES.");
  if (e.TOKEN_ADDRESS)
    throw new Error("TOKEN_ADDRESS reuse is disabled: fixed-supply SIGMA requires a fresh deployment; existing immutable tokens cannot be converted.");
  if (e.MAX_SUPPLY && ethers.parseEther(e.MAX_SUPPLY) !== ethers.parseEther("21000000"))
    throw new Error("SIGMA maximum supply is permanently fixed at 21,000,000.");
  const owner = await w.getAddress(), c = compile();
  const deploy = async (art, args, name) => {
    const contract = await new ethers.ContractFactory(art.abi, art.bytecode, w).deploy(...args);
    await contract.waitForDeployment();
    const receipt = await contract.deploymentTransaction().wait();
    const address = await contract.getAddress();
    console.log(`Deployed ${name}: ${address} (tx ${receipt.hash})`);
    return contract;
  };

  const halvingGiB = BigInt(e.HALVING_GIB || "210000");
  const minSessionSeconds = Number(e.MIN_SESSION_SECONDS || 60);
  const minQualityBps = Number(e.MIN_QUALITY_BPS || 7000);
  if (halvingGiB <= 0n) throw new Error("HALVING_GIB must be positive");
  if (!Number.isInteger(minSessionSeconds) || minSessionSeconds < 1) throw new Error("MIN_SESSION_SECONDS must be positive");
  if (!Number.isInteger(minQualityBps) || minQualityBps < 0 || minQualityBps > 10000) throw new Error("MIN_QUALITY_BPS must be 0-10000");

  const tokenArgs = ["SIGMA", "SIGMA", halvingGiB, minSessionSeconds, minQualityBps];
  const token = await deploy(c.MineToken, tokenArgs, "SIGMA fixed-supply ERC-20");
  const tokenAddress = await token.getAddress();
  const silo = await deploy(c.SigmaBandwidthSilo, [tokenAddress, owner], "SIGMA bandwidth silo");
  const siloAddress = await silo.getAddress();
  await (await token.setBandwidthSilo(siloAddress)).wait();
  console.log("Linked bandwidth silo to SIGMA token.");

  const forwarder = e.FORWARDER_ADDRESS
    ? ethers.getAddress(e.FORWARDER_ADDRESS)
    : await deploy(c.MinerForwarder, [], "SIGMA staking forwarder").then(x => x.getAddress());
  const poolOwner = ethers.getAddress(e.POOL_OWNER || owner);
  const pool = await deploy(c.StakePool, [tokenAddress, tokenAddress, poolOwner, forwarder], "SIGMA staking pool");
  const poolAddress = await pool.getAddress();

  if (e.NETWORK_VERIFIER_ADDRESS) {
    const verifier = ethers.getAddress(e.NETWORK_VERIFIER_ADDRESS);
    await (await token.setVerifier(verifier, true)).wait();
    console.log("Authorized mining application/verifier:", verifier);
  } else {
    console.log("WARNING: mining remains disabled until the owner authorizes an independent verifier/mining application.");
  }
  if (e.SILO_OPERATOR_ADDRESS) {
    const operator = ethers.getAddress(e.SILO_OPERATOR_ADDRESS);
    await (await silo.setOperator(operator, true)).wait();
    console.log("Authorized bandwidth gateway operator:", operator);
  } else {
    console.log("WARNING: bandwidth redemption remains pending until the owner authorizes a real gateway operator.");
  }

  console.log("\n=== SIGMA DEPLOYMENT RECORD ===");
  console.log("NETWORK=" + network.name, "CHAIN_ID=" + network.id, "EXPLORER=" + network.explorer);
  console.log("OWNER=" + owner);
  console.log("TOKEN_ADDRESS=" + tokenAddress);
  console.log("SILO_ADDRESS=" + siloAddress);
  console.log("POOL_ADDRESS=" + poolAddress);
  console.log("FORWARDER_ADDRESS=" + forwarder);
  console.log("MAX_SUPPLY=21000000");
  console.log("DECIMALS=18");
  console.log("INITIAL_MINING_RESERVE=9450000 SIGMA");
  console.log("INITIAL_ECOSYSTEM_RESERVE=11550000 SIGMA");
  console.log("TOKEN_CONSTRUCTOR_ARGS=" + JSON.stringify(tokenArgs.map((v, i) => typeof v === "bigint" ? v.toString() : v)));
  console.log("SILO_CONSTRUCTOR_ARGS=" + JSON.stringify([tokenAddress, owner]));
  console.log("POOL_CONSTRUCTOR_ARGS=" + JSON.stringify([tokenAddress, tokenAddress, poolOwner, forwarder]));
  console.log("NOTE: no liquidity is created and no automatic stablecoin payout is activated.");
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
