const { compile, env, signer, send, ethers } = require("./common");
const erc20 = ["function approve(address,uint256) returns (bool)", "function decimals() view returns (uint8)", "function name() view returns (string)", "function symbol() view returns (string)"];
(async () => {
  const gasless = process.argv.includes("--gasless");
  const [cmd, amount, days] = process.argv.slice(2).filter(a => a !== "--gasless");
  if (!["stake", "withdraw", "claim", "fund", "status"].includes(cmd))
    return console.log("Usage: npm run stake -- status | stake <amt> | withdraw <amt> | claim | fund <amt> <days> [--gasless]");
  await require("./chains").ensureRpc();
  const w = signer(), me = await w.getAddress();
  await require("./chains").verifyChain(w.provider);
  const pool = new ethers.Contract(env("POOL_ADDRESS"), compile().StakePool.abi, w);
  const token = async fn => new ethers.Contract(await pool[fn](), erc20, w);
  const st = await token("stakeToken"), rw = await token("rewardToken");
  if ((await pool.stakeToken()).toLowerCase() !== (await pool.rewardToken()).toLowerCase() || await st.name() !== "Collective" || await st.symbol() !== "CLT" || await rw.name() !== "Collective" || await rw.symbol() !== "CLT") throw new Error("Only Collective (CLT)-to-Collective staking pools are supported.");
  const [sd, rd] = [await st.decimals(), await rw.decimals()];
  if (cmd === "status")
    return console.log({ staked: ethers.formatUnits(await pool.staked(me), sd), earned: ethers.formatUnits(await pool.earned(me), rd), totalStaked: ethers.formatUnits(await pool.totalStaked(), sd) });
  if (cmd !== "claim" && !(Number(amount) > 0)) throw new Error("Enter an amount above 0");
  if (cmd === "fund" && !(Number(days) > 0)) throw new Error("Enter the number of days");
  if (gasless) {
    // No gas needed: sign locally, the relayer at RELAYER_URL submits. Only the key is needed to sign.
    if (cmd === "claim" && (await pool.earned(me)) === 0n) return console.log("Nothing to claim yet. Wait for another block.");
    const out = await require("../web/adapter").poolGasless({ ethers, signer: w.signer ?? w, relayerUrl: env("RELAYER_URL"), pool, action: cmd,
      amount: cmd === "claim" ? 0n : ethers.parseUnits(amount, cmd === "fund" ? rd : sd), seconds: Math.round(Number(days || 0) * 86400) });
    return console.log("Confirmed gaslessly", out.txHash);
  }
  let tx;
  if (cmd === "claim" && (await pool.earned(me)) === 0n) return console.log("Nothing to claim yet. Wait for another block.");
  if (cmd === "claim") tx = await send(pool, "claim");
  else if (cmd === "withdraw") tx = await send(pool, "withdraw", ethers.parseUnits(amount, sd));
  else {
    const t = cmd === "fund" ? rw : st, units = ethers.parseUnits(amount, cmd === "fund" ? rd : sd);
    await (await t.approve(await pool.getAddress(), units)).wait();
    tx = cmd === "fund" ? await send(pool, "fund", units, Math.round(Number(days) * 86400)) : await send(pool, "stake", units);
  }
  console.log("Confirmed", (await tx.wait()).hash);
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
