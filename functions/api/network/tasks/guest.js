// Wallet-free task creation. A public payout address is enough: the SIGMA contract pays
// proof.miner no matter who submits the proof. Delivery must still be verified (by auditors, or
// by the server itself when SIGMA_SKIP_AUDITORS is "true").
import { getAddress, isAddress } from "ethers";

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const fail = (error, status = 400) => json({ error }, status);
const PER_MINUTE = 10;

export async function onRequest({ request, env }) {
  if (request.method !== "POST") return fail("Method not allowed.", 405);
  if (!env.SIGMA_DB) return fail("SIGMA_DB D1 binding is not configured.", 503);
  try {
    const text = await request.text();
    if (text.length > 1024) return fail("Request body is too large.", 413);
    let address;
    try { address = JSON.parse(text).address; } catch { return fail("Request body must be valid JSON."); }
    if (typeof address !== "string" || !isAddress(address) || /^0x0{40}$/i.test(address)) {
      return fail("A valid public payout address is required.");
    }
    const wallet = getAddress(address), stamp = Math.floor(Date.now() / 1000);

    const windowStart = stamp - (stamp % 60);
    const bucket = "guest-task:" + (request.headers.get("cf-connecting-ip") || "unknown");
    const hit = await env.SIGMA_DB.prepare("INSERT INTO rate_limits (bucket,window_start,count) VALUES (?,?,1) ON CONFLICT(bucket,window_start) DO UPDATE SET count=count+1 RETURNING count").bind(bucket, windowStart).first();
    if (Number(hit?.count) > PER_MINUTE) return fail("Too many requests. Wait a moment and try again.", 429);

    // Reuse an open task so repeated taps cannot flood the table.
    const open = await env.SIGMA_DB.prepare("SELECT task_id,issued_at,expires_at FROM network_tasks WHERE wallet=? AND status='pending' AND expires_at>? ORDER BY expires_at DESC LIMIT 1").bind(wallet, stamp + 300).first();
    if (open) return json({ taskId: open.task_id, wallet, issuedAt: Number(open.issued_at), expiresAt: Number(open.expires_at), status: "pending", reused: true });

    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const taskId = "0x" + Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    const expiresAt = stamp + 900;
    await env.SIGMA_DB.prepare("INSERT INTO network_tasks (task_id,wallet,issued_at,expires_at,status,created_at) VALUES (?,?,?,?,'pending',?)").bind(taskId, wallet, stamp, expiresAt, stamp).run();
    return json({ taskId, wallet, issuedAt: stamp, expiresAt, status: "pending", reused: false }, 201);
  } catch (error) {
    console.error("Guest task failed", error?.stack || error);
    return fail("Request failed. Try again shortly.", 500);
  }
}
