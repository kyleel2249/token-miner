// Adapter for SIGMA's network-data proof contract. No CPU challenge or nonce solver is used.
(function (root) {
  const ABI = [
    "function name() view returns (string)",
    "function symbol() view returns (string)",
    "function maxSupply() view returns (uint256)",
    "function totalVerifiedBytes() view returns (uint256)",
    "function proofCount() view returns (uint256)",
    "function currentReward() view returns (uint256)",
    "function rewardForBytes(uint256) view returns (uint256)",
    "function verifiers(address) view returns (bool)",
    "function submitNetworkProof((bytes32 taskId,address miner,uint256 verifiedBytes,uint32 durationSeconds,uint16 qualityBps,uint64 issuedAt,uint64 expiresAt,uint256 nonce),address,bytes)",
    "function eip712Domain() view returns (bytes1,string,string,uint256,address,bytes32,uint256[])"
  ];
  async function detect(ethers, address, signer) {
    const contract = new ethers.Contract(address, ABI, signer);
    try {
      const [name, symbol, supply, bytes, count] = await Promise.all([
        contract.name(), contract.symbol(), contract.maxSupply(), contract.totalVerifiedBytes(), contract.proofCount()
      ]);
      if (name !== "SIGMA" || symbol !== "SIGMA") return null;
      return { kind: "network-data", contract, address, supply, bytes, count, cpuMining: false };
    } catch (error) {
      if (error.code === "BAD_DATA" || error.code === "CALL_EXCEPTION") return null;
      throw error;
    }
  }
  const NETWORK_PROOF_TYPES = { NetworkProof: [
    { name: "taskId", type: "bytes32" }, { name: "miner", type: "address" },
    { name: "verifiedBytes", type: "uint256" }, { name: "durationSeconds", type: "uint32" },
    { name: "qualityBps", type: "uint16" }, { name: "issuedAt", type: "uint64" },
    { name: "expiresAt", type: "uint64" }, { name: "nonce", type: "uint256" }
  ] };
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
    "function name() view returns (string)", "function eip712Domain() view returns (bytes1,string,string,uint256,address,bytes32,uint256[])"];
  const FORWARD_GAS = 400000;
  async function relayerCall(base, path, body) {
    const r = await fetch(base.replace(/\/$/, "") + path, body
      ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Relayer returned ${r.status}`);
    return j;
  }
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
        const d = await token.eip712Domain();
        const domain = { name: d[1], version: d[2], chainId: d[3], verifyingContract: d[4] };
        const nonce = await token.nonces(me);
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
  // Lets a relayer pay the gas for a signed network proof; the reward still mints to proof.miner.
  async function relayProof({ relayerUrl, token, proof, verifier, signature }) {
    return relayerCall(relayerUrl, "/relay", { token, proof, verifier, signature });
  }
  const api = { relayProof, detect, NETWORK_PROOF_TYPES, GASLESS_TYPES, gaslessDomain, FORWARD_TYPES, PERMIT_TYPES, poolGasless, FORWARD_GAS };
  if (typeof module !== "undefined") module.exports = api; else root.ADAPTER = api;
})(this);
