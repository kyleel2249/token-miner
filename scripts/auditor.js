// Independent SIGMA network auditors sign the exact EIP-712 NetworkProof digest.
// receipt.json must contain: { chainId, tokenAddress, wallet, taskId, verifiedBytes,
// durationSeconds, qualityBps, observedAt, evidenceRef, proof }.
// Prepare first with POST /api/network/prepare, then distribute the returned proof
// and identical measurement fields to both auditors for independent review.
//   AUDITOR_PRIVATE_KEY=… node scripts/auditor.js sign receipt.json
//   SIGMA_API_URL=… node scripts/auditor.js submit receipt.json auditor-a.json auditor-b.json
const fs = require("fs");
const { ethers } = require("ethers");
const { api } = require("./miner");

const TYPES={NetworkProof:[
  {name:"taskId",type:"bytes32"},{name:"miner",type:"address"},{name:"verifiedBytes",type:"uint256"},
  {name:"durationSeconds",type:"uint32"},{name:"qualityBps",type:"uint16"},{name:"issuedAt",type:"uint64"},
  {name:"expiresAt",type:"uint64"},{name:"nonce",type:"uint256"}
]};
function proofPayload(receipt){
  if(!receipt||!receipt.proof||!receipt.chainId||!receipt.tokenAddress)throw new Error("Receipt must include chainId, tokenAddress and the prepared proof.");
  const proof=receipt.proof;
  if(ethers.getAddress(proof.miner)!==ethers.getAddress(receipt.wallet)||
     String(proof.taskId)!==String(receipt.taskId)||
     Number(proof.verifiedBytes)!==Number(receipt.verifiedBytes)||
     Number(proof.durationSeconds)!==Number(receipt.durationSeconds)||
     Number(proof.qualityBps)!==Number(receipt.qualityBps))throw new Error("Prepared proof does not match the auditor receipt measurement.");
  const domain={name:"SIGMA",version:"1",chainId:Number(receipt.chainId),verifyingContract:ethers.getAddress(receipt.tokenAddress)};
  return {domain,proof};
}
// The legacy bandwidth-node harness has no on-chain task nonce or prepared proof.
// Keep its measurement receipt signature explicitly separate from the EIP-712
// NetworkProof used by the production mining API. Legacy signatures are never
// accepted by MiningGovernance and cannot authorize an on-chain SIGMA reward.
function receiptMessage(receipt){
  return [
    "SIGMA bandwidth receipt v1",
    receipt.chainId, ethers.getAddress(receipt.tokenAddress), ethers.getAddress(receipt.wallet),
    receipt.taskId, receipt.verifiedBytes, receipt.durationSeconds, receipt.qualityBps,
    receipt.observedAt, receipt.evidenceRef
  ].join("\\n");
}
async function signReceipt(receipt,privateKey){
  const auditor=new ethers.Wallet(privateKey);
  if(!receipt?.proof){
    return {auditor:auditor.address,signature:await auditor.signMessage(receiptMessage(receipt)),scheme:"legacy-bandwidth-receipt-v1"};
  }
  const {domain,proof}=proofPayload(receipt);
  return {auditor:auditor.address,signature:await auditor.signTypedData(domain,TYPES,proof),scheme:"EIP712-NetworkProof"};
}
if(require.main===module)(async()=>{
  const [command,receiptFile,...signatureFiles]=process.argv.slice(2);
  const read=file=>JSON.parse(fs.readFileSync(file,"utf8"));
  if(command==="sign"&&receiptFile&&process.env.AUDITOR_PRIVATE_KEY){
    console.log(JSON.stringify(await signReceipt(read(receiptFile),process.env.AUDITOR_PRIVATE_KEY),null,2));
  }else if(command==="submit"&&signatureFiles.length===2&&process.env.SIGMA_API_URL){
    const receipt=read(receiptFile),signatures=signatureFiles.map(read);
    console.log(JSON.stringify(await api(process.env.SIGMA_API_URL,"/api/network/attest",{...receipt,auditorReceipts:signatures}),null,2));
  }else throw new Error("Usage: auditor.js sign <receipt.json> (AUDITOR_PRIVATE_KEY) | submit <receipt.json> <auditor-a.json> <auditor-b.json> (SIGMA_API_URL)");
})().catch(error=>{console.error(error.message);process.exit(1);});
module.exports={signReceipt,proofPayload,receiptMessage,TYPES};
