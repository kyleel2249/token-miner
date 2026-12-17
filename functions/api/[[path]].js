import { verifyMessage, verifyTypedData, getAddress, isAddress, Wallet, AbiCoder, id as ethersId } from "ethers";
import { settleProof, receiptStatus, sponsorWallet } from "../lib/sponsor.js";
import relayerCore from "../lib/relayer.cjs";
const json = (data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const fail=(message,status=400)=>json({error:message},status);
// Capacitor serves the Android app from https://localhost, so it needs CORS. No cookies are used.
const APP_ORIGINS=["https://localhost","capacitor://localhost"];
class HttpError extends Error{constructor(message,status=400){super(message);this.status=status;}}
const MAX_BODY_BYTES=16384;
const now=()=>Math.floor(Date.now()/1000);
const id=()=>crypto.randomUUID();
function walletAddress(value){if(typeof value!=="string"||!isAddress(value))throw new HttpError("A valid EVM wallet address is required.");return getAddress(value);}
async function bodyOf(request){
 const text=await request.text();
 if(text.length>MAX_BODY_BYTES)throw new HttpError("Request body is too large.",413);
 let body;try{body=JSON.parse(text);}catch{throw new HttpError("Request body must be valid JSON.");}
 if(!body||typeof body!=="object"||Array.isArray(body))throw new HttpError("Request body must be a JSON object.");
 return body;
}
// Fixed-window limiter. Fails open if migration 0006 is not applied yet, so an upgrade cannot take the API down.
async function rateLimit(env,bucket,max,windowSeconds){
 const start=now()-(now()%windowSeconds);
 let row;
 try{row=await env.SIGMA_DB.prepare("INSERT INTO rate_limits (bucket,window_start,count) VALUES (?,?,1) ON CONFLICT(bucket,window_start) DO UPDATE SET count=count+1 RETURNING count").bind(bucket,start).first();
  if(row?.count===1)await env.SIGMA_DB.prepare("DELETE FROM rate_limits WHERE window_start<?").bind(now()-86400).run();
 }catch(error){console.warn("Rate limiter unavailable:",error?.message);return;}
 if(Number(row?.count)>max)throw new HttpError("Too many requests. Wait a moment and try again.",429);
}
async function issueChallenge(request,env){
 const body=await bodyOf(request), wallet=walletAddress(body.wallet), purpose=body.purpose==="admin"?"admin":"contribution";
 const challengeId=id(), expires=now()+300, origin=new URL(request.url).origin;
 const message=["SIGMA Platform wallet authorization","Origin: "+origin,"Wallet: "+wallet,"Purpose: "+purpose,"Challenge: "+challengeId,"Expires: "+expires,"Sign this message only to authorize this requested action."].join("\n");
 await env.SIGMA_DB.prepare("INSERT INTO wallet_challenges (id,wallet,purpose,message,expires_at,created_at) VALUES (?,?,?,?,?,?)").bind(challengeId,wallet,purpose,message,expires,now()).run();
 return json({challengeId,message,expiresAt:expires});
}
async function consumeChallenge(env,challengeId,wallet,purpose,signature){
 if(typeof challengeId!=="string"||typeof signature!=="string"||signature.length>1024)throw new HttpError("Challenge and wallet signature are required.",400);
 const row=await env.SIGMA_DB.prepare("SELECT * FROM wallet_challenges WHERE id=? AND wallet=? AND purpose=?").bind(challengeId,wallet,purpose).first();
 if(!row||row.used_at||row.expires_at<now())throw new HttpError("Challenge is missing, expired, or already used.",409);
 let signer;try{signer=getAddress(verifyMessage(row.message,signature));}catch{throw new HttpError("Wallet signature is invalid.",400);}
 if(signer!==wallet)throw new HttpError("Signature does not match the requested wallet.",403);
 const result=await env.SIGMA_DB.prepare("UPDATE wallet_challenges SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>=?").bind(now(),challengeId,now()).run();
 if(!result.meta?.changes)throw new HttpError("Challenge was already consumed. Request a new challenge.",409);
 return row;
}

async function musdPayoutChallenge(request,env){
 const body=await bodyOf(request),wallet=walletAddress(body.wallet),chainId=Number(body.chainId||59144);
 if(chainId!==59144)return fail("Initial automatic mUSD payouts are supported on Linea Mainnet only (chain ID 59144).",400);
 const challengeId=id(),expires=now()+300,origin=new URL(request.url).origin;
 const message=["SIGMA MetaMask USD payout destination authorization","Origin: "+origin,"Wallet: "+wallet,"Asset: MetaMask USD (mUSD)","Network: Linea Mainnet","Chain ID: "+chainId,"Challenge: "+challengeId,"Expires: "+expires,"This signature registers a payout destination only. It does not authorize token spending."].join("\n");
 await env.SIGMA_DB.prepare("INSERT INTO musd_payout_challenges (id,wallet,chain_id,message,expires_at,created_at) VALUES (?,?,?,?,?,?)").bind(challengeId,wallet,chainId,message,expires,now()).run();
 return json({challengeId,message,expiresAt:expires,chainId,asset:"mUSD",network:"Linea Mainnet"});
}
async function musdPayoutWalletStatus(request,env){
 const url=new URL(request.url),wallet=walletAddress(url.searchParams.get("wallet")||"");
 const row=await env.SIGMA_DB.prepare("SELECT chain_id,active,verified_at FROM musd_payout_wallets WHERE wallet=?").bind(wallet).first();
 return json({wallet,registered:!!row&&Number(row.active)===1,active:!!row&&Number(row.active)===1,chainId:row?.chain_id??null,verifiedAt:row?.verified_at??null,asset:"mUSD",network:"Linea Mainnet"});
}
async function registerMusdPayoutWallet(request,env){
 const body=await bodyOf(request),wallet=walletAddress(body.wallet),challengeId=String(body.challengeId||""),signature=String(body.signature||"");
 if(signature.length>1024||!challengeId)return fail("A valid payout wallet challenge and signature are required.");
 const row=await env.SIGMA_DB.prepare("SELECT * FROM musd_payout_challenges WHERE id=? AND wallet=?").bind(challengeId,wallet).first();
 if(!row||row.used_at||row.expires_at<now())return fail("Payout wallet challenge is missing, expired, or already used.",409);
 let recovered;try{recovered=getAddress(verifyMessage(row.message,signature));}catch{return fail("Payout wallet signature is invalid.");}
 if(recovered!==wallet)return fail("Signature does not match the destination wallet.",403);
 const used=await env.SIGMA_DB.prepare("UPDATE musd_payout_challenges SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>=?").bind(now(),challengeId,now()).run();
 if(!used.meta?.changes)return fail("Payout wallet challenge was already consumed.",409);
 await env.SIGMA_DB.prepare("INSERT INTO musd_payout_wallets (wallet,chain_id,verified_at,verification_ref,active) VALUES (?,?,?,?,1) ON CONFLICT(wallet) DO UPDATE SET chain_id=excluded.chain_id,verified_at=excluded.verified_at,verification_ref=excluded.verification_ref,active=1").bind(wallet,row.chain_id,now(),challengeId).run();
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),wallet,"musd.payout_wallet.registered",wallet,JSON.stringify({chainId:row.chain_id,asset:"mUSD",network:"Linea"}),now()).run();
 return json({wallet,chainId:row.chain_id,asset:"mUSD",network:"Linea Mainnet",verified:true,message:"Destination wallet registered. This does not create a reward or trigger a transfer."});
}


