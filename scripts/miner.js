// SIGMA network mining client. It does no CPU/GPU hashing: it requests a network task for your wallet,
// waits for two independent auditors to attest the delivered bytes, then submits the signed proof.
//   node --env-file=.env scripts/miner.js                 request a new task and wait for its proof
//   node --env-file=.env scripts/miner.js --task 0x…      resume waiting for an existing task
const { ethers } = require("ethers");

async function api(base, path, body, fetchFn = fetch) {
  const response = await fetchFn(base.replace(/\/$/, "") + path, body
    ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error(data?.error || `SIGMA API returned ${response.status}`), { status: response.status });
  return data;
}

async function runMiner({ apiUrl, signer, submit, taskId, log = console.log, fetchFn = fetch, pollMs = 10000, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const wallet = await signer.getAddress();
  if (!taskId) {
    const challenge = await api(apiUrl, "/api/network/challenge", { wallet }, fetchFn);
    const signature = await signer.signMessage(challenge.message);
    taskId = (await api(apiUrl, "/api/network/tasks", { wallet, challengeId: challenge.challengeId, signature }, fetchFn)).taskId;
    log(`Task ${taskId} issued to ${wallet}. Deliver it through your node, then have two auditors attest it.`);
  }
  for (;;) {
    let status;
    try { status = await api(apiUrl, `/api/network/tasks/status?wallet=${wallet}&taskId=${taskId}`, null, fetchFn); }
    catch (error) {
      if (error.status && error.status < 500 && error.status !== 429) throw error;
      log(`Status check failed (${error.message}); retrying.`);
      await sleep(pollMs); continue;
    }
    if (status.proof) {
      const hash = await submit(status);
      log(`Proof confirmed: ${hash}`);
      return { taskId, txHash: hash };
    }
    if (status.status === "expired" || status.status === "rejected") throw new Error(`Task ${status.status} without a proof.`);
    if (status.proofStatus === "confirmed") return { taskId, txHash: null };
    if (status.proofStatus === "expired") {
      if (!status.renewalMessage || !status.renewalIssuedAt) throw new Error("Expired proof requires a fresh wallet-signed renewal request.");
      const renewalSignature = await signer.signMessage(status.renewalMessage);
      const renewed = await api(apiUrl, "/api/network/renew", { wallet, taskId, issuedAt: status.renewalIssuedAt, signature: renewalSignature }, fetchFn);
      taskId = renewed.taskId;
      log(`Renewed as task ${taskId}. Fresh measurement and two auditor signatures are required.`);
    } else await sleep(pollMs);
  }
}

async function main({ gasless }) {
  const { env, compile, send } = require("./common");
  const { ensureRpc, verifyChain } = require("./chains");
  await ensureRpc();
  const key = process.env.MINER_PRIVATE_KEY || env("PRIVATE_KEY");
  const provider = new ethers.JsonRpcProvider(env("RPC_URL"));
  await verifyChain(provider);
  const signer = new ethers.Wallet(key, provider), tokenAddress = env("TOKEN_ADDRESS");
  const submit = async ({ proof, verifier, signature }) => {
    if (gasless) {
      const adapter = require("../web/adapter");
      return (await adapter.relayProof({ relayerUrl: env("RELAYER_URL"), token: tokenAddress, proof, verifier, signature })).txHash;
    }
    const token = new ethers.Contract(tokenAddress, compile().MineToken.abi, signer);
    return (await (await send(token, "submitNetworkProof", proof, verifier, signature)).wait()).hash;
  };
  const at = process.argv.indexOf("--task");
  await runMiner({ apiUrl: env("SIGMA_API_URL"), signer, submit, taskId: at > 0 ? process.argv[at + 1] : undefined });
}

if (require.main === module) main({ gasless: false }).catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
module.exports = { miningMode: "network-data", cpuMiningEnabled: false, runMiner, main, api };
