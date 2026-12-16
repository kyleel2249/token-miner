// One interface over the mineable contract kinds. Both hash keccak256(challenge, miner, nonce).
(function (root) {
  const ABI = [
    "function challenge() view returns (bytes32)", "function difficultyTarget() view returns (uint256)",
    "function currentReward() view returns (uint256)", "function name() view returns (string)", "function symbol() view returns (string)", "function mine(uint256)",
    "function mineFor(address,uint256)", "function mineWithSig(address,uint256,uint256,uint256,bytes)",
    "function eip712Domain() view returns (bytes1,string,string,uint256,address,bytes32,uint256[])",
    "function getChallengeNumber() view returns (bytes32)", "function getMiningTarget() view returns (uint256)",
    "function getMiningReward() view returns (uint256)", "function mint(uint256,bytes32) returns (bool)",
  ];
  async function detect(ethers, address, signer) {
    const c = new ethers.Contract(address, ABI, signer);
    const kinds = [
      { kind: "MineToken", challenge: () => c.challenge(), target: () => c.difficultyTarget(), reward: () => c.currentReward(),
        submit: nonce => ["mine", [nonce]] },
      { kind: "EIP-918", challenge: () => c.getChallengeNumber(), target: () => c.getMiningTarget(), reward: () => c.getMiningReward(),
        submit: (nonce, challenge, miner) => ["mint", [nonce, ethers.solidityPackedKeccak256(["bytes32", "address", "uint256"], [challenge, miner, nonce])]] },
    ];
    for (const k of kinds) {
      try {
        await Promise.all([k.challenge(), k.target(), k.reward()]);
        // Only tokens deployed from the current MineToken can be mined gaslessly
        let gasless = false;
        if (k.kind === "MineToken") {
          try { await c.eip712Domain(); gasless = true; }
          catch (e) { if (e.code !== "BAD_DATA" && e.code !== "CALL_EXCEPTION") throw e; }
        }
        return { ...k, gasless, contract: c, address };
      }
      catch (e) { if (e.code !== "BAD_DATA" && e.code !== "CALL_EXCEPTION") throw e; }
    }
    return null; // ordinary ERC-20: it has no mining functions
  }
  // EIP-712 message a miner signs so a relayer can submit (and be paid for) their solution
  const GASLESS_TYPES = { Mine: [
    { name: "miner", type: "address" }, { name: "nonce", type: "uint256" }, { name: "challenge", type: "bytes32" },
    { name: "feeBps", type: "uint256" }, { name: "deadline", type: "uint256" } ] };
  const gaslessDomain = (name, chainId, verifyingContract) => ({ name, version: "1", chainId: Number(chainId), verifyingContract });
  const FORWARD_TYPES = { ForwardRequest: [
    { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
    { name: "gas", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint48" },
    { name: "data", type: "bytes" } ] };
  const PERMIT_TYPES = { Permit: [
    { name: "owner", type: "address" }, { name: "spender", type: "address" }, { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" } ] };
  const TOKEN_ABI = ["function allowance(address,address) view returns (uint256)", "function nonces(address) view returns (uint256)",
    "function name() view returns (string)",
    "function eip712Domain() view returns (bytes1,string,string,uint256,address,bytes32,uint256[])"];
  const FORWARD_GAS = 400000;

  async function relayerCall(base, path, body) {
    const r = await fetch(base.replace(/\/$/, "") + path, body
      ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Relayer returned ${r.status}`);
    return j;
  }

  // Stake, withdraw, claim or fund without paying gas: the user signs, the relayer submits.
  // When the token supports EIP-2612 the approval is signed in the same step, so no gas is needed at all.
  async function poolGasless({ ethers, signer, relayerUrl, pool, action, amount = 0n, seconds = 0 }) {
    const me = await signer.getAddress(), poolAddr = await pool.getAddress(), provider = signer.provider;
    const iface = pool.interface, deadline = Math.floor(Date.now() / 1000) + 600;
    let data;
    if (action === "claim") data = iface.encodeFunctionData("claim");
    else if (action === "withdraw") data = iface.encodeFunctionData("withdraw", [amount]);
    else if (action === "stake" || action === "fund") {
      const token = new ethers.Contract(await pool[action === "fund" ? "rewardToken" : "stakeToken"](), TOKEN_ABI, provider);
      const tokenAddr = await token.getAddress();
      if ((await token.allowance(me, poolAddr)) >= amount) {
        data = iface.encodeFunctionData(action, action === "fund" ? [amount, seconds] : [amount]);
      } else {
        let domain;
        try { const d = await token.eip712Domain(); domain = { name: d[1], version: d[2], chainId: d[3], verifyingContract: d[4] }; }
        catch { domain = { name: await token.name(), version: "1", chainId: (await provider.getNetwork()).chainId, verifyingContract: tokenAddr }; }
        let nonce;
        try { nonce = await token.nonces(me); }
        catch { throw new Error("This token does not support gasless approval. Approve the pool once with a normal transaction, then retry."); }
        const sig = ethers.Signature.from(await signer.signTypedData(domain, PERMIT_TYPES,
          { owner: me, spender: poolAddr, value: amount, nonce, deadline }));
        data = iface.encodeFunctionData(action === "fund" ? "fundWithPermit" : "stakeWithPermit",
          action === "fund" ? [amount, seconds, deadline, sig.v, sig.r, sig.s] : [amount, deadline, sig.v, sig.r, sig.s]);
      }
    } else throw new Error("Unknown action " + action);
    const info = await relayerCall(relayerUrl, `/forward-info?pool=${poolAddr}&from=${me}`);
    const request = { from: me, to: poolAddr, value: 0, gas: FORWARD_GAS, nonce: info.nonce, deadline, data };
    const signature = await signer.signTypedData(info.domain, FORWARD_TYPES, request);
    const { nonce: _omit, ...body } = request;
    return relayerCall(relayerUrl, "/forward", { request: { ...body, value: "0", signature } });
  }

  const api = { detect, GASLESS_TYPES, gaslessDomain, FORWARD_TYPES, PERMIT_TYPES, poolGasless, FORWARD_GAS };
  if (typeof module !== "undefined") module.exports = api; else root.ADAPTER = api;
})(this);