export function networkReceiptMessage(p) {
 return ["SIGMA NETWORK AUDIT RECEIPT","Chain ID: "+p.chainId,"Token: "+p.tokenAddress,"Task ID: "+p.taskId,"Miner: "+p.wallet,
  "Verified bytes: "+p.verifiedBytes,"Duration seconds: "+p.durationSeconds,
  "Quality bps: "+p.qualityBps,"Evidence: "+p.evidenceRef,"Observed at: "+p.observedAt].join("\n");
}
function randomTaskId() {
 const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);
 return "0x"+Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}
async function networkChallenge(request,env) {
 const body=await bodyOf(request),wallet=walletAddress(body.wallet),challengeId=id(),expires=now()+300;
 const message=["SIGMA network mining authorization","Origin: "+new URL(request.url).origin,
  "Wallet: "+wallet,"Challenge: "+challengeId,"Expires: "+expires,
  "This signature requests a network contribution task. It does not authorize token spending."].join("\n");
 await env.SIGMA_DB.prepare("INSERT INTO network_task_challenges (id,wallet,message,expires_at,created_at) VALUES (?,?,?,?,?)").bind(challengeId,wallet,message,expires,now()).run();
 return json({challengeId,message,expiresAt:expires});
}
async function createNetworkTask(request,env) {
 const body=await bodyOf(request),wallet=walletAddress(body.wallet),challengeId=String(body.challengeId||"");
 const row=await env.SIGMA_DB.prepare("SELECT * FROM network_task_challenges WHERE id=? AND wallet=?").bind(challengeId,wallet).first();
 if(!row||row.used_at||row.expires_at<now())return fail("Network task challenge is missing, expired, or already used.",409);
 let recovered;try{recovered=getAddress(verifyMessage(row.message,String(body.signature||"")));}catch{return fail("Network task wallet signature is invalid.");}
 if(recovered!==wallet)return fail("Network task signature does not match the wallet.",403);
 const used=await env.SIGMA_DB.prepare("UPDATE network_task_challenges SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>=?").bind(now(),challengeId,now()).run();
 if(!used.meta?.changes)return fail("Network task challenge was already consumed.",409);
 const taskId=randomTaskId(),issuedAt=now(),expiresAt=issuedAt+900;
 await env.SIGMA_DB.prepare("INSERT INTO network_tasks (task_id,wallet,issued_at,expires_at,status,created_at) VALUES (?,?,?,?,'pending',?)").bind(taskId,wallet,issuedAt,expiresAt,issuedAt).run();
 return json({taskId,wallet,issuedAt,expiresAt,status:"pending",maxBytes:Number(env.SIGMA_MAX_PROOF_BYTES||1073741824),
  requiredAuditors:2,measurement:"An authorised node must deliver a real, unique network task. Two independent auditors must sign the same measured receipt.",
  message:"Task issued. No reward is created from self-reported bytes or a speed-test screenshot."},201);
}
function chainConfig(env){
 if(!env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY||!env.SIGMA_TOKEN_ADDRESS)throw new HttpError("Network proof signer and SIGMA token are not configured.",503);
 const chainId=Number(env.SIGMA_CHAIN_ID||8217);
 if(![8217,1001].includes(chainId))throw new HttpError("Network proof signing is restricted to Kaia Mainnet or Kairos.",503);
 return {chainId,tokenAddress:walletAddress(env.SIGMA_TOKEN_ADDRESS),
  rpcUrl:env.SIGMA_RPC_URL||(chainId===8217?"https://public-en.node.kaia.io":"https://public-en-kairos.node.kaia.io")};
}
async function tokenRead(config,signatureText,argument){
 const data=ethersId(signatureText).slice(0,10)+argument.toLowerCase().replace(/^0x/,"").padStart(64,"0");
 let result;
 try{const response=await fetch(config.rpcUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_call",params:[{to:config.tokenAddress,data},"latest"]}),signal:AbortSignal.timeout(8000)});
  result=response.ok?(await response.json()).result:null;}catch{result=null;}
 if(typeof result!=="string"||!/^0x[0-9a-f]+$/i.test(result))throw new HttpError("Could not read the SIGMA contract from the Kaia RPC.",503);
 return BigInt(result);
}
// Only one unexpired proof per wallet nonce can exist. Settle older rows first.
async function releaseStaleProofs(env,config,wallet){
 const nonce=await tokenRead(config,"networkNonces(address)",wallet);
 const rows=await env.SIGMA_DB.prepare("SELECT task_id,nonce,status,expires_at FROM network_proofs WHERE wallet=? AND status IN ('signed','submitted')").bind(wallet).all();
 for(const row of rows.results||[]){
  if(BigInt(row.nonce)<nonce){
   await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='confirmed' WHERE task_id=? AND status IN ('signed','submitted')").bind(row.task_id).run();
  }else if(Number(row.expires_at)<=now()){
   await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='expired' WHERE task_id=? AND status IN ('signed','submitted')").bind(row.task_id).run();
  }else if(row.status==="signed"){
   await settleProof(env,config,row.task_id);
  }
 }
 const active=await env.SIGMA_DB.prepare("SELECT task_id FROM network_proofs WHERE wallet=? AND status IN ('signed','submitted') LIMIT 1").bind(wallet).first();
 if(active)throw new HttpError("An earlier reward for this wallet is still being paid out. Try again in a few seconds.",409);
}
const NETWORK_PROOF_TYPES={NetworkProof:[
 {name:"taskId",type:"bytes32"},{name:"miner",type:"address"},{name:"verifiedBytes",type:"uint256"},
 {name:"durationSeconds",type:"uint32"},{name:"qualityBps",type:"uint16"},{name:"issuedAt",type:"uint64"},
 {name:"expiresAt",type:"uint64"},{name:"nonce",type:"uint256"}]};
function networkProofDomain(chainId,tokenAddress){return {name:"SIGMA",version:"1",chainId,verifyingContract:tokenAddress};}
async function networkProofInputs(body,env){
 const wallet=walletAddress(body.wallet),taskId=String(body.taskId||"");
 const task=await env.SIGMA_DB.prepare("SELECT * FROM network_tasks WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 if(!task||task.status!=="pending"||task.expires_at<now())throw new HttpError("Network task is missing, expired, or already consumed.",409);
 const verifiedBytes=Number(body.verifiedBytes),durationSeconds=Number(body.durationSeconds),qualityBps=Number(body.qualityBps),observedAt=Number(body.observedAt);
 const evidenceRef=typeof body.evidenceRef==="string"?body.evidenceRef.trim():"";
 if(!Number.isSafeInteger(verifiedBytes)||verifiedBytes<1||verifiedBytes>Number(env.SIGMA_MAX_PROOF_BYTES||1073741824))throw new HttpError("Verified bytes exceed the allowed task limit.");
 if(!Number.isInteger(durationSeconds)||durationSeconds<Number(env.SIGMA_MIN_SESSION_SECONDS||60)||durationSeconds>86400)throw new HttpError("Network session duration is below the policy threshold.");
 if(!Number.isInteger(qualityBps)||qualityBps<Number(env.SIGMA_MIN_QUALITY_BPS||7000)||qualityBps>10000)throw new HttpError("Network quality is below the policy threshold.");
 if(!Number.isSafeInteger(observedAt)||Math.abs(now()-observedAt)>300)throw new HttpError("Network measurement is stale.");
 if(observedAt<Number(task.issued_at)||durationSeconds>observedAt-Number(task.issued_at))throw new HttpError("Network session duration exceeds the issued task age.");
 let evidenceUrl;try{evidenceUrl=new URL(evidenceRef);if(evidenceUrl.protocol!=="https:"||evidenceUrl.username||evidenceUrl.password)throw new Error();}catch{throw new HttpError("A durable HTTPS evidence reference is required.");}
 const registered=await env.SIGMA_DB.prepare("SELECT url FROM network_auditor_gateways WHERE last_seen>=?").bind(now()-86400).all();
 const trustedHosts=new Set((registered.results||[]).map(row=>{try{return new URL(row.url).hostname.toLowerCase();}catch{return "";}}).filter(Boolean));
 const legacyHosts=new Set((env.SIGMA_NETWORK_EVIDENCE_HOSTS||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean));
 if(!trustedHosts.size&&!legacyHosts.size)throw new HttpError("Trusted network evidence hosts are not configured.",503);
 if(trustedHosts.size?!trustedHosts.has(evidenceUrl.hostname.toLowerCase()):!legacyHosts.has(evidenceUrl.hostname.toLowerCase()))
  throw new HttpError("Evidence host is not on the trusted network evidence allowlist.",403);
 if(!env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY||!env.SIGMA_TOKEN_ADDRESS)throw new HttpError("Network proof signer and SIGMA token are not configured.",503);
 const chainId=Number(env.SIGMA_CHAIN_ID||8217);
 if(![8217,1001].includes(chainId))throw new HttpError("Network proof signing is restricted to Kaia Mainnet or Kairos.",503);
 const tokenAddress=walletAddress(env.SIGMA_TOKEN_ADDRESS);
 return {wallet,taskId,task,verifiedBytes,durationSeconds,qualityBps,observedAt,evidenceRef,chainId,tokenAddress};
}
async function networkProofNonce(config,wallet){
 const callData=ethersId("networkNonces(address)").slice(0,10)+wallet.toLowerCase().slice(2).padStart(64,"0");
 const response=await fetch(config.rpcUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_call",params:[{to:config.tokenAddress,data:callData},"latest"]})});
 const result=await response.json().catch(()=>({}));
 if(!response.ok||typeof result.result!=="string"||!/^0x[0-9a-f]+$/i.test(result.result))throw new HttpError("Could not read the current on-chain network proof nonce.",503);
 return BigInt(result.result);
}
async function prepareNetworkProof(request,env){
 const body=await bodyOf(request),v=await networkProofInputs(body,env);
 const rpcUrl=env.SIGMA_RPC_URL||(v.chainId===8217?"https://public-en.node.kaia.io":"https://public-en-kairos.node.kaia.io");
 await releaseStaleProofs(env,{chainId:v.chainId,tokenAddress:v.tokenAddress,rpcUrl},v.wallet);
 const nonce=await networkProofNonce({rpcUrl,tokenAddress:v.tokenAddress},v.wallet);
 const issuedAt=now()-15,expiresAt=issuedAt+600;
 const proof={taskId:v.taskId,miner:v.wallet,verifiedBytes:v.verifiedBytes,durationSeconds:v.durationSeconds,qualityBps:v.qualityBps,issuedAt,expiresAt,nonce:nonce.toString()};
 return json({taskId:v.taskId,wallet:v.wallet,chainId:v.chainId,tokenAddress:v.tokenAddress,proof,
  domain:networkProofDomain(v.chainId,v.tokenAddress),types:NETWORK_PROOF_TYPES,
  message:"Both independent auditors must verify the delivery and sign this exact EIP-712 proof. Any changed field requires a new proof."},200);
}
async function attestNetworkTask(request,env) {
 const body=await bodyOf(request),v=await networkProofInputs(body,env);
 const supplied=body.proof;
 if(!supplied||typeof supplied!=="object")return fail("A prepared EIP-712 proof is required. Call /api/network/prepare first.",400);
 const proof={taskId:String(supplied.taskId||""),miner:walletAddress(supplied.miner),
  verifiedBytes:Number(supplied.verifiedBytes),durationSeconds:Number(supplied.durationSeconds),qualityBps:Number(supplied.qualityBps),
  issuedAt:Number(supplied.issuedAt),expiresAt:Number(supplied.expiresAt),nonce:String(supplied.nonce)};
 if(proof.taskId!==v.taskId||proof.miner!==v.wallet||proof.verifiedBytes!==v.verifiedBytes||
    proof.durationSeconds!==v.durationSeconds||proof.qualityBps!==v.qualityBps||
    !Number.isSafeInteger(proof.issuedAt)||!Number.isSafeInteger(proof.expiresAt)||
    proof.issuedAt>now()||proof.expiresAt<=now()||proof.expiresAt-proof.issuedAt>900||
    !/^(0|[1-9][0-9]*)$/.test(proof.nonce))return fail("Prepared proof fields do not match the measured task or are expired.",409);
 const rpcUrl=env.SIGMA_RPC_URL||(v.chainId===8217?"https://public-en.node.kaia.io":"https://public-en-kairos.node.kaia.io");
 const config={chainId:v.chainId,tokenAddress:v.tokenAddress,rpcUrl};
 await releaseStaleProofs(env,config,v.wallet);
 const currentNonce=await networkProofNonce(config,v.wallet);
 if(currentNonce!==BigInt(proof.nonce))return fail("The on-chain nonce changed. Prepare a fresh proof and collect new auditor signatures.",409);
 const allow=new Set((env.SIGMA_NETWORK_AUDITOR_ADDRESSES||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean));
 const receipts=Array.isArray(body.auditorReceipts)?body.auditorReceipts:[];
 if(receipts.length!==2)return fail("Exactly two independent auditor signatures are required.",400);
 const domain=networkProofDomain(v.chainId,v.tokenAddress),seen=new Set();
 for(const item of receipts){
  let auditor;try{auditor=walletAddress(String(item.auditor||""));}catch{return fail("Invalid auditor address.");}
  if(!allow.has(auditor.toLowerCase())||seen.has(auditor.toLowerCase())||auditor.toLowerCase()===v.wallet.toLowerCase())return fail("Auditor is not authorised, is duplicated, or is the miner.",403);
  let recovered;try{recovered=getAddress(verifyTypedData(domain,NETWORK_PROOF_TYPES,proof,String(item.signature||"")));}catch{return fail("Auditor EIP-712 proof signature is invalid.");}
  if(recovered!==auditor)return fail("Auditor signature does not match the exact prepared proof.",403);
  seen.add(auditor.toLowerCase());
 }
 const verifier=new Wallet(env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY),verifierAddress=await verifier.getAddress();
 if(verifierAddress.toLowerCase()===v.wallet.toLowerCase())return fail("The verifier wallet cannot also be the miner.",403);
 if(!env.SIGMA_NETWORK_VERIFIER_ADDRESS||getAddress(env.SIGMA_NETWORK_VERIFIER_ADDRESS)!==verifierAddress)return fail("Configured verifier public address does not match the Cloudflare verifier secret.",503);
 if(!env.SIGMA_MINING_GOVERNANCE_ADDRESS)return fail("On-chain mining governance address is not configured.",503);
 const governanceAddress=walletAddress(env.SIGMA_MINING_GOVERNANCE_ADDRESS);
 const auditorAddresses=(env.SIGMA_NETWORK_AUDITOR_ADDRESSES||"").split(",").map(x=>walletAddress(x.trim()));
 if(auditorAddresses.length!==2)return fail("Exactly two on-chain auditor addresses must be configured.",503);
 const verifierCall=await fetch(rpcUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:2,method:"eth_call",params:[{to:v.tokenAddress,data:ethersId("verifiers(address)").slice(0,10)+governanceAddress.slice(2).toLowerCase().padStart(64,"0")},"latest"]})});
 const verifierResult=await verifierCall.json().catch(()=>({}));
 if(!verifierCall.ok||typeof verifierResult.result!=="string"||BigInt(verifierResult.result)!==1n)return fail("The governance contract is not authorized as a SIGMA token verifier.",503);
 const rolesCall=await fetch(rpcUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:3,method:"eth_call",params:[{to:governanceAddress,data:ethersId("roleStatus()").slice(0,10)},"latest"]})});
 const rolesResult=await rolesCall.json().catch(()=>({}));
 if(!rolesCall.ok||typeof rolesResult.result!=="string"||!/^0x[0-9a-f]{256}$/i.test(rolesResult.result))return fail("Could not verify on-chain governance roles.",503);
 let roles;try{roles=AbiCoder.defaultAbiCoder().decode(["address","address","address","bool"],rolesResult.result);}catch{return fail("Governance role response is invalid.",503);}
 if(getAddress(roles[0])!==verifierAddress||getAddress(roles[1])!==auditorAddresses[0]||getAddress(roles[2])!==auditorAddresses[1]||roles[3]!==true)
  return fail("Cloudflare verifier/auditor addresses do not match the on-chain governance roles.",503);
 const verifierSignature=await verifier.signTypedData(domain,NETWORK_PROOF_TYPES,proof);
 const signatures=[verifierSignature,...receipts.map(x=>String(x.signature))];
 const bundle=AbiCoder.defaultAbiCoder().encode(["bytes","bytes","bytes"],signatures);
 await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='expired' WHERE wallet=? AND status='signed' AND expires_at<=?").bind(v.wallet,now()).run();
 const lock=await env.SIGMA_DB.prepare("UPDATE network_tasks SET status='verified' WHERE task_id=? AND status='pending' AND expires_at>=?").bind(v.taskId,now()).run();
 if(!lock.meta?.changes)return fail("Network task was already consumed.",409);
 try{
  await env.SIGMA_DB.prepare("INSERT INTO network_proofs (task_id,wallet,verified_bytes,duration_seconds,quality_bps,issued_at,expires_at,nonce,verifier,signature,evidence_ref,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'signed',?)")
   .bind(v.taskId,v.wallet,String(v.verifiedBytes),v.durationSeconds,v.qualityBps,proof.issuedAt,proof.expiresAt,proof.nonce,governanceAddress,bundle,v.evidenceRef,now()).run();
 }catch(error){
  await env.SIGMA_DB.prepare("UPDATE network_tasks SET status='pending' WHERE task_id=? AND status='verified'").bind(v.taskId).run();
  if(String(error).includes("UNIQUE"))return fail("A proof already exists for this task.",409);
  throw error;
 }
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)")
  .bind(id(),verifierAddress,"network.proof.signed",v.taskId,JSON.stringify({wallet:v.wallet,verifiedBytes:v.verifiedBytes,durationSeconds:v.durationSeconds,qualityBps:v.qualityBps,auditors:[...seen],evidenceRef:v.evidenceRef,signatureScheme:"EIP712-3-of-3"}),now()).run();
 const paid=await settleProof(env,chainConfig(env),v.taskId);
 return json({taskId:v.taskId,wallet:v.wallet,verifiedBytes:v.verifiedBytes,txHash:paid.txHash,payoutError:paid.error||null,
  verifier:governanceAddress,signer:verifierAddress,chainId:v.chainId,tokenAddress:v.tokenAddress,
  signature:bundle,verifierSignature,auditorSignatures:receipts.map(x=>({auditor:x.auditor,signature:x.signature})),
  message:"Delivery verified. The reward is paid automatically; no gas or further action is needed."},201);
}

