importScripts("ethers.js");
onmessage = ({ data: { challenge, address, target, start, step } }) => {
  const buf = new Uint8Array(84), limit = BigInt(target);
  buf.set(ethers.getBytes(ethers.solidityPacked(["bytes32", "address"], [challenge, address])));
  let nonce = BigInt(start), n = 0;
  for (;;) {
    buf.set(ethers.getBytes(ethers.toBeHex(nonce, 32)), 52);
    if (BigInt(ethers.keccak256(buf)) <= limit) return postMessage({ nonce: nonce.toString() });
    nonce += BigInt(step);
    if (++n % 2000 === 0) postMessage({ hashes: 2000 });
  }
};
