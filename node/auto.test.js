// Automated auditors: a lead auditor and an independent peer check a delivery and sign without manual steps.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const { ethers } = require("ethers");
const { createAgent } = require("./agent"), { createReceiver } = require("./receiver");
const listen = s => new Promise(r => s.listen(0, "127.0.0.1", () => r("http://127.0.0.1:" + s.address().port)));
const wait = async (fn, label) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 50)); } throw new Error("Timed out: " + label); };
const wallet = ethers.Wallet.createRandom().address, token = ethers.Wallet.createRandom().address;

async function scenario({ name, sameKey = false, attest = () => 201, check }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sigma-auto-")), taskId = "0x" + crypto.randomUUID().replace(/-/g, "").repeat(2);
  const keys = [ethers.Wallet.createRandom(), ethers.Wallet.createRandom()]; if (sameKey) keys[1] = keys[0];
  const calls = { attest: [], manualSign: 0 };
  const api = http.createServer(async (req, res) => {
    let b = ""; for await (const d of req) b += d;
    if (req.url.endsWith("/prepare")) {
      const receipt = JSON.parse(b), issuedAt = Math.floor(Date.now() / 1000) - 15;
      const proof = { taskId: receipt.taskId, miner: receipt.wallet, verifiedBytes: receipt.verifiedBytes,
        durationSeconds: receipt.durationSeconds, qualityBps: receipt.qualityBps, issuedAt, expiresAt: issuedAt + 600, nonce: "0" };
      return res.end(JSON.stringify({ proof, domain: { name: "SIGMA", version: "1", chainId: 1001, verifyingContract: token } }));
    }
    if (req.url.endsWith("/attest")) {
      calls.attest.push(JSON.parse(b)); const code = attest(calls.attest.length);
      return res.writeHead(code).end(JSON.stringify(code < 300 ? { ok: true } : { error: "Server said no (" + code + ")" }));
    }
    res.end(JSON.stringify(req.url.includes("status") ? { status: "pending" } : { taskId }));
  });
  const apiBaseUrl = await listen(api), common = { apiBaseUrl, publicUrl: "https://audit.example", chainId: 1001, tokenAddress: token, pollMs: 20, retryMs: 10 };
  const peer = createReceiver({ ...common, privateKey: keys[1].privateKey, dataDir: path.join(dir, "b") });
  const peerUrl = await listen(peer);
  const lead = createReceiver({ ...common, privateKey: keys[0].privateKey, dataDir: path.join(dir, "a"), peers: [peerUrl] });
  const leadUrl = await listen(lead);
  fs.writeFileSync(path.join(dir, "data"), Buffer.alloc(3000, 9));
  const agent = createAgent({ apiBaseUrl, auditors: [leadUrl, peerUrl], wallet, tokenAddress: token, chainId: 1001, dataFile: path.join(dir, "data"),
    stateFile: path.join(dir, "state"), chunkBytes: 1000, minSeconds: 0, autoPollMs: 20 }, { wifi: () => true });
  agent.update({ optedIn: true });
  await agent.runTask();
  try { await check({ agent, calls, keys, leadUrl, peerUrl, taskId, dir, common }); console.log("ok -", name); }
  finally { [api, lead, peer].forEach(s => s.close()); }
}

(async () => {
  await scenario({ name: "both auditors check, sign and submit automatically", async check({ agent, calls, keys, leadUrl, peerUrl }) {
    assert.match(agent.view().status, /signed by both auditors automatically/);
    assert.strictEqual(calls.attest.length, 1, "exactly one attestation");
    const a = calls.attest[0];
    const types = { NetworkProof: [
      { name: "taskId", type: "bytes32" }, { name: "miner", type: "address" }, { name: "verifiedBytes", type: "uint256" },
      { name: "durationSeconds", type: "uint32" }, { name: "qualityBps", type: "uint16" }, { name: "issuedAt", type: "uint64" },
      { name: "expiresAt", type: "uint64" }, { name: "nonce", type: "uint256" }
    ] };
    assert.strictEqual(a.proof.verifiedBytes, 3000);
    assert.deepStrictEqual(a.auditorReceipts.map(r => ethers.verifyTypedData(
      { name: "SIGMA", version: "1", chainId: 1001, verifyingContract: token }, types, a.proof, r.signature
    )).sort(), keys.map(k => k.address).sort());
    assert.strictEqual((await (await fetch(leadUrl + "/receipt/" + a.taskId)).json()).state, "attested");
    assert.strictEqual((await (await fetch(peerUrl + "/receipt/" + a.taskId)).json()).state, "disabled", "peer is not a coordinator");
    assert.strictEqual((await fetch(leadUrl + "/sign", { method: "POST", body: JSON.stringify({ ...a, observedAt: Math.floor(Date.now() / 1000) }) })).status, 403, "cannot be signed twice");
  } });

  await scenario({ name: "transient server errors are retried with the same signatures", attest: n => n < 3 ? 503 : 201, async check({ agent, calls }) {
    assert.match(agent.view().status, /automatically/);
    assert.strictEqual(calls.attest.length, 3);
    assert.deepStrictEqual(calls.attest[0].auditorReceipts, calls.attest[2].auditorReceipts);
  } });

  await scenario({ name: "a server refusal is reported and never retried or signed around", attest: () => 409, async check({ agent, calls }) {
    assert.match(agent.view().status, /Error: Server said no \(409\)/);
    assert.strictEqual(calls.attest.length, 1);
  } });

  await scenario({ name: "one operator cannot be both auditors", sameKey: true, async check({ agent, calls }) {
    assert.match(agent.view().status, /^Error: /);
    assert.strictEqual(calls.attest.length, 0, "nothing submitted");
  } });

  await scenario({ name: "a restarted lead finishes a saved, signed attestation", attest: n => n <= 4 ? 503 : 201, async check({ agent, calls, keys, leadUrl, peerUrl, dir, common }) {
    // Four 503s exhaust the first lead's retries, so it records a failure; a crash instead leaves "pending" on disk. Simulate the crash.
    const id = calls.attest[0].taskId, f = path.join(dir, "a", id + ".json"), t = JSON.parse(fs.readFileSync(f, "utf8"));
    assert.ok(t.attestError, "first run gave up");
    fs.writeFileSync(f, JSON.stringify({ ...t, attestError: undefined, attested: undefined, pending: { receipt: (({ auditorReceipts, proof, ...r }) => r)(calls.attest[0]), proof: calls.attest[0].proof, auditorReceipts: calls.attest[0].auditorReceipts } }));
    const again = createReceiver({ ...common, privateKey: keys[0].privateKey, dataDir: path.join(dir, "a"), peers: [peerUrl] });
    await listen(again).then(async url => { await wait(async () => (await (await fetch(url + "/receipt/" + id)).json()).state === "attested", "resume"); });
    assert.strictEqual(calls.attest.length, 5); again.close();
  } });
  console.log("automatic auditor tests passed");
})().catch(e => { console.error(e); process.exit(1); });
