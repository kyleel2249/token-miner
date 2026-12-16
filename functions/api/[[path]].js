import { verifyMessage, getAddress, isAddress } from "ethers";
const json = (data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const fail=(message,status=400)=>json({error:message},status);
const now=()=>Math.floor(Date.now()/1000);
const id=()=>crypto.randomUUID();
function walletAddress(value){if(typeof value!=="string"||!isAddress(value))throw new Error("A valid Kaia-compatible wallet address is required.");return getAddress(value);}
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
 const message=["SIGMA MetaMask USD payout destination authorization","Origin: "+origin,"Wallet: "+wallet,"Asset: MetaMask USD (mUSD)","Network: Linea Mainnet","Chain ID: "+chainId,"Challenge: "+challengeId,"Expires: "+expires,"This signature registers a payout destination only. It does not authorize token spending."].join("\\n");
 await env.SIGMA_DB.prepare("INSERT INTO musd_payout_challenges (id,wallet,chain_id,message,expires_at,created_at) VALUES (?,?,?,?,?,?)").bind(challengeId,wallet,chainId,message,expires,now()).run();
 return json({challengeId,message,expiresAt:expires,chainId,asset:"mUSD",network:"Linea Mainnet"});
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
\nasync function submitContribution(request,env){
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
 const note=typeof body.note==="string"?body.note.trim().slice(0,1000):"", decision=body.decision==="reject"?"rejected":"verified";
 const eligibleBytes=Number(body.eligibleBytes);
 if(!contributionId||!evidenceRef)return fail("Contribution ID and independent evidence reference are required.");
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
  if(request.method==="GET"&&path==="/api/health")return json({service:"sigma-platform-api",status:"ok",contributionRewards:"disabled",cashRedemption:"disabled"});
  if(request.method==="POST"&&path==="/api/contributions/challenge")return await issueChallenge(request,env);\n  if(request.method==="POST"&&path==="/api/payouts/musd/challenge")return await musdPayoutChallenge(request,env);\n  if(request.method==="POST"&&path==="/api/payouts/musd/wallet")return await registerMusdPayoutWallet(request,env);
  if(request.method==="POST"&&path==="/api/contributions")return await submitContribution(request,env);
  if(request.method==="POST"&&path==="/api/admin/contributions/pending")return await listPendingContributions(request,env);
  if(request.method==="POST"&&path==="/api/admin/contributions/review")return await reviewContribution(request,env);
  return fail("Route not found.",404);
 }catch(error){return fail(error?.message||"Request failed.",400);}
}
