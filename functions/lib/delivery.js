// Metered delivery of redeemed silo data through SIGMA's edge.
// Bytes are claimed from the pass before they are sent, so concurrent downloads cannot overspend it.
import { id as hashOf } from "ethers";

const FIRST_CLAIM = 1 << 20, MAX_CLAIM = 1 << 26;
const now = () => Math.floor(Date.now() / 1000);
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export function newPassToken() {
  return "sdp_" + [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("");
}
export const passHash = token => hashOf(token);

// Public HTTPS hostnames only: no IP literals, internal names, credentials, custom ports or loops back to SIGMA.
export function checkTarget(value, ownHost) {
  let url;
  try { url = new URL(value); } catch { throw new Error("Enter a full https:// address."); }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.port) throw new Error("Only plain https:// addresses can be delivered.");
  if (!host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host) || /(^|\.)(localhost|local|internal|home\.arpa)$/.test(host) || host === ownHost) {
    throw new Error("That host cannot be delivered.");
  }
  return url;
}

async function fetchTarget(url, ownHost) {
  for (let hop = 0; hop <= 5; hop++) {
    const response = await fetch(url.toString(), { redirect: "manual", headers: { "accept-encoding": "identity", "user-agent": "SIGMA-Edge/1.0" } });
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, url };
    url = checkTarget(new URL(response.headers.get("location") || "", url).toString(), ownHost);
  }
  throw new Error("Too many redirects.");
}

export const passByToken = (db, token) => db.prepare("SELECT * FROM bandwidth_passes WHERE token_hash=?").bind(passHash(token)).first();

async function claim(db, redemptionId, want) {
  for (;;) {
    const pass = await db.prepare("SELECT bytes_total-bytes_used AS left_bytes,revoked FROM bandwidth_passes WHERE redemption_id=?").bind(redemptionId).first();
    const size = pass && !pass.revoked ? Math.min(want, Number(pass.left_bytes)) : 0;
    if (size <= 0) return 0;
    const taken = await db.prepare("UPDATE bandwidth_passes SET bytes_used=bytes_used+?,updated_at=? WHERE redemption_id=? AND revoked=0 AND bytes_used+?<=bytes_total").bind(size, now(), redemptionId, size).run();
    if (taken.meta?.changes) return size;
  }
}

// Returns claimed-but-unsent bytes and records how far the redemption has been delivered.
async function settle(db, redemptionId, unsent) {
  const pass = await db.prepare("SELECT revoked FROM bandwidth_passes WHERE redemption_id=?").bind(redemptionId).first();
  if (unsent > 0) {
    await db.prepare("UPDATE bandwidth_passes SET bytes_used=bytes_used-?,updated_at=? WHERE redemption_id=?").bind(unsent, now(), redemptionId).run();
    // Cancelled while this download was running: the cancel counted these bytes as used, so restore them.
    if (pass?.revoked) {
      await db.prepare("INSERT INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,created_at) SELECT ?,wallet,'adjustment',?,?,'available',? FROM bandwidth_silo_redemptions WHERE id=?")
        .bind(crypto.randomUUID(), String(unsent), "delivery-refund:" + crypto.randomUUID(), now(), redemptionId).run();
    }
  }
  await db.prepare("UPDATE bandwidth_silo_redemptions SET provider_ref='sigma-edge',updated_at=?,delivery_status=CASE WHEN (SELECT bytes_used>=bytes_total FROM bandwidth_passes WHERE redemption_id=?) THEN 'fulfilled' ELSE 'fulfilling' END WHERE id=? AND delivery_status IN ('queued','fulfilling')")
    .bind(now(), redemptionId, redemptionId).run();
}

function metered(source, db, redemptionId) {
  const reader = source.getReader();
  let credit = 0, size = FIRST_CLAIM, pending = null, done = false;
  const finish = async () => { if (done) return; done = true; await settle(db, redemptionId, credit); credit = 0; };
  return new ReadableStream({
    async pull(controller) {
      try {
        if (!pending?.length) {
          const next = await reader.read();
          if (next.done) { await finish(); return controller.close(); }
          pending = next.value;
        }
        if (!credit) {
          credit = await claim(db, redemptionId, size);
          size = Math.min(size * 2, MAX_CLAIM);
          if (!credit) throw new Error("The data pass is used up.");
        }
        const part = pending.subarray(0, credit);
        pending = pending.subarray(part.length);
        credit -= part.length;
        controller.enqueue(part);
      } catch (error) {
        await finish();
        await reader.cancel().catch(() => {});
        controller.error(error);
      }
    },
    async cancel(reason) { await finish(); await reader.cancel(reason).catch(() => {}); }
  });
}

async function fieldsOf(request) {
  try {
    if ((request.headers.get("content-type") || "").includes("form")) return Object.fromEntries(await request.formData());
    return await request.json();
  } catch { return {}; }
}

export async function deliver(request, env) {
  const fields = await fieldsOf(request), token = String(fields.token || "");
  const pass = token ? await passByToken(env.SIGMA_DB, token) : null;
  if (!pass || pass.revoked) return json({ error: "This data pass is not valid." }, 403);
  const left = Number(pass.bytes_total) - Number(pass.bytes_used);
  if (left <= 0) return json({ error: "This data pass is used up." }, 402);
  const ownHost = new URL(request.url).hostname;
  const { response, url } = await fetchTarget(checkTarget(String(fields.url || ""), ownHost), ownHost);
  if (!response.ok || !response.body) { await response.body?.cancel(); return json({ error: "The source answered " + response.status + ". Nothing was charged." }, 502); }
  const length = Number(response.headers.get("content-length") || 0);
  if (length > left) { await response.body.cancel(); return json({ error: "That file needs " + length + " bytes but the pass has " + left + ". Nothing was charged." }, 402); }
  const name = (url.pathname.split("/").pop() || "download").replace(/[^A-Za-z0-9._-]/g, "_").slice(-100) || "download";
  // Always an attachment: fetched pages must never run on SIGMA's own origin.
  const headers = {
    "content-type": "application/octet-stream",
    "content-disposition": 'attachment; filename="' + name + '"',
    "content-security-policy": "sandbox; default-src 'none'",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
    "x-sigma-content-type": response.headers.get("content-type") || "application/octet-stream",
    "access-control-expose-headers": "content-disposition, x-sigma-content-type"
  };
  if (length) headers["content-length"] = String(length);
  let body = metered(response.body, env.SIGMA_DB, pass.redemption_id);
  // Workers only honour a declared length on a fixed-length stream.
  if (length && typeof FixedLengthStream === "function") body = body.pipeThrough(new FixedLengthStream(length));
  return new Response(body, { headers });
}
