// Gas sponsorship: the platform wallet pays KAIA so users never do.
import { BrowserProvider, Interface, Wallet } from "ethers";

const TOKEN = new Interface(["function submitNetworkProof((bytes32 taskId,address miner,uint256 verifiedBytes,uint32 durationSeconds,uint16 qualityBps,uint64 issuedAt,uint64 expiresAt,uint256 nonce),address,bytes)"]);
const now = () => Math.floor(Date.now() / 1000);

export function sponsorWallet(env, config) {
  const key = env.SIGMA_SPONSOR_PRIVATE_KEY || env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY;
  if (!key) return null;
  const request = async ({ method, params }) => {
    const response = await fetch(config.rpcUrl, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || [] }), signal: AbortSignal.timeout(8000) });
    const body = await response.json();
    if (body.error) throw body.error;
    return body.result;
  };
  return new Wallet(key, new BrowserProvider({ request }, config.chainId, { staticNetwork: true, cacheTimeout: -1 }));
}

export async function receiptStatus(env, config, txHash) {
  const receipt = await sponsorWallet(env, config)?.provider.getTransactionReceipt(txHash).catch(() => null);
  return receipt ? receipt.status : null;
}

// Sends one signed proof on-chain for its miner. Never throws: a failed send stays 'signed' and is retried.
export async function settleProof(env, config, taskId) {
  const row = await env.SIGMA_DB.prepare("SELECT * FROM network_proofs WHERE task_id=? AND status='signed' AND expires_at>?").bind(taskId, now() + 15).first();
  if (!row) return { txHash: null };
  const wallet = sponsorWallet(env, config);
  if (!wallet) return { txHash: null, error: "Gas sponsor is not configured." };
  const cap = Number(env.SIGMA_SPONSOR_DAILY_TX || 500);
  const sent = await env.SIGMA_DB.prepare("SELECT COUNT(*) AS n FROM network_proofs WHERE tx_hash IS NOT NULL AND created_at>?").bind(now() - 86400).first();
  if (Number(sent?.n) >= cap) return { txHash: null, error: "Daily gas sponsorship limit reached." };
  // Claim the row first so concurrent requests cannot pay gas twice.
  const claim = await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='submitted',tx_hash=NULL WHERE task_id=? AND status='signed'").bind(taskId).run();
  if (!claim.meta?.changes) return { txHash: null };
  try {
    const data = TOKEN.encodeFunctionData("submitNetworkProof", [{
      taskId: row.task_id, miner: row.wallet, verifiedBytes: BigInt(row.verified_bytes), durationSeconds: row.duration_seconds,
      qualityBps: row.quality_bps, issuedAt: row.issued_at, expiresAt: row.expires_at, nonce: BigInt(row.nonce)
    }, row.verifier, row.signature]);
    const request = { to: config.tokenAddress, data };
    const gas = await wallet.estimateGas(request);
    const tx = await wallet.sendTransaction({ ...request, gasLimit: gas + 60000n });
    await env.SIGMA_DB.prepare("UPDATE network_proofs SET tx_hash=? WHERE task_id=?").bind(tx.hash, taskId).run();
    return { txHash: tx.hash };
  } catch (error) {
    console.error("Sponsored payout failed", taskId, error?.shortMessage || error?.message || error);
    await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='signed' WHERE task_id=? AND status='submitted' AND tx_hash IS NULL").bind(taskId).run();
    return { txHash: null, error: "Payout is delayed and will be retried automatically." };
  }
}
