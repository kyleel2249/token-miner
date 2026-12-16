const assert = require("node:assert/strict");
const { network } = require("hardhat");
const { ethers, compile } = require("../scripts/common");

(async () => {
  const provider = new ethers.BrowserProvider(network.provider);
  const owner = await provider.getSigner(0), user = await provider.getSigner(1);
  const art = compile();
  const deploy = async (a, args) => {
    const c = await new ethers.ContractFactory(a.abi, a.bytecode, owner).deploy(...args);
    await c.waitForDeployment();
    return c;
  };
  const unit = ethers.parseEther, gib = 1_073_741_824n;
  const ownerAddress = await owner.getAddress(), userAddress = await user.getAddress();

  const token = await deploy(art.MineToken, ["SIGMA", "SIGMA", 2n, 60, 7000]);
  const tokenAddress = await token.getAddress();
  const silo = await deploy(art.SigmaBandwidthSilo, [tokenAddress, ownerAddress]);
  await (await token.setBandwidthSilo(await silo.getAddress())).wait();
  await (await token.setVerifier(ownerAddress, true)).wait();
  await (await silo.setOperator(ownerAddress, true)).wait();

  assert.equal(await token.name(), "SIGMA");
  assert.equal(await token.symbol(), "SIGMA");
  assert.equal(await token.decimals(), 18n);
  assert.equal(await token.maxSupply(), unit("21000000"));
  assert.equal(await token.totalSupply(), unit("21000000"));
  assert.equal(await token.balanceOf(tokenAddress), unit("21000000"));
  assert.equal(await token.miningReserveRemaining(), unit("9450000"));
  assert.equal(await token.ecosystemReserveRemaining(), unit("11550000"));
  assert.equal(await token.currentReward(), unit("1"));
  assert.equal(await token.INITIAL_SIGMA_PER_GIB(), unit("1"));
  assert.equal(await token.REFERENCE_MUSD_MICRO_PER_GIB(), 1_000_000_000n);
  assert.equal(await token.REFERENCE_USDT_MICRO_PER_GIB(), 1_000_000_000n);
  assert.equal(await token.REFERENCE_MUSD_MICRO_PER_SIGMA(), 1_000_000_000n);
  assert.equal(await token.REFERENCE_USDT_MICRO_PER_SIGMA(), 1_000_000_000n);
  assert.equal(await token.referenceMusdMicrosForBytes(gib), 1_000_000_000n);
  assert.equal(await token.referenceUsdtMicrosForBytes(gib), 1_000_000_000n);
  assert.equal(await token.rewardForBytes(gib), unit("1"));
  assert.equal(await token.minimumSessionSeconds(), 60n);
  assert.equal(await token.minimumQualityBps(), 7000n);
  assert.equal(await token.bandwidthSilo(), await silo.getAddress());
  assert.equal(await token.authorizedMiningApplications(ownerAddress), true);
  assert.equal(token.interface.fragments.some(f => f.type === "function" && f.name === "mint"), false);
  await assert.rejects(token.connect(user).releaseEcosystemReserve(userAddress, 1n), /OwnableUnauthorizedAccount/);
  await assert.rejects(deploy(art.MineToken, ["NOT SIGMA", "SIGMA", 2n, 60, 7000]), /invalid token identity/);
  console.log("PASS fixed 21M supply, 18 decimals, pre-minted reserves, owner roles and no mint ABI");

  const domain = { name: "SIGMA", version: "1", chainId: Number((await provider.getNetwork()).chainId), verifyingContract: tokenAddress };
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
  await assert.rejects(token.connect(user).submitNetworkProof({
    taskId: ethers.keccak256(ethers.toUtf8Bytes("unauthorized")), miner: ownerAddress, verifiedBytes: gib,
    durationSeconds: 60, qualityBps: 9000, issuedAt: 0, expiresAt: 1, nonce: 0
  }, userAddress, "0x"), /unauthorized mining application/);

  const first = await mineNetwork(ownerAddress, gib);
  assert.equal(first.referenceMusdMicros, 1_000_000_000n);
  assert.equal(first.referenceUsdtMicros, 1_000_000_000n);
  assert.equal(await token.balanceOf(ownerAddress), unit("1"));
  assert.equal(await token.totalSupply(), unit("21000000"));
  assert.equal(await token.totalVerifiedBytes(), gib);
  assert.equal(await silo.availableBytes(ownerAddress), gib);

  const replayBlock = await provider.getBlock("latest");
  const replayProof = { taskId: ethers.keccak256(ethers.toUtf8Bytes("replay")), miner: ownerAddress,
    verifiedBytes: gib, durationSeconds: 60, qualityBps: 9000,
    issuedAt: BigInt(replayBlock.timestamp), expiresAt: BigInt(replayBlock.timestamp + 300), nonce: 0n };
  const replaySignature = await owner.signTypedData(domain, types, replayProof);
  await assert.rejects(token.connect(user).submitNetworkProof(replayProof, ownerAddress, replaySignature), /invalid network nonce/);

  const second = await mineNetwork(ownerAddress, gib);
  assert.equal(second.referenceMusdMicros, 1_000_000_000n);
  assert.equal(await token.currentReward(), unit("0.5"));
  const third = await mineNetwork(ownerAddress, gib);
  assert.equal(third.referenceMusdMicros, 500_000_000n);
  const fourth = await mineNetwork(ownerAddress, gib);
  assert.equal(fourth.referenceUsdtMicros, 500_000_000n);
  assert.equal(await token.totalSupply(), unit("21000000"));
  assert.equal(await token.balanceOf(ownerAddress), unit("3"));
  assert.equal(await token.totalVerifiedBytes(), 4n * gib);
  assert.equal(await silo.availableBytes(ownerAddress), 4n * gib);
  assert.equal(await token.rewardForBytes(gib), unit("0.25"));
  assert.equal(await token.miningReserveRemaining(), unit("9449997"));
  console.log("PASS verified network rewards transfer from reserve without increasing total supply");

  const cancelId = ethers.keccak256(ethers.toUtf8Bytes("silo-cancel"));
  await (await silo.requestBandwidth(gib, cancelId)).wait();
  assert.equal(await silo.availableBytes(ownerAddress), 3n * gib);
  await (await silo.cancelBandwidthRequest(cancelId, ethers.keccak256(ethers.toUtf8Bytes("provider unavailable")))).wait();
  assert.equal(await silo.availableBytes(ownerAddress), 4n * gib);
  const requestId = ethers.keccak256(ethers.toUtf8Bytes("silo-fulfil"));
  await (await silo.requestBandwidth(2n * gib, requestId)).wait();
  assert.equal(await silo.totalPendingBytes(), 2n * gib);
  await (await silo.completeBandwidthRequest(requestId, ethers.keccak256(ethers.toUtf8Bytes("gateway-receipt-001")))).wait();
  assert.equal(await silo.totalFulfilledBytes(), 2n * gib);
  assert.equal(await silo.totalPendingBytes(), 0n);
  assert.equal(await silo.availableBytes(ownerAddress), 2n * gib);
  await assert.rejects(silo.connect(user).completeBandwidthRequest(requestId, ethers.id("bad")), /not silo operator/);
  console.log("PASS Silo credits, one-use requests, cancellation restoration and gateway fulfilment");

  await (await token.releaseEcosystemReserve(ownerAddress, unit("4"))).wait();
  assert.equal(await token.balanceOf(ownerAddress), unit("7"));
  const forwarder = await deploy(art.MinerForwarder, []);
  const pool = await deploy(art.StakePool, [tokenAddress, tokenAddress, ownerAddress, await forwarder.getAddress()]);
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
  await (await token.burn(unit("0.1"))).wait();
  assert.equal(await token.totalSupply(), unit("20999999.9"));
  assert.equal(await token.maxSupply(), unit("21000000"));
  console.log("PASS SIGMA-only staking, pre-funded rewards, withdrawals and irreversible burning");

  const { CHAINS, verifyChain } = require("../scripts/chains");
  assert.deepEqual(Object.keys(CHAINS).sort(), ["kaia", "kairos"]);
  const fake = id => ({ getNetwork: async () => ({ chainId: BigInt(id) }) });
  assert.equal((await verifyChain(fake(8217), { CHAIN: "kaia" })).symbol, "KAIA");
  assert.equal((await verifyChain(fake(1001), { CHAIN: "kairos" })).testnet, true);
  await assert.rejects(verifyChain(fake(61), { CHAIN: "kaia" }), /expects 8217/);
  await assert.rejects(verifyChain(fake(8217), { CHAIN: "etc" }), /No other networks/);
  console.log("PASS Kaia/Kairos-only deployment chain guard");
})().catch(e => { console.error("FAIL", e); process.exit(1); });
