import { verifyMessage, getAddress, isAddress, Wallet, id as ethersId } from "ethers";
const json = (data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const fail=(message,status=400)=>json({error:message},status);
const now=()=>Math.floor(Date.now()/1000);
const id=()=>crypto.randomUUID();
function walletAddress(value){if(typeof value!=="string"||!isAddress(value))throw new Error("A valid EVM wallet address is required.");return getAddress(value);}
async function bodyOf(request){try{return await request.json();}catch{throw new Error("Request body must be valid JSON.");}}
async function issueChallenge(request,env){
 const body=await bodyOf(request), wallet=walletAddress(body.wallet), purpose=body.purpose==="admin"?"admin":"contribution";
 const challengeId=id(), expires=now()+300, origin=new URL(request.url).origin;
 const message=["SIGMA Platform wallet authorization","Origin: "+origin,"Wallet: "+wallet,"Purpose: "+purpose,"Challenge: "+challengeId,"Expires: "+expires,"Sign this message only to authorize this requested action."].join("\n");
 await env.SIGMA_DB.prepare("INSERT INTO wallet_challenges (id,wallet,purpose,message,expires_at,created_at) VALUES (?,?,?,?,?,?)").bind(challengeId,wallet,purpose,message,expires,now()).run();
 return json({challengeId,message,expiresAt:expires});
}
async function consumeChallenge(env,challengeId,wallet,purpose,signature){
 if(typeof challengeId!=="string"||typeof signature!=="string"||signature.length>1024)throw new Error("Challenge and wallet signature are required.");
 const row=await env.SIGMA_DB.prepare("SELECT * FROM wallet_challenges WHERE id=? AND wallet=? AND purpose=?").bind(challengeId,wallet,purpose).first();
 if(!row||row.used_at||row.expires_at<now())throw new Error("Challenge is missing, expired, or already used.");
 let signer;try{signer=getAddress(verifyMessage(row.message,signature));}catch{throw new Error("Wallet signature is invalid.");}
 if(signer!==wallet)throw new Error("Signature does not match the requested wallet.");
 const result=await env.SIGMA_DB.prepare("UPDATE wallet_challenges SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>=?").bind(now(),challengeId,now()).run();
 if(!result.meta?.changes)throw new Error("Challenge was already consumed. Request a new challenge.");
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


function networkReceiptMessage(p) {
 return ["SIGMA NETWORK AUDIT RECEIPT","Task ID: "+p.taskId,"Miner: "+p.wallet,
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
async function attestNetworkTask(request,env) {
 const body=await bodyOf(request),wallet=walletAddress(body.wallet),taskId=String(body.taskId||"");
 const task=await env.SIGMA_DB.prepare("SELECT * FROM network_tasks WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 if(!task||task.status!=="pending"||task.expires_at<now())return fail("Network task is missing, expired, or already consumed.",409);
 const verifiedBytes=Number(body.verifiedBytes),durationSeconds=Number(body.durationSeconds),qualityBps=Number(body.qualityBps),observedAt=Number(body.observedAt);
 const evidenceRef=typeof body.evidenceRef==="string"?body.evidenceRef.trim():"";
 if(!Number.isSafeInteger(verifiedBytes)||verifiedBytes<1||verifiedBytes>Number(env.SIGMA_MAX_PROOF_BYTES||1073741824))return fail("Verified bytes exceed the allowed task limit.");
 if(!Number.isInteger(durationSeconds)||durationSeconds<Number(env.SIGMA_MIN_SESSION_SECONDS||60)||durationSeconds>86400)return fail("Network session duration is below the policy threshold.");
 if(!Number.isInteger(qualityBps)||qualityBps<Number(env.SIGMA_MIN_QUALITY_BPS||7000)||qualityBps>10000)return fail("Network quality is below the policy threshold.");
 if(!Number.isSafeInteger(observedAt)||Math.abs(now()-observedAt)>300)return fail("Network measurement is stale.");
 let evidenceUrl;try{evidenceUrl=new URL(evidenceRef);if(evidenceUrl.protocol!=="https:"||evidenceUrl.username||evidenceUrl.password)throw new Error();}catch{return fail("A durable HTTPS evidence reference is required.");}
 const evidenceHosts=new Set((env.SIGMA_NETWORK_EVIDENCE_HOSTS||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean));
 if(!evidenceHosts.size)return fail("Trusted network evidence hosts are not configured.",503);
 if(!evidenceHosts.has(evidenceUrl.hostname.toLowerCase()))return fail("Evidence host is not on the trusted network evidence allowlist.",403);
 const allow=new Set((env.SIGMA_NETWORK_AUDITOR_ADDRESSES||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean));
 const receipts=Array.isArray(body.auditorReceipts)?body.auditorReceipts:[];
 if(receipts.length<2||receipts.length>4)return fail("Two to four independent auditor signatures are required.");
 const receipt={taskId,wallet,verifiedBytes,durationSeconds,qualityBps,evidenceRef,observedAt};
 const message=networkReceiptMessage(receipt),seen=new Set();
 for(const item of receipts){
  let auditor;try{auditor=getAddress(String(item.auditor||""));}catch{return fail("Invalid auditor address.");}
  if(!allow.has(auditor.toLowerCase())||seen.has(auditor.toLowerCase())||auditor.toLowerCase()===wallet.toLowerCase())return fail("Auditor is not authorised, is duplicated, or is the miner.",403);
  let recovered;try{recovered=getAddress(verifyMessage(message,String(item.signature||"")));}catch{return fail("Auditor receipt signature is invalid.");}
  if(recovered!==auditor)return fail("Auditor signature does not match the receipt.",403);
  seen.add(auditor.toLowerCase());
 }
 if(!env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY||!env.SIGMA_TOKEN_ADDRESS)return fail("Network proof signer and SIGMA token are not configured.",503);
 const chainId=Number(env.SIGMA_CHAIN_ID||8217);
 if(![8217,1001].includes(chainId))return fail("Network proof signing is restricted to Kaia Mainnet or Kairos.",503);
 const tokenAddress=walletAddress(env.SIGMA_TOKEN_ADDRESS);
 const verifier=new Wallet(env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY),verifierAddress=await verifier.getAddress();
 await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='expired' WHERE wallet=? AND status='signed' AND expires_at<=?").bind(wallet,now()).run();
 const rpcUrl=env.SIGMA_RPC_URL||(chainId===8217?"https://public-en.node.kaia.io":"https://public-en-kairos.node.kaia.io");
 const callData=ethersId("networkNonces(address)").slice(0,10)+wallet.toLowerCase().slice(2).padStart(64,"0");
 const rpcResponse=await fetch(rpcUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_call",params:[{to:tokenAddress,data:callData},"latest"]})});
 const rpcResult=await rpcResponse.json().catch(()=>({}));
 if(!rpcResponse.ok||typeof rpcResult.result!=="string"||!/^0x[0-9a-f]+$/i.test(rpcResult.result))return fail("Could not read the current on-chain network proof nonce.",503);
 const issuedAt=now(),expiresAt=issuedAt+300;
 const proof={taskId,miner:wallet,verifiedBytes,durationSeconds,qualityBps,issuedAt,expiresAt,nonce:BigInt(rpcResult.result)};
 const domain={name:"SIGMA",version:"1",chainId,verifyingContract:tokenAddress};
 const types={NetworkProof:[
  {name:"taskId",type:"bytes32"},{name:"miner",type:"address"},{name:"verifiedBytes",type:"uint256"},
  {name:"durationSeconds",type:"uint32"},{name:"qualityBps",type:"uint16"},{name:"issuedAt",type:"uint64"},
  {name:"expiresAt",type:"uint64"},{name:"nonce",type:"uint256"}]};
 const signature=await verifier.signTypedData(domain,types,proof);
 const responseProof={...proof,nonce:proof.nonce.toString()};
 const lock=await env.SIGMA_DB.prepare("UPDATE network_tasks SET status='verified' WHERE task_id=? AND status='pending' AND expires_at>=?").bind(taskId,now()).run();
 if(!lock.meta?.changes)return fail("Network task was already consumed.",409);
 await env.SIGMA_DB.prepare("INSERT INTO network_proofs (task_id,wallet,verified_bytes,duration_seconds,quality_bps,issued_at,expires_at,nonce,verifier,signature,evidence_ref,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'signed',?)")
  .bind(taskId,wallet,String(verifiedBytes),durationSeconds,qualityBps,issuedAt,expiresAt,String(proof.nonce),verifierAddress,signature,evidenceRef,issuedAt).run();
 for(const item of receipts){const auditor=getAddress(item.auditor);await env.SIGMA_DB.prepare("INSERT INTO network_attestations (task_id,auditor,receipt_message,signature,created_at) VALUES (?,?,?,?,?)").bind(taskId,auditor,message,item.signature,issuedAt).run();}
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)")
  .bind(id(),verifierAddress,"network.proof.signed",taskId,JSON.stringify({wallet,verifiedBytes,durationSeconds,qualityBps,auditors:[...seen],evidenceRef}),issuedAt).run();
 return json({taskId,wallet,verifiedBytes,durationSeconds,qualityBps,issuedAt,expiresAt,nonce:proof.nonce.toString(),proof:responseProof,verifier:verifierAddress,
  chainId,tokenAddress,signature,method:"submitNetworkProof",message:"Two auditor signatures verified. Submit this short-lived proof to the SIGMA contract."},201);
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
 if(!contributionId||!evidenceRef)return fail("Contribution ID and independent evidence reference are required.");
 let evidenceUrl;try{evidenceUrl=new URL(evidenceRef);if(evidenceUrl.protocol!=="https:"||evidenceUrl.username||evidenceUrl.password)throw new Error();}catch{return fail("A durable HTTPS evidence reference is required.");}
 const evidenceHosts=new Set((env.SIGMA_NETWORK_EVIDENCE_HOSTS||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean));
 if(!evidenceHosts.size)return fail("Trusted contribution evidence hosts are not configured.",503);
 if(!evidenceHosts.has(evidenceUrl.hostname.toLowerCase()))return fail("Evidence host is not on the trusted contribution evidence allowlist.",403);
 if(decision==="verified"&&(!Number.isSafeInteger(eligibleBytes)||eligibleBytes<0))return fail("eligibleBytes must be a non-negative safe integer.");
 const row=await env.SIGMA_DB.prepare("SELECT * FROM contributions WHERE id=?").bind(contributionId).first();
 if(!row)return fail("Contribution not found.",404);
 if(row.verification_status!=="pending")return fail("Only pending contributions can be reviewed.",409);
 if(decision==="verified"&&eligibleBytes>row.reported_bytes)return fail("Eligible bytes cannot exceed the submitted byte count.");
 const result=await env.SIGMA_DB.prepare("UPDATE contributions SET verification_status=?,eligible_bytes=?,evidence_ref=?,verifier_wallet=?,verification_note=?,verified_at=? WHERE id=? AND verification_status='pending'").bind(decision,decision==="verified"?eligibleBytes:0,evidenceRef,wallet,note,now(),contributionId).run();
 if(!result.meta?.changes)return fail("Contribution was already reviewed.",409);
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),wallet,"contribution.reviewed",contributionId,JSON.stringify({decision,eligibleBytes:decision==="verified"?eligibleBytes:0,evidenceRef,note}),now()).run();
 return json({id:contributionId,verificationStatus:decision,eligibleBytes:decision==="verified"?eligibleBytes:0,rewardAtoms:"0",message:"Verification recorded. Contribution reward issuance remains disabled pending a separately audited reward and supply-control design."});
}
export async function onRequest(context){
 const {request,env}=context;if(!env.SIGMA_DB)return fail("SIGMA_DB D1 binding is not configured.",503);
 const path=new URL(request.url).pathname.replace(/\/+$/,"")||"/";
 try{
  if(request.method==="GET"&&path==="/api/health")return json({service:"sigma-platform-api",status:"ok",miningMode:"network-data",cpuMining:"disabled",contributionRewards:"disabled",cashRedemption:"disabled"});
  if(request.method==="GET"&&path==="/api/network/status")return json({mode:"network-data",cpuMining:false,requiredAuditors:2,verifierConfigured:!!env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY&&!!env.SIGMA_TOKEN_ADDRESS,auditorsConfigured:(env.SIGMA_NETWORK_AUDITOR_ADDRESSES||"").split(",").filter(Boolean).length>=2,chainId:Number(env.SIGMA_CHAIN_ID||8217)});
  if(request.method==="POST"&&path==="/api/network/challenge")return await networkChallenge(request,env);
  if(request.method==="POST"&&path==="/api/network/tasks")return await createNetworkTask(request,env);
  if(request.method==="POST"&&path==="/api/network/attest")return await attestNetworkTask(request,env);
  if(request.method==="POST"&&path==="/api/contributions/challenge")return await issueChallenge(request,env);
  if(request.method==="POST"&&path==="/api/payouts/musd/challenge")return await musdPayoutChallenge(request,env);
  if(request.method==="GET"&&path==="/api/payouts/musd/wallet")return await musdPayoutWalletStatus(request,env);
  if(request.method==="POST"&&path==="/api/payouts/musd/wallet")return await registerMusdPayoutWallet(request,env);
  if(request.method==="POST"&&path==="/api/contributions")return await submitContribution(request,env);
  if(request.method==="POST"&&path==="/api/admin/contributions/pending")return await listPendingContributions(request,env);
  if(request.method==="POST"&&path==="/api/admin/contributions/review")return await reviewContribution(request,env);
  return fail("Route not found.",404);
 }catch(error){return fail(error?.message||"Request failed.",400);}
}
