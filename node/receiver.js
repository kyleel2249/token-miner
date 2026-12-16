// Auditor receiver: counts and hashes what actually arrives, and signs only what it measured.
// New key: node node/receiver.js keygen auditor.key
// Env: AUDITOR_PRIVATE_KEY or AUDITOR_KEY_FILE, DATA_DIR, SIGMA_API_URL, PUBLIC_URL (https), CHAIN_ID, TOKEN_ADDRESS, PORT. Run behind HTTPS.
const http = require("http"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const { ethers } = require("ethers");
const { signReceipt } = require("../scripts/auditor");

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
  return http.createServer(async (req, res) => {
    const reply = (code, body) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
    try {
      const url = new URL(req.url, "http://x"), [, route, id] = url.pathname.split("/");
      if (req.method === "GET" && route === "health") return reply(200, { status: "ok", auditor: new ethers.Wallet(cfg.privateKey).address });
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
        return reply(200, { received: t.bytes });
      }
      if (req.method === "POST" && route === "sign") {
        const r = JSON.parse(body), t = load(r.taskId), m = t && measure(r.taskId, t);
        const honest = m && m.complete && !t.signed && r.wallet === m.wallet && r.verifiedBytes === m.bytes
          && r.durationSeconds <= m.seconds && m.seconds - r.durationSeconds <= 5 && r.qualityBps === 10000
          && r.chainId === cfg.chainId && r.tokenAddress === cfg.tokenAddress && Math.abs(Date.now() / 1000 - r.observedAt) < 60
          && String(r.evidenceRef).endsWith("/evidence/" + r.taskId);
        if (!honest) return reply(403, { error: "Receipt does not match what this auditor measured" });
        t.signed = true; save(r.taskId, t);
        return reply(200, await signReceipt(r, cfg.privateKey));
      }
      reply(404, { error: "Not found" });
    } catch (e) { reply(500, { error: "Receiver error" }); console.error(e.message); }
  });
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
    chainId: Number(e.CHAIN_ID || 8217), tokenAddress: e.TOKEN_ADDRESS }).listen(Number(e.PORT || 9000));
}
