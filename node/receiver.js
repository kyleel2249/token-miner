// Auditor receiver: counts and hashes what actually arrives, and signs only what it measured.
// New key: node node/receiver.js keygen auditor.key
// Env: AUDITOR_PRIVATE_KEY or AUDITOR_KEY_FILE, DATA_DIR, optional SIGMA_API_URL/TOKEN_ADDRESS, optional PUBLIC_URL. Railway, Render and Fly public domains are detected automatically. Run behind HTTPS.
// Automatic mode: the LEAD auditor (the node's first auditor, whose host is in SIGMA_NETWORK_EVIDENCE_HOSTS) also sets
// PEER_AUDITORS=https://auditor-b.example. When a delivery completes it reads every peer's own measurement, asks each peer
// to sign (a peer signs only what it measured itself), signs, and submits the attestation with no manual step.
// Hardening: auditors compare SHA-256 of the received data and refuse to sign if it differs; ALLOWED_CALLERS=0xLead… makes /sign
// require the lead's signed request; PEER_ADDRESSES=0xPeer… pins who may answer; EVIDENCE_DIR keeps a signed, hash-chained record
// after working data is pruned (optional EVIDENCE_MIRROR_URL/EVIDENCE_MIRROR_TOKEN); per-IP rate limits (TRUST_PROXY=1 behind a proxy).
// Quality (node/quality.js) is measured here, per delivery: chunk throughput, auditor-initiated ping/pong latency and stalls.
// MIN_QUALITY_BPS (default 7000, match SIGMA_MIN_QUALITY_BPS) stops a failing delivery being signed; QUALITY_TARGET_KBPS sets the throughput target.
// Check records: node node/receiver.js verify-log <evidence.log> | verify-record <record.json>
const http = require("http"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const { ethers } = require("ethers");
const { discoverAuditors } = require("./gateway-discovery");
const NETWORK_PROOF_TYPES = { NetworkProof: [
  { name: "taskId", type: "bytes32" }, { name: "miner", type: "address" }, { name: "verifiedBytes", type: "uint256" },
  { name: "durationSeconds", type: "uint32" }, { name: "qualityBps", type: "uint16" }, { name: "issuedAt", type: "uint64" },
  { name: "expiresAt", type: "uint64" }, { name: "nonce", type: "uint256" }
] };
const { createEvidenceLog, verifyLog, verifyRecord, verifyHead, authHeader, createCallVerifier } = require("./evidence");
const { emptyStats, recordChunk, recordLatency, scoreQuality } = require("./quality");
const sleep = ms => new Promise(r => setTimeout(r, ms));
function resolvePublicUrl(env = process.env) {
  const raw = env.PUBLIC_URL || env.RENDER_EXTERNAL_URL ||
    (env.RAILWAY_PUBLIC_DOMAIN ? "https://" + env.RAILWAY_PUBLIC_DOMAIN : "") ||
    (env.FLY_APP_NAME ? "https://" + env.FLY_APP_NAME + ".fly.dev" : "");
  let url;
  try { url = new URL(raw); } catch { throw new Error("Set a hosting provider public HTTPS domain (Railway, Render or Fly.io)."); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
    throw new Error("Auditor public URL must be HTTPS without credentials, query or fragment.");
  let pathname = url.pathname; while (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
  return url.origin + (pathname === "/" ? "" : pathname);
}
const peerCall = async (url, body, auth) => {
  const text = body && JSON.stringify(body);
  const res = await fetch(url, { ...(body && { method: "POST", body: text }), headers: auth ? { "x-sigma-auth": await auth(body ? "POST" : "GET", url, text || "") } : {}, signal: AbortSignal.timeout(15000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status} from ${new URL(url).host}`), { status: res.status });
  return data;
};

async function registerGateway(cfg) {
  if (!cfg.publicUrl || !cfg.apiBaseUrl || !cfg.privateKey) return false;
  const endpoint = new URL(cfg.publicUrl);
  if (endpoint.protocol !== "https:") throw new Error("Auditor gateway registration requires HTTPS.");
  const url = endpoint.origin + endpoint.pathname.replace(new RegExp("/+$"), "");
  const timestamp = Math.floor(Date.now() / 1000), chainId = Number(cfg.chainId || 8217);
  const wallet = new ethers.Wallet(cfg.privateKey);
  const message = ["SIGMA auditor gateway registration", "Chain ID: " + chainId, "Auditor: " + wallet.address,
    "Gateway: " + url, "Timestamp: " + timestamp,
    "This signature registers an HTTPS transport endpoint for this auditor identity. It does not grant auditor authority or approve mining proofs."].join("\n");
  const signature = await wallet.signMessage(message);
  const response = await fetch(cfg.apiBaseUrl.replace(new RegExp("/+$"), "") + "/api/network/gateways/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ auditor: wallet.address, url, timestamp, signature }), signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("Gateway registry rejected self-registration (HTTP " + response.status + ").");
  return true;
}

function createReceiver(cfg) {
  const max = cfg.maxBytes || 1073741824, dir = cfg.dataDir || "auditor-data";
  fs.mkdirSync(dir, { recursive: true });
  const log = createEvidenceLog({ dir: cfg.evidenceDir || dir.replace(/[\\/]+$/, "") + "-evidence", privateKey: cfg.privateKey, mirrorUrl: cfg.mirrorUrl, mirrorToken: cfg.mirrorToken });
  const limits = { deliver: 6000, sign: 30, read: 240, ...cfg.rateLimits }, hits = new Map();
  function throttled(req, bucket) { // seconds to wait, or 0 when the caller is within its per-minute allowance
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",").map(x => x.trim()).filter(Boolean);
    const key = bucket + "|" + (cfg.trustProxy && fwd.length ? fwd.at(-1) : req.socket.remoteAddress), now = Date.now();
    if (hits.size > 10000) for (const [k, h] of hits) if (now - h.start >= 60000) hits.delete(k);
    let h = hits.get(key); if (!h || now - h.start >= 60000) { h = { start: now, count: 0 }; hits.set(key, h); }
    return ++h.count > limits[bucket] ? Math.ceil((60000 - (now - h.start)) / 1000) : 0;
  }
  const allowed = (cfg.allowedCallers || []).length ? createCallVerifier(cfg.allowedCallers) : null;
  const pinned = new Set((cfg.peerAddresses || []).map(a => ethers.getAddress(a)));
  const lead = (m, u, b) => authHeader(cfg.privateKey, m, u, b);
  const qo = { ...cfg.quality }, minQuality = cfg.minQualityBps ?? 7000, pings = new Map();
  const file = (id, ext) => path.join(dir, id + ext);
  const load = id => { try { return /^0x[0-9a-f]{64}$/.test(id) ? JSON.parse(fs.readFileSync(file(id, ".json"), "utf8")) : null; } catch { return null; } };
  const save = (id, t) => fs.writeFileSync(file(id, ".json"), JSON.stringify(t));
  function prune() { // drop measurements older than an hour
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (Date.now() - fs.statSync(full).mtimeMs > 3600000) fs.rmSync(full);
    }
    return fs.readdirSync(dir).filter(n => n.endsWith(".json")).length;
  }
  const scored = t => scoreQuality(t.q || emptyStats(), (t.last || t.first) - t.first, qo);
  const measure = (id, t) => ({ taskId: id, wallet: t.wallet, bytes: t.bytes, seconds: Math.floor((t.last - t.first) / 1000),
    qualityBps: scored(t).bps, quality: scored(t),
    sha256: crypto.createHash("sha256").update(fs.readFileSync(file(id, ".bin"))).digest("hex"),
    complete: t.bytes === t.size, evidenceRef: `${cfg.publicUrl}/evidence/${id}` });
  let peers = (cfg.peers || []).map(p => p.replace(new RegExp("/+$"), ""));
  const own = new ethers.Wallet(cfg.privateKey).address;
  const ownUrl = cfg.publicUrl ? new URL(cfg.publicUrl).origin + new URL(cfg.publicUrl).pathname.replace(new RegExp("/+$"), "") : "";
  async function refreshPeers() {
    try {
      const discovered = await discoverAuditors(cfg.apiBaseUrl);
      const registeredPeers = discovered.filter(url => url !== ownUrl);
      if (registeredPeers.length) { peers = registeredPeers; return peers; }
    } catch (error) {
      if (!cfg.peers || !cfg.peers.length) throw error;
    }
    return peers;
  }
  const matches = (r, t, m) => m && m.complete && !t.signed && r.wallet === m.wallet && r.verifiedBytes === m.bytes
    && r.durationSeconds <= m.seconds && m.seconds - r.durationSeconds <= 5
    && Number.isInteger(r.qualityBps) && r.qualityBps <= m.qualityBps && r.qualityBps >= minQuality
    && r.chainId === cfg.chainId && r.tokenAddress === cfg.tokenAddress && Math.abs(Date.now() / 1000 - r.observedAt) < 60
    && String(r.evidenceRef).endsWith("/evidence/" + r.taskId) && r.sha256 === m.sha256;

  // Lead auditor: finish a delivery end to end. Progress is saved so a restart resumes instead of losing the task.
  const inflight = new Set(), mark = (id, patch) => {
    const t = load(id); if (!t) return;
    save(id, { ...t, ...patch });
    if (patch.attested) log.append("attested", { taskId: id, wallet: t.wallet, detail: "Attestation accepted by the SIGMA server" });
    if (patch.attestError) log.append("attest-failed", { taskId: id, wallet: t.wallet, detail: patch.attestError });
  };
  async function submit(id, pending) {
    for (let attempt = 1; ; attempt++) {
      try { await peerCall(cfg.apiBaseUrl + "/api/network/attest", { ...pending.receipt, proof: pending.proof, auditorReceipts: pending.auditorReceipts }); return mark(id, { attested: true, pending: null }); }
      catch (e) {
        if ((e.status && e.status < 500) || attempt >= 4) return mark(id, { attestError: e.message, pending: null });
        await sleep((cfg.retryMs ?? 2000) * attempt);
      }
    }
  }
  async function finalize(id) {
    if (inflight.has(id)) return;
    try { if (!peers.length) await refreshPeers(); } catch (error) { console.warn("Auditor peer discovery unavailable:", error.message); }
    if (!peers.length) return;
    inflight.add(id);
    try {
      const deadline = Date.now() + (cfg.finalizeMs ?? 180000);
      for (;;) {
        const t = load(id);
        if (!t || t.attested || t.attestError) return;
        if (t.pending) return await submit(id, t.pending);
        const m = measure(id, t);
        const seen = m.complete ? await Promise.all(peers.map(p => peerCall(`${p}/evidence/${id}`, null, lead).catch(() => null))) : [];
        if (m.complete && seen.every(p => p && p.complete && p.wallet === m.wallet)) {
          if (seen.some(p => p.sha256 !== m.sha256)) return mark(id, { attestError: "Auditors received different data (SHA-256 mismatch); nothing was signed" });
          if (seen.some(p => !Number.isInteger(p.qualityBps))) return mark(id, { attestError: "A peer did not report a quality measurement; nothing was signed" });
          const quality = Math.min(m.qualityBps, ...seen.map(p => p.qualityBps));
          if (quality < minQuality) return mark(id, { attestError: `Measured delivery quality ${quality} bps is below the minimum ${minQuality}; nothing was signed` });
          const receipt = { chainId: cfg.chainId, tokenAddress: cfg.tokenAddress, taskId: id, wallet: m.wallet, qualityBps: quality, evidenceRef: m.evidenceRef,
            verifiedBytes: Math.min(m.bytes, ...seen.map(p => p.bytes)), durationSeconds: Math.min(m.seconds, ...seen.map(p => p.seconds)),
            observedAt: Math.floor(Date.now() / 1000) };
          if (!matches({ ...receipt, sha256: m.sha256 }, t, m)) return mark(id, { attestError: "Own measurement disagrees with the receipt" });
          const prepared = await peerCall(cfg.apiBaseUrl + "/api/network/prepare", receipt);
          const { proof, domain, types } = prepared;
          if (!proof || !domain || Number(domain.chainId) !== Number(cfg.chainId) ||
              String(domain.verifyingContract).toLowerCase() !== String(cfg.tokenAddress).toLowerCase() ||
              String(proof.taskId).toLowerCase() !== id.toLowerCase() ||
              String(proof.miner).toLowerCase() !== String(m.wallet).toLowerCase() ||
              Number(proof.verifiedBytes) !== receipt.verifiedBytes ||
              Number(proof.durationSeconds) !== receipt.durationSeconds ||
              Number(proof.qualityBps) !== receipt.qualityBps)
            return mark(id, { attestError: "Verifier returned a prepared proof that does not match the measured delivery" });
          const signingRequest = { ...receipt, sha256: m.sha256, proof, domain, types: NETWORK_PROOF_TYPES };
          const theirs = await Promise.all(peers.map(p => peerCall(p + "/sign", signingRequest, lead)));
          const ownWallet = new ethers.Wallet(cfg.privateKey);
          const ours = { auditor: own, signature: await ownWallet.signTypedData(domain, NETWORK_PROOF_TYPES, proof) };
          const auditorReceipts = [ours, ...theirs];
          if (pinned.size && theirs.some(r => !pinned.has(ethers.getAddress(r.auditor)))) return mark(id, { attestError: "A signature came from an auditor that is not a pinned peer" });
          const signers = new Set(auditorReceipts.map(r => String(r.auditor).toLowerCase()));
          if (signers.size !== auditorReceipts.length || !auditorReceipts.every(r =>
              ethers.verifyTypedData(domain, NETWORK_PROOF_TYPES, proof, r.signature).toLowerCase() === String(r.auditor).toLowerCase()))
            return mark(id, { attestError: "A peer returned a duplicate or invalid EIP-712 proof signature" });
          const pending = { receipt, proof, auditorReceipts };
          mark(id, { signed: true, pending });
          log.append("signed", { taskId: id, wallet: m.wallet, bytes: receipt.verifiedBytes, seconds: receipt.durationSeconds, quality: receipt.qualityBps, sha256: m.sha256, evidenceRef: m.evidenceRef, detail: `Lead and ${peers.length} peer(s) signed` }); // saved before submitting so a crash cannot strand signed receipts
          return await submit(id, pending);
        }
        if (Date.now() > deadline) return mark(id, { attestError: "Peers did not report a matching complete delivery in time" });
        await sleep(cfg.pollMs ?? 2000);
      }
    } catch (e) { mark(id, { attestError: e.message }); console.error("finalize", id, e.message); }
    finally { inflight.delete(id); }
  }
  const state = t => !peers.length ? "disabled" : !t ? "unknown" : t.attested ? "attested" : t.attestError ? "failed" : "pending";
  function resume() { // pick up deliveries that were in progress when the process stopped
    for (const name of fs.readdirSync(dir)) {
      const id = name.replace(/\.json$/, "");
      if (name.endsWith(".json") && /^0x[0-9a-f]{64}$/.test(id) && Date.now() - fs.statSync(path.join(dir, name)).mtimeMs < 900000) finalize(id);
    }
  }
  const server = http.createServer(async (req, res) => {
    const reply = (code, body) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
    try {
      const started = performance.now(), url = new URL(req.url, "http://x"), [, route, id] = url.pathname.split("/");
      const bucket = req.method === "POST" ? (route === "sign" ? "sign" : "deliver") : "read", wait = throttled(req, bucket);
      if (wait) return res.writeHead(429, { "content-type": "application/json", "retry-after": wait }).end(JSON.stringify({ error: "Too many requests" }));
      if (req.method === "GET" && route === "health") return reply(200, { status: "ok", auditor: own, automatic: peers.length > 0 });
      if (req.method === "GET" && route === "log") { // GET /log/head or /log/entries?from=&limit=
        if (id === "head") return reply(200, await log.head());
        if (id === "entries") return reply(200, { entries: log.entries(Number(url.searchParams.get("from")) || 1, Number(url.searchParams.get("limit")) || 100) });
        return reply(404, { error: "Not found" });
      }
      if (req.method === "GET" && route === "ping") { // latency probe: the node must answer with the nonce, and we time the round trip
        if (!load(id)) return reply(404, { error: "Unknown task" });
        for (const [n, p] of pings) if (performance.now() - p.created > 30000) pings.delete(n);
        const nonce = crypto.randomBytes(8).toString("hex"), p = { id, created: performance.now(), sent: null };
        pings.set(nonce, p); res.once("finish", () => { p.sent = performance.now(); });
        return reply(200, { nonce });
      }
      if (req.method === "GET" && route === "receipt") { const t = load(id); return reply(200, { state: state(t), ...(t?.attestError && { error: t.attestError }) }); }
      if (req.method === "GET" && route === "evidence") {
        const t = load(id); if (t) return reply(200, measure(id, t));
        const rec = log.read(id); // working data is pruned after an hour; the signed record is not
        if (!rec) return reply(404, { error: "Unknown task" });
        const e = rec.entry;
        return reply(200, { taskId: id, wallet: e.wallet, bytes: e.bytes, seconds: e.seconds, qualityBps: e.quality, sha256: e.sha256, complete: true, evidenceRef: e.evidenceRef, archived: true, ...rec });
      }
      const parts = []; let length = 0;
      for await (const d of req) { length += d.length; if (length > 1048576) return reply(413, { error: "Chunk too large" }); parts.push(d); }
      const body = Buffer.concat(parts);
      if (req.method === "POST" && route === "deliver" && /^0x[0-9a-f]{64}$/.test(id)) {
        let t = load(id);
        const wallet = url.searchParams.get("wallet"), size = Number(url.searchParams.get("size")), offset = Number(url.searchParams.get("offset"));
        if (!t || (offset === 0 && !t.signed)) { // new or restarted delivery of a task the server says is open
          if (!Number.isSafeInteger(size) || size < 1 || size > max) return reply(400, { error: "Bad size" });
          const known = await fetch(`${cfg.apiBaseUrl}/api/network/tasks/status?wallet=${encodeURIComponent(wallet)}&taskId=${id}`);
          if (!known.ok || (await known.json()).status !== "pending") return reply(409, { error: "Task is not open" });
          if (t && t.wallet !== wallet) return reply(409, { error: "Task belongs to another wallet" });
          if (!t && prune() >= (cfg.maxTasks || 50)) return reply(503, { error: "Auditor is busy" });
          t = { wallet, size, bytes: 0, first: Date.now(), q: { ...emptyStats(), restarts: t ? (t.q?.restarts || 0) + 1 : 0 } };
          fs.writeFileSync(file(id, ".bin"), "");
        }
        if (wallet !== t.wallet || offset !== t.bytes || t.bytes + body.length > t.size) return reply(409, { error: "Out of order or oversized data" });
        fs.appendFileSync(file(id, ".bin"), body); t.bytes += body.length;
        const arrival = Date.now(); t.q ||= emptyStats();
        recordChunk(t.q, { bytes: body.length, xferMs: performance.now() - started, gapMs: t.last == null ? null : arrival - t.last }, qo); t.last = arrival;
        const done = t.bytes === t.size && !t.archived; if (done) t.archived = true;
        save(id, t);
        if (done) {
          const m = measure(id, t);
          await log.archive(log.append("delivered", { taskId: id, wallet: m.wallet, bytes: m.bytes, seconds: m.seconds, quality: m.qualityBps, sha256: m.sha256, evidenceRef: m.evidenceRef, detail: "Delivery complete: " + JSON.stringify(m.quality) }));
          setImmediate(() => finalize(id));
        }
        return reply(200, { received: t.bytes });
      }
      if (req.method === "POST" && route === "pong") {
        const p = pings.get(url.searchParams.get("nonce")), t = load(id);
        if (!p || p.id !== id || p.sent == null || !t || t.archived) return reply(404, { error: "Unknown or late probe" });
        pings.delete(url.searchParams.get("nonce")); t.q ||= emptyStats();
        const rtt = Math.min(10000, started - p.sent); recordLatency(t.q, rtt); save(id, t);
        return reply(200, { rtt: Math.round(rtt) });
      }
      if (req.method === "POST" && route === "sign") {
        if (allowed && !allowed(req.headers["x-sigma-auth"], "POST", url.pathname, body.toString())) return reply(401, { error: "Signed request from an allowed caller required" });
        const r = JSON.parse(body), t = load(r.taskId), m = t && measure(r.taskId, t);
        if (!matches(r, t, m)) return reply(403, { error: "Receipt does not match what this auditor measured" });
        const p = r.proof, d = r.domain;
        if (!p || !d || Number(d.chainId) !== Number(cfg.chainId) ||
            String(d.verifyingContract).toLowerCase() !== String(cfg.tokenAddress).toLowerCase() ||
            String(p.taskId).toLowerCase() !== String(r.taskId).toLowerCase() ||
            String(p.miner).toLowerCase() !== String(m.wallet).toLowerCase() ||
            Number(p.verifiedBytes) !== Number(r.verifiedBytes) ||
            Number(p.durationSeconds) !== Number(r.durationSeconds) ||
            Number(p.qualityBps) !== Number(r.qualityBps))
          return reply(400, { error: "Prepared EIP-712 proof does not match this auditor's independent measurement" });
        const signature = await new ethers.Wallet(cfg.privateKey).signTypedData(d, NETWORK_PROOF_TYPES, p);
        t.signed = true; save(r.taskId, t);
        log.append("signed", { taskId: r.taskId, wallet: m.wallet, bytes: r.verifiedBytes, seconds: r.durationSeconds, quality: r.qualityBps, sha256: m.sha256, evidenceRef: r.evidenceRef, detail: "Signed EIP-712 proof by " + own });
        return reply(200, { auditor: own, signature });
      }
      reply(404, { error: "Not found" });
    } catch (e) { reply(500, { error: "Receiver error" }); console.error(e.message); }
  });
  if (peers.some(p => !/^https?:\/\//.test(p))) throw new Error("PEER_AUDITORS must be http(s) URLs.");
  server.on("listening", () => {
    const advertise = () => registerGateway(cfg).then(async () => {
      console.log("Auditor gateway registered with SIGMA discovery.");
      try { await refreshPeers(); if (peers.length) { console.log("Independent auditor peer discovered."); resume(); } }
      catch (error) { console.warn("Peer discovery will retry:", error.message); }
    }).catch(error => console.warn("Gateway self-registration will retry:", error.message));
    advertise();
    const registryHeartbeat = setInterval(advertise, 5 * 60 * 1000);
    const peerHeartbeat = setInterval(() => refreshPeers().then(() => { if (peers.length) resume(); }).catch(() => {}), 60 * 1000);
    registryHeartbeat.unref?.(); peerHeartbeat.unref?.();
  });
  return server;
}
module.exports = { createReceiver, resolvePublicUrl };
if (require.main === module) {
  const e = process.env, list = v => (v || "").split(",").map(x => x.trim()).filter(Boolean);
  if (process.argv[2] === "verify-log") { const r = verifyLog(process.argv[3] || "evidence/evidence.log"); console.log(r.ok ? `Log intact: ${r.entries} entries, head ${r.head}` : "LOG BROKEN: " + r.error); process.exit(r.ok ? 0 : 1); }
  if (process.argv[2] === "verify-record") {
    try { console.log("Record intact, signed by", verifyRecord(JSON.parse(fs.readFileSync(process.argv[3], "utf8")))); process.exit(0); }
    catch (err) { console.log("RECORD INVALID: " + err.message); process.exit(1); }
  }
  if (process.argv[2] === "keygen") {
    const key = ethers.Wallet.createRandom();
    fs.writeFileSync(process.argv[3] || "auditor.key", key.privateKey, { mode: 0o600, flag: "wx" });
    console.log("Auditor address:", key.address);
    process.exit(0);
  }
  const privateKey = e.AUDITOR_PRIVATE_KEY || (e.AUDITOR_KEY_FILE && fs.readFileSync(e.AUDITOR_KEY_FILE, "utf8").trim());
  const apiBaseUrl = e.SIGMA_API_URL || "https://token-miner.pages.dev";
  const tokenAddress = e.TOKEN_ADDRESS || "0x59673B71aed164E9A52C15a8b11C22222FaDAD5e";
  const publicUrl = resolvePublicUrl(e);
  if (!privateKey) throw new Error("The already-authorised auditor private key must be supplied through AUDITOR_PRIVATE_KEY or AUDITOR_KEY_FILE.");
  createReceiver({ privateKey, dataDir: e.DATA_DIR, apiBaseUrl, publicUrl,
    chainId: Number(e.CHAIN_ID || 8217), tokenAddress,
    peers: list(e.PEER_AUDITORS), peerAddresses: list(e.PEER_ADDRESSES), allowedCallers: list(e.ALLOWED_CALLERS), trustProxy: e.TRUST_PROXY === "1",
    minQualityBps: e.MIN_QUALITY_BPS ? Number(e.MIN_QUALITY_BPS) : undefined, quality: e.QUALITY_TARGET_KBPS ? { targetKbps: Number(e.QUALITY_TARGET_KBPS) } : {},
    evidenceDir: e.EVIDENCE_DIR, mirrorUrl: e.EVIDENCE_MIRROR_URL, mirrorToken: e.EVIDENCE_MIRROR_TOKEN,
    rateLimits: Object.fromEntries(["deliver", "sign", "read"].filter(k => e["RATE_LIMIT_" + k.toUpperCase()]).map(k => [k, Number(e["RATE_LIMIT_" + k.toUpperCase()])])) }).listen(Number(e.PORT || 9000));
}
