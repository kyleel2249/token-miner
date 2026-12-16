// End-to-end behaviour: real API handlers on real SQL, real contracts on a local chain.
const assert = require("node:assert/strict");
const { network } = require("hardhat");
const { ethers, compile } = require("../scripts/common");
const { createD1 } = require("./helpers/d1");
const { createRelayer, startServer } = require("../scripts/relayer");
const { runMiner } = require("../scripts/miner");
const { signReceipt } = require("../scripts/auditor");
const adapter = require("../web/adapter");

(async () => {
  const provider = new ethers.BrowserProvider(network.provider, "any", { cacheTimeout: -1 });
  const chainId = Number((await provider.getNetwork()).chainId);
  assert.equal(chainId, 1001, "run with HARDHAT_CHAIN_ID=1001");
  const owner = await provider.getSigner(0), art = compile(), unit = ethers.parseEther, gib = 1073741824n;
  const account = async () => {
    const wallet = ethers.Wallet.createRandom().connect(provider);
    await (await owner.sendTransaction({ to: wallet.address, value: unit("10") })).wait();
    return wallet;
  };
  const deploy = async (a, args) => {
    const c = await new ethers.ContractFactory(a.abi, a.bytecode, owner).deploy(...args);
    await c.waitForDeployment(); return c;
  };
  const token = await deploy(art.MineToken, ["SIGMA", "SIGMA", unit("21000000"), unit("50"), 210000n, 60, 7000]);
  const tokenAddress = await token.getAddress();
  const verifier = ethers.Wallet.createRandom(), auditors = [ethers.Wallet.createRandom(), ethers.Wallet.createRandom()];
  const miner = await account(), relayerWallet = await account(), admin = await account();
  await (await token.setVerifier(verifier.address, true)).wait();

  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    if (url !== "http://rpc.test") return realFetch(url, init);
    const { id, method, params } = JSON.parse(init.body);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: await network.provider.send(method, params) }));
  };
  const db = createD1();
  const env = { SIGMA_DB: db, SIGMA_CHAIN_ID: "1001", SIGMA_TOKEN_ADDRESS: tokenAddress, SIGMA_RPC_URL: "http://rpc.test",
    SIGMA_NETWORK_VERIFIER_PRIVATE_KEY: verifier.privateKey, SIGMA_NETWORK_AUDITOR_ADDRESSES: auditors.map(a => a.address).join(","),
    SIGMA_ADMIN_WALLETS: admin.address };
  const { onRequest } = await import("../functions/api/[[path]].js");
  const call = async (path, body, { method = body ? "POST" : "GET", headers = {} } = {}) => {
    const response = await onRequest({ env, request: new Request("https://sigma.test" + path, { method, headers, body: body && method !== "GET" ? JSON.stringify(body) : undefined }) });
    return { status: response.status, headers: response.headers, data: response.status === 204 ? null : await response.json() };
  };
  const apiFetch = async (url, init) => onRequest({ env, request: new Request(url, init) });

  // --- routing, CORS, input limits ---
  assert.equal((await call("/api/health")).data.status, "ok");
  assert.equal((await call("/api/nope")).status, 404);
  assert.equal((await call("/api/network/tasks")).status, 405);
  assert.equal((await call("/api/network/challenge", { wallet: "x".repeat(20000) })).status, 413);
  const preflight = await call("/api/contributions", null, { method: "OPTIONS", headers: { origin: "https://localhost" } });
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://localhost");
  assert.equal((await call("/api/health", null, { headers: { origin: "https://evil.example" } })).headers.get("access-control-allow-origin"), null);
  console.log("PASS API routing, body limit and app-only CORS");

  // --- network mining: task -> two auditors -> proof -> mint ---
  const issueTask = async wallet => {
    const challenge = (await call("/api/network/challenge", { wallet: wallet.address })).data;
    const task = await call("/api/network/tasks", { wallet: wallet.address, challengeId: challenge.challengeId, signature: await wallet.signMessage(challenge.message) });
    assert.equal(task.status, 201);
    db.raw.prepare("UPDATE network_tasks SET issued_at=issued_at-300 WHERE task_id=?").run(task.data.taskId);
    return task.data.taskId;
  };
  const receiptFor = (taskId, wallet, extra = {}) => ({ chainId: 1001, tokenAddress, taskId, wallet: wallet.address, verifiedBytes: Number(gib),
    durationSeconds: 120, qualityBps: 9000, evidenceRef: "https://evidence.test/1", observedAt: Math.floor(Date.now() / 1000), ...extra });
  const attest = async receipt => call("/api/network/attest", { ...receipt, auditorReceipts: await Promise.all(auditors.map(a => signReceipt(receipt, a.privateKey))) });

  const taskId = await issueTask(miner);
  assert.equal((await attest(receiptFor(taskId, miner, { durationSeconds: 5000 }))).status, 400, "duration beyond task age");
  const one = receiptFor(taskId, miner), signature = await signReceipt(one, auditors[0].privateKey);
  assert.equal((await call("/api/network/attest", { ...one, auditorReceipts: [signature, signature] })).status, 403, "duplicate auditor");
  assert.equal((await attest(receiptFor(taskId, miner))).status, 201);
  assert.equal((await attest(receiptFor(taskId, miner))).status, 409, "task is single use");
  const second = await issueTask(miner);
  const blocked = await attest(receiptFor(second, miner));
  assert.equal(blocked.status, 409, "one live proof per wallet nonce");
  assert.equal(db.raw.prepare("SELECT status FROM network_tasks WHERE task_id=?").get(second).status, "pending", "blocked task must not be burned");

  // expired proof can be renewed, then the CLI miner submits it
  db.raw.prepare("UPDATE network_proofs SET expires_at=1 WHERE task_id=?").run(taskId);
  assert.equal((await call(`/api/network/tasks/status?wallet=${miner.address}&taskId=${taskId}`)).data.proofStatus, "expired");
  const submit = async ({ proof, verifier: v, signature: s }) => (await (await token.connect(miner).submitNetworkProof(proof, v, s)).wait()).hash;
  await runMiner({ apiUrl: "https://sigma.test", signer: miner, submit, taskId, log: () => {}, fetchFn: apiFetch, pollMs: 1 });
  assert.equal(await token.balanceOf(miner.address), unit("50"));
  console.log("PASS task, dual attestation, proof retrieval, renewal and on-chain mint");

  // gasless proof through the real relayer over HTTP
  const relayer = createRelayer({ wallet: relayerWallet, tokens: [tokenAddress] });
  const server = await startServer(relayer, { port: 0 });
  const relayerUrl = "http://127.0.0.1:" + server.address().port;
  assert.equal((await attest(receiptFor(second, miner))).status, 201);
  const ready = (await call(`/api/network/tasks/status?wallet=${miner.address}&taskId=${second}`)).data;
  const gasBefore = await provider.getBalance(miner.address);
  await adapter.relayProof({ relayerUrl, token: tokenAddress, proof: ready.proof, verifier: ready.verifier, signature: ready.signature });
  assert.equal(await token.balanceOf(miner.address), unit("100"));
  assert.equal(await provider.getBalance(miner.address), gasBefore, "miner paid no gas");
  await assert.rejects(adapter.relayProof({ relayerUrl, token: tokenAddress, proof: ready.proof, verifier: ready.verifier, signature: ready.signature }), /task already used|rejected/i);
  server.close();
  console.log("PASS gasless proof relay mints to the miner and rejects replay");

  // --- contributions and admin review ---
  const signed = async (wallet, purpose, path, payload) => {
    const c = (await call("/api/contributions/challenge", { wallet: wallet.address, purpose })).data;
    return call(path, { ...payload, wallet: wallet.address, challengeId: c.challengeId, signature: await wallet.signMessage(c.message) });
  };
  const record = await signed(miner, "contribution", "/api/contributions", { reportedBytes: 1000, idempotencyKey: "abcdefghijkl" });
  assert.equal(record.status, 201);
  assert.equal((await signed(miner, "contribution", "/api/contributions", { reportedBytes: 1000, idempotencyKey: "abcdefghijkl" })).status, 409);
  assert.equal((await signed(miner, "contribution", "/api/contributions/mine", {})).data.items.length, 1);
  const review = payload => signed(admin, "admin", "/api/admin/contributions/review", { contributionId: record.data.id, evidenceRef: "ticket-1", eligibleBytes: 500, ...payload });
  assert.equal((await review({ decision: "typo" })).status, 400, "unknown decision must never verify");
  assert.equal((await review({ decision: "verify" })).data.verificationStatus, "verified");
  assert.equal((await review({ decision: "reject" })).status, 409);
  console.log("PASS contribution idempotency, private history and strict admin review");

  // --- rate limiting ---
  let last;
  for (let i = 0; i < 25; i++) last = await call("/api/network/challenge", { wallet: miner.address }, { headers: { "cf-connecting-ip": "203.0.113.9" } });
  assert.equal(last.status, 429);
  console.log("PASS per-client rate limit");

  // --- halving boundary and pause ---
  const small = await deploy(art.MineToken, ["SIGMA", "SIGMA", unit("1000"), unit("50"), 1n, 60, 7000]);
  assert.equal(await small.rewardForBytes(2n * gib), unit("75"), "50 for the first GiB, 25 for the second");
  await (await small.pause()).wait();
  await (await small.setVerifier(verifier.address, true)).wait();
  const t = (await provider.getBlock("latest")).timestamp;
  const proof = { taskId: ethers.id("p"), miner: miner.address, verifiedBytes: gib, durationSeconds: 60, qualityBps: 9000, issuedAt: t, expiresAt: t + 300, nonce: 0 };
  await assert.rejects(small.submitNetworkProof.staticCall(proof, verifier.address, "0x"), e => e.data.startsWith(ethers.id("EnforcedPause()").slice(0, 10)));
  await assert.rejects(small.connect(miner).pause.staticCall());
  await (await small.unpause()).wait();
  console.log("PASS halving boundary is prorated and owner can pause issuance");

  // --- staking: gasless stake works, idle time is not lost ---
  const forwarder = await deploy(art.MinerForwarder, []);
  const newPool = async () => deploy(art.StakePool, [tokenAddress, tokenAddress, miner.address, await forwarder.getAddress()]);
  const gasless = await newPool();
  const poolServer = await startServer(createRelayer({ wallet: relayerWallet, pools: [await gasless.getAddress()] }), { port: 0 });
  await adapter.poolGasless({ ethers, signer: miner, relayerUrl: "http://127.0.0.1:" + poolServer.address().port, pool: gasless.connect(miner), action: "stake", amount: unit("20") });
  assert.equal(await gasless.staked(miner.address), unit("20"));
  poolServer.close();

  const pool = await newPool();
  await (await token.connect(miner).approve(await pool.getAddress(), unit("30"))).wait();
  await (await pool.connect(miner).fund(unit("10"), 1000)).wait();
  await network.provider.send("evm_increaseTime", [5000]); await network.provider.send("evm_mine"); // nobody staked
  await (await pool.connect(miner).stake(unit("20"))).wait();
  await network.provider.send("evm_increaseTime", [1100]); await network.provider.send("evm_mine");
  const earned = await pool.earned(miner.address);
  assert.ok(earned > unit("9.99") && earned <= unit("10"), "all funded rewards stay claimable, got " + ethers.formatEther(earned));
  console.log("PASS gasless staking and no stranded rewards while the pool was empty");
  process.exit(0);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
