const { compile, signer, ethers } = require("./common");
const { verifyChain, ensureRpc } = require("./chains");
(async () => {
  const e = process.env;
  await ensureRpc();
  if (String(e.CHAIN || "").toLowerCase() === "kaia" && e.CONFIRM_MAINNET !== "YES")
    throw new Error("Mainnet deployment blocked. Set CONFIRM_MAINNET=YES after completing a Kairos test deployment.");
  const w = signer(), c = compile(), network = await verifyChain(w.provider);
  const deploy = async (art, args) => {
    const x = await new ethers.ContractFactory(art.abi, art.bytecode, w).deploy(...args);
    await x.waitForDeployment();
    const receipt = await x.deploymentTransaction().wait();
    console.log(`Deployed ${art.contractName || "contract"}: ${await x.getAddress()} (tx ${receipt.hash})`);
    return x.getAddress();
  };
  let token = e.TOKEN_ADDRESS;
  if (token) {
    if (!ethers.isAddress(token)) throw new Error("TOKEN_ADDRESS is invalid");
    const existing = new ethers.Contract(token, [
      "function name() view returns(string)", "function symbol() view returns(string)",
      "function totalVerifiedBytes() view returns(uint256)", "function initialReward() view returns(uint256)",
      "function REFERENCE_MUSD_MICRO_PER_GIB() view returns(uint256)", "function REFERENCE_MUSD_MICRO_PER_SIGMA() view returns(uint256)",
      "function REFERENCE_USDT_MICRO_PER_GIB() view returns(uint256)", "function REFERENCE_USDT_MICRO_PER_SIGMA() view returns(uint256)",
      "function submitNetworkProof((bytes32 taskId,address miner,uint256 verifiedBytes,uint32 durationSeconds,uint16 qualityBps,uint64 issuedAt,uint64 expiresAt,uint256 nonce),address,bytes)"
    ], w);
    if (await existing.name() !== "SIGMA" || await existing.symbol() !== "SIGMA")
      throw new Error("TOKEN_ADDRESS must be the SIGMA (SIGMA) token. Other tokens are not supported.");
    try {
      await existing.totalVerifiedBytes();
      if (await existing.initialReward() !== ethers.parseEther("1")) throw new Error("TOKEN_ADDRESS does not use the required 1 SIGMA/GiB initial reward.");
      if (await existing.REFERENCE_MUSD_MICRO_PER_GIB() !== 1_000_000_000n || await existing.REFERENCE_MUSD_MICRO_PER_SIGMA() !== 1_000_000_000n ||
          await existing.REFERENCE_USDT_MICRO_PER_GIB() !== 1_000_000_000n || await existing.REFERENCE_USDT_MICRO_PER_SIGMA() !== 1_000_000_000n)
        throw new Error("TOKEN_ADDRESS does not expose the required 1,000 mUSD and 1,000 USDT reference amounts per SIGMA/GiB.");
    } catch (error) {
      if (/required 1 SIGMA|reference amounts/.test(error.message)) throw error;
      throw new Error("TOKEN_ADDRESS is a legacy token without the required network-mining economics. Deploy a new network-proof SIGMA contract; existing immutable contracts cannot be converted.");
    }
    console.log("Using existing network-mined SIGMA token with verified target economics:", token);
  } else {
    const qualityBps = Number(e.MIN_QUALITY_BPS || 7000);
    const minSessionSeconds = Number(e.MIN_SESSION_SECONDS || 60);
    if (!Number.isInteger(qualityBps) || qualityBps < 0 || qualityBps > 10000) throw new Error("MIN_QUALITY_BPS must be 0-10000");
    if (!Number.isInteger(minSessionSeconds) || minSessionSeconds < 1) throw new Error("MIN_SESSION_SECONDS must be positive");
    if (e.REWARD_PER_GIB && ethers.parseEther(e.REWARD_PER_GIB) !== ethers.parseEther("1"))
      throw new Error("REWARD_PER_GIB is fixed at 1 SIGMA/GiB for the revised network mining economics.");
    token = await deploy(c.MineToken, ["SIGMA", "SIGMA",
      ethers.parseEther(e.MAX_SUPPLY || "21000000"), ethers.parseEther("1"),
      BigInt(e.HALVING_GIB || 210000), minSessionSeconds, qualityBps]);
    console.log("TOKEN_ADDRESS=" + token);
  }
  if (e.NETWORK_VERIFIER_ADDRESS) {
    if (!ethers.isAddress(e.NETWORK_VERIFIER_ADDRESS)) throw new Error("NETWORK_VERIFIER_ADDRESS is invalid");
    const networkToken = new ethers.Contract(token, c.MineToken.abi, w);
    if (!(await networkToken.verifiers(e.NETWORK_VERIFIER_ADDRESS))) {
      await (await networkToken.setVerifier(e.NETWORK_VERIFIER_ADDRESS, true)).wait();
    }
    console.log("NETWORK_VERIFIER_ADDRESS=" + ethers.getAddress(e.NETWORK_VERIFIER_ADDRESS));
  }
  const owner = ethers.getAddress(e.POOL_OWNER || await w.getAddress());
  const forwarder = e.FORWARDER_ADDRESS || await deploy(c.MinerForwarder, []);
  console.log("FORWARDER_ADDRESS=" + forwarder);
  const pool = await deploy(c.StakePool, [token, token, owner, forwarder]);
  console.log("POOL_ADDRESS=" + pool);
  console.log("POOL_OWNER=" + owner);
  console.log("NETWORK=" + network.name, "CHAIN_ID=" + network.id, "EXPLORER=" + network.explorer);
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
