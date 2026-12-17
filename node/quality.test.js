// Quality is measured by the auditors from throughput, auditor-timed latency probes and stalls.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), crypto = require("crypto");
const { ethers } = require("ethers");
const { createReceiver } = require("./receiver"), { createAgent } = require("./agent");
const { emptyStats, recordChunk, recordLatency, scoreQuality } = require("./quality");
const listen = s => new Promise(r => s.listen(0, "127.0.0.1", () => r("http://127.0.0.1:" + s.address().port)));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, label) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await sleep(25); } throw new Error("Timed out: " + label); };
const get = async url => (await fetch(url)).json();
const newId = () => "0x" + crypto.randomBytes(32).toString("hex");
const wallet = ethers.Wallet.createRandom().address, token = ethers.Wallet.createRandom().address;
const proofBundle = r => {
  const issuedAt = Math.floor(Date.now() / 1000) - 15;
  return { proof: { taskId: r.taskId, miner: r.wallet, verifiedBytes: r.verifiedBytes, durationSeconds: r.durationSeconds,
    qualityBps: r.qualityBps, issuedAt, expiresAt: issuedAt + 600, nonce: "0" },
    domain: { name: "SIGMA", version: "1", chainId: 1001, verifyingContract: token } };
};

// ---- scoring maths ----
const run = (chunks, gaps, rtts, opts = {}) => { const q = emptyStats(); chunks.forEach((c, i) => recordChunk(q, { ...c, gapMs: gaps[i] ?? null }, opts)); rtts.forEach(r => recordLatency(q, r)); return q; };
const fast = Array(8).fill({ bytes: 1e5, xferMs: 100 }); // 8 Mbps
const flat = Array(8).fill(1000);
assert.strictEqual(scoreQuality(run(fast, flat, [40, 60, 50]), 8000).bps, 10000, "healthy delivery");
assert.strictEqual(scoreQuality(run(fast, flat, []), 8000).bps, 8000, "no probes answered caps the score");
assert.strictEqual(scoreQuality(run(Array(8).fill({ bytes: 1e5, xferMs: 800 }), flat, [50]), 8000).throughputBps, 5000, "1 Mbps is half of a 2 Mbps target");
assert.strictEqual(scoreQuality(run(fast, flat, [575]), 8000).latencyBps, 5000, "575 ms is halfway between good and bad");
assert.strictEqual(scoreQuality(run(fast, flat, [2000]), 8000).latencyBps, 0, "very slow round trips score zero");
{ const q = run(fast, [null, 1000, 1000, 1000, 9000, 1000], [50]), s = scoreQuality(q, 20000);
  assert.strictEqual(q.stalls, 1, "one stall"); assert.ok(s.stabilityBps < 10000 - 1500 && s.stabilityBps > 0, "stall costs stability: " + s.stabilityBps);
  assert.strictEqual(q.gaps, 4, "a stall does not inflate the baseline"); }
assert.strictEqual(scoreQuality({ ...run(fast, flat, [50]), restarts: 2 }, 8000).stabilityBps, 8000, "each restart costs 1000");
assert.strictEqual(scoreQuality(emptyStats(), 1000).bps, 0, "nothing delivered scores nothing");
console.log("ok - scoring maths");

