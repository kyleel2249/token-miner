// A redemption yields a data pass that the SIGMA edge meters, never expires and cannot be double spent.
const assert = require("node:assert"), path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createD1 } = require("./helpers/d1");
const { Wallet } = require("ethers");

(async () => {
  const { onRequest } = await import(pathToFileURL(path.join(__dirname, "..", "functions", "api", "silo", "[[path]].js")).href);
  const db = createD1(), user = Wallet.createRandom(), env = { SIGMA_DB: db };
  const size = 3 * 1048576;
  db.raw.prepare("INSERT INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,created_at) VALUES ('c',?,'credit',?,'seed','available',1)").run(user.address, String(2 * size));
  let declared = true, fetched = 0;
  global.fetch = async url => {
    fetched++;
    if (url.endsWith("/hop")) return new Response(null, { status: 302, headers: { location: "https://127.0.0.1/secret" } });
    let sent = 0;
    const body = new ReadableStream({ pull(c) { if (sent >= size) return c.close(); sent += 65536; c.enqueue(new Uint8Array(65536)); } });
    return new Response(body, { headers: declared ? { "content-length": String(size) } : {} });
  };
  const call = (route, body) => onRequest({ env, request: new Request("https://sigma.test/api/silo/" + route, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const signed = async (route, extra) => {
    const c = await (await call("challenge", { wallet: user.address, action: "redeem" })).json();
    return (await call(route, { ...extra, wallet: user.address, challengeId: c.challengeId, signature: await user.signMessage(c.message) })).json();
  };
  const balance = async () => (await call("balance?wallet=" + user.address)).json();
  const download = (token, url = "https://files.example.com/a.bin") => call("deliver", { token, url });

  const redeem = { bytes: String(size + 1000), idempotencyKey: "silo:test-key-0001" };
  const first = await signed("redeem", redeem);
  assert.match(first.passToken, /^sdp_[0-9a-f]{64}$/);
  assert.strictEqual((await signed("redeem", redeem)).redemptionId, first.redemptionId, "a retry does not redeem twice");

  assert.strictEqual((await download("sdp_wrong")).status, 403);
  for (const bad of ["http://files.example.com/x", "https://127.0.0.1/x", "https://localhost/x", "https://sigma.test/x", "https://files.example.com/hop"]) {
    assert.strictEqual((await download(first.passToken, bad)).status, 400, bad);
  }

  const ok = await download(first.passToken);
  assert.strictEqual(ok.status, 200);
  assert.match(ok.headers.get("content-disposition"), /^attachment/);
  assert.ok(ok.headers.get("x-sigma-content-type"), "the phone silo needs the original type");
  assert.strictEqual((await ok.arrayBuffer()).byteLength, size);
  assert.strictEqual((await balance()).reservedBytes, "1000");
  const before = await (await call("pass/status", { token: first.passToken })).json();
  assert.strictEqual(before.remainingBytes, "1000");
  assert.strictEqual(before.expiresAt, null);

  assert.strictEqual((await download(first.passToken)).status, 402, "a file bigger than the pass is refused up front");
  declared = false;
  await assert.rejects(async () => (await download(first.passToken)).arrayBuffer(), /used up/);
  const done = (await balance()).redemptions[0];
  assert.strictEqual(done.delivery_status, "fulfilled");
  assert.strictEqual(done.bytes_used, size + 1000);

  // Cancelling returns only what was not delivered.
  declared = true;
  const second = await signed("redeem", { bytes: String(size - 1000), idempotencyKey: "silo:test-key-0002" });
  const fresh = await signed("pass", { redemptionId: second.redemptionId });
  assert.strictEqual((await download(second.passToken)).status, 403, "a replaced token stops working");
  const availableBefore = BigInt((await balance()).availableBytes);
  const returned = await signed("cancel", { redemptionId: second.redemptionId });
  assert.strictEqual(returned.restoredBytes, String(size - 1000));
  assert.strictEqual(BigInt((await balance()).availableBytes), availableBefore + BigInt(size - 1000));
  assert.strictEqual((await download(fresh.passToken)).status, 403);
  assert.ok((await signed("cancel", { redemptionId: second.redemptionId })).error, "no double release");
  assert.ok(fetched > 0);
  console.log("redemption tests passed");
})().catch(error => { console.error(error); process.exit(1); });
