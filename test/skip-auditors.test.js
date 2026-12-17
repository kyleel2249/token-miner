// Auditor-free mining: real API handlers on real SQL, real contracts on a local chain.
const assert = require("node:assert/strict");
const { network } = require("hardhat");
const { ethers, compile } = require("../scripts/common");
const { createD1 } = require("./helpers/d1");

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
  const miner = await account();
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    if (url !== "http://rpc.test") return realFetch(url, init);
    const { id, method, params } = JSON.parse(init.body);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: await network.provider.send(method, params) }));
  };
  const db = createD1();
  const env = { SIGMA_DB: db, SIGMA_CHAIN_ID: "1001", SIGMA_TOKEN_ADDRESS: await token.getAddress(), SIGMA_RPC_URL: "http://rpc.test",
    SIGMA_NETWORK_VERIFIER_PRIVATE_KEY: verifier.privateKey, SIGMA_SKIP_AUDITORS: "true" };
  const { onRequest } = await import("../functions/api/[[path]].js");
  const { onRequest: guestTask } = await import("../functions/api/network/tasks/guest.js");
  const fetchApi = (url, init) => (url.endsWith("/tasks/guest") ? guestTask : onRequest)({ env, request: new Request(url, init) });
  const url = path => "https://sigma.test" + path;
  const post = async (path, body, raw) => {
    const r = await fetchApi(url(path), { method: "POST", body: raw ? body : JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const issue = async () => (await post("/api/network/tasks/guest", { address: miner.address })).data.taskId;
  const age = taskId => db.raw.prepare("UPDATE network_tasks SET issued_at=issued_at-120 WHERE task_id=?").run(taskId);
  const deliver = (taskId, bytes) => post(`/api/network/deliver?wallet=${miner.address}&taskId=${taskId}`, new Uint8Array(bytes), true);
  const complete = (taskId, extra) => post("/api/network/complete", { wallet: miner.address, taskId, ...extra });

  const status = await (await fetchApi(url("/api/network/status"))).json();
  assert.deepEqual([status.auditorsSkipped, status.requiredAuditors, status.auditorsConfigured], [true, 0, true]);

  const readiness = async () => (await fetchApi(url("/api/network/readiness"))).json();
  const before = await readiness();
  assert.equal(before.ready, false);
  assert.match(before.blockers.join(" "), /authorise the server signer/);

  const taskId = await issue();
  const refused = await deliver(taskId, 1024);
  assert.equal(refused.status, 503, "unauthorised signer is reported before data is spent");
  assert.match(refused.data.error, /setVerifier/);
  await (await token.setVerifier(verifier.address, true)).wait();
  assert.equal((await complete(taskId)).status, 409, "nothing delivered");
  assert.equal((await deliver(taskId, 1048577)).status, 413);
  assert.equal((await deliver(taskId, 1048576)).status, 200);
  assert.equal((await deliver(taskId, 1048576)).data.receivedBytes, 2097152);
  assert.equal((await complete(taskId)).status, 425, "minimum session still applies");
  age(taskId);
  env.SIGMA_DIRECT_DAILY_MAX_BYTES = "1000";
  assert.equal((await complete(taskId)).status, 429, "daily cap");
  delete env.SIGMA_DIRECT_DAILY_MAX_BYTES;
  const done = await complete(taskId, { verifiedBytes: 1073741824 });
  assert.equal(done.status, 201);
  assert.equal(done.data.verifiedBytes, 2097152, "client-reported bytes are ignored");
  assert.ok(done.data.payoutError && !done.data.txHash, "unfunded sponsor delays, not loses, the reward");
  await (await owner.sendTransaction({ to: verifier.address, value: unit("10") })).wait();
  const after = await readiness();
  assert.deepEqual([after.ready, after.signerAuthorised, after.siloLinked], [true, true, true], after.blockers.join(" "));
  delete env.SIGMA_SKIP_AUDITORS;
  assert.equal((await readiness()).auditorsSkipped, true, "server-measured mining is the default");
  env.SIGMA_SKIP_AUDITORS = "true";
  const minerKaia = await provider.getBalance(miner.address);
  assert.equal((await complete(taskId)).status, 409, "single use");
  const view = await (await fetchApi(url(`/api/network/tasks/status?wallet=${miner.address}&taskId=${taskId}`))).json();
  assert.equal(view.proof, undefined, "nothing for the miner to submit");
  assert.ok(view.txHash && !view.payoutError, "server sent the payout");
  assert.equal(await token.balanceOf(miner.address), unit("1") / 512n);
  assert.equal(await provider.getBalance(miner.address), minerKaia, "miner paid no gas");
  console.log("PASS auditor-free delivery: server-counted bytes, sponsored payout, no miner gas");

  // the browser client drives the same flow from start to proof
  const vm = require("node:vm"), sandbox = { window: {}, crypto, Set, Date, JSON, Math, Uint8Array, setTimeout };
  vm.runInNewContext(require("node:fs").readFileSync(require("node:path").join(__dirname, "../web/delivery.js"), "utf8"), sandbox);
  const second = await issue();
  assert.equal(await sandbox.window.SIGMA_DELIVERY.run({ url, wallet: miner.address, taskId: second, running: () => true, progress: () => {},
    totalBytes: 3 * 1048576, seconds: 0, fetchFn: fetchApi, wait: async () => age(second) }), true);
  console.log("PASS browser delivery client completes a task");

  env.SIGMA_SKIP_AUDITORS = "false";
  assert.equal((await deliver(second, 10)).status, 403, "auditor mode keeps direct delivery off");
  process.exit(0);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
