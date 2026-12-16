const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const { ethers } = require("ethers");
const { createAgent } = require("./agent"), { createReceiver } = require("./receiver");
const listen = s => new Promise(r => s.listen(0, "127.0.0.1", () => r("http://127.0.0.1:" + s.address().port)));
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sigma-")), keys = [ethers.Wallet.createRandom(), ethers.Wallet.createRandom()];
  const wallet = ethers.Wallet.createRandom().address, token = ethers.Wallet.createRandom().address, taskId = "0x" + "ab".repeat(32);
  let attested;
  const api = http.createServer(async (req, res) => {
    let b = ""; for await (const d of req) b += d;
    if (req.url.endsWith("/attest")) attested = JSON.parse(b);
    res.end(JSON.stringify(req.url.includes("status") ? { status: "pending" } : { taskId }));
  });
  const apiBaseUrl = await listen(api), receivers = [];
  for (const k of keys) receivers.push(createReceiver({ privateKey: k.privateKey, apiBaseUrl, publicUrl: "https://audit.example", chainId: 1001, tokenAddress: token, dataDir: path.join(dir, "a" + receivers.length) }));
  const auditors = await Promise.all(receivers.map(listen));
  fs.writeFileSync(path.join(dir, "data"), Buffer.alloc(3000, 7));
  let wifi = true;
  const agent = createAgent({ apiBaseUrl, auditors, wallet, tokenAddress: token, chainId: 1001, dataFile: path.join(dir, "data"),
    stateFile: path.join(dir, "state"), chunkBytes: 1000, minSeconds: 0 }, { wifi: () => wifi });
  await agent.runTask(); assert.strictEqual(agent.view().dayBytes, 0, "nothing without opt-in");
  agent.update({ optedIn: true, paused: true }); await agent.runTask(); assert.strictEqual(agent.view().dayBytes, 0, "pause");
  agent.update({ paused: false }); wifi = false; await agent.runTask(); assert.strictEqual(agent.view().dayBytes, 0, "wifi only");
  wifi = true; agent.update({ dailyCapMB: 0.005 }); await agent.runTask(); assert.strictEqual(agent.view().dayBytes, 0, "cap");
  agent.update({ dailyCapMB: 1 }); await agent.runTask();
  assert.strictEqual(agent.view().dayBytes, 6000);
  assert.strictEqual(attested.verifiedBytes, 3000);
  const { receiptMessage } = require("../scripts/auditor");
  const message = await receiptMessage(attested);
  attested.auditorReceipts.forEach((r, i) => assert.strictEqual(ethers.verifyMessage(message, r.signature), keys[i].address));
  const forged = await fetch(auditors[0] + "/sign", { method: "POST", body: JSON.stringify({ ...attested, verifiedBytes: 9e8 }) });
  assert.strictEqual(forged.status, 403);
  // A restarted auditor keeps its measurements and will not sign the same task twice.
  const again = createReceiver({ privateKey: keys[0].privateKey, apiBaseUrl, publicUrl: "https://audit.example", chainId: 1001, tokenAddress: token, dataDir: path.join(dir, "a0") });
  const url = await listen(again);
  assert.strictEqual((await (await fetch(url + "/evidence/" + taskId)).json()).bytes, 3000);
  assert.strictEqual((await fetch(url + "/sign", { method: "POST", body: JSON.stringify(attested) })).status, 403);
  again.close();
  [api, ...receivers].forEach(s => s.close());
  console.log("node tests passed");
})().catch(e => { console.error(e); process.exit(1); });
