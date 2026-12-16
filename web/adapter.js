// One interface over the mineable contract kinds. Both hash keccak256(challenge, miner, nonce).
(function (root) {
  const ABI = [
    "function challenge() view returns (bytes32)", "function difficultyTarget() view returns (uint256)",
    "function currentReward() view returns (uint256)", "function mine(uint256)",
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
  const api = { detect, GASLESS_TYPES, gaslessDomain };
  if (typeof module !== "undefined") module.exports = api; else root.ADAPTER = api;
})(this);
