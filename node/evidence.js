// Durable, tamper-evident auditor evidence: a hash-chained append-only log plus a signed per-task record
// that outlives the one-hour working data. Nothing here contains the delivered data, only its hash.
//   node node/receiver.js verify-log evidence/evidence.log
//   node node/receiver.js verify-record evidence/0x….json
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { ethers } = require("ethers");

const GENESIS = "0x" + "0".repeat(64);
const sha = text => "0x" + crypto.createHash("sha256").update(text).digest("hex");
const entryHash = ({ hash, ...body }) => sha(JSON.stringify(body));
const headMessage = h => `SIGMA evidence head v1\n${h.seq}\n${h.hash}`;
const recordMessage = hash => `SIGMA evidence record v1\n${hash}`;

function createEvidenceLog({ dir, privateKey, mirrorUrl, mirrorToken }) {
  fs.mkdirSync(dir, { recursive: true });
  const logFile = path.join(dir, "evidence.log"), signer = new ethers.Wallet(privateKey);
  let seq = 0, prev = GENESIS;
  if (fs.existsSync(logFile)) {
    const last = fs.readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).at(-1);
    if (last) { const e = JSON.parse(last); seq = e.seq; prev = e.hash; }
  }
  const recordFile = id => path.join(dir, id + ".json");
  function mirror(entry) { // best effort: the local log is authoritative
    if (!mirrorUrl) return;
    fetch(mirrorUrl, { method: "POST", signal: AbortSignal.timeout(10000),
      headers: { "content-type": "application/json", ...(mirrorToken && { authorization: "Bearer " + mirrorToken }) },
      body: JSON.stringify({ auditor: signer.address, entry }) }).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); })
      .catch(e => console.error("evidence mirror failed:", e.message));
  }
  function append(type, f) {
    const body = { seq: seq + 1, ts: Math.floor(Date.now() / 1000), type, taskId: f.taskId, wallet: f.wallet ?? null, bytes: f.bytes ?? null,
      seconds: f.seconds ?? null, quality: f.quality ?? null, sha256: f.sha256 ?? null, evidenceRef: f.evidenceRef ?? null, detail: String(f.detail ?? "").slice(0, 300), prev };
    const entry = { ...body, hash: sha(JSON.stringify(body)) };
    fs.appendFileSync(logFile, JSON.stringify(entry) + "\n");
    seq = entry.seq; prev = entry.hash; mirror(entry);
    return entry;
  }
  async function archive(entry) { // signed record of a completed delivery, kept after the working files are pruned
    const record = { auditor: signer.address, entry, signature: await signer.signMessage(recordMessage(entry.hash)) };
    fs.writeFileSync(recordFile(entry.taskId), JSON.stringify(record));
    return record;
  }
  const read = id => { try { return /^0x[0-9a-f]{64}$/.test(id) ? JSON.parse(fs.readFileSync(recordFile(id), "utf8")) : null; } catch { return null; } };
  async function head() { const h = { seq, hash: prev }; return { auditor: signer.address, ...h, signature: await signer.signMessage(headMessage(h)) }; }
  function entries(from = 1, limit = 100) {
    if (!fs.existsSync(logFile)) return [];
    return fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(e => e.seq >= from).slice(0, Math.min(limit, 500));
  }
  return { append, archive, read, head, entries, logFile, address: signer.address };
}

// Walks the whole chain: sequence numbers, links and hashes must all be intact.
function verifyLog(file) {
  let n = 0, prev = GENESIS;
  for (const line of fs.readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    let e; try { e = JSON.parse(line); } catch { return { ok: false, entries: n, error: `Line ${n + 1} is not valid JSON` }; }
    if (e.seq !== n + 1) return { ok: false, entries: n, error: `Entry ${n + 1} has sequence ${e.seq}` };
    if (e.prev !== prev) return { ok: false, entries: n, error: `Entry ${e.seq} does not follow the previous entry` };
    if (entryHash(e) !== e.hash) return { ok: false, entries: n, error: `Entry ${e.seq} was altered` };
    prev = e.hash; n++;
  }
  return { ok: true, entries: n, head: prev };
}
// Returns the auditor address that signed an intact record; throws otherwise.
function verifyRecord(record) {
  if (!record?.entry || entryHash(record.entry) !== record.entry.hash) throw new Error("Record was altered");
  const who = ethers.verifyMessage(recordMessage(record.entry.hash), record.signature);
  if (who !== record.auditor) throw new Error("Record signature does not match its auditor");
  return who;
}
function verifyHead(head) {
  const who = ethers.verifyMessage(headMessage(head), head.signature);
  if (who !== head.auditor) throw new Error("Head signature does not match its auditor");
  return who;
}

// Caller authentication for auditor-to-auditor requests: a signed, time-limited, body-bound header.
const callMessage = (method, pathname, ts, body) => `SIGMA auditor call v1\n${method} ${pathname}\n${ts}\n${sha(body)}`;
async function authHeader(privateKey, method, url, body = "") {
  const w = new ethers.Wallet(privateKey), ts = Math.floor(Date.now() / 1000);
  return `${w.address}.${ts}.${await w.signMessage(callMessage(method, new URL(url).pathname, ts, body))}`;
}
function createCallVerifier(allowed, windowSeconds = 60) {
  const set = new Set(allowed.map(a => ethers.getAddress(a))), seen = new Map();
  return (header, method, pathname, body) => {
    const [address, ts, signature] = String(header || "").split("."), n = Date.now() / 1000;
    if (!address || !signature || !/^\d+$/.test(ts) || Math.abs(n - Number(ts)) > windowSeconds) return false;
    for (const [s, at] of seen) if (n - at > windowSeconds * 2) seen.delete(s);
    if (seen.has(signature)) return false; // replay
    let who; try { who = ethers.verifyMessage(callMessage(method, pathname, ts, body), signature); } catch { return false; }
    if (who !== ethers.getAddress(address) || !set.has(who)) return false;
    seen.set(signature, n);
    return true;
  };
}
module.exports = { createEvidenceLog, verifyLog, verifyRecord, verifyHead, authHeader, createCallVerifier };
