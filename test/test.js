const assert = require("assert");
const { network } = require("hardhat");
const { ethers } = require("../scripts/common");
const { compile } = require("../scripts/common");
const { solve } = require("../scripts/miner");
(async () => {
  const provider = new ethers.BrowserProvider(network.provider);
  const owner = await provider.getSigner(0), user = await provider.getSigner(1);
  const art = compile();
  const deploy = async (a, args) => {
    const c = await new ethers.ContractFactory(a.abi, a.bytecode, owner).deploy(...args);
    await c.waitForDeployment(); return c;
  };
  const unit = ethers.parseEther;
  const token = await deploy(art.MineToken, ["SIGMA", "SIGMA", unit("150"), unit("50"), 2n, 60n, 8]);
  const ownerAddress = await owner.getAddress(), userAddress = await user.getAddress();
  assert.equal(await token.name(), "SIGMA");
  assert.equal(await token.symbol(), "SIGMA");
  assert.equal(await token.maxSupply(), unit("150"));
  console.log("PASS SIGMA token identity and cap");

  const mine = async () => {
    const challenge = await token.challenge(), target = await token.difficultyTarget();
    const nonce = await solve({ challenge, target, address: ownerAddress, threads: 1 });
    await (await token.mine(nonce)).wait();
  };
  const firstChallenge = await token.challenge(), firstTarget = await token.difficultyTarget();
  const firstNonce = await solve({ challenge: firstChallenge, target: firstTarget, address: ownerAddress, threads: 1 });
  await (await token.mine(firstNonce)).wait();
  assert.equal(await token.balanceOf(ownerAddress), unit("50"));
  // A previous nonce can accidentally satisfy a fresh low-difficulty challenge (1/256 here).
  // Select a deterministic invalid candidate against the current challenge instead.
  const currentChallenge = await token.challenge(), currentTarget = await token.difficultyTarget();
  let staleNonce = firstNonce + 1n;
  while (BigInt(ethers.solidityPackedKeccak256(["bytes32", "address", "uint256"], [currentChallenge, ownerAddress, staleNonce])) <= currentTarget) staleNonce++;
  await assert.rejects(token.mine.staticCall(staleNonce));
  console.log("PASS proof-of-work validation and replay rejection");
  await mine(); await mine();
  assert.equal(await token.balanceOf(ownerAddress), unit("125"));
  await mine();
  assert.equal(await token.totalSupply(), unit("150"));
  assert.equal(await token.currentReward(), 0n);
  console.log("PASS halving and hard supply cap");

  const forwarder = await deploy(art.MinerForwarder, []);
  const pool = await deploy(art.StakePool, [await token.getAddress(), await token.getAddress(), ownerAddress, await forwarder.getAddress()]);
  assert.equal((await pool.stakeToken()).toLowerCase(), (await token.getAddress()).toLowerCase());
  assert.equal((await pool.rewardToken()).toLowerCase(), (await token.getAddress()).toLowerCase());
  await (await token.transfer(userAddress, unit("20"))).wait();
  await (await token.approve(await pool.getAddress(), unit("50"))).wait();
  await (await token.connect(user).approve(await pool.getAddress(), unit("20"))).wait();
  await (await pool.stake(unit("50"))).wait();
  await (await pool.connect(user).stake(unit("20"))).wait();
  await (await token.approve(await pool.getAddress(), unit("10"))).wait();
  await (await pool.fund(unit("10"), 1000)).wait();
  await network.provider.send("evm_increaseTime", [500]);
  await network.provider.send("evm_mine");
  assert((await pool.earned(ownerAddress)) > 0n);
  assert((await pool.earned(userAddress)) > 0n);
  await (await pool.connect(user).withdraw(unit("20"))).wait();
  assert.equal(await pool.staked(userAddress), 0n);
  console.log("PASS SIGMA-only staking, reward funding and withdrawal");

  const { CHAINS, verifyChain } = require("../scripts/chains");
  assert.deepEqual(Object.keys(CHAINS).sort(), ["kaia", "kairos"]);
  const fake = id => ({ getNetwork: async () => ({ chainId: BigInt(id) }) });
  assert.equal((await verifyChain(fake(8217), { CHAIN: "kaia" })).symbol, "KAIA");
  assert.equal((await verifyChain(fake(1001), { CHAIN: "kairos" })).testnet, true);
  await assert.rejects(verifyChain(fake(61), { CHAIN: "kaia" }), /expects 8217/);
  await assert.rejects(verifyChain(fake(8217), { CHAIN: "etc" }), /No other networks/);
  console.log("PASS Kaia/Kairos-only network guard");
})().catch(e => { console.error("FAIL", e); process.exit(1); });
