import { getAddress, isAddress } from "ethers";

// Activity timeline for one wallet: mining proofs, silo credits and restores, redemptions and provider fulfilments.
// Everything comes from the D1 ledger tables that already exist; nothing is written here.
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message, status = 400) => json({ error: message }, status);
const now = () => Math.floor(Date.now() / 1000);
const EXPLORERS = { 8217: "https://kaiascan.io", 1001: "https://kairos.kaiascan.io" };
const TX_HASH = /^0x[0-9a-f]{64}$/i;

const httpsUrl = value => {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch { return null; }
};

async function withinLimit(request, env) {
  const start = now() - (now() % 60), bucket = "silo-activity:" + (request.headers.get("cf-connecting-ip") || "unknown");
  try {
    const row = await env.SIGMA_DB.prepare("INSERT INTO rate_limits (bucket,window_start,count) VALUES (?,?,1) ON CONFLICT(bucket,window_start) DO UPDATE SET count=count+1 RETURNING count").bind(bucket, start).first();
    return Number(row?.count) <= 60;
  } catch (error) { console.warn("Rate limiter unavailable:", error?.message); return true; }
}

export async function onRequest({ request, env }) {
  if (request.method !== "GET") return fail("Method not allowed.", 405);
  if (!env.SIGMA_DB) return fail("SIGMA_DB D1 binding is not configured.", 503);
  const params = new URL(request.url).searchParams;
  const candidate = params.get("wallet") || "";
  if (!isAddress(candidate)) return fail("A valid EVM wallet address is required.");
  const wallet = getAddress(candidate);
  const limit = Math.min(Math.max(parseInt(params.get("limit") || "50", 10) || 50, 1), 100);
  if (!await withinLimit(request, env)) return fail("Too many requests. Wait a moment and try again.", 429);

  const chainId = Number(env.SIGMA_CHAIN_ID || 8217);
  const explorer = EXPLORERS[chainId] || EXPLORERS[8217];
  const walletLink = explorer + "/account/" + wallet;
  const txLink = hash => TX_HASH.test(String(hash || "")) ? explorer + "/tx/" + hash : null;

  try {
    const [proofs, ledger, redemptions] = await Promise.all([
      env.SIGMA_DB.prepare("SELECT task_id,verified_bytes,status,tx_hash,created_at FROM network_proofs WHERE wallet=? ORDER BY created_at DESC LIMIT ?").bind(wallet, limit).all(),
      env.SIGMA_DB.prepare("SELECT id,entry_type,bytes_delta,source_ref,created_at FROM bandwidth_silo_ledger WHERE wallet=? AND entry_type IN ('credit','redemption_release','adjustment') ORDER BY created_at DESC LIMIT ?").bind(wallet, limit).all(),
      env.SIGMA_DB.prepare("SELECT id,bytes_requested,delivery_status,provider_ref,delivery_evidence_ref,created_at,updated_at FROM bandwidth_silo_redemptions WHERE wallet=? ORDER BY created_at DESC LIMIT ?").bind(wallet, limit).all()
    ]);

    const events = [], txByTask = new Map();
    const push = (event, hash) => {
      const tx = txLink(hash);
      events.push({ ...event, txHash: tx ? hash : null, explorerUrl: tx || walletLink, explorerKind: tx ? "tx" : "account" });
    };

    for (const proof of proofs.results || []) {
      if (txLink(proof.tx_hash)) txByTask.set(String(proof.task_id).toLowerCase(), proof.tx_hash);
      push({ id: "proof:" + proof.task_id, type: "proof", status: String(proof.status), bytes: String(proof.verified_bytes), timestamp: Number(proof.created_at) }, proof.tx_hash);
    }
    for (const entry of ledger.results || []) {
      const type = entry.entry_type === "credit" ? "credit" : entry.entry_type === "redemption_release" ? "restore" : "adjustment";
      // A credit came from one confirmed proof, so it links to that proof's transaction when we know it.
      const task = String(entry.source_ref || "").startsWith("network-proof:") ? String(entry.source_ref).slice(14).toLowerCase() : "";
      push({ id: "ledger:" + entry.id, type, status: type === "restore" ? "released" : "available", bytes: String(entry.bytes_delta), timestamp: Number(entry.created_at) }, txByTask.get(task));
    }
    for (const redemption of redemptions.results || []) {
      push({ id: "redemption:" + redemption.id, type: "redemption", status: "requested", bytes: String(redemption.bytes_requested), timestamp: Number(redemption.created_at) });
      if (redemption.delivery_status !== "queued") {
        push({
          id: "fulfilment:" + redemption.id, type: "fulfilment", status: String(redemption.delivery_status), bytes: String(redemption.bytes_requested),
          timestamp: Number(redemption.updated_at), providerRef: String(redemption.provider_ref || "").slice(0, 160),
          evidenceUrl: httpsUrl(redemption.delivery_evidence_ref)
        });
      }
    }

    events.sort((a, b) => b.timestamp - a.timestamp || (a.id < b.id ? 1 : -1));
    return json({ wallet, chainId, explorer, unit: "bytes", events: events.slice(0, limit), hasMore: events.length > limit });
  } catch (error) {
    console.warn("Activity lookup failed:", error?.message);
    return fail("Could not load activity right now.", 500);
  }
}
