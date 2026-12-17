const assert=require("node:assert/strict");
const {ethers}=require("ethers");
const {signReceipt,TYPES}=require("../scripts/auditor");

(async()=>{
 const a1=ethers.Wallet.createRandom(),a2=ethers.Wallet.createRandom();
 const tokenAddress="0x59673B71aed164E9A52C15a8b11C22222FaDAD5e";
 const receipt={chainId:8217,tokenAddress,wallet:"0x0000000000000000000000000000000000000001",
  taskId:ethers.id("auditor-cli-test"),verifiedBytes:1073741824,durationSeconds:60,qualityBps:9000,
  observedAt:1900000000,evidenceRef:"https://evidence.example/task/1",
  proof:{taskId:ethers.id("auditor-cli-test"),miner:"0x0000000000000000000000000000000000000001",
   verifiedBytes:1073741824,durationSeconds:60,qualityBps:9000,issuedAt:1899999900,expiresAt:1900000500,nonce:"0"}};
 const domain={name:"SIGMA",version:"1",chainId:8217,verifyingContract:tokenAddress};
 for(const auditor of [a1,a2]){
  const signed=await signReceipt(receipt,auditor.privateKey);
  assert.equal(ethers.getAddress(ethers.verifyTypedData(domain,TYPES,receipt.proof,signed.signature)),auditor.address);
  assert.equal(signed.scheme,"EIP712-NetworkProof");
 }
 const altered={...receipt.proof,verifiedBytes:1};
 const signature=await signReceipt(receipt,a1.privateKey);
 assert.notEqual(ethers.getAddress(ethers.verifyTypedData(domain,TYPES,altered,signature.signature)),a1.address);
 console.log("PASS auditor CLI signs exact SIGMA EIP-712 proof and rejects altered proof digest");
})().catch(error=>{console.error(error);process.exit(1);});
