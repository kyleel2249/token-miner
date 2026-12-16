// Tools for the two independent network auditors.
//   sign:   AUDITOR_PRIVATE_KEY=… node scripts/auditor.js sign receipt.json > auditor-a.json
//   submit: SIGMA_API_URL=…       node scripts/auditor.js submit receipt.json auditor-a.json auditor-b.json
// receipt.json: { chainId, tokenAddress, taskId, wallet, verifiedBytes, durationSeconds, qualityBps, evidenceRef, observedAt }
// Each auditor must measure the delivery themselves before signing. Keys belong to separate operators.
const fs = require("fs");
const { ethers } = require("ethers");
const { api } = require("./miner");

async function receiptMessage(receipt) {
  const { networkReceiptMessage } = await import("../functions/api/[[path]].js");
  return networkReceiptMessage({ ...receipt, wallet: ethers.getAddress(receipt.wallet), tokenAddress: ethers.getAddress(receipt.tokenAddress) });
}
async function signReceipt(receipt, privateKey) {
  const auditor = new ethers.Wallet(privateKey);
  return { auditor: auditor.address, signature: await auditor.signMessage(await receiptMessage(receipt)) };
}

if (require.main === module) (async () => {
  const [command, receiptFile, ...signatureFiles] = process.argv.slice(2);
  const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
  if (command === "sign" && receiptFile && process.env.AUDITOR_PRIVATE_KEY) {
    console.log(JSON.stringify(await signReceipt(read(receiptFile), process.env.AUDITOR_PRIVATE_KEY)));
  } else if (command === "submit" && signatureFiles.length >= 2 && process.env.SIGMA_API_URL) {
    console.log(await api(process.env.SIGMA_API_URL, "/api/network/attest", { ...read(receiptFile), auditorReceipts: signatureFiles.map(read) }));
  } else throw new Error("Usage: auditor.js sign <receipt.json> (needs AUDITOR_PRIVATE_KEY) | submit <receipt.json> <sig.json> <sig.json> (needs SIGMA_API_URL)");
})().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { signReceipt, receiptMessage };
