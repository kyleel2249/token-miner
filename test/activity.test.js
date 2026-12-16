// The activity timeline merges proofs, silo credits, redemptions and provider fulfilments for one wallet.
const assert = require("node:assert"), path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createD1 } = require("./helpers/d1");

(async () => {
  const { onRequest } = await import(pathToFileURL(path.join(__dirname, "..", "functions", "api", "silo", "activity.js")).href);
  const db = createD1(), wallet = "0x1111111111111111111111111111111111111111", other = "0x3333333333333333333333333333333333333333";
  const env = { SIGMA_DB: db, SIGMA_CHAIN_ID: "1001" };
  const tx = "0x" + "c".repeat(64);
  const tasks = { confirmed: "0x" + "a".repeat(64), signed: "0x" + "b".repeat(64) };

  for (const [index, [name, taskId]] of Object.entries(tasks).entries()) {
    db.raw.prepare("INSERT INTO network_tasks (task_id,wallet,issued_at,expires_at,status,created_at) VALUES (?,?,1,2,'verified',1)").run(taskId, wallet);
    db.raw.prepare("INSERT INTO network_proofs (task_id,wallet,verified_bytes,duration_seconds,quality_bps,issued_at,expires_at,nonce,verifier,signature,evidence_ref,status,created_at) VALUES (?,?,'1000',60,9000,1,2,?,'v','s','https://evidence.example',?,?)").run(taskId, wallet, String(index), name, 100 + index * 10);
  }
  db.raw.prepare("UPDATE network_proofs SET tx_hash=? WHERE task_id=?").run(tx, tasks.confirmed);
  db.raw.prepare("INSERT INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,evidence_ref,created_at) VALUES ('l1',?,'credit','1000',?,'available','https://evidence.example',105)").run(wallet, "network-proof:" + tasks.confirmed);
  db.raw.prepare("INSERT INTO bandwidth_silo_redemptions (id,wallet,bytes_requested,delivery_status,provider_ref,delivery_evidence_ref,idempotency_key,created_at,updated_at) VALUES ('r1',?,'400','fulfilled','provider-7','https://provider.example/receipt/7','idem-key-000001',200,260)").run(wallet);
  db.raw.prepare("INSERT INTO bandwidth_silo_redemptions (id,wallet,bytes_requested,delivery_status,provider_ref,delivery_evidence_ref,idempotency_key,created_at,updated_at) VALUES ('r2',?,'100','queued',NULL,NULL,'idem-key-000002',300,300)").run(wallet);
  db.raw.prepare("INSERT INTO bandwidth_silo_redemptions (id,wallet,bytes_requested,delivery_status,provider_ref,delivery_evidence_ref,idempotency_key,created_at,updated_at) VALUES ('r3',?,'50','failed','p','http://insecure.example/x','idem-key-000003',400,420)").run(wallet);

  const call = async (query, method = "GET") => {
    const response = await onRequest({ env, request: new Request("https://x.test/api/silo/activity" + query, { method }) });
    return { status: response.status, data: await response.json() };
  };

  const result = await call("?wallet=" + wallet);
  assert.strictEqual(result.status, 200);
  const types = result.data.events.map(event => event.type);
  for (const type of ["proof", "credit", "redemption", "fulfilment"]) assert.ok(types.includes(type), "timeline includes " + type);
  const stamps = result.data.events.map(event => event.timestamp);
  assert.deepStrictEqual(stamps, [...stamps].sort((a, b) => b - a), "newest first");
  assert.strictEqual(result.data.events.length, 8, "2 proofs + 1 credit + 3 redemptions + 2 fulfilments");

  const byId = id => result.data.events.find(event => event.id === id);
  assert.strictEqual(byId("proof:" + tasks.confirmed).explorerUrl, "https://kairos.kaiascan.io/tx/" + tx);
  assert.strictEqual(byId("ledger:l1").explorerUrl, "https://kairos.kaiascan.io/tx/" + tx, "a credit links to its proof transaction");
  assert.strictEqual(byId("proof:" + tasks.signed).explorerKind, "account", "no transaction yet falls back to the wallet page");
  assert.match(byId("proof:" + tasks.signed).explorerUrl, /^https:\/\/kairos\.kaiascan\.io\/account\/0x[0-9a-fA-F]{40}$/);
  assert.strictEqual(byId("fulfilment:r1").evidenceUrl, "https://provider.example/receipt/7");
  assert.strictEqual(byId("fulfilment:r3").evidenceUrl, null, "only https evidence is ever linked");
  assert.strictEqual(byId("fulfilment:r2"), undefined, "a queued redemption has no fulfilment yet");
  assert.strictEqual((await call("?wallet=" + other)).data.events.length, 0, "other wallets see nothing");
  assert.strictEqual((await call("?wallet=" + wallet + "&limit=2")).data.events.length, 2);
  assert.strictEqual((await call("?wallet=" + wallet + "&limit=2")).data.hasMore, true);
  assert.strictEqual((await call("?wallet=nope")).status, 400);
  assert.strictEqual((await call("?wallet=" + wallet, "POST")).status, 405);
  env.SIGMA_CHAIN_ID = "8217";
  assert.match((await call("?wallet=" + wallet)).data.events[0].explorerUrl, /^https:\/\/kaiascan\.io\//);
  console.log("activity tests passed");
})().catch(error => { console.error(error); process.exit(1); });
