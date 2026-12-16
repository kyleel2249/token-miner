// mUSD payout Worker against a mock 6-decimal token on a local chain with Linea's chain ID.
const assert = require("node:assert/strict");
const { network } = require("hardhat");
const { ethers, compile } = require("../scripts/common");
const { createD1 } = require("./helpers/d1");

(async () => {
  const provider = new ethers.BrowserProvider(network.provider, "any", { cacheTimeout: -1 });
  assert.equal((await provider.getNetwork()).chainId, 59144n, "run with HARDHAT_CHAIN_ID=59144");
  const owner = await provider.getSigner(0), art = compile(["test/MockMUSD.sol"]).MockMUSD;
  const musd = await new ethers.ContractFactory(art.abi, art.bytecode, owner).deploy();
  await musd.waitForDeployment();
  const tokenContract = await musd.getAddress(), treasury = ethers.Wallet.createRandom(), user = ethers.Wallet.createRandom();
  await (await owner.sendTransaction({ to: treasury.address, value: ethers.parseEther("10") })).wait();
  await (await musd.transfer(treasury.address, 100_000_000n)).wait();

  const db = createD1(), now = Math.floor(Date.now() / 1000);
  const env = { SIGMA_DB: db, MUSD_PAYOUT_PRIVATE_KEY: treasury.privateKey, LINEA_RPC_URL: "unused", MUSD_TOKEN_ADDRESS: tokenContract.toLowerCase() };
  db.raw.prepare("INSERT INTO musd_payout_wallets VALUES (?,59144,?, 'test',1)").run(user.address, now);
  db.raw.prepare("INSERT INTO usdt_reward_ledger (id,wallet,entry_type,amount_microusd,status,source_ref,created_at,updated_at) VALUES ('r1',?,'bandwidth_reward','5000000','funded','s1',?,?)").run(user.address, now, now);
  const { enqueueMusdPayout } = await import("../functions/lib/musd-payout.js");
  const worker = await import("../workers/musd-payout-worker.js");
  const fees = { conversionFeeMicrousd: "1000", networkFeeMicrousd: "1000", gasReserveMicrousd: "498000" };
  const quote = { rewardLedgerId: "r1", wallet: user.address, usdtAmountMicrousd: "5000000", musdAmountMicrousd: "5000000", feeMicrousd: "500000",
    ...fees, ethUsdPriceE8: "300000000000", feeQuoteExpiresAt: now + 240, netAmountMicrousd: "4500000",
    feeBreakdown: { currency: "mUSD", ...fees }, quoteRef: "quote-12345678", tokenContract };
  await enqueueMusdPayout(env, quote);
  await assert.rejects(enqueueMusdPayout(env, quote), /UNIQUE/, "a reward can only be queued once");

  await worker.processQueue(env, { provider });
  const row = db.raw.prepare("SELECT * FROM musd_payout_queue").get();
  assert.equal(row.status, "paid", row.failure_reason || "");
  assert.equal(await musd.balanceOf(user.address), 4_500_000n);
  assert.equal(db.raw.prepare("SELECT status FROM usdt_reward_ledger").get().status, "paid");
  console.log("PASS mUSD payout sends the net amount once and marks the ledger paid");

  // a payout whose receipt was missed is settled later from the chain, without sending again
  db.raw.prepare("UPDATE musd_payout_queue SET status='submitted', paid_at=NULL").run();
  db.raw.prepare("UPDATE usdt_reward_ledger SET status='funded'").run();
  await worker.processQueue(env, { provider });
  assert.equal(db.raw.prepare("SELECT status FROM musd_payout_queue").get().status, "paid");
  assert.equal(await musd.balanceOf(user.address), 4_500_000n);
  console.log("PASS submitted payouts are reconciled without a second transfer");
  process.exit(0);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
