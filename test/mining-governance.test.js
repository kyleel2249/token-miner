const assert = require("node:assert/strict");
const { network } = require("hardhat");
const { ethers, compile } = require("../scripts/common");

(async () => {
  const provider = new ethers.BrowserProvider(network.provider);
  const owner = await provider.getSigner(0);
  const miner = await provider.getSigner(1);
  const verifier = await provider.getSigner(2);
  const auditor1 = await provider.getSigner(3);
  const auditor2 = await provider.getSigner(4);
  const art = compile(["MiningGovernance.sol"]);
  const deploy = async (artifact, args) => {
    const c = await new ethers.ContractFactory(artifact.abi, artifact.bytecode, owner).deploy(...args);
    await c.waitForDeployment();
    return c;
  };
  const ownerAddress = await owner.getAddress();
  const minerAddress = await miner.getAddress();
  const verifierAddress = await verifier.getAddress();
  const auditor1Address = await auditor1.getAddress();
  const auditor2Address = await auditor2.getAddress();

  const token = await deploy(art.MineToken, ["SIGMA", "SIGMA", 210000n, 60, 7000]);
  const tokenAddress = await token.getAddress();
  const silo = await deploy(art.SigmaBandwidthSilo, [tokenAddress, ownerAddress]);
  await (await token.setBandwidthSilo(await silo.getAddress())).wait();
  await (await silo.setOperator(ownerAddress, true)).wait();

  const governance = await deploy(art.MiningGovernance, [verifierAddress, auditor1Address, auditor2Address]);
  const governanceAddress = await governance.getAddress();
  await (await token.setVerifier(governanceAddress, true)).wait();

  const chainId = Number((await provider.getNetwork()).chainId);
  const domain = { name: "SIGMA", version: "1", chainId, verifyingContract: tokenAddress };
  const types = { NetworkProof: [
    { name: "taskId", type: "bytes32" }, { name: "miner", type: "address" },
    { name: "verifiedBytes", type: "uint256" }, { name: "durationSeconds", type: "uint32" },
    { name: "qualityBps", type: "uint16" }, { name: "issuedAt", type: "uint64" },
    { name: "expiresAt", type: "uint64" }, { name: "nonce", type: "uint256" }
  ] };
  const block = await provider.getBlock("latest");
  const proof = { taskId: ethers.id("audited-network-task-1"), miner: minerAddress,
    verifiedBytes: 1_073_741_824n, durationSeconds: 60, qualityBps: 9000,
    issuedAt: BigInt(block.timestamp), expiresAt: BigInt(block.timestamp + 300), nonce: 0n };
  const signatures = await Promise.all([
    verifier.signTypedData(domain, types, proof),
    auditor1.signTypedData(domain, types, proof),
    auditor2.signTypedData(domain, types, proof)
  ]);
  const bundle = ethers.AbiCoder.defaultAbiCoder().encode(["bytes", "bytes", "bytes"], signatures);

  await assert.rejects(token.connect(miner).submitNetworkProof(proof, verifierAddress, signatures[0]),
    /unauthorized mining application/);
  await (await token.connect(miner).submitNetworkProof(proof, governanceAddress, bundle)).wait();
  assert.equal(await token.balanceOf(minerAddress), ethers.parseEther("1"));
  assert.equal(await token.totalSupply(), ethers.parseEther("21000000"));
  console.log("PASS on-chain verifier + two-auditor ERC-1271 gate releases fixed-reserve rewards");

  const block2 = await provider.getBlock("latest");
  const proof2 = { ...proof, taskId: ethers.id("audited-network-task-2"),
    issuedAt: BigInt(block2.timestamp), expiresAt: BigInt(block2.timestamp + 300), nonce: 1n };
  const oneAuditor = await Promise.all([
    verifier.signTypedData(domain, types, proof2),
    auditor1.signTypedData(domain, types, proof2),
    auditor1.signTypedData(domain, types, proof2)
  ]);
  const badBundle = ethers.AbiCoder.defaultAbiCoder().encode(["bytes", "bytes", "bytes"], oneAuditor);
  await assert.rejects(token.connect(miner).submitNetworkProof(proof2, governanceAddress, badBundle));
  console.log("PASS duplicate auditor signatures cannot authorize mining");

  await assert.rejects(governance.setAuditors(auditor1Address, auditor1Address));
  console.log("PASS duplicate auditor role configuration is rejected");
})().catch(error => {
  console.error("Mining governance test failed:", error.shortMessage || error.message);
  process.exitCode = 1;
});