(async () => {
  const closers = [], attests = [];
  const api = http.createServer(async (req, res) => {
    let b = ""; for await (const d of req) b += d;
    if (req.url.endsWith("/prepare")) return res.end(JSON.stringify(proofBundle(JSON.parse(b))));
    if (req.url.endsWith("/attest")) { attests.push(JSON.parse(b)); return res.writeHead(201).end("{}"); }
    res.end(JSON.stringify({ status: "pending" }));
  });
  const apiBaseUrl = await listen(api); closers.push(api);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sigma-q-"));
  const make = async (name, extra = {}) => { const key = ethers.Wallet.createRandom(), s = createReceiver({ apiBaseUrl, publicUrl: "https://audit.example", chainId: 1001, tokenAddress: token,
    pollMs: 20, privateKey: key.privateKey, dataDir: path.join(dir, name), ...extra }); closers.push(s); return { key, url: await listen(s) }; };
  const chunks = async (url, id, data, size, delays = []) => { for (let at = 0, i = 0; at < data.length; at += size, i++) {
    const r = await fetch(`${url}/deliver/${id}?wallet=${wallet}&offset=${at}&size=${data.length}`, { method: "POST", body: data.subarray(at, at + size) });
    assert.strictEqual(r.status, 200); if (delays[i]) await sleep(delays[i]); } };
  const slow = (url, id, data) => new Promise((res, rej) => { // 1000 bytes dribbled over about half a second
    const r = http.request(new URL(`${url}/deliver/${id}?wallet=${wallet}&offset=0&size=${data.length}`), { method: "POST", headers: { "content-length": data.length } }, x => { x.resume(); x.on("end", res); });
    r.on("error", rej); let i = 0; (function next() { if (i >= 10) return r.end(); r.write(data.subarray(i * 100, (i + 1) * 100)); i++; setTimeout(next, 60); })(); });
  const ping = async (url, id, hold = 0) => { const { nonce } = await get(`${url}/ping/${id}`); await sleep(hold); return { nonce, res: await fetch(`${url}/pong/${id}?nonce=${nonce}`, { method: "POST" }) }; };

  // a slow uplink is measured as slow, and a failing delivery is never signed
  { const peer = await make("p1"), lead = await make("l1", { peers: [peer.url] }), id = newId(), data = Buffer.alloc(1000, 6);
    await slow(lead.url, id, data); await slow(peer.url, id, data);
    const ev = await get(lead.url + "/evidence/" + id);
    assert.ok(ev.qualityBps < 7000 && ev.quality.kbps < 100, `slow upload scored ${ev.qualityBps} at ${ev.quality.kbps} kbps`);
    await until(async () => (await get(lead.url + "/receipt/" + id)).state === "failed", "lead refuses");
    assert.match((await get(lead.url + "/receipt/" + id)).error, /below the minimum 7000; nothing was signed/);
    assert.strictEqual(attests.length, 0);
    const claim = { chainId: 1001, tokenAddress: token, taskId: id, wallet, verifiedBytes: 1000, durationSeconds: 0, qualityBps: 10000, evidenceRef: "https://audit.example/evidence/" + id,
      observedAt: Math.floor(Date.now() / 1000), sha256: ev.sha256 };
    assert.strictEqual((await fetch(peer.url + "/sign", { method: "POST", body: JSON.stringify(claim) })).status, 403, "peer will not sign inflated quality");
    console.log("ok - slow delivery is measured and refused"); }

  // stalls and latency probes
  { const a = await make("a", { quality: { targetKbps: 1, stallFloorMs: 100 } }), id = newId(), data = Buffer.alloc(800, 2);
    await chunks(a.url, id, data.subarray(0, 700), 100, [10, 10, 10, 10, 10, 700]);
    await fetch(`${a.url}/deliver/${id}?wallet=${wallet}&offset=700&size=800`, { method: "POST", body: data.subarray(700) });
    const ev = await get(a.url + "/evidence/" + id);
    assert.ok(ev.quality.stalls >= 1, "the deliberately delayed delivery must register at least one stall: " + JSON.stringify(ev.quality)); assert.ok(ev.quality.stabilityBps < 10000 && ev.quality.stalledMs >= 500, JSON.stringify(ev.quality));
    const b = await make("b", { quality: { targetKbps: 1 } });
    // 100 of 300 bytes delivered, so the task stays open for probes
    const fresh = newId(); await fetch(`${b.url}/deliver/${fresh}?wallet=${wallet}&offset=0&size=300`, { method: "POST", body: Buffer.alloc(100) });
    const p = await ping(b.url, fresh, 200); assert.strictEqual(p.res.status, 200);
    assert.strictEqual((await fetch(`${b.url}/pong/${fresh}?nonce=${p.nonce}`, { method: "POST" })).status, 404, "a probe answers once");
    assert.strictEqual((await fetch(`${b.url}/pong/${fresh}?nonce=0000000000000000`, { method: "POST" })).status, 404, "unknown nonce");
    assert.strictEqual((await fetch(`${b.url}/ping/${newId()}`)).status, 404, "no probes for unknown tasks");
    await fetch(`${b.url}/deliver/${fresh}?wallet=${wallet}&offset=100&size=300`, { method: "POST", body: Buffer.alloc(200) });
    const live = await get(b.url + "/evidence/" + fresh);
    assert.strictEqual(live.quality.probes, 1); assert.ok(live.quality.avgLatencyMs >= 190 && live.quality.avgLatencyMs < 1000, "measured " + live.quality.avgLatencyMs + " ms");
    const late = await ping(b.url, fresh); assert.strictEqual(late.res.status, 404, "probes after completion are ignored");
    console.log("ok - stalls and auditor-timed latency are measured"); }

  // the node agent probes, and the receipt carries the auditors' measured quality
  { const peer = await make("p3", { quality: { targetKbps: 1 } }), lead = await make("l3", { peers: [peer.url], quality: { targetKbps: 1 } }), id = newId(), d = path.join(dir, "agent");
    fs.mkdirSync(d); fs.writeFileSync(path.join(d, "data"), Buffer.alloc(3000, 7));
    const server = http.createServer((req, res) => { req.resume(); res.end(JSON.stringify(req.url.includes("status") ? { status: "pending" } : { taskId: id })); }), url = await listen(server); closers.push(server);
    const agent = createAgent({ apiBaseUrl: url, auditors: [lead.url, peer.url], wallet, tokenAddress: token, chainId: 1001, dataFile: path.join(d, "data"), stateFile: path.join(d, "s"),
      chunkBytes: 1000, minSeconds: 0, autoPollMs: 20, probeMs: 5000 }, { wifi: () => true });
    agent.update({ optedIn: true }); await agent.runTask();
    const evs = await Promise.all([lead, peer].map(a => get(a.url + "/evidence/" + id)));
    assert.ok(evs.every(e => e.quality.probes >= 3), "three opening probes per auditor: " + evs.map(e => e.quality.probes));
    assert.ok(evs.every(e => e.qualityBps === 10000), "healthy local delivery: " + evs.map(e => e.qualityBps));
    assert.match(agent.view().status, /^Verified 3000 bytes/);
    console.log("ok - the agent's probes feed a measured receipt quality"); }

  // the agent will not start a doomed attestation
  { const d = path.join(dir, "agent2"), id = newId(); fs.mkdirSync(d); const data = Buffer.alloc(1000, 4);
    const sha = crypto.createHash("sha256").update(data).digest("hex");
    const fake = () => http.createServer(async (req, res) => { for await (const _ of req); res.end(JSON.stringify(req.url.startsWith("/evidence")
      ? { bytes: 1000, seconds: 70, sha256: sha, qualityBps: 5000, evidenceRef: "https://a.example/evidence/" + id } : req.url.startsWith("/ping") ? { nonce: "ab" } : { received: 1000 })); });
    const [f1, f2] = [fake(), fake()], api2 = http.createServer((req, res) => { req.resume(); res.end(JSON.stringify({ taskId: id })); });
    closers.push(f1, f2, api2); fs.writeFileSync(path.join(d, "data"), data);
    const agent = createAgent({ apiBaseUrl: await listen(api2), auditors: [await listen(f1), await listen(f2)], wallet, tokenAddress: token, chainId: 1001, dataFile: path.join(d, "data"), stateFile: path.join(d, "s"), minSeconds: 0 }, { wifi: () => true });
    agent.update({ optedIn: true }); await agent.runTask();
    assert.match(agent.view().status, /Error: Measured delivery quality 5000 bps is below the minimum 7000/);
    console.log("ok - the agent stops below the quality minimum"); }

  closers.forEach(s => s.close()); console.log("quality tests passed");
})().catch(e => { console.error(e); process.exit(1); });