async function submitContribution(request,env){
 const body=await bodyOf(request), wallet=walletAddress(body.wallet);
 const source=typeof body.source==="string"?body.source.trim().slice(0,80):"user-submitted";
 const reportedBytes=Number(body.reportedBytes), key=typeof body.idempotencyKey==="string"?body.idempotencyKey:"";
 if(!Number.isSafeInteger(reportedBytes)||reportedBytes<0)return fail("reportedBytes must be a non-negative safe integer.");
 if(!/^[A-Za-z0-9:_-]{12,128}$/.test(key))return fail("A 12-128 character idempotencyKey is required.");
 await consumeChallenge(env,body.challengeId,wallet,"contribution",body.signature);
 const contributionId=id();
 try{await env.SIGMA_DB.prepare("INSERT INTO contributions (id,wallet,source,reported_bytes,eligible_bytes,verification_status,idempotency_key,submitted_at) VALUES (?,?,?,?,0,'pending',?,?)").bind(contributionId,wallet,source||"user-submitted",reportedBytes,key,now()).run();}
 catch(error){if(String(error).includes("UNIQUE"))return fail("This idempotency key has already been used.",409);throw error;}
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),wallet,"contribution.submitted",contributionId,JSON.stringify({source,reportedBytes,eligibleBytes:0,verificationStatus:"pending"}),now()).run();
 return json({id:contributionId,wallet,reportedBytes,eligibleBytes:0,verificationStatus:"pending",rewardAtoms:"0",message:"Recorded for review. No SIGMA reward is earned until independent verification."},201);
}
async function listMyContributions(request,env){
 const body=await bodyOf(request),wallet=walletAddress(body.wallet);
 await consumeChallenge(env,body.challengeId,wallet,"contribution",body.signature);
 const rows=await env.SIGMA_DB.prepare("SELECT id,source,reported_bytes,eligible_bytes,verification_status,evidence_ref,verification_note,submitted_at,verified_at FROM contributions WHERE wallet=? ORDER BY submitted_at DESC LIMIT 100").bind(wallet).all();
 return json({items:rows.results||[]});
}
async function listPendingContributions(request,env){
 const body=await bodyOf(request), wallet=walletAddress(body.wallet);
 const admins=(env.SIGMA_ADMIN_WALLETS||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
 if(!admins.includes(wallet.toLowerCase()))return fail("Wallet is not an authorized SIGMA platform administrator.",403);
 await consumeChallenge(env,body.challengeId,wallet,"admin",body.signature);
 const rows=await env.SIGMA_DB.prepare("SELECT id,wallet,source,reported_bytes,submitted_at FROM contributions WHERE verification_status='pending' ORDER BY submitted_at ASC LIMIT 100").all();
 return json({items:rows.results||[]});
}
async function reviewContribution(request,env){
 const body=await bodyOf(request), wallet=walletAddress(body.wallet);
 const admins=(env.SIGMA_ADMIN_WALLETS||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
 if(!admins.includes(wallet.toLowerCase()))return fail("Wallet is not an authorized SIGMA platform administrator.",403);
 await consumeChallenge(env,body.challengeId,wallet,"admin",body.signature);
 const contributionId=String(body.contributionId||""), evidenceRef=typeof body.evidenceRef==="string"?body.evidenceRef.trim().slice(0,500):"";
 const note=typeof body.note==="string"?body.note.trim().slice(0,1000):"";
 if(body.decision!=="verify"&&body.decision!=="reject")return fail("Decision must be verify or reject.");
 const decision=body.decision==="reject"?"rejected":"verified";
 const eligibleBytes=Number(body.eligibleBytes);
 if(!decision)return fail("decision must be 'verify' or 'reject'.");
 if(!contributionId||!evidenceRef)return fail("Contribution ID and independent evidence reference are required.");
 let evidenceUrl;try{evidenceUrl=new URL(evidenceRef);if(evidenceUrl.protocol!=="https:"||evidenceUrl.username||evidenceUrl.password)throw new Error();}catch{return fail("A durable HTTPS evidence reference is required.");}
 const evidenceHosts=new Set((env.SIGMA_NETWORK_EVIDENCE_HOSTS||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean));
 if(!evidenceHosts.size)return fail("Trusted contribution evidence hosts are not configured.",503);
 if(!evidenceHosts.has(evidenceUrl.hostname.toLowerCase()))return fail("Evidence host is not on the trusted contribution evidence allowlist.",403);
 if(decision==="verified"&&(!Number.isSafeInteger(eligibleBytes)||eligibleBytes<0))return fail("eligibleBytes must be a non-negative safe integer.");
 const row=await env.SIGMA_DB.prepare("SELECT * FROM contributions WHERE id=?").bind(contributionId).first();
 if(!row)return fail("Contribution not found.",404);
 if(row.verification_status!=="pending")return fail("Only pending contributions can be reviewed.",409);
 if(row.wallet===wallet)return fail("Administrators cannot review their own submissions.",403);
 if(decision==="verified"&&eligibleBytes>row.reported_bytes)return fail("Eligible bytes cannot exceed the submitted byte count.");
 const result=await env.SIGMA_DB.prepare("UPDATE contributions SET verification_status=?,eligible_bytes=?,evidence_ref=?,verifier_wallet=?,verification_note=?,verified_at=? WHERE id=? AND verification_status='pending'").bind(decision,decision==="verified"?eligibleBytes:0,evidenceRef,wallet,note,now(),contributionId).run();
 if(!result.meta?.changes)return fail("Contribution was already reviewed.",409);
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),wallet,"contribution.reviewed",contributionId,JSON.stringify({decision,eligibleBytes:decision==="verified"?eligibleBytes:0,evidenceRef,note}),now()).run();
 return json({id:contributionId,verificationStatus:decision,eligibleBytes:decision==="verified"?eligibleBytes:0,rewardAtoms:"0",message:"Verification recorded. Contribution reward issuance remains disabled pending a separately audited reward and supply-control design."});
}
function auditorGatewayMessage(auditor,url,timestamp,chainId){
 return ["SIGMA auditor gateway registration","Chain ID: "+chainId,"Auditor: "+auditor,"Gateway: "+url,"Timestamp: "+timestamp,
  "This signature registers an HTTPS transport endpoint for this auditor identity. It does not grant auditor authority or approve mining proofs."].join("\n");
}
async function registerAuditorGateway(request,env){
 const body=await bodyOf(request),auditor=walletAddress(body.auditor),timestamp=Number(body.timestamp);
 let gateway;
 try{
  gateway=new URL(String(body.url||""));
  if(gateway.protocol!=="https:"||gateway.username||gateway.password||gateway.search||gateway.hash||
     ["localhost","127.0.0.1","::1"].includes(gateway.hostname.toLowerCase()))throw new Error();
 }catch{return fail("Gateway URL must be a public HTTPS URL without credentials, query or fragment.",400);}
 if(!Number.isSafeInteger(timestamp)||Math.abs(now()-timestamp)>300)return fail("Gateway registration timestamp is stale.",409);
 const allowed=new Set((env.SIGMA_NETWORK_AUDITOR_ADDRESSES||"").split(",").map(x=>x.trim().toLowerCase()).filter(x=>isAddress(x)));
 if(!allowed.has(auditor.toLowerCase()))return fail("Gateway signer is not an authorised on-chain auditor.",403);
 const chainId=Number(env.SIGMA_CHAIN_ID||8217),url=gateway.origin+gateway.pathname.replace(/\/+$/,"");
 const message=auditorGatewayMessage(auditor,url,timestamp,chainId);
 let recovered;try{recovered=getAddress(verifyMessage(message,String(body.signature||"")));}catch{return fail("Gateway registration signature is invalid.",400);}
 if(recovered!==auditor)return fail("Gateway signature does not match the authorised auditor.",403);
 await env.SIGMA_DB.prepare("INSERT INTO network_auditor_gateways (auditor,url,last_seen,created_at) VALUES (?,?,?,?) ON CONFLICT(auditor,url) DO UPDATE SET last_seen=excluded.last_seen")
  .bind(auditor.toLowerCase(),url,now(),now()).run();
 return json({registered:true,auditor,url,lastSeen:now(),chainId});
}
async function listAuditorGateways(env){
 const authorized=(env.SIGMA_NETWORK_AUDITOR_ADDRESSES||"").split(",").map(x=>x.trim()).filter(x=>isAddress(x)).map(getAddress);
 const rows=await env.SIGMA_DB.prepare("SELECT auditor,url,last_seen FROM network_auditor_gateways WHERE last_seen>=? ORDER BY last_seen DESC").bind(now()-86400).all();
 return json({chainId:Number(env.SIGMA_CHAIN_ID||8217),requiredAuditors:2,authorizedAuditors:authorized,
  gateways:(rows.results||[]).filter(r=>authorized.some(a=>a.toLowerCase()===String(r.auditor).toLowerCase())).map(r=>({auditor:getAddress(r.auditor),url:r.url,lastSeen:Number(r.last_seen)}))});
}
function networkRenewalMessage(wallet, task, issuedAt, chainId) {
 return [
  "SIGMA network task renewal",
  "Chain ID: "+chainId,
  "Wallet: "+wallet,
  "Task ID: "+task.task_id,
  "Task issued at: "+task.issued_at,
  "Task expires at: "+task.expires_at,
  "Request issued at: "+issuedAt,
  "This signature requests a fresh task only. It does not attest bandwidth or authorise token spending."
 ].join("\n");
}
// The server pays every reward out itself; polling this route confirms it and retries anything that failed.
async function networkTaskStatus(request,env) {
 const url=new URL(request.url),wallet=walletAddress(url.searchParams.get("wallet")||""),taskId=String(url.searchParams.get("taskId")||"");
 if(!taskId||taskId.length>128)return fail("A valid taskId is required.");
 const task=await env.SIGMA_DB.prepare("SELECT * FROM network_tasks WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 if(!task)return fail("Network task was not found for this wallet.",404);
 let row=await env.SIGMA_DB.prepare("SELECT * FROM network_proofs WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 let proofStatus=row?.status||null,payoutError=null,txHash=row?.tx_hash||null;
 const server=String(row?.evidence_ref||"").startsWith(DIRECT_EVIDENCE);
 if(row&&(["signed","submitted"].includes(proofStatus)||(proofStatus==="expired"&&server&&skipAuditors(env)))){
  const config=chainConfig(env);
  const [used,nonce]=await Promise.all([
   tokenRead(config,"usedTaskIds(bytes32)",taskId),
   tokenRead(config,"networkNonces(address)",wallet)
  ]);
  if(used){
   await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='confirmed' WHERE task_id=?").bind(taskId).run();
   proofStatus="confirmed";
  }else{
   if(proofStatus==="submitted"&&txHash&&await receiptStatus(env,config,txHash)===0){
    await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='signed',tx_hash=NULL WHERE task_id=? AND status='submitted'").bind(taskId).run();
    proofStatus="signed";txHash=null;
   }
   if(proofStatus!=="expired"&&(Number(row.expires_at)<=now()||nonce>BigInt(row.nonce))){
    await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='expired' WHERE task_id=? AND status IN ('signed','submitted')").bind(taskId).run();
    proofStatus="expired";
   }
   // The server measured these bytes itself, so it can issue a fresh signature without the miner doing anything.
   if(proofStatus==="expired"&&server&&skipAuditors(env)&&await resignProof(env,config,row))proofStatus="signed";
   if(proofStatus==="signed"){
    const paid=await settleProof(env,config,taskId);
    payoutError=paid.error||null;
    if(paid.txHash){proofStatus="submitted";txHash=paid.txHash;}
   }
  }
 }
 const status=task.status==="pending"&&Number(task.expires_at)<now()?"expired":task.status;
 let renewalIssuedAt=null,renewalMessage=null;
 if(row&&proofStatus==="expired"&&task.status==="verified"){
  renewalIssuedAt=now();
  renewalMessage=networkRenewalMessage(wallet,task,renewalIssuedAt,Number(env.SIGMA_CHAIN_ID||8217));
 }
 return json({taskId,wallet,status,proofStatus,txHash,payoutError,verifiedBytes:row?Number(row.verified_bytes):null,expiresAt:Number(task.expires_at),renewalIssuedAt,renewalMessage});
}
async function resignProof(env,config,row){
 const {signer,address}=await directSigner(env);
 const nonce=await networkProofNonce(config,row.wallet),issuedAt=now()-15,expiresAt=issuedAt+600;
 const signature=await signer.signTypedData(networkProofDomain(config.chainId,config.tokenAddress),NETWORK_PROOF_TYPES,
  {taskId:row.task_id,miner:row.wallet,verifiedBytes:Number(row.verified_bytes),durationSeconds:Number(row.duration_seconds),qualityBps:Number(row.quality_bps),issuedAt,expiresAt,nonce:nonce.toString()});
 try{
  const changed=await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='signed',tx_hash=NULL,issued_at=?,expires_at=?,nonce=?,verifier=?,signature=? WHERE task_id=? AND status='expired'")
   .bind(issuedAt,expiresAt,nonce.toString(),address,signature,row.task_id).run();
  return !!changed.meta?.changes;
 }catch(error){if(String(error).includes("UNIQUE"))return false;throw error;}
}
async function renewNetworkProof(request,env) {
 const body=await bodyOf(request),wallet=walletAddress(body.wallet),taskId=String(body.taskId||"");
 const issuedAt=Number(body.issuedAt),signature=String(body.signature||"");
 if(!taskId||taskId.length>128||!Number.isSafeInteger(issuedAt)||signature.length>1024)return fail("A valid task, renewal timestamp and wallet signature are required.");
 if(issuedAt>now()+30||now()-issuedAt>300)return fail("Renewal request expired. Refresh task status and sign the new request.",409);
 const task=await env.SIGMA_DB.prepare("SELECT * FROM network_tasks WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 if(!task||task.status!=="verified")return fail("Only a verified task with an expired proof can be renewed.",409);
 const proof=await env.SIGMA_DB.prepare("SELECT * FROM network_proofs WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 if(!proof||proof.status!=="expired"||Number(proof.expires_at)>now())return fail("The proof is not eligible for renewal.",409);
 const message=networkRenewalMessage(wallet,task,issuedAt,Number(env.SIGMA_CHAIN_ID||8217));
 let recovered;try{recovered=getAddress(verifyMessage(message,signature));}catch{return fail("Renewal wallet signature is invalid.");}
 if(recovered!==wallet)return fail("Renewal signature does not match the task wallet.",403);
 const stamp=now(),newTaskId=randomTaskId(),expiresAt=stamp+900;
 const changed=await env.SIGMA_DB.prepare("UPDATE network_tasks SET status='expired' WHERE task_id=? AND wallet=? AND status='verified'").bind(taskId,wallet).run();
 if(!changed.meta?.changes)return fail("Task was already renewed or changed.",409);
 await env.SIGMA_DB.prepare("INSERT INTO network_tasks (task_id,wallet,issued_at,expires_at,status,created_at) VALUES (?,?,?,?,'pending',?)").bind(newTaskId,wallet,stamp,expiresAt,stamp).run();
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)")
  .bind(id(),wallet,"network.task.renewed",newTaskId,JSON.stringify({previousTaskId:taskId,expiresAt}),stamp).run();
 return json({taskId:newTaskId,wallet,issuedAt:stamp,expiresAt,status:"pending",message:"A new task was issued. Fresh network measurement and two independent auditor signatures are required."},201);
}

// ---- Auditor-free delivery (SIGMA_SKIP_AUDITORS="true") ----
// The server itself receives the bytes, counts them and signs the proof with the verifier key.
// Nothing the miner reports is trusted: the reward is based only on bytes that reached this function.
// Server-measured delivery is the default. Only an explicit "false" brings back the two-auditor flow.
const skipAuditors=env=>String(env.SIGMA_SKIP_AUDITORS||"").toLowerCase()!=="false";
const MAX_CHUNK_BYTES=1048576;
const DIRECT_EVIDENCE="server-measured:";
const sha256Hex=async data=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),b=>b.toString(16).padStart(2,"0")).join("");
async function pendingTask(env,wallet,taskId){
 const task=await env.SIGMA_DB.prepare("SELECT * FROM network_tasks WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 if(!task||task.status!=="pending"||task.expires_at<now())throw new HttpError("Network task is missing, expired, or already consumed.",409);
 return task;
}
// Refuses early, before the miner spends data, when the chain would reject the proof anyway.
async function directSigner(env){
 const config=chainConfig(env),signer=new Wallet(env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY),address=await signer.getAddress();
 if(env.SIGMA_NETWORK_VERIFIER_ADDRESS&&getAddress(env.SIGMA_NETWORK_VERIFIER_ADDRESS)!==address)throw new HttpError("Configured verifier public address does not match the Cloudflare verifier secret.",503);
 if(await tokenRead(config,"verifiers(address)",address)!==1n)throw new HttpError("The SIGMA token has not authorised the server signer "+address+". The token owner must call setVerifier("+address+", true) once.",503);
 if(await tokenRead(config,"bandwidthSilo()","0x")===0n)throw new HttpError("The SIGMA token has no bandwidth silo configured.",503);
 return {config,signer,address};
}
async function deliverData(request,env){
 if(!skipAuditors(env))return fail("Direct delivery is disabled; this server requires auditors.",403);
 const url=new URL(request.url),wallet=walletAddress(url.searchParams.get("wallet")||""),taskId=String(url.searchParams.get("taskId")||"");
 await pendingTask(env,wallet,taskId);
 const data=await request.arrayBuffer(),size=data.byteLength,max=Number(env.SIGMA_MAX_PROOF_BYTES||1073741824);
 if(size<1||size>MAX_CHUNK_BYTES)return fail("Each chunk must be between 1 byte and 1 MiB.",413);
 const row=await env.SIGMA_DB.prepare("SELECT bytes,digest FROM network_deliveries WHERE task_id=?").bind(taskId).first();
 if(!row)await directSigner(env);
 if(Number(row?.bytes||0)+size>max)return fail("The task byte limit is reached.",409);
 const digest=await sha256Hex(new TextEncoder().encode((row?.digest||"")+await sha256Hex(data)));
 const stored=await env.SIGMA_DB.prepare("INSERT INTO network_deliveries (task_id,wallet,bytes,digest,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET bytes=bytes+excluded.bytes,digest=excluded.digest,updated_at=excluded.updated_at WHERE bytes+excluded.bytes<=? RETURNING bytes")
  .bind(taskId,wallet,size,digest,now(),max).first();
 if(!stored)return fail("The task byte limit is reached.",409);
 return json({taskId,receivedBytes:Number(stored.bytes)});
}
async function completeDelivery(request,env){
 if(!skipAuditors(env))return fail("Direct delivery is disabled; this server requires auditors.",403);
 const body=await bodyOf(request),wallet=walletAddress(body.wallet),taskId=String(body.taskId||"");
 const task=await pendingTask(env,wallet,taskId);
 const row=await env.SIGMA_DB.prepare("SELECT bytes,digest FROM network_deliveries WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 if(!row)return fail("No delivered data was received for this task.",409);
 const minSeconds=Number(env.SIGMA_MIN_SESSION_SECONDS||60),durationSeconds=Math.min(now()-Number(task.issued_at),86400);
 if(durationSeconds<minSeconds)return json({error:"The session is shorter than the "+minSeconds+" second minimum.",retryAfterSeconds:minSeconds-durationSeconds},425);
 const {config,signer,address}=await directSigner(env);
 if(address===wallet)return fail("The verifier wallet cannot also be the miner.",403);
 try{await releaseStaleProofs(env,config,wallet);}
 catch(error){if(error.status===409)return json({error:error.message,retryAfterSeconds:10},425);throw error;}
 const nonce=await networkProofNonce(config,wallet),issuedAt=now()-15,verifiedBytes=Number(row.bytes);
 // Quality is not measured without auditors; the policy minimum is recorded so the contract accepts the proof.
 const proof={taskId,miner:wallet,verifiedBytes,durationSeconds,qualityBps:Number(env.SIGMA_MIN_QUALITY_BPS||7000),issuedAt,expiresAt:issuedAt+600,nonce:nonce.toString()};
 const signature=await signer.signTypedData(networkProofDomain(config.chainId,config.tokenAddress),NETWORK_PROOF_TYPES,proof);
 const dailyCap=Number(env.SIGMA_DIRECT_DAILY_MAX_BYTES)||Number.MAX_SAFE_INTEGER,dayStart=now()-86400;
 const lock=await env.SIGMA_DB.prepare("UPDATE network_tasks SET status='verified' WHERE task_id=? AND status='pending' AND expires_at>=?").bind(taskId,now()).run();
 if(!lock.meta?.changes)return fail("Network task was already consumed.",409);
 let inserted;
 try{
  // One statement, so concurrent completions cannot exceed the daily issuance cap.
  inserted=await env.SIGMA_DB.prepare("INSERT INTO network_proofs (task_id,wallet,verified_bytes,duration_seconds,quality_bps,issued_at,expires_at,nonce,verifier,signature,evidence_ref,status,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,'signed',? WHERE (SELECT COALESCE(SUM(CAST(verified_bytes AS INTEGER)),0) FROM network_proofs WHERE evidence_ref LIKE 'server-measured:%' AND status!='expired' AND created_at>?)+?<=?")
   .bind(taskId,wallet,String(verifiedBytes),durationSeconds,proof.qualityBps,proof.issuedAt,proof.expiresAt,proof.nonce,address,signature,DIRECT_EVIDENCE+row.digest,now(),dayStart,verifiedBytes,dailyCap).run();
 }catch(error){
  await env.SIGMA_DB.prepare("UPDATE network_tasks SET status='pending' WHERE task_id=? AND status='verified'").bind(taskId).run();
  if(String(error).includes("UNIQUE"))return fail("A proof already exists for this task.",409);
  throw error;
 }
 if(!inserted.meta?.changes){
  await env.SIGMA_DB.prepare("UPDATE network_tasks SET status='pending' WHERE task_id=? AND status='verified'").bind(taskId).run();
  return fail("The daily auditor-free mining limit is reached. Try again later.",429);
 }
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)")
  .bind(id(),address,"network.proof.signed",taskId,JSON.stringify({wallet,verifiedBytes,durationSeconds,auditors:[],evidenceRef:DIRECT_EVIDENCE+row.digest,signatureScheme:"EIP712-verifier-only"}),now()).run();
  const paid=await settleProof(env,config,taskId);
 return json({taskId,wallet,verifiedBytes,txHash:paid.txHash,payoutError:paid.error||null},201);
}

// Public, secret-free report of everything a payout depends on.
async function networkReadiness(env){
 const blockers=[];let signer=null,sponsor=null,sponsorKaia=null,signerAuthorised=false,siloLinked=false;
 try{
  const config=chainConfig(env);
  signer=new Wallet(env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY).address;
  if(env.SIGMA_NETWORK_VERIFIER_ADDRESS&&getAddress(env.SIGMA_NETWORK_VERIFIER_ADDRESS)!==signer)blockers.push("The verifier secret does not match SIGMA_NETWORK_VERIFIER_ADDRESS.");
  signerAuthorised=await tokenRead(config,"verifiers(address)",signer)===1n;
  if(!signerAuthorised)blockers.push("The token owner must authorise the server signer "+signer+" (open /authorize.html).");
  siloLinked=await tokenRead(config,"bandwidthSilo()","0x")!==0n;
  if(!siloLinked)blockers.push("No bandwidth silo is linked to the token.");
  sponsor=sponsorWallet(env,config).address;
  const response=await fetch(config.rpcUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_getBalance",params:[sponsor,"latest"]}),signal:AbortSignal.timeout(8000)});
  const balance=BigInt((await response.json()).result);
  sponsorKaia=Number(balance/10n**14n)/10000;
  if(balance<10n**17n)blockers.push("Fund the gas sponsor "+sponsor+" with KAIA (balance "+sponsorKaia+").");
 }catch(error){
  blockers.push(error instanceof HttpError?error.message:"Could not read the chain. Try again shortly.");
 }
 return json({ready:!blockers.length,blockers,signer,signerAuthorised,siloLinked,sponsor,sponsorKaia,auditorsSkipped:skipAuditors(env)});
}

// Gasless staking: stake, withdraw, claim and fund are signed by the user and paid for by the sponsor.
let relayer=null,relayerKey="";
function stakingRelayer(env){
 const config=chainConfig(env),pool=env.SIGMA_POOL_ADDRESS;
 if(!pool)throw new HttpError("Gasless staking is not configured: set SIGMA_POOL_ADDRESS.",503);
 const wallet=sponsorWallet(env,config);
 if(!wallet)throw new HttpError("Gas sponsor is not configured.",503);
 const key=[pool,config.chainId,config.rpcUrl,wallet.address].join();
 if(key!==relayerKey){relayer=relayerCore.createRelayer({wallet,pools:[pool]});relayerKey=key;}
 return relayer;
}
async function relay(action){
 try{return json(await action());}
 catch(error){if(error.status&&!(error instanceof HttpError))return fail(error.message,error.status);throw error;}
}
function relayInfo(request,env){
 const url=new URL(request.url);
 return relay(()=>stakingRelayer(env).forwardInfo(url.searchParams.get("pool"),url.searchParams.get("from")));
}
async function relayForward(request,env){
 const body=await bodyOf(request),service=stakingRelayer(env);
 await rateLimit(env,"relay-day",Number(env.SIGMA_SPONSOR_DAILY_TX||500),86400);
 return relay(()=>service.forward(body));
}

// [method, handler, requests allowed per client per minute]
const ROUTES={
 "/api/network/readiness":{GET:[(request,env)=>networkReadiness(env),30]},
 "/api/network/gateways":{GET:[(request,env)=>listAuditorGateways(env),120]},
 "/api/network/gateways/register":{POST:[registerAuditorGateway,60]},
 "/api/network/challenge":{POST:[networkChallenge,20]},
 "/api/network/tasks":{POST:[createNetworkTask,20]},
 "/api/network/tasks/status":{GET:[networkTaskStatus,120]},
 "/api/network/prepare":{POST:[prepareNetworkProof,60]},
 "/api/network/attest":{POST:[attestNetworkTask,60]},
 "/api/network/deliver":{POST:[deliverData,600]},
 "/api/network/complete":{POST:[completeDelivery,30]},
 "/api/network/renew":{POST:[renewNetworkProof,10]},
 "/api/relay/forward-info":{GET:[relayInfo,60]},
 "/api/relay/forward":{POST:[relayForward,10]},
 "/api/contributions/challenge":{POST:[issueChallenge,30]},
 "/api/contributions":{POST:[submitContribution,20]},
 "/api/contributions/mine":{POST:[listMyContributions,20]},
 "/api/payouts/musd/challenge":{POST:[musdPayoutChallenge,20]},
 "/api/payouts/musd/wallet":{GET:[musdPayoutWalletStatus,120],POST:[registerMusdPayoutWallet,20]},
 "/api/admin/contributions/pending":{POST:[listPendingContributions,60]},
 "/api/admin/contributions/review":{POST:[reviewContribution,60]},
};
function withCors(response,origin){
 if(!APP_ORIGINS.includes(origin))return response;
 response.headers.set("access-control-allow-origin",origin);
 response.headers.set("vary","origin");
 return response;
}
async function route(request,env,path){
 if(request.method==="GET"&&path==="/api/health"){
  let database="ok";try{await env.SIGMA_DB.prepare("SELECT 1 FROM network_tasks LIMIT 1").first();}catch{database="unavailable";}
  return json({service:"sigma-platform-api",status:database==="ok"?"ok":"degraded",database,miningMode:"network-data",cpuMining:"disabled",contributionRewards:"disabled",cashRedemption:"disabled"},database==="ok"?200:503);
 }
 if(request.method==="GET"&&path==="/api/network/status"){
  const auditors=(env.SIGMA_NETWORK_AUDITOR_ADDRESSES||"").split(",").map(x=>x.trim()).filter(x=>isAddress(x));
  const skip=skipAuditors(env);
  return json({mode:"network-data",cpuMining:false,requiredAuditors:skip?0:2,auditorsSkipped:skip,verifierConfigured:!!env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY&&!!env.SIGMA_TOKEN_ADDRESS,
   auditorsConfigured:skip||auditors.length===2&&new Set(auditors.map(x=>x.toLowerCase())).size===2,authorizedAuditors:auditors.map(getAddress),
   chainId:Number(env.SIGMA_CHAIN_ID||8217),tokenAddress:isAddress(env.SIGMA_TOKEN_ADDRESS||"")?getAddress(env.SIGMA_TOKEN_ADDRESS):null});
 }
 const entry=ROUTES[path];
 if(!entry)return fail("Route not found.",404);
 if(!entry[request.method])return fail("Method not allowed.",405);
 const [handler,perMinute]=entry[request.method];
 await rateLimit(env,path+":"+(request.headers.get("cf-connecting-ip")||"unknown"),perMinute,60);
 return await handler(request,env);
}
export async function onRequest(context){
 const {request,env}=context,origin=request.headers.get("origin");
 if(request.method==="OPTIONS")return withCors(new Response(null,{status:204,headers:{"access-control-allow-methods":"GET,POST,OPTIONS","access-control-allow-headers":"content-type","access-control-max-age":"86400"}}),origin);
 if(!env.SIGMA_DB)return withCors(fail("SIGMA_DB D1 binding is not configured.",503),origin);
 const path=new URL(request.url).pathname.replace(/\/+$/,"")||"/";
 try{return withCors(await route(request,env,path),origin);}
 catch(error){
  if(error instanceof HttpError)return withCors(fail(error.message,error.status),origin);
  console.error("Unhandled API error",path,error?.stack||error); // details stay in server logs
  return withCors(fail("Request failed. Try again shortly.",500),origin);
 }
}
