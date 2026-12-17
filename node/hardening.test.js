// Hash cross-checks, durable signed evidence, caller authentication, address pinning and rate limits.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), crypto = require("crypto");
const { ethers } = require("ethers");
const { createReceiver } = require("./receiver"), { verifyLog, verifyRecord, verifyHead, authHeader } = require("./evidence");
const listen = s => new Promise(r => s.listen(0, "127.0.0.1", () => r("http://127.0.0.1:" + s.address().port)));
const until = async (fn, label) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error("Timed out: " + label); };
const newId = () => "0x" + crypto.randomBytes(32).toString("hex");
const wallet = ethers.Wallet.createRandom().address, token = ethers.Wallet.createRandom().address;
const get = async url => (await fetch(url)).json();
const deliver = (url, id, data) => fetch(`${url}/deliver/${id}?wallet=${wallet}&offset=0&size=${data.length}`, { method: "POST", body: data });
const receiptFor = (id, data, quality) => ({ chainId: 1001, tokenAddress: token, taskId: id, wallet, verifiedBytes: data.length, durationSeconds: 0, qualityBps: quality,
  evidenceRef: "https://audit.example/evidence/" + id, observedAt: Math.floor(Date.now() / 1000), sha256: crypto.createHash("sha256").update(data).digest("hex") });
const withProof = r => {
  const issuedAt = Math.floor(Date.now() / 1000) - 15;
  return { ...r, domain: { name: "SIGMA", version: "1", chainId: 1001, verifyingContract: token },
    proof: { taskId: r.taskId, miner: r.wallet, verifiedBytes: r.verifiedBytes, durationSeconds: r.durationSeconds,
      qualityBps: r.qualityBps, issuedAt, expiresAt: issuedAt + 600, nonce: "0" } };
};
const post = (url, body, headers = {}) => fetch(url, { method: "POST", body: JSON.stringify(body), headers });

async function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sigma-hard-")), attests = [], closers = [];
  const api = http.createServer(async (req, res) => {
    let b = ""; for await (const d of req) b += d;
    if (req.url.endsWith("/prepare")) return res.end(JSON.stringify(withProof(JSON.parse(b))));
    if (req.url.endsWith("/attest")) { attests.push(JSON.parse(b)); return res.writeHead(201).end("{}"); }
    res.end(JSON.stringify({ status: "pending" }));
  });
  const apiBaseUrl = await listen(api); closers.push(api);
  const make = async (name, extra = {}, key = ethers.Wallet.createRandom()) => {
    const s = createReceiver({ apiBaseUrl, publicUrl: "https://audit.example", chainId: 1001, tokenAddress: token, pollMs: 20, retryMs: 10,
      privateKey: key.privateKey, dataDir: path.join(dir, name), quality: { targetKbps: 1 }, ...extra });
    closers.push(s); return { key, dir: path.join(dir, name), url: await listen(s) };
  };
  return { dir, attests, make, close: () => closers.forEach(s => s.close()) };
}

