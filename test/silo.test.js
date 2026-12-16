// Mined data is stored automatically, survives RPC outages and cannot be erased from the ledger.
const assert = require("node:assert"), path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createD1 } = require("./helpers/d1");

(async () => {
  const { onRequest } = await import(pathToFileURL(path.join(__dirname, "..", "functions", "api", "silo", "[[path]].js")).href);
  const db = createD1(), wallet = "0x1111111111111111111111111111111111111111";
  const env = { SIGMA_DB: db, SIGMA_TOKEN_ADDRESS: "0x2222222222222222222222222222222222222222" };
  const tasks = { mined: "0x" + "a".repeat(64), unmined: "0x" + "b".repeat(64) };
  for (const [index, taskId] of Object.values(tasks).entries()) {
    db.raw.prepare("INSERT INTO network_tasks (task_id,wallet,issued_at,expires_at,status,created_at) VALUES (?,?,1,2,'verified',1)").run(taskId, wallet);
    db.raw.prepare("INSERT INTO network_proofs (task_id,wallet,verified_bytes,duration_seconds,quality_bps,issued_at,expires_at,nonce,verifier,signature,evidence_ref,status,created_at) VALUES (?,?,'1000',60,9000,1,2,?,'v','s','https://evidence.example','signed',1)").run(taskId, wallet, String(index));
  }
  let online = false;
  global.fetch = async (_url, options) => {
    if (!online) throw new Error("offline");
    const data = JSON.parse(options.body).params[0].data;
    return new Response(JSON.stringify({ result: "0x" + (data.endsWith("a".repeat(64)) ? "1" : "0").padStart(64, "0") }));
  };
  const balance = async () => (await onRequest({ env, request: new Request("https://x.test/api/silo/balance?wallet=" + wallet) })).json();

  assert.strictEqual((await balance()).availableBytes, "0", "an outage returns the ledger as it is");
  online = true;
  let result = await balance();
  assert.strictEqual(result.availableBytes, "1000");
  assert.strictEqual(result.minedBytes, "1000");
  result = await balance();
  assert.strictEqual(result.availableBytes, "1000", "a proof is credited only once");
  online = false;
  assert.strictEqual((await balance()).availableBytes, "1000", "stored data stays visible during an outage");

  assert.throws(() => db.raw.exec("DELETE FROM bandwidth_silo_ledger"), /append-only/);
  assert.throws(() => db.raw.exec("UPDATE bandwidth_silo_ledger SET bytes_delta='0'"), /append-only/);
  console.log("silo tests passed");
})().catch(error => { console.error(error); process.exit(1); });
