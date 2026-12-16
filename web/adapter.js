// One interface over the mineable contract kinds. Both hash keccak256(challenge, miner, nonce).
(function (root) {
  const ABI = [
    "function challenge() view returns (bytes32)", "function difficultyTarget() view returns (uint256)",
    "function currentReward() view returns (uint256)", "function mine(uint256)",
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
      try { await Promise.all([k.challenge(), k.target(), k.reward()]); return { ...k, contract: c, address }; }
      catch (e) { if (e.code !== "BAD_DATA" && e.code !== "CALL_EXCEPTION") throw e; }
    }
    return null; // ordinary ERC-20: it has no mining functions
  }
  const api = { detect };
  if (typeof module !== "undefined") module.exports = api; else root.ADAPTER = api;
})(this);
