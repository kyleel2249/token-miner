const assert = require("assert"), chain = require("hardhat").network.provider;
const { compile, ethers } = require("../scripts/common");
const { solve } = require("../scripts/miner");
(async () => {
  const p = new ethers.BrowserProvider(chain, undefined, { cacheTimeout: -1 });
  const a = await p.getSigner(0), b = await p.getSigner(1), c = compile(["test/Mock918.sol"]);
  const deploy = async (art, args) => { const x = await new ethers.ContractFactory(art.abi, art.bytecode, a).deploy(...args); await x.waitForDeployment(); return x; };
  const e = ethers.parseEther;
  const t = await deploy(c.MineToken, ["T", "T", e("150"), e("50"), 2n, 60n, 8]);
  const mineOnce = async () => {
    const work = { challenge: await t.challenge(), target: await t.difficultyTarget(), address: a.address, threads: 2 };
    const nonce = await solve(work);
    await (await t.mine(nonce)).wait(); return nonce;
  };
  const ok = m => console.log("PASS", m);

  const used = await mineOnce();
  assert.equal(await t.balanceOf(a.address), e("50")); ok("valid work mints reward");
  await assert.rejects(t.mine.staticCall(used)); ok("replayed nonce rejected");
  await mineOnce(); await mineOnce();
  assert.equal(await t.balanceOf(a.address), e("125")); ok("reward halves");
  await mineOnce();
  assert.equal(await t.totalSupply(), e("150")); ok("supply cap holds");
  await assert.rejects(t.mine.staticCall(0)); ok("mining stops at cap");

  // ---- gasless mining ----
  const { GASLESS_TYPES, gaslessDomain } = require("../web/adapter");
  const { createRelayer, startServer } = require("../scripts/relayer");
  const { mineGasless } = require("../scripts/gaslessminer");
  const g = await deploy(c.MineToken, ["G", "G", e("100000"), e("100"), 1000n, 60n, 8]);
  const gAddr = await g.getAddress(), chainId = Number((await p.getNetwork()).chainId);
  const work = async who => solve({ challenge: await g.challenge(), target: await g.difficultyTarget(), address: who, threads: 2 });
  const sign = async (w, nonce, feeBps, deadline, challenge) => w.signTypedData(gaslessDomain("G", chainId, gAddr), GASLESS_TYPES,
    { miner: w.address, nonce, challenge: challenge || await g.challenge(), feeBps, deadline });
  const latest = async () => (await p.getBlock("latest")).timestamp;
  const miner = ethers.Wallet.createRandom(); // never funded: cannot pay gas

  let nonce = await work(miner.address);
  await (await g.connect(b).mineFor(miner.address, nonce)).wait();
  assert.equal(await g.balanceOf(miner.address), e("100"));
  assert.equal(await g.balanceOf(b.address), 0n); ok("mineFor: relayer pays gas, reward goes entirely to the miner");

  nonce = await work(miner.address);
  await assert.rejects(g.connect(b).mineFor.staticCall(b.address, nonce)); ok("work cannot be redirected to the relayer");
  const dl = (await latest()) + 600;
  let sig = await sign(miner, nonce, 1000, dl);
  const ch = await g.challenge();
  await (await g.connect(b).mineWithSig(miner.address, nonce, 1000, dl, sig)).wait();
  assert.equal(await g.balanceOf(miner.address), e("190"));
  assert.equal(await g.balanceOf(b.address), e("10")); ok("mineWithSig: relayer fee paid from the reward");
  await assert.rejects(g.connect(b).mineWithSig.staticCall(miner.address, nonce, 1000, dl, sig)); ok("signature cannot be replayed");

  nonce = await work(miner.address);
  sig = await sign(miner, nonce, 1000, dl);
  await assert.rejects(g.connect(b).mineWithSig.staticCall(miner.address, nonce, 4000, dl, sig)); ok("tampered fee invalidates signature");
  await assert.rejects(g.connect(b).mineWithSig.staticCall(miner.address, nonce, 1000, dl + 1, sig)); ok("tampered deadline invalidates signature");
  await assert.rejects(g.connect(b).mineWithSig.staticCall(a.address, nonce, 1000, dl, sig)); ok("signature from another wallet rejected");
  const sigHigh = await sign(miner, nonce, 5001, dl);
  await assert.rejects(g.connect(b).mineWithSig.staticCall(miner.address, nonce, 5001, dl, sigHigh), /fee too high/); ok("fee above 50% cap rejected");
  const past = (await latest()) - 1;
  await assert.rejects(g.connect(b).mineWithSig.staticCall(miner.address, nonce, 1000, past, await sign(miner, nonce, 1000, past)), /expired/); ok("expired signature rejected");
  await (await g.connect(a).mine(await work(a.address))).wait(); ok("original mine() still works");

  // relayer service over real HTTP, then a zero-ETH miner client end to end
  const relayer = createRelayer({ wallet: new ethers.NonceManager(b), tokens: [gAddr], minFeeBps: 500, maxPerMinerPerHour: 3 });
  const server = await startServer(relayer, { port: 0 });
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (body, raw) => fetch(url + "/relay", { method: "POST", headers: { "content-type": "application/json" }, body: raw ?? JSON.stringify(body) });
  const info = await (await fetch(`${url}/info?token=${gAddr}`)).json();
  assert.equal(info.chainId, chainId); assert.equal(info.minFeeBps, 500); ok("relayer reports challenge and policy");
  assert.equal((await fetch(`${url}/info?token=${plain0()}`)).status, 403); ok("relayer refuses unlisted tokens");
  function plain0() { return ethers.getAddress("0x" + "34".repeat(20)); }
  assert.equal((await post(null, "{nope")).status, 400); ok("relayer rejects malformed JSON");
  const w2 = ethers.Wallet.createRandom(), n2 = await work(w2.address), d2 = Math.floor(Date.now() / 1000) + 600;
  const body2 = fee => ({ token: gAddr, miner: w2.address, nonce: n2.toString(), feeBps: fee, deadline: d2 });
  const low = await sign(w2, n2, 100, d2);
  assert.equal((await post({ ...body2(100), signature: low })).status, 402); ok("relayer enforces its minimum fee");
  assert.equal((await post({ ...body2(1000), signature: low })).status, 422); ok("relayer rejects bad signatures without spending gas");
  const before = await p.getBalance(b.address);
  const good = await post({ ...body2(1000), signature: await sign(w2, n2, 1000, d2) });
  assert.equal(good.status, 200); assert((await good.json()).txHash);
  assert.equal(await g.balanceOf(w2.address), e("90")); ok("relayer submits valid signed work");
  assert((await p.getBalance(b.address)) < before); ok("relayer, not the miner, paid the gas");
  assert.equal(await p.getBalance(w2.address), 0n);

  const w3 = ethers.Wallet.createRandom();
  const claimed = await mineGasless({ wallet: w3, relayerUrl: url, token: gAddr, feeBps: 1000, threads: 2, rounds: 2, log: () => {} });
  assert.equal(claimed, 2); assert.equal(await g.balanceOf(w3.address), e("180"));
  assert.equal(await p.getBalance(w3.address), 0n); ok("zero-ETH miner client claims rewards end to end");
  await assert.rejects(mineGasless({ wallet: w3, relayerUrl: url, token: gAddr, feeBps: 3000, maxFeeBps: 2500, threads: 1, rounds: 1, log: () => {} }), /cap/); ok("miner client enforces its own fee cap");
  const w4 = ethers.Wallet.createRandom(); let limited = 0;
  for (let i = 0; i < 4; i++) {
    const n = await work(w4.address), d = Math.floor(Date.now() / 1000) + 600;
    const r = await post({ token: gAddr, miner: w4.address, nonce: n.toString(), feeBps: 1000, deadline: d, signature: await sign(w4, n, 1000, d) });
    if (r.status === 429) limited++;
  }
  assert.equal(limited, 1); ok("per-miner rate limit protects relayer gas");
  const { detect } = require("../web/adapter");
  assert.equal((await detect(ethers, gAddr, a)).gasless, true); ok("adapter detects gasless-capable tokens");
  // ---- gasless staking: forwarder + permit, owner differs from deployer ----
  const { poolGasless, FORWARD_TYPES } = require("../web/adapter");
  const fwd = await deploy(c.MinerForwarder, []), fwdAddr = await fwd.getAddress();
  const poolOwner = ethers.Wallet.createRandom().connect(p), staker = ethers.Wallet.createRandom().connect(p);
  const gp = await deploy(c.StakePool, [gAddr, gAddr, poolOwner.address, fwdAddr]), gpAddr = await gp.getAddress();
  assert.equal(await gp.owner(), poolOwner.address); ok("pool owner can differ from the deployer who paid gas");
  await (await g.connect(a).transfer(poolOwner.address, e("20"))).wait();
  await (await g.connect(a).transfer(staker.address, e("30"))).wait();
  const relayer2 = createRelayer({ wallet: new ethers.NonceManager(b), pools: [gpAddr], maxPerMinerPerHour: 50 });
  const server2 = await startServer(relayer2, { port: 0 });
  const url2 = `http://127.0.0.1:${server2.address().port}`;
  const act = (signer, action, amount = 0n, seconds = 0) => poolGasless({ ethers, signer, relayerUrl: url2, pool: gp, action, amount, seconds });

  await act(poolOwner, "fund", e("20"), 1000);
  assert((await gp.rate()) > 0n); assert.equal(await p.getBalance(poolOwner.address), 0n); ok("owner funds rewards with no gas (permit + forward in one signature)");
  await act(staker, "stake", e("30"));
  assert.equal(await gp.staked(staker.address), e("30")); assert.equal(await p.getBalance(staker.address), 0n);
  assert.equal(await g.balanceOf(staker.address), 0n); ok("staker stakes with no gas and no prior approval");
  await new Promise(r => setTimeout(r, 2500)); await chain.request({ method: "evm_mine", params: [] });
  const owed = await gp.earned(staker.address); assert(owed > 0n);
  await act(staker, "claim");
  assert((await g.balanceOf(staker.address)) >= owed); ok("claim rewards with no gas");
  const body = async (w, to, data, value = "0") => {
    const info = await (await fetch(`${url2}/forward-info?pool=${gpAddr}&from=${w.address}`)).json();
    const req = { from: w.address, to, value: 0, gas: 400000, nonce: info.nonce, deadline: Math.floor(Date.now() / 1000) + 600, data };
    const { nonce: _n, ...rest } = req;
    return { request: { ...rest, value, signature: await w.signTypedData(info.domain, FORWARD_TYPES, req) } };
  };
  const post2 = b2 => fetch(url2 + "/forward", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b2) });
  const wd = gp.interface.encodeFunctionData("withdraw", [e("1")]);
  const okBody = await body(staker, gpAddr, wd);
  assert.equal((await post2(okBody)).status, 200);
  assert.equal(await gp.staked(staker.address), e("29")); ok("withdraw with no gas");
  assert.equal((await post2(okBody)).status, 422); ok("a forwarded request cannot be replayed");
  const stranger = ethers.Wallet.createRandom();
  const forged = await body(staker, gpAddr, gp.interface.encodeFunctionData("withdraw", [e("1")]));
  forged.request.from = stranger.address;
  assert.equal((await post2(forged)).status, 422); ok("request signed by someone else is rejected");
  const own = await body(poolOwner, gpAddr, gp.interface.encodeFunctionData("transferOwnership", [stranger.address]));
  assert.equal((await post2(own)).status, 403); ok("relayer refuses to sponsor ownership changes");
  assert.equal((await post2(await body(staker, gpAddr, wd, "1"))).status, 400); ok("relayer refuses value transfers");
  assert.equal((await post2(await body(staker, gAddr, wd))).status, 403); ok("relayer refuses unlisted targets");
  const viaB = await (async () => { // allowance already in place: plain stake call is forwarded, no permit needed
    await (await g.connect(a).approve(gpAddr, e("5"))).wait();
    return poolGasless({ ethers, signer: a, relayerUrl: url2, pool: gp, action: "stake", amount: e("5") });
  })();
  assert.equal(await gp.staked(a.address), e("5")); ok("existing allowance path forwards a plain stake");
  await viaB; server2.close();
  server.close();

  const r = await deploy(c.MineToken, ["R", "R", e("10000"), e("1"), 1000n, 600n, 4]);
  const start = await r.difficultyTarget();
  for (let i = 0; i < 16; i++) {
    await (await r.mine(await solve({ challenge: await r.challenge(), target: await r.difficultyTarget(), address: a.address, threads: 1 }))).wait();
  }
  assert((await r.difficultyTarget()) < start); ok("difficulty rises when solves are fast");

  const pool = await deploy(c.StakePool, [await t.getAddress(), await t.getAddress(), a.address, ethers.ZeroAddress]);
  const addr = await pool.getAddress();
  await (await t.transfer(b.address, e("50"))).wait();
  await (await t.approve(addr, e("100"))).wait();
  await (await t.connect(b).approve(addr, e("50"))).wait();
  await (await pool.stake(e("50"))).wait();
  await (await pool.connect(b).stake(e("50"))).wait();
  await assert.rejects(pool.connect(b).fund.staticCall(1, 10)); ok("only owner can fund");
  await (await pool.fund(e("50"), 1000)).wait();
  await chain.request({ method: "evm_increaseTime", params: [2000] });
  await chain.request({ method: "evm_mine", params: [] });
  const ea = await pool.earned(a.address), eb = await pool.earned(b.address);
  assert(ea + eb <= e("50") && ea + eb > e("49.99") && ea === eb); ok("rewards split by stake, never above funding");
  await assert.rejects(pool.withdraw.staticCall(e("51"))); ok("cannot withdraw more than staked");
  for (const s of [a, b]) {
    await (await pool.connect(s).claim()).wait();
    await (await pool.connect(s).withdraw(e("50"))).wait();
  }
  assert.equal(await pool.totalStaked(), 0n); ok("claims and principal returned");

  const { mineAll } = require("../scripts/multiminer");
  const { send } = require("../scripts/common");
  const m1 = await deploy(c.MineToken, ["A", "A", e("1000"), e("1"), 100n, 60n, 8]);
  const m2 = await deploy(c.MineToken, ["B", "B", e("1000"), e("2"), 100n, 60n, 8]);
  const m3 = await deploy(c.Mock918, []);
  const plain = ethers.getAddress("0x" + "12".repeat(20));
  const list = [await m1.getAddress(), await m2.getAddress(), await m3.getAddress(), plain];
  const solved = await mineAll({ wallet: new ethers.NonceManager(b), addresses: [...list, list[0]], threads: 4, rounds: 2, send, log: () => {} });
  assert.deepEqual(list.map(x => solved[x]), [2, 2, 2, 0]); ok("mines several tokens at once, skips non-mineable");
  assert.equal(await m1.balanceOf(b.address), e("2"));
  assert.equal(await m2.balanceOf(b.address), e("4"));
  assert.equal(await m3.balanceOf(b.address), 100n); ok("rewards arrive from both contract kinds");
  // ---- chain presets and native-coin miner supervisor ----
  const { CHAINS, verifyChain } = require("../scripts/chains");
  const { buildCommand, supervise } = require("../scripts/coinminer");
  assert.equal(CHAINS.etc.id, 61); assert.equal(CHAINS.ethw.id, 10001); assert.equal(CHAINS.etc.algo, "etchash"); assert.equal(CHAINS.ethw.algo, "ethash");
  const fake = id => ({ getNetwork: async () => ({ chainId: BigInt(id) }) });
  await assert.rejects(verifyChain(fake(31337), { CHAIN: "etc" }), /chain 31337.*expects 61/); ok("wrong-network guard stops a deploy aimed at the wrong chain");
  assert.equal((await verifyChain(fake(61), { CHAIN: "etc" })).symbol, "ETC");
  assert.equal((await verifyChain(fake(10001), { CHAIN: "ETHW" })).symbol, "ETHW");
  assert.equal((await verifyChain(fake(31337), { EXPECT_CHAIN_ID: "31337" })).id, 31337);
  assert.equal(await verifyChain(fake(5), {}), null);
  await assert.rejects(verifyChain(fake(61), { CHAIN: "nope" }), /Unknown CHAIN/); ok("ETC and ETHW presets verify; unknown names rejected");

  const waddr = "0x" + "ab".repeat(20), base = { path: "/opt/miner", pool: "pool.example.org:1010", wallet: waddr, worker: "rig 1!" };
  const lol = buildCommand({ ...base, coin: "etc", miner: "lolminer" });
  assert.deepEqual(lol.args.slice(0, 2), ["--algo", "ETCHASH"]); assert(lol.args.includes(`${ethers.getAddress(waddr)}.rig1`));
  const trex = buildCommand({ ...base, coin: "ethw", miner: "trex", tls: true });
  assert.deepEqual(trex.args.slice(0, 4), ["-a", "ethash", "-o", "stratum+ssl://pool.example.org:1010"]); ok("builds correct lolMiner and T-Rex commands for ETC and ETHW");
  assert.throws(() => buildCommand({ ...base, coin: "etc", miner: "trex", wallet: "0x" + "11".repeat(32) }), /PRIVATE KEY/); ok("a private key pasted as WALLET is refused");
  assert.throws(() => buildCommand({ ...base, coin: "mordor", miner: "trex" }), /COIN must be/);
  assert.throws(() => buildCommand({ ...base, coin: "etc", miner: "trex", pool: "pool.example.org" }), /host:port/);
  assert.throws(() => buildCommand({ ...base, coin: "etc", miner: "cpuminer" }), /MINER must be/);
  assert.throws(() => buildCommand({ ...base, coin: "etc", miner: "trex", wallet: "nope" }), /valid public address/); ok("bad coin, pool, miner and wallet inputs are rejected");
  const inj = buildCommand({ ...base, coin: "etc", miner: "trex", extra: "--devices 0; rm -rf /" });
  assert(inj.args.includes("0;") && inj.args.includes("rm") && inj.args.includes("-rf")); ok("extra arguments stay plain arguments (no shell is ever used)");

  const node = process.execPath, fakeMiner = require("path").join(__dirname, "fakeminer.js");
  const crash = await supervise({ command: node, args: [fakeMiner], maxRestarts: 2, backoffMs: 5, log: () => {} }).done;
  assert.equal(crash.restarts, 2); ok("supervisor restarts a crashing miner, then gives up");
  const live = supervise({ command: node, args: [fakeMiner, "--hang"], backoffMs: 5, log: () => {} });
  await new Promise(r => setTimeout(r, 300)); live.stop();
  assert.equal((await live.done).stopped, true); ok("supervisor stops the miner cleanly on request");
  const missing = await supervise({ command: "/no/such/miner", args: [], log: () => {} }).done;
  assert(missing.error); ok("missing miner binary reported, not retried forever");
  // ---- bundled RPC selection and pool defaults/failover ----
  const { resolveRpc, ensureRpc } = require("../scripts/chains");
  const rp = CHAINS.etc.rpcs, answer = id => ({ ok: true, json: async () => ({ result: "0x" + id.toString(16) }) });
  const mock = map => async url => { const v = map[url]; if (!v) throw new Error("unreachable"); return v; };
  assert.equal(await resolveRpc("etc", { fetchFn: mock({ [rp[1]]: answer(1), [rp[2]]: answer(61) }) }), rp[2]);
  ok("RPC selection skips dead and wrong-chain endpoints and picks the first correct one");
  await assert.rejects(resolveRpc("ethw", { fetchFn: mock({ [CHAINS.ethw.rpcs[0]]: answer(61) }) }), /chain ID 10001/);
  await assert.rejects(resolveRpc("etc", { fetchFn: mock({}) }), /Set RPC_URL/); ok("clear error when no bundled RPC is usable");
  const env1 = { CHAIN: "etc" };
  await ensureRpc(env1, { fetchFn: mock({ [rp[0]]: answer(61) }), log: () => {} });
  assert.equal(env1.RPC_URL, rp[0]);
  const env2 = { CHAIN: "etc", RPC_URL: "http://mine" };
  await ensureRpc(env2, { fetchFn: mock({}) }); assert.equal(env2.RPC_URL, "http://mine"); ok("your own RPC_URL always wins over the bundled list");
  assert(!CHAINS.etc.testnet && !CHAINS.ethw.testnet && CHAINS.mordor.testnet); ok("ETC and ETHW are mainnets; the testnet is opt-in only");

  const defaults = buildCommand({ path: "/m", wallet: waddr, coin: "etc", miner: "trex" });
  assert.equal(defaults.variants.length, CHAINS.etc.pools.length);
  assert(defaults.variants[0].args.includes("stratum+tcp://etc.2miners.com:1010"));
  assert(buildCommand({ path: "/m", wallet: waddr, coin: "ethw", miner: "lolminer" }).variants[0].args.includes("ethw.2miners.com:2020"));
  ok("bundled pools are used when POOL is empty");
  const seen = [], { EventEmitter } = require("events");
  const fakeSpawn = (cmd, a) => { seen.push(a); const c = new EventEmitter(); c.kill = () => {}; setImmediate(() => c.emit("exit", 1, null)); return c; };
  await supervise({ command: "x", args: [], variants: defaults.variants.slice(0, 2), spawnFn: fakeSpawn, maxRestarts: 3, backoffMs: 1, log: () => {} }).done;
  const poolOf = a => a.find(x => x.includes("2miners.com"));
  assert.deepEqual(seen.map(poolOf), ["stratum+tcp://etc.2miners.com:1010", "stratum+tcp://us-etc.2miners.com:1010",
    "stratum+tcp://etc.2miners.com:1010", "stratum+tcp://us-etc.2miners.com:1010"]); ok("miner fails over to the next pool after each crash");
  process.exit(0);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
