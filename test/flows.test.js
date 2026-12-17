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
  const owner = await provider.getSigner(0), art = compile(["MiningGovernance.sol"]), unit = ethers.parseEther, gib = 1073741824n;
  const account = async () => {
    const wallet = ethers.Wallet.createRandom().connect(provider);
    await (await owner.sendTransaction({ to: wallet.address, value: unit("10") })).wait();
    return wallet;
  };
  const deploy = async (a, args) => {
    const c = await new ethers.ContractFactory(a.abi, a.bytecode, owner).deploy(...args);
    await c.waitForDeployment(); return c;
  };
  const token = await deploy(art.MineToken, ["SIGMA", "SIGMA", 210000n, 60, 7000]);
  const tokenAddress = await token.getAddress();
  const silo = await deploy(art.SigmaBandwidthSilo, [tokenAddress, await owner.getAddress()]);
  await (await token.setBandwidthSilo(await silo.getAddress())).wait();
  const verifier = ethers.Wallet.createRandom(), auditors = [ethers.Wallet.createRandom(), ethers.Wallet.createRandom()];
  const miner = await account(), relayerWallet = await account(), admin = await account();
  await (await owner.sendTransaction({ to: verifier.address, value: unit("10") })).wait(); // gas sponsor
  const minerKaia = await provider.getBalance(miner.address);
  const governance = await deploy(art.MiningGovernance, [verifier.address, auditors[0].address, auditors[1].address]);
  const governanceAddress = await governance.getAddress();
  await (await token.setVerifier(governanceAddress, true)).wait();

  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    if (url !== "http://rpc.test") return realFetch(url, init);
    const { id, method, params } = JSON.parse(init.body);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: await network.provider.send(method, params) }));
  };
  const db = createD1();
  const env = { SIGMA_DB: db, SIGMA_CHAIN_ID: "1001", SIGMA_TOKEN_ADDRESS: tokenAddress, SIGMA_RPC_URL: "http://rpc.test",
    SIGMA_NETWORK_VERIFIER_PRIVATE_KEY: verifier.privateKey, SIGMA_NETWORK_VERIFIER_ADDRESS: verifier.address, SIGMA_MINING_GOVERNANCE_ADDRESS: governanceAddress, SIGMA_NETWORK_AUDITOR_ADDRESSES: auditors.map(a => a.address).join(","),
    SIGMA_NETWORK_EVIDENCE_HOSTS: "evidence.test", SIGMA_ADMIN_WALLETS: admin.address };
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
  const prepare = async receipt => {
    const result = await call("/api/network/prepare", receipt);
    return result.status === 200 ? { ...receipt, proof: result.data.proof } : result;
  };
  const attest = async receipt => {
    const prepared = await prepare(receipt);
    if (prepared.status) return prepared;
    const auditorReceipts = await Promise.all(auditors.map(a => signReceipt(prepared, a.privateKey)));
    return call("/api/network/attest", { ...prepared, auditorReceipts });
  };

  env.SIGMA_SPONSOR_DAILY_TX = "0"; // hold payouts to exercise expiry and the one-live-reward rule
  const taskId = await issueTask(miner);
  assert.equal((await prepare(receiptFor(taskId, miner, { durationSeconds: 5000 }))).status, 400, "duration beyond task age");
  const one = await prepare(receiptFor(taskId, miner));
  const signature = await signReceipt(one, auditors[0].privateKey);
  assert.equal((await call("/api/network/attest", { ...one, auditorReceipts: [signature, signature] })).status, 403, "duplicate auditor");
  assert.equal((await attest(receiptFor(taskId, miner))).status, 201);
  assert.equal((await attest(receiptFor(taskId, miner))).status, 409, "task is single use");
  const second = await issueTask(miner);
  const blocked = await attest(receiptFor(second, miner));
  assert.equal(blocked.status, 409, "one live proof per wallet nonce");
  assert.equal(db.raw.prepare("SELECT status FROM network_tasks WHERE task_id=?").get(second).status, "pending", "blocked task must not be burned");

  // expired proof can be renewed; the sponsor then pays it
  db.raw.prepare("UPDATE network_proofs SET status='signed',tx_hash=NULL,expires_at=1 WHERE task_id=?").run(taskId);
  const expiredStatus = (await call(`/api/network/tasks/status?wallet=${miner.address}&taskId=${taskId}`)).data;
  assert.equal(expiredStatus.proofStatus, "expired");
  const renewalSignature = await miner.signMessage(expiredStatus.renewalMessage);
  const renewed = await call("/api/network/renew", { wallet: miner.address, taskId, issuedAt: expiredStatus.renewalIssuedAt, signature: renewalSignature });
  assert.equal(renewed.status, 201);
  const renewedTaskId = renewed.data.taskId;
  db.raw.prepare("UPDATE network_tasks SET issued_at=issued_at-300 WHERE task_id=?").run(renewedTaskId);
  assert.equal((await attest(receiptFor(renewedTaskId, miner))).status, 201, "renewal requires fresh independent auditor receipts");
  delete env.SIGMA_SPONSOR_DAILY_TX;
  await call(`/api/network/tasks/status?wallet=${miner.address}&taskId=${renewedTaskId}`);
  await runMiner({ apiUrl: "https://sigma.test", signer: miner, taskId: renewedTaskId, log: () => {}, fetchFn: apiFetch, pollMs: 1 });
  assert.equal(await token.balanceOf(miner.address), unit("1"));
  assert.equal(await silo.availableBytes(miner.address), gib);
  console.log("PASS task, dual attestation, proof retrieval, renewal and reserve-funded on-chain reward");

  // A second independently audited proof uses the next on-chain nonce and is submitted directly.
  assert.equal((await attest(receiptFor(second, miner))).status, 201);
  await runMiner({ apiUrl: "https://sigma.test", signer: miner, taskId: second, log: () => {}, fetchFn: apiFetch, pollMs: 1 });
  assert.equal(await token.balanceOf(miner.address), unit("2"));
  assert.equal(await silo.availableBytes(miner.address), 2n * gib);
  assert.equal(await token.totalSupply(), unit("21000000"));
  assert.equal(await provider.getBalance(miner.address), minerKaia, "mining cost the miner no gas");
  console.log("PASS sequential audited proofs, on-chain nonce progression and Silo crediting");

  // --- contributions and admin review ---
  const signed = async (wallet, purpose, path, payload) => {
    const c = (await call("/api/contributions/challenge", { wallet: wallet.address, purpose })).data;
    return call(path, { ...payload, wallet: wallet.address, challengeId: c.challengeId, signature: await wallet.signMessage(c.message) });
  };
  const record = await signed(miner, "contribution", "/api/contributions", { reportedBytes: 1000, idempotencyKey: "abcdefghijkl" });
  assert.equal(record.status, 201);
  assert.equal((await signed(miner, "contribution", "/api/contributions", { reportedBytes: 1000, idempotencyKey: "abcdefghijkl" })).status, 409);
  assert.equal((await signed(miner, "contribution", "/api/contributions/mine", {})).data.items.length, 1);
  const review = payload => signed(admin, "admin", "/api/admin/contributions/review", { contributionId: record.data.id, evidenceRef: "https://evidence.test/contribution/1", eligibleBytes: 500, ...payload });
  assert.equal((await review({ decision: "typo" })).status, 400, "unknown decision must never verify");
  assert.equal((await review({ decision: "verify" })).data.verificationStatus, "verified");
  assert.equal((await review({ decision: "reject" })).status, 409);
  console.log("PASS contribution idempotency, private history and strict admin review");

  // --- rate limiting ---
  let last;
  for (let i = 0; i < 25; i++) last = await call("/api/network/challenge", { wallet: miner.address }, { headers: { "cf-connecting-ip": "203.0.113.9" } });
  assert.equal(last.status, 429);
  console.log("PASS per-client rate limit");

  // --- halving boundary ---
  const small = await deploy(art.MineToken, ["SIGMA", "SIGMA", 1n, 60, 7000]);
  const smallSilo = await deploy(art.SigmaBandwidthSilo, [await small.getAddress(), await owner.getAddress()]);
  await (await small.setBandwidthSilo(await smallSilo.getAddress())).wait();
  await (await small.setVerifier(verifier.address, true)).wait();
  const smallDomain = { name: "SIGMA", version: "1", chainId, verifyingContract: await small.getAddress() };
  const smallTypes = { NetworkProof: [
    { name: "taskId", type: "bytes32" }, { name: "miner", type: "address" },
    { name: "verifiedBytes", type: "uint256" }, { name: "durationSeconds", type: "uint32" },
    { name: "qualityBps", type: "uint16" }, { name: "issuedAt", type: "uint64" },
    { name: "expiresAt", type: "uint64" }, { name: "nonce", type: "uint256" }
  ] };
  const smallMine = async task => {
    const block = await provider.getBlock("latest");
    const proof = { taskId: ethers.id(task), miner: miner.address, verifiedBytes: gib, durationSeconds: 60,
      qualityBps: 9000, issuedAt: BigInt(block.timestamp), expiresAt: BigInt(block.timestamp + 300),
      nonce: await small.networkNonces(miner.address) };
    const signature = await verifier.signTypedData(smallDomain, smallTypes, proof);
    await (await small.submitNetworkProof(proof, verifier.address, signature)).wait();
  };
  await smallMine("small-first");
  assert.equal(await small.currentReward(), unit("0.5"));
  await smallMine("small-second");
  assert.equal(await small.balanceOf(miner.address), unit("1.5"));
  console.log("PASS reward halving occurs at the verified-byte boundary without minting");

  // --- staking: gasless stake works, idle time is not lost ---
  await (await token.releaseEcosystemReserve(miner.address, unit("100"))).wait();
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

  // --- the Cloudflare relay route sponsors a claim end to end ---
  await (await token.connect(miner).approve(await gasless.getAddress(), unit("10"))).wait();
  await (await gasless.connect(miner).fund(unit("10"), 1000)).wait();
  await network.provider.send("evm_increaseTime", [100]); await network.provider.send("evm_mine");
  env.SIGMA_POOL_ADDRESS = await gasless.getAddress();
  const realRelayFetch = global.fetch;
  global.fetch = (url, init) => String(url).startsWith("https://sigma.test/api/relay") ? apiFetch(url, init) : realRelayFetch(url, init);
  const chainMs = (await provider.getBlock("latest")).timestamp * 1000, realNow = Date.now, start = realNow();
  Date.now = () => chainMs + realNow() - start; // earlier cases fast-forwarded the chain clock
  const kaiaBefore = await provider.getBalance(miner.address);
  await adapter.poolGasless({ ethers, signer: miner, relayerUrl: "https://sigma.test/api/relay", pool: gasless.connect(miner), action: "claim" });
  assert.equal(await provider.getBalance(miner.address), kaiaBefore, "claim cost the user no gas");
  console.log("PASS Cloudflare relay route: gasless claim");
  process.exit(0);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
