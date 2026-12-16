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
    const existing = new ethers.Contract(token, ["function name() view returns(string)", "function symbol() view returns(string)"], w);
    if (await existing.name() !== "Collective" || await existing.symbol() !== "CLT")
      throw new Error("TOKEN_ADDRESS must be the Collective (CLT) token. Other tokens are not supported.");
    console.log("Using existing Collective token:", token);
  } else {
    const bits = Number(e.BITS || 22);
    if (!Number.isInteger(bits) || bits < 1 || bits > 200) throw new Error("BITS must be an integer from 1 to 200");
    token = await deploy(c.MineToken, ["Collective", "CLT",
      ethers.parseEther(e.MAX_SUPPLY || "21000000"), ethers.parseEther(e.REWARD || "50"),
      BigInt(e.HALVING || 210000), BigInt(e.BLOCK_SECONDS || 60), bits]);
    console.log("TOKEN_ADDRESS=" + token);
  }
  const owner = ethers.getAddress(e.POOL_OWNER || await w.getAddress());
  const forwarder = e.FORWARDER_ADDRESS || await deploy(c.MinerForwarder, []);
  console.log("FORWARDER_ADDRESS=" + forwarder);
  const pool = await deploy(c.StakePool, [token, token, owner, forwarder]);
  console.log("POOL_ADDRESS=" + pool);
  console.log("POOL_OWNER=" + owner);
  console.log("NETWORK=" + network.name, "CHAIN_ID=" + network.id, "EXPLORER=" + network.explorer);
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
