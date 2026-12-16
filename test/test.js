const assert = require("node:assert/strict");
const { network } = require("hardhat");
const { ethers, compile } = require("../scripts/common");

(async () => {
  const provider = new ethers.BrowserProvider(network.provider);
  const owner = await provider.getSigner(0), user = await provider.getSigner(1);
  const art = compile();
  const deploy = async (a, args) => {
    const c = await new ethers.ContractFactory(a.abi, a.bytecode, owner).deploy(...args);
    await c.waitForDeployment(); return c;
  };
  const unit = ethers.parseEther, gib = 1_073_741_824n;
  const token = await deploy(art.MineToken, ["SIGMA", "SIGMA", unit("10"), unit("1"), 2n, 60, 7000]);
  const ownerAddress = await owner.getAddress(), userAddress = await user.getAddress();
  assert.equal(await token.name(), "SIGMA");
  assert.equal(await token.symbol(), "SIGMA");
  assert.equal(await token.maxSupply(), unit("10"));
  assert.equal(await token.currentReward(), unit("1"));
  assert.equal(await token.INITIAL_SIGMA_PER_GIB(), unit("1"));
  assert.equal(await token.REFERENCE_MUSD_MICRO_PER_GIB(), 1_000_000_000n);
  assert.equal(await token.REFERENCE_USDT_MICRO_PER_GIB(), 1_000_000_000n);
  assert.equal(await token.REFERENCE_MUSD_MICRO_PER_SIGMA(), 1_000_000_000n);
  assert.equal(await token.REFERENCE_USDT_MICRO_PER_SIGMA(), 1_000_000_000n);
  assert.equal(await token.referenceMusdMicrosForBytes(gib), 1_000_000_000n);
  assert.equal(await token.referenceUsdtMicrosForBytes(gib), 1_000_000_000n);
  assert.equal(await token.referenceMusdMicrosForReward(unit("1")), 1_000_000_000n);
  assert.equal(await token.referenceUsdtMicrosForReward(unit("1")), 1_000_000_000n);
  assert.equal(await token.referenceMusdMicrosForBytes(gib / 2n), 500_000_000n);
  assert.equal(await token.referenceMusdMicrosForBytes(1_048_576n), 976_562n);
  assert.equal(await token.rewardForBytes(1_048_576n), unit("0.0009765625"));
  await assert.rejects(deploy(art.MineToken, ["SIGMA", "SIGMA", unit("100"), unit("0.5"), 2n, 60, 7000]), /bad economics/);
  assert.equal(await token.minimumSessionSeconds(), 60n);
  assert.equal(await token.minimumQualityBps(), 7000n);
  await (await token.setVerifier(ownerAddress, true)).wait();
  console.log("PASS SIGMA identity, supply cap and network mining policy");

  const domain = { name: "SIGMA", version: "1", chainId: Number((await provider.getNetwork()).chainId), verifyingContract: await token.getAddress() };
  const types = { NetworkProof: [
    { name: "taskId", type: "bytes32" }, { name: "miner", type: "address" },
    { name: "verifiedBytes", type: "uint256" }, { name: "durationSeconds", type: "uint32" },
    { name: "qualityBps", type: "uint16" }, { name: "issuedAt", type: "uint64" },
    { name: "expiresAt", type: "uint64" }, { name: "nonce", type: "uint256" }
  ] };
  let nonce = 0n, taskNo = 1;
  const mineNetwork = async (minerAddress, bytes = gib, quality = 9000) => {
    const block = await provider.getBlock("latest"), issuedAt = BigInt(block.timestamp);
    const proof = { taskId: ethers.keccak256(ethers.toUtf8Bytes("network-task-" + taskNo++)), miner: minerAddress,
      verifiedBytes: bytes, durationSeconds: 60, qualityBps: quality, issuedAt,
      expiresAt: issuedAt + 300n, nonce };
    const signature = await owner.signTypedData(domain, types, proof);
    const tx = await token.connect(user).submitNetworkProof(proof, ownerAddress, signature);
    const receipt = await tx.wait();
    const event = receipt.logs.map(log => { try { return token.interface.parseLog(log); } catch { return null; } })
      .find(parsed => parsed?.name === "NetworkContributionMined");
    assert.ok(event, "mining event must be emitted");
    nonce++;
    return { proof, referenceMusdMicros: event.args.referenceMusdMicros, referenceUsdtMicros: event.args.referenceUsdtMicros };
  };
  await assert.rejects(token.mine(1n), /CPU mining disabled/);
  await assert.rejects(token.mineFor(ownerAddress, 1n), /CPU mining disabled/);
  await assert.rejects(token.mineWithSig(ownerAddress, 1n, 0n, 0n, "0x"), /CPU mining disabled/);
  await assert.rejects(mineNetwork(ownerAddress, gib, 6000), /quality below threshold/);
  const firstMined = await mineNetwork(ownerAddress, gib);
  assert.equal(firstMined.referenceMusdMicros, 1_000_000_000n);
  assert.equal(firstMined.referenceUsdtMicros, 1_000_000_000n);
  assert.equal(await token.balanceOf(ownerAddress), unit("1"));
  assert.equal(await token.totalVerifiedBytes(), gib);
  const replayBlock = await provider.getBlock("latest");
  const replayProof = { taskId: ethers.keccak256(ethers.toUtf8Bytes("replay")), miner: ownerAddress,
    verifiedBytes: gib, durationSeconds: 60, qualityBps: 9000,
    issuedAt: BigInt(replayBlock.timestamp), expiresAt: BigInt(replayBlock.timestamp + 300), nonce: 0n };
  await assert.rejects(token.connect(user).submitNetworkProof(replayProof, ownerAddress, "0x"), /invalid network nonce/);
  const boundaryMined = await mineNetwork(ownerAddress, gib);
  assert.equal(boundaryMined.referenceMusdMicros, 1_000_000_000n);
  assert.equal(boundaryMined.referenceUsdtMicros, 1_000_000_000n);
  assert.equal(await token.currentReward(), unit("0.5"));
  const halvingMined = await mineNetwork(ownerAddress, gib);
  assert.equal(halvingMined.referenceMusdMicros, 500_000_000n);
  assert.equal(halvingMined.referenceUsdtMicros, 500_000_000n);
  assert.equal(await token.referenceMusdMicrosForBytes(gib), 500_000_000n);
  assert.equal(await token.referenceUsdtMicrosForBytes(gib), 500_000_000n);
  assert.equal(await token.referenceMusdMicrosForReward(unit("0.5")), 500_000_000n);
  assert.equal(await token.balanceOf(ownerAddress), unit("2.5"));
  await mineNetwork(ownerAddress, gib);
  assert.equal(await token.totalSupply(), unit("3"));
  assert.equal(await token.rewardForBytes(gib), unit("0.25"));
  console.log("PASS bandwidth-proportional rewards, quality gate, verifier signatures, nonce replay protection, byte-based halving and hard cap");

  const forwarder = await deploy(art.MinerForwarder, []);
  const pool = await deploy(art.StakePool, [await token.getAddress(), await token.getAddress(), ownerAddress, await forwarder.getAddress()]);
  assert.equal((await pool.stakeToken()).toLowerCase(), (await token.getAddress()).toLowerCase());
  assert.equal((await pool.rewardToken()).toLowerCase(), (await token.getAddress()).toLowerCase());
  await (await token.transfer(userAddress, unit("0.5"))).wait();
  await (await token.approve(await pool.getAddress(), unit("2"))).wait();
  await (await token.connect(user).approve(await pool.getAddress(), unit("0.5"))).wait();
  await (await pool.stake(unit("2"))).wait();
  await (await pool.connect(user).stake(unit("0.5"))).wait();
  await (await token.approve(await pool.getAddress(), unit("0.5"))).wait();
  await (await pool.fund(unit("0.5"), 1000)).wait();
  await network.provider.send("evm_increaseTime", [500]);
  await network.provider.send("evm_mine");
  assert((await pool.earned(ownerAddress)) > 0n);
  assert((await pool.earned(userAddress)) > 0n);
  await (await pool.connect(user).withdraw(unit("0.5"))).wait();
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
