import { verifyMessage, getAddress, isAddress, Wallet, id as ethersId } from "ethers";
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
// Signs a short-lived on-chain proof for an audited measurement.
async function signProof(env,config,measurement){
 const verifier=new Wallet(env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY),verifierAddress=await verifier.getAddress();
 if(!await tokenRead(config,"verifiers(address)",verifierAddress))throw new HttpError("The API signer is not an authorised verifier on the SIGMA contract.",503);
 if(await tokenRead(config,"usedTaskIds(bytes32)",measurement.taskId))throw new HttpError("This task has already been rewarded on-chain.",409);
 const nonce=await tokenRead(config,"networkNonces(address)",measurement.wallet);
 const issuedAt=now()-15,expiresAt=issuedAt+600; // backdated: block time can trail server time
 const proof={taskId:measurement.taskId,miner:measurement.wallet,verifiedBytes:measurement.verifiedBytes,durationSeconds:measurement.durationSeconds,qualityBps:measurement.qualityBps,issuedAt,expiresAt,nonce:Number(nonce)};
 const domain={name:"SIGMA",version:"1",chainId:config.chainId,verifyingContract:config.tokenAddress};
 const types={NetworkProof:[
  {name:"taskId",type:"bytes32"},{name:"miner",type:"address"},{name:"verifiedBytes",type:"uint256"},
  {name:"durationSeconds",type:"uint32"},{name:"qualityBps",type:"uint16"},{name:"issuedAt",type:"uint64"},
  {name:"expiresAt",type:"uint64"},{name:"nonce",type:"uint256"}]};
 return {proof,signature:await verifier.signTypedData(domain,types,proof),verifierAddress};
}
// Only one unexpired proof per wallet nonce can exist. Settle older rows first.
async function releaseStaleProofs(env,config,wallet){
 const nonce=await tokenRead(config,"networkNonces(address)",wallet);
 await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='confirmed' WHERE wallet=? AND status IN ('signed','submitted') AND CAST(nonce AS INTEGER)<?").bind(wallet,Number(nonce)).run();
 await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='expired' WHERE wallet=? AND status='signed' AND expires_at<=?").bind(wallet,now()).run();
 const active=await env.SIGMA_DB.prepare("SELECT task_id,expires_at FROM network_proofs WHERE wallet=? AND status IN ('signed','submitted')").bind(wallet).first();
 if(active)throw new HttpError("This wallet already has an unsubmitted proof (task "+active.task_id+"). Submit it or wait for it to expire.",409);
}
function proofResponse(config,signed,status=201){
 return json({taskId:signed.proof.taskId,wallet:signed.proof.miner,verifiedBytes:signed.proof.verifiedBytes,durationSeconds:signed.proof.durationSeconds,qualityBps:signed.proof.qualityBps,issuedAt:signed.proof.issuedAt,expiresAt:signed.proof.expiresAt,nonce:signed.proof.nonce,proof:signed.proof,verifier:signed.verifierAddress,
  chainId:config.chainId,tokenAddress:config.tokenAddress,signature:signed.signature,method:"submitNetworkProof",message:"Two auditor signatures verified. Submit this short-lived proof to the SIGMA contract."},status);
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
 if(durationSeconds>observedAt-task.issued_at+30)return fail("Session duration is longer than the task has existed.");
 if(evidenceRef.length>500)return fail("Evidence reference is too long.");
 try{const u=new URL(evidenceRef);if(u.protocol!=="https:")throw new Error();}catch{return fail("A durable HTTPS evidence reference is required.");}
 const config=chainConfig(env);
 const allow=new Set((env.SIGMA_NETWORK_AUDITOR_ADDRESSES||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean));
 const receipts=Array.isArray(body.auditorReceipts)?body.auditorReceipts:[];
 if(receipts.length<2||receipts.length>4)return fail("Two to four independent auditor signatures are required.");
 const receipt={chainId:config.chainId,tokenAddress:config.tokenAddress,taskId,wallet,verifiedBytes,durationSeconds,qualityBps,evidenceRef,observedAt};
 const message=networkReceiptMessage(receipt),seen=new Set(),checked=[];
 for(const item of receipts){
  let auditor;try{auditor=getAddress(String(item?.auditor||""));}catch{return fail("Invalid auditor address.");}
  if(!allow.has(auditor.toLowerCase())||seen.has(auditor.toLowerCase()))return fail("Auditor is not authorised or is duplicated.",403);
  if(auditor===wallet)return fail("A miner cannot audit their own task.",403);
  let recovered;try{recovered=getAddress(verifyMessage(message,String(item.signature||"")));}catch{return fail("Auditor receipt signature is invalid.");}
  if(recovered!==auditor)return fail("Auditor signature does not match the receipt.",403);
  seen.add(auditor.toLowerCase());checked.push({auditor,signature:String(item.signature)});
 }
 await releaseStaleProofs(env,config,wallet);
 const signed=await signProof(env,config,receipt),db=env.SIGMA_DB,at=now();
 // One D1 transaction: the task can never be marked verified without its proof being stored.
 try{await db.batch([
  db.prepare("INSERT INTO network_proofs (task_id,wallet,verified_bytes,duration_seconds,quality_bps,issued_at,expires_at,nonce,verifier,signature,evidence_ref,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'signed',?)")
   .bind(taskId,wallet,String(verifiedBytes),durationSeconds,qualityBps,signed.proof.issuedAt,signed.proof.expiresAt,String(signed.proof.nonce),signed.verifierAddress,signed.signature,evidenceRef,at),
  db.prepare("UPDATE network_tasks SET status='verified' WHERE task_id=? AND status='pending'").bind(taskId),
  ...checked.map(item=>db.prepare("INSERT INTO network_attestations (task_id,auditor,receipt_message,signature,created_at) VALUES (?,?,?,?,?)").bind(taskId,item.auditor,message,item.signature,at)),
  db.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)")
   .bind(id(),signed.verifierAddress,"network.proof.signed",taskId,JSON.stringify({wallet,verifiedBytes,durationSeconds,qualityBps,auditors:[...seen],evidenceRef}),at)
 ]);}catch(error){if(String(error).includes("UNIQUE"))return fail("Network task was already consumed or another proof is active.",409);throw error;}
 return proofResponse(config,signed);
}
// Lets the miner (or node) retrieve the signed proof. Public by design: a proof only ever mints to its own miner.
async function networkTaskStatus(request,env){
 const url=new URL(request.url),wallet=walletAddress(url.searchParams.get("wallet")||""),taskId=String(url.searchParams.get("taskId")||"");
 const task=await env.SIGMA_DB.prepare("SELECT task_id,wallet,issued_at,expires_at,status FROM network_tasks WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 if(!task)return fail("Network task not found.",404);
 const row=await env.SIGMA_DB.prepare("SELECT * FROM network_proofs WHERE task_id=?").bind(taskId).first();
 const result={taskId,wallet,issuedAt:task.issued_at,expiresAt:task.expires_at,status:task.status==="pending"&&task.expires_at<now()?"expired":task.status,proof:null};
 if(row){
  const live=row.expires_at>now()&&(row.status==="signed"||row.status==="submitted");
  result.proofStatus=row.status==="signed"&&!live?"expired":row.status;
  if(live){result.proof={taskId,miner:wallet,verifiedBytes:Number(row.verified_bytes),durationSeconds:row.duration_seconds,qualityBps:row.quality_bps,issuedAt:row.issued_at,expiresAt:row.expires_at,nonce:Number(row.nonce)};
   result.verifier=row.verifier;result.signature=row.signature;}
 }
 return json(result);
}
// Re-issues an expired, unused proof from the already audited measurement (on-chain task IDs stay single-use).
async function renewNetworkProof(request,env){
 const body=await bodyOf(request),wallet=walletAddress(body.wallet),taskId=String(body.taskId||"");
 const row=await env.SIGMA_DB.prepare("SELECT * FROM network_proofs WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 if(!row||!["signed","expired"].includes(row.status))return fail("No renewable proof exists for this task.",404);
 if(row.expires_at>now()&&row.status==="signed")return fail("The current proof is still valid.",409);
 if(now()-row.created_at>86400)return fail("This measurement is more than 24 hours old and can no longer be renewed.",410);
 const config=chainConfig(env);
 await releaseStaleProofs(env,config,wallet);
 const signed=await signProof(env,config,{taskId,wallet,verifiedBytes:Number(row.verified_bytes),durationSeconds:row.duration_seconds,qualityBps:row.quality_bps});
 await env.SIGMA_DB.batch([
  env.SIGMA_DB.prepare("UPDATE network_proofs SET issued_at=?,expires_at=?,nonce=?,verifier=?,signature=?,status='signed' WHERE task_id=?").bind(signed.proof.issuedAt,signed.proof.expiresAt,String(signed.proof.nonce),signed.verifierAddress,signed.signature,taskId),
  env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),signed.verifierAddress,"network.proof.renewed",taskId,JSON.stringify({wallet}),now())
 ]);
 return proofResponse(config,signed);
}
// Signed, private history of a wallet's own contribution records.
async function listMyContributions(request,env){
 const body=await bodyOf(request),wallet=walletAddress(body.wallet);
 await consumeChallenge(env,body.challengeId,wallet,"contribution",body.signature);
 const rows=await env.SIGMA_DB.prepare("SELECT id,source,reported_bytes,eligible_bytes,verification_status,submitted_at,verified_at FROM contributions WHERE wallet=? ORDER BY submitted_at DESC LIMIT 100").bind(wallet).all();
 return json({items:rows.results||[]});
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
 const note=typeof body.note==="string"?body.note.trim().slice(0,1000):"", decision=body.decision==="reject"?"rejected":body.decision==="verify"?"verified":null;
 const eligibleBytes=Number(body.eligibleBytes);
 if(!decision)return fail("decision must be 'verify' or 'reject'.");
 if(!contributionId||!evidenceRef)return fail("Contribution ID and independent evidence reference are required.");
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
// [method, handler, requests allowed per client per minute]
const ROUTES={
 "/api/network/challenge":{POST:[networkChallenge,20]},
 "/api/network/tasks":{POST:[createNetworkTask,20]},
 "/api/network/tasks/status":{GET:[networkTaskStatus,120]},
 "/api/network/attest":{POST:[attestNetworkTask,60]},
 "/api/network/renew":{POST:[renewNetworkProof,10]},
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
 if(request.method==="GET"&&path==="/api/network/status")return json({mode:"network-data",cpuMining:false,requiredAuditors:2,verifierConfigured:!!env.SIGMA_NETWORK_VERIFIER_PRIVATE_KEY&&!!env.SIGMA_TOKEN_ADDRESS,auditorsConfigured:(env.SIGMA_NETWORK_AUDITOR_ADDRESSES||"").split(",").filter(x=>isAddress(x.trim())).length>=2,chainId:Number(env.SIGMA_CHAIN_ID||8217),tokenAddress:isAddress(env.SIGMA_TOKEN_ADDRESS||"")?getAddress(env.SIGMA_TOKEN_ADDRESS):null});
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