(async () => {
  // 1. Different bytes of the same size reach the two auditors: nobody signs.
  { const w = await world(), peer = await w.make("p"), id = newId();
    const lead = await w.make("l", { peers: [peer.url] });
    await deliver(lead.url, id, Buffer.alloc(3000, 1)); await deliver(peer.url, id, Buffer.alloc(3000, 2));
    await until(async () => (await get(lead.url + "/receipt/" + id)).state === "failed", "mismatch detected");
    assert.match((await get(lead.url + "/receipt/" + id)).error, /SHA-256 mismatch/);
    assert.strictEqual(w.attests.length, 0);
    assert.ok(![...(await get(peer.url + "/log/entries")).entries, ...(await get(lead.url + "/log/entries")).entries].some(e => e.type === "signed"), "no signature was issued");
    w.close(); console.log("ok - differing data is never signed"); }

  // 2. A peer checks the hash itself, whatever the caller claims.
  { const w = await world(), a = await w.make("a"), id = newId(), data = Buffer.alloc(3000, 5);
    await deliver(a.url, id, data); const r = withProof(receiptFor(id, data, (await get(a.url + "/evidence/" + id)).qualityBps));
    assert.strictEqual((await post(a.url + "/sign", { ...r, sha256: "0".repeat(64) })).status, 403, "wrong hash");
    const { sha256, ...noHash } = r; assert.strictEqual((await post(a.url + "/sign", noHash)).status, 403, "missing hash");
    assert.strictEqual((await post(a.url + "/sign", r)).status, 200);
    assert.strictEqual((await post(a.url + "/sign", r)).status, 403, "only once");
    w.close(); console.log("ok - an auditor signs only data whose hash it measured"); }

  // 3. Evidence survives pruning and proves itself.
  { const w = await world(), mirrored = [], sink = http.createServer(async (req, res) => { let b = ""; for await (const d of req) b += d; mirrored.push({ auth: req.headers.authorization, ...JSON.parse(b) }); res.end("ok"); });
    const mirrorUrl = await listen(sink), a = await w.make("a", { mirrorUrl, mirrorToken: "t0k" }), id = newId(), data = Buffer.alloc(3000, 3);
    await deliver(a.url, id, data);
    for (const f of fs.readdirSync(a.dir)) { const old = new Date(Date.now() - 7200000); fs.utimesSync(path.join(a.dir, f), old, old); }
    await deliver(a.url, newId(), Buffer.alloc(10, 1)); // starting another task prunes the old working files
    assert.ok(!fs.existsSync(path.join(a.dir, id + ".json")) && !fs.existsSync(path.join(a.dir, id + ".bin")), "working data pruned");
    const ev = await get(a.url + "/evidence/" + id);
    assert.ok(ev.archived && ev.complete && ev.bytes === 3000 && ev.sha256 === receiptFor(id, data, 0).sha256);
    assert.strictEqual(verifyRecord(ev), a.key.address);
    assert.throws(() => verifyRecord({ ...ev, entry: { ...ev.entry, bytes: 9e9 } }), /altered/);
    assert.throws(() => verifyRecord({ ...ev, auditor: ethers.Wallet.createRandom().address }), /does not match/);
    const logFile = path.join(a.dir + "-evidence", "evidence.log"), head = await get(a.url + "/log/head");
    assert.strictEqual(verifyHead(head), a.key.address);
    assert.deepStrictEqual(verifyLog(logFile), { ok: true, entries: head.seq, head: head.hash });
    // a restart continues the same chain
    const again = createReceiver({ apiBaseUrl: "http://127.0.0.1:1", publicUrl: "https://audit.example", chainId: 1001, tokenAddress: token, privateKey: a.key.privateKey, dataDir: a.dir, mirrorUrl });
    const url2 = await listen(again); assert.strictEqual((await get(url2 + "/log/head")).seq, head.seq); again.close();
    await until(() => mirrored.length >= head.seq, "mirror caught up");
    assert.ok(mirrored.every(m => m.auth === "Bearer t0k" && m.auditor === a.key.address));
    const text = fs.readFileSync(logFile, "utf8").split("\n"), edited = JSON.parse(text[0]); edited.bytes = 1;
    fs.writeFileSync(logFile, [JSON.stringify(edited), ...text.slice(1)].join("\n"));
    assert.deepStrictEqual([verifyLog(logFile).ok, verifyLog(logFile).error], [false, "Entry 1 was altered"]);
    sink.close(); w.close(); console.log("ok - signed hash-chained evidence outlives pruning, mirrors and detects edits"); }

  // 4. Only the lead may ask a peer to sign; the lead pins who may answer.
  { const w = await world(), leadKey = ethers.Wallet.createRandom(), peer = await w.make("p", { allowedCallers: [leadKey.address] }), id = newId(), data = Buffer.alloc(3000, 8);
    await deliver(peer.url, id, data); const r = withProof(receiptFor(id, data, (await get(peer.url + "/evidence/" + id)).qualityBps)), body = JSON.stringify(r), signUrl = peer.url + "/sign";
    assert.strictEqual((await post(signUrl, r)).status, 401, "anonymous");
    const stranger = await authHeader(ethers.Wallet.createRandom().privateKey, "POST", signUrl, body);
    assert.strictEqual((await post(signUrl, r, { "x-sigma-auth": stranger })).status, 401, "unlisted key");
    const wrongBody = await authHeader(leadKey.privateKey, "POST", signUrl, body + " ");
    assert.strictEqual((await post(signUrl, r, { "x-sigma-auth": wrongBody })).status, 401, "bound to the body");
    const good = await authHeader(leadKey.privateKey, "POST", signUrl, body);
    assert.strictEqual((await post(signUrl, r, { "x-sigma-auth": good })).status, 200);
    assert.strictEqual((await post(signUrl, r, { "x-sigma-auth": good })).status, 401, "replay");
    w.close();
    // full automatic flow through an authenticated peer
    const v = await world(), k = ethers.Wallet.createRandom(), p = await v.make("p", { allowedCallers: [k.address] }), l = await v.make("l", { peers: [p.url], peerAddresses: [p.key.address] }, k), i2 = newId();
    await deliver(l.url, i2, data); await deliver(p.url, i2, data);
    await until(async () => (await get(l.url + "/receipt/" + i2)).state === "attested", "authenticated flow");
    assert.strictEqual(v.attests.length, 1); v.close();
    // a signature from an unexpected auditor is rejected
    const x = await world(), k2 = ethers.Wallet.createRandom(), p2 = await x.make("p", { allowedCallers: [k2.address] }), l2 = await x.make("l", { peers: [p2.url], peerAddresses: [ethers.Wallet.createRandom().address] }, k2), i3 = newId();
    await deliver(l2.url, i3, data); await deliver(p2.url, i3, data);
    await until(async () => (await get(l2.url + "/receipt/" + i3)).state === "failed", "pin enforced");
    assert.match((await get(l2.url + "/receipt/" + i3)).error, /not a pinned peer/); assert.strictEqual(x.attests.length, 0); x.close();
    console.log("ok - signed caller auth with replay protection, and peer address pinning"); }

  // 5. Rate limits.
  { const w = await world(), a = await w.make("a", { rateLimits: { sign: 2, read: 3 } });
    for (let i = 0; i < 2; i++) assert.strictEqual((await post(a.url + "/sign", {})).status, 403);
    const limited = await post(a.url + "/sign", {}); assert.strictEqual(limited.status, 429); assert.ok(Number(limited.headers.get("retry-after")) >= 1);
    for (let i = 0; i < 3; i++) assert.strictEqual((await fetch(a.url + "/health")).status, 200);
    assert.strictEqual((await fetch(a.url + "/health")).status, 429);
    w.close(); console.log("ok - per-client rate limits"); }
  // 6. The node agent notices an auditor that hashed something other than what it sent.
  { const { createAgent } = require("./agent"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "sigma-agent-")), id = newId();
    const fakeServer = () => http.createServer(async (req, res) => { for await (const _ of req); res.end(JSON.stringify(req.url.startsWith("/evidence")
      ? { bytes: 1000, seconds: 70, sha256: "deadbeef", evidenceRef: "https://a.example/evidence/" + id } : { received: 1000 })); }), fake = fakeServer(), fake2 = fakeServer();
    const api = http.createServer((req, res) => { req.resume(); res.end(JSON.stringify({ taskId: id })); });
    const [f1, f2, apiBaseUrl] = [await listen(fake), await listen(fake2), await listen(api)];
    fs.writeFileSync(path.join(dir, "d"), Buffer.alloc(1000, 4));
    const agent = createAgent({ apiBaseUrl, auditors: [f1, f2], wallet, tokenAddress: token, chainId: 1001, dataFile: path.join(dir, "d"), stateFile: path.join(dir, "s"), minSeconds: 0 }, { wifi: () => true });
    agent.update({ optedIn: true }); await agent.runTask();
    assert.match(agent.view().status, /Error: An auditor's SHA-256 differs from the data sent/);
    [fake, fake2, api].forEach(s => s.close()); console.log("ok - the agent verifies the auditors hashed what it sent"); }
  console.log("hardening tests passed");
})().catch(e => { console.error(e); process.exit(1); });
