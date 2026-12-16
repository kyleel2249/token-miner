const { compile, signer, ethers } = require("./common");
const { verifyChain, ensureRpc } = require("./chains");
(async () => {
  await ensureRpc();
  const w = signer(), c = compile(), e = process.env;
  await verifyChain(w.provider);
  const deploy = async (art, args) => {
    const x = await new ethers.ContractFactory(art.abi, art.bytecode, w).deploy(...args);
    await x.waitForDeployment(); return x.getAddress();
  };
  let token = e.TOKEN_ADDRESS;
  if (!token) {
    token = await deploy(c.MineToken, [e.NAME || "Collective", e.SYMBOL || "CLT",
      ethers.parseEther(e.MAX_SUPPLY || "21000000"), ethers.parseEther(e.REWARD || "50"),
      BigInt(e.HALVING || 210000), BigInt(e.BLOCK_SECONDS || 60), Number(e.BITS || 22)]);
    console.log("TOKEN_ADDRESS=" + token);
  }
  const stakeToken = e.STAKE_TOKEN || token;
  // A sponsor can pay for the deployment while someone else owns the pool: set POOL_OWNER
  const owner = ethers.getAddress(e.POOL_OWNER || await w.getAddress());
  let forwarder = e.FORWARDER_ADDRESS;
  if (!forwarder) { forwarder = await deploy(c.MinerForwarder, []); console.log("FORWARDER_ADDRESS=" + forwarder); }
  console.log("POOL_ADDRESS=" + await deploy(c.StakePool, [stakeToken, e.REWARD_TOKEN || token, owner, forwarder]));
  console.log("POOL_OWNER=" + owner);
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
