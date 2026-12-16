const assert = require("node:assert/strict");
const { createD1 } = require("./helpers/d1");

(async () => {
  const { onRequest } = await import("../functions/api/network/tasks/guest.js");
  const env = { SIGMA_DB: createD1() };
  const call = async (body, ip = "1.1.1.1", method = "POST") => {
    const response = await onRequest({ env, request: new Request("https://x/api/network/tasks/guest", {
      method, headers: { "cf-connecting-ip": ip }, body: method === "POST" ? body : undefined }) });
    return { status: response.status, data: await response.json() };
  };
  const good = JSON.stringify({ address: "0x52908400098527886e0f7030069857d2e4169ee7" });
  const first = await call(good);
  assert.equal(first.status, 201);
  assert.match(first.data.taskId, /^0x[0-9a-f]{64}$/);
  const again = await call(good);
  assert.equal(again.data.taskId, first.data.taskId);
  assert.equal((await call("{")).status, 400);
  assert.equal((await call(JSON.stringify({ address: "0x" + "0".repeat(40) }))).status, 400);
  assert.equal((await call(undefined, "1.1.1.1", "GET")).status, 405);
  for (let i = 0; i < 10; i++) await call(good, "2.2.2.2");
  assert.equal((await call(good, "2.2.2.2")).status, 429);
  console.log("PASS wallet-free guest tasks: validation, reuse, rate limit");
})().catch(error => { console.error(error); process.exit(1); });
