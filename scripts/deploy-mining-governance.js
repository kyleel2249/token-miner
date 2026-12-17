const { compile, signer, ethers } = require("./common");
const { verifyChain } = require("./chains");

const TOKEN = "0x59673B71aed164E9A52C15a8b11C22222FaDAD5e";
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const requiredAddress = name => {
  const value = process.env[name];
  if (!value || !ethers.isAddress(value) || same(value, ethers.ZeroAddress))
    throw new Error(name + " must be a valid, non-zero EVM address.");
  return ethers.getAddress(value);
};

(async () => {
  if (process.env.CONFIRM_GOVERNANCE_DEPLOYMENT !== "YES")
    throw new Error("Set CONFIRM_GOVERNANCE_DEPLOYMENT=YES after independently reviewing the three role addresses.");
  if (!process.env.RPC_URL) throw new Error("Set RPC_URL to a trusted Kaia RPC endpoint.");
  const wallet = signer();
  const chain = await verifyChain(wallet.provider);
  if (![8217, 1001].includes(chain.id)) throw new Error("Only Kaia Mainnet (8217) or Kairos (1001) is supported.");
  if (chain.id === 8217 && process.env.CONFIRM_MAINNET !== "YES")
    throw new Error("Mainnet deployment blocked. Set CONFIRM_MAINNET=YES only after Kairos testing.");
  const tokenAddress = ethers.getAddress(process.env.TOKEN_ADDRESS || TOKEN);
  const verifier = requiredAddress("NETWORK_VERIFIER_ADDRESS");
  const auditor1 = requiredAddress("NETWORK_AUDITOR_1_ADDRESS");
  const auditor2 = requiredAddress("NETWORK_AUDITOR_2_ADDRESS");
  if (new Set([verifier.toLowerCase(), auditor1.toLowerCase(), auditor2.toLowerCase()]).size !== 3)
    throw new Error("Verifier and both auditors must be three distinct addresses.");
  const tokenCode = await wallet.provider.getCode(tokenAddress);
  if (tokenCode === "0x") throw new Error("No SIGMA token bytecode at " + tokenAddress);
  const art = compile(["MiningGovernance.sol"]);
  const token = new ethers.Contract(tokenAddress, art.MineToken.abi, wallet);
  const owner = await wallet.getAddress();
  if (!same(await token.owner(), owner)) throw new Error("Connected wallet is not the current SIGMA token owner.");
  if (same(verifier, owner)) throw new Error("The verifier must be a separate operational wallet, not the token owner/deployer wallet.");
  const oldVerifier = process.env.REVOKE_VERIFIER_ADDRESS;
  if (oldVerifier) {
    const oldAddress = ethers.getAddress(oldVerifier);
    if (await token.verifiers(oldAddress) && process.env.CONFIRM_REVOKE_VERIFIER !== "YES")
      throw new Error("Existing verifier " + oldAddress + " is active. Set CONFIRM_REVOKE_VERIFIER=YES before deployment so it can be revoked in the same run.");
  }
  const governance = await new ethers.ContractFactory(art.MiningGovernance.abi, art.MiningGovernance.bytecode, wallet)
    .deploy(verifier, auditor1, auditor2);
  await governance.waitForDeployment();
  const deployment = await governance.deploymentTransaction().wait();
  const governanceAddress = await governance.getAddress();
  console.log("GOVERNANCE_ADDRESS=" + governanceAddress);
  console.log("DEPLOYMENT_TX=" + deployment.hash);
  console.log("NETWORK=" + chain.name + " CHAIN_ID=" + chain.id);
  console.log("VERIFIER=" + verifier);
  console.log("AUDITOR_1=" + auditor1);
  console.log("AUDITOR_2=" + auditor2);

  const authorize = await token.setVerifier(governanceAddress, true);
  const authorizeReceipt = await authorize.wait();
  if (!authorizeReceipt || authorizeReceipt.status !== 1) throw new Error("Failed to authorize governance contract in SIGMA token.");
  console.log("GOVERNANCE_AUTHORIZATION_TX=" + authorizeReceipt.hash);

  if (oldVerifier) {
    const oldAddress = ethers.getAddress(oldVerifier);
    if (same(oldAddress, governanceAddress)) throw new Error("Cannot revoke the new governance address.");
    if (await token.verifiers(oldAddress)) {
      if (process.env.CONFIRM_REVOKE_VERIFIER !== "YES")
        throw new Error("Old verifier " + oldAddress + " remains authorized. Set CONFIRM_REVOKE_VERIFIER=YES to revoke it.");
      const revoke = await token.setVerifier(oldAddress, false);
      const revokeReceipt = await revoke.wait();
      if (!revokeReceipt || revokeReceipt.status !== 1) throw new Error("Failed to revoke old verifier.");
      console.log("REVOKED_VERIFIER=" + oldAddress);
      console.log("REVOKE_TX=" + revokeReceipt.hash);
    }
  }
  const [registered, roleStatus] = await Promise.all([
    token.verifiers(governanceAddress), governance.roleStatus()
  ]);
  if (!registered || !roleStatus[3] || !same(roleStatus[0], verifier) ||
      !same(roleStatus[1], auditor1) || !same(roleStatus[2], auditor2))
    throw new Error("Post-deployment role verification failed.");
  console.log("PASS governance contract registered as SIGMA verifier.");
  console.log("WARNING: Cloudflare and auditor clients must sign the exact token EIP-712 NetworkProof digest and submit the ABI-encoded three-signature bundle before mining can be enabled.");
})().catch(error => {
  console.error("SIGMA mining governance deployment failed:", error.shortMessage || error.message);
  process.exitCode = 1;
});
