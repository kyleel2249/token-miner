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

  const r = await deploy(c.MineToken, ["R", "R", e("10000"), e("1"), 1000n, 600n, 4]);
  const start = await r.difficultyTarget();
  for (let i = 0; i < 16; i++) {
    await (await r.mine(await solve({ challenge: await r.challenge(), target: await r.difficultyTarget(), address: a.address, threads: 1 }))).wait();
  }
  assert((await r.difficultyTarget()) < start); ok("difficulty rises when solves are fast");

  const pool = await deploy(c.StakePool, [await t.getAddress(), await t.getAddress()]);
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
  process.exit(0);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
