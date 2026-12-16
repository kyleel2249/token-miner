const { compile, signer, ethers } = require("./common");
(async () => {
  const w = signer(), c = compile(), e = process.env;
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
  console.log("POOL_ADDRESS=" + await deploy(c.StakePool, [stakeToken, e.REWARD_TOKEN || token]));
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
