// Auditor receiver: counts and hashes what actually arrives, and signs only what it measured.
// New key: node node/receiver.js keygen auditor.key
// Env: AUDITOR_PRIVATE_KEY or AUDITOR_KEY_FILE, DATA_DIR, SIGMA_API_URL, PUBLIC_URL (https), CHAIN_ID, TOKEN_ADDRESS, PORT. Run behind HTTPS.
// Automatic mode: the LEAD auditor (the node's first auditor, whose host is in SIGMA_NETWORK_EVIDENCE_HOSTS) also sets
// PEER_AUDITORS=https://auditor-b.example. When a delivery completes it reads every peer's own measurement, asks each peer
// to sign (a peer signs only what it measured itself), signs, and submits the attestation with no manual step.
const http = require("http"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const { ethers } = require("ethers");
const { signReceipt, receiptMessage } = require("../scripts/auditor");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const peerCall = async (url, body) => {
  const res = await fetch(url, { ...(body && { method: "POST", body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status} from ${new URL(url).host}`), { status: res.status });
  return data;
};

function createReceiver(cfg) {
  const max = cfg.maxBytes || 1073741824, dir = cfg.dataDir || "auditor-data";
  fs.mkdirSync(dir, { recursive: true });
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
  const measure = (id, t) => ({ taskId: id, wallet: t.wallet, bytes: t.bytes, seconds: Math.floor((t.last - t.first) / 1000),
    sha256: crypto.createHash("sha256").update(fs.readFileSync(file(id, ".bin"))).digest("hex"),
    complete: t.bytes === t.size, evidenceRef: `${cfg.publicUrl}/evidence/${id}` });
  const peers = (cfg.peers || []).map(p => p.replace(/\/+$/, ""));
  const own = new ethers.Wallet(cfg.privateKey).address;
  const matches = (r, t, m) => m && m.complete && !t.signed && r.wallet === m.wallet && r.verifiedBytes === m.bytes
    && r.durationSeconds <= m.seconds && m.seconds - r.durationSeconds <= 5 && r.qualityBps === 10000
    && r.chainId === cfg.chainId && r.tokenAddress === cfg.tokenAddress && Math.abs(Date.now() / 1000 - r.observedAt) < 60
    && String(r.evidenceRef).endsWith("/evidence/" + r.taskId);

  // Lead auditor: finish a delivery end to end. Progress is saved so a restart resumes instead of losing the task.
  const inflight = new Set(), mark = (id, patch) => { const t = load(id); if (t) save(id, { ...t, ...patch }); };
  async function submit(id, pending) {
    for (let attempt = 1; ; attempt++) {
      try { await peerCall(cfg.apiBaseUrl + "/api/network/attest", { ...pending.receipt, auditorReceipts: pending.auditorReceipts }); return mark(id, { attested: true, pending: null }); }
      catch (e) {
        if ((e.status && e.status < 500) || attempt >= 4) return mark(id, { attestError: e.message, pending: null });
        await sleep((cfg.retryMs ?? 2000) * attempt);
      }
    }
  }
  async function finalize(id) {
    if (!peers.length || inflight.has(id)) return;
    inflight.add(id);
    try {
      const deadline = Date.now() + (cfg.finalizeMs ?? 180000);
      for (;;) {
        const t = load(id);
        if (!t || t.attested || t.attestError) return;
        if (t.pending) return await submit(id, t.pending);
        const m = measure(id, t);
        const seen = m.complete ? await Promise.all(peers.map(p => peerCall(`${p}/evidence/${id}`).catch(() => null))) : [];
        if (m.complete && seen.every(p => p && p.complete && p.wallet === m.wallet)) {
          const receipt = { chainId: cfg.chainId, tokenAddress: cfg.tokenAddress, taskId: id, wallet: m.wallet, qualityBps: 10000, evidenceRef: m.evidenceRef,
            verifiedBytes: Math.min(m.bytes, ...seen.map(p => p.bytes)), durationSeconds: Math.min(m.seconds, ...seen.map(p => p.seconds)),
            observedAt: Math.floor(Date.now() / 1000) };
          if (!matches(receipt, t, m)) return mark(id, { attestError: "Own measurement disagrees with the receipt" });
          const message = await receiptMessage(receipt), theirs = await Promise.all(peers.map(p => peerCall(p + "/sign", receipt)));
          const ours = await signReceipt(receipt, cfg.privateKey), auditorReceipts = [ours, ...theirs];
          const signers = new Set(auditorReceipts.map(r => r.auditor));
          if (signers.size !== auditorReceipts.length || !auditorReceipts.every(r => ethers.verifyMessage(message, r.signature) === r.auditor))
            return mark(id, { attestError: "A peer returned a duplicate or invalid signature" });
          const pending = { receipt, auditorReceipts };
          mark(id, { signed: true, pending }); // saved before submitting so a crash cannot strand signed receipts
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
      const url = new URL(req.url, "http://x"), [, route, id] = url.pathname.split("/");
      if (req.method === "GET" && route === "health") return reply(200, { status: "ok", auditor: own, automatic: peers.length > 0 });
      if (req.method === "GET" && route === "receipt") { const t = load(id); return reply(200, { state: state(t), ...(t?.attestError && { error: t.attestError }) }); }
      if (req.method === "GET" && route === "evidence") { const t = load(id); return t ? reply(200, measure(id, t)) : reply(404, { error: "Unknown task" }); }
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
          t = { wallet, size, bytes: 0, first: Date.now() };
          fs.writeFileSync(file(id, ".bin"), "");
        }
        if (wallet !== t.wallet || offset !== t.bytes || t.bytes + body.length > t.size) return reply(409, { error: "Out of order or oversized data" });
        fs.appendFileSync(file(id, ".bin"), body); t.bytes += body.length; t.last = Date.now(); save(id, t);
        if (t.bytes === t.size) setImmediate(() => finalize(id));
        return reply(200, { received: t.bytes });
      }
      if (req.method === "POST" && route === "sign") {
        const r = JSON.parse(body), t = load(r.taskId), m = t && measure(r.taskId, t);
        if (!matches(r, t, m)) return reply(403, { error: "Receipt does not match what this auditor measured" });
        t.signed = true; save(r.taskId, t);
        return reply(200, await signReceipt(r, cfg.privateKey));
      }
      reply(404, { error: "Not found" });
    } catch (e) { reply(500, { error: "Receiver error" }); console.error(e.message); }
  });
  if (peers.some(p => !/^https?:\/\//.test(p))) throw new Error("PEER_AUDITORS must be http(s) URLs.");
  server.on("listening", () => { if (peers.length) { console.log(`Automatic auditing on, peers: ${peers.join(", ")}`); resume(); } });
  return server;
}
module.exports = { createReceiver };
if (require.main === module) {
  const e = process.env;
  if (process.argv[2] === "keygen") {
    const key = ethers.Wallet.createRandom();
    fs.writeFileSync(process.argv[3] || "auditor.key", key.privateKey, { mode: 0o600, flag: "wx" });
    console.log("Auditor address:", key.address);
    process.exit(0);
  }
  const privateKey = e.AUDITOR_PRIVATE_KEY || (e.AUDITOR_KEY_FILE && fs.readFileSync(e.AUDITOR_KEY_FILE, "utf8").trim());
  if (!privateKey || !e.SIGMA_API_URL || !e.TOKEN_ADDRESS || !/^https:/.test(e.PUBLIC_URL || "")) throw new Error("Set the auditor key, SIGMA_API_URL, TOKEN_ADDRESS and an https PUBLIC_URL.");
  createReceiver({ privateKey, dataDir: e.DATA_DIR, apiBaseUrl: e.SIGMA_API_URL, publicUrl: e.PUBLIC_URL,
    chainId: Number(e.CHAIN_ID || 8217), tokenAddress: e.TOKEN_ADDRESS,
    peers: (e.PEER_AUDITORS || "").split(",").map(x => x.trim()).filter(Boolean) }).listen(Number(e.PORT || 9000));
}
