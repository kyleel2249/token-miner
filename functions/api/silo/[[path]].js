import { verifyMessage, getAddress, isAddress } from "ethers";
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const fail=(message,status=400)=>json({error:message},status);
const now=()=>Math.floor(Date.now()/1000);
const id=()=>crypto.randomUUID();
const walletOf=value=>{if(typeof value!=="string"||!isAddress(value))throw new Error("A valid EVM wallet address is required.");return getAddress(value);};
async function bodyOf(request){try{return await request.json();}catch{throw new Error("Request body must be valid JSON.");}}
async function challenge(request,env){
 const b=await bodyOf(request),wallet=walletOf(b.wallet),action=String(b.action||"");
 if(!["credit","redeem"].includes(action))return fail("Silo action must be credit or redeem.");
 const challengeId=id(),expires=now()+300;
 const message=["SIGMA BANDWIDTH SILO AUTHORIZATION","Origin: "+new URL(request.url).origin,"Wallet: "+wallet,"Action: "+action,"Challenge: "+challengeId,"Expires: "+expires,"This signature authorizes a silo ledger operation only. It does not authorize token spending."].join("\n");
 await env.SIGMA_DB.prepare("INSERT INTO bandwidth_silo_challenges (id,wallet,action,message,expires_at,created_at) VALUES (?,?,?,?,?,?)").bind(challengeId,wallet,action,message,expires,now()).run();
 return json({challengeId,message,expiresAt:expires});
}
async function authorize(env,b){
 const wallet=walletOf(b.wallet),challengeId=String(b.challengeId||""),signature=String(b.signature||"");
 const row=await env.SIGMA_DB.prepare("SELECT * FROM bandwidth_silo_challenges WHERE id=? AND wallet=? AND action=?").bind(challengeId,wallet,b.action).first();
 if(!row||row.used_at||row.expires_at<now())throw new Error("Silo authorization is missing, expired, or already used.");
 let signer;try{signer=getAddress(verifyMessage(row.message,signature));}catch{throw new Error("Invalid wallet signature.");}
 if(signer!==wallet)throw new Error("Wallet signature does not match.");
 const used=await env.SIGMA_DB.prepare("UPDATE bandwidth_silo_challenges SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>=?").bind(now(),challengeId,now()).run();
 if(!used.meta?.changes)throw new Error("Silo authorization was already consumed.");
 return wallet;
}
async function balance(request,env){
 const wallet=walletOf(new URL(request.url).searchParams.get("wallet")||"");
 const row=await env.SIGMA_DB.prepare("SELECT COALESCE(SUM(CASE WHEN entry_type IN ('credit','redemption_release','adjustment') THEN CAST(bytes_delta AS INTEGER) ELSE -CAST(bytes_delta AS INTEGER) END),0) AS available_bytes FROM bandwidth_silo_ledger WHERE wallet=? AND status IN ('available','released')").bind(wallet).first();
 const reserved=await env.SIGMA_DB.prepare("SELECT COALESCE(SUM(CAST(bytes_requested AS INTEGER)),0) AS reserved_bytes FROM bandwidth_silo_redemptions WHERE wallet=? AND delivery_status IN ('queued','fulfilling')").bind(wallet).first();
 const history=await env.SIGMA_DB.prepare("SELECT id,bytes_requested,delivery_status,provider_ref,delivery_evidence_ref,created_at,updated_at FROM bandwidth_silo_redemptions WHERE wallet=? ORDER BY created_at DESC LIMIT 25").bind(wallet).all();
 return json({wallet,unit:"bytes",availableBytes:String(row?.available_bytes||0),reservedBytes:String(reserved?.reserved_bytes||0),redemptions:history.results||[],redemptionMode:"provider-fulfilled",physicalBandwidthStored:false});
}
async function credit(request,env){
 const b=await bodyOf(request);b.action="credit";const wallet=await authorize(env,b);
 const taskId=String(b.taskId||"");
 if(!/^0x[0-9a-f]{64}$/i.test(taskId))return fail("A valid verified network task ID is required.");
 const proof=await env.SIGMA_DB.prepare("SELECT task_id,wallet,verified_bytes,evidence_ref,status FROM network_proofs WHERE task_id=? AND wallet=?").bind(taskId,wallet).first();
 if(!proof||proof.status!=="confirmed")return fail("Only an on-chain-confirmed network proof can be credited to the silo.",409);
 const bytes=BigInt(proof.verified_bytes);if(bytes<=0n||bytes>9007199254740991n)return fail("Verified byte amount is outside the supported range.");
 const ledgerId=id(),created=now();
 const result=await env.SIGMA_DB.prepare("INSERT OR IGNORE INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,evidence_ref,created_at) VALUES (?,?, 'credit', ?,?,'available',?,?)").bind(ledgerId,wallet,bytes.toString(),"network-proof:"+taskId,proof.evidence_ref,created).run();
 if(!result.meta?.changes)return fail("This network proof has already been credited.",409);
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),wallet,"bandwidth_silo.credit",taskId,JSON.stringify({bytes:bytes.toString(),source:"confirmed-network-proof"}),created).run();
 return json({credited:true,bytes:bytes.toString(),unit:"bytes",sourceTaskId:taskId},201);
}
async function redeem(request,env){
 const b=await bodyOf(request);b.action="redeem";const wallet=await authorize(env,b);
 let bytes;try{bytes=BigInt(b.bytes);}catch{return fail("bytes must be a positive integer.");}
 if(bytes<=0n||bytes>9007199254740991n)return fail("Requested byte amount is outside the supported range.");
 const key=String(b.idempotencyKey||"");if(!/^[A-Za-z0-9:_-]{12,128}$/.test(key))return fail("A unique 12-128 character idempotencyKey is required.");
 const redemptionId=id(),ledgerId=id(),created=now();
 const reserve=await env.SIGMA_DB.prepare("INSERT INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,created_at) SELECT ?,?, 'redemption_reserve',?,?,'available',? WHERE COALESCE((SELECT SUM(CASE WHEN entry_type IN ('credit','redemption_release','adjustment') THEN CAST(bytes_delta AS INTEGER) ELSE -CAST(bytes_delta AS INTEGER) END) FROM bandwidth_silo_ledger WHERE wallet=? AND status IN ('available','released')),0)>=CAST(? AS INTEGER)").bind(ledgerId,wallet,bytes.toString(),"redemption:"+redemptionId,created,wallet,bytes.toString()).run();
 if(!reserve.meta?.changes)return fail("Insufficient available bandwidth credits.",409);
 try {
  await env.SIGMA_DB.batch([
   env.SIGMA_DB.prepare("INSERT INTO bandwidth_silo_redemptions (id,wallet,bytes_requested,delivery_status,idempotency_key,created_at,updated_at) VALUES (?,?,?,'queued',?,?,?)").bind(redemptionId,wallet,bytes.toString(),key,created,created),
   env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),wallet,"bandwidth_silo.redemption_queued",redemptionId,JSON.stringify({bytes:bytes.toString(),fulfillment:"requires-network-provider"}),created)
  ]);
 } catch(error) {
  await env.SIGMA_DB.prepare("INSERT INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,created_at) VALUES (?,?, 'redemption_release',?,?,'released',?)").bind(id(),wallet,bytes.toString(),"redemption-rollback:"+redemptionId,now()).run();
  throw error;
 }
 return json({redemptionId,bytes:bytes.toString(),unit:"bytes",status:"queued",message:"Credits reserved. A participating network provider must fulfill the equivalent data delivery; this API does not manufacture internet capacity."},202);
}
async function providerUpdate(request,env){
 const expected=String(env.SIGMA_BANDWIDTH_PROVIDER_SECRET||"");
 if(!expected)return fail("Bandwidth provider settlement is not configured.",503);
 if(request.headers.get("Authorization")!=="Bearer "+expected)return fail("Provider authorization failed.",403);
 const b=await bodyOf(request),redemptionId=String(b.redemptionId||""),status=String(b.status||"");
 if(!redemptionId||!["fulfilling","fulfilled","failed","cancelled"].includes(status))return fail("Invalid redemption update.");
 const row=await env.SIGMA_DB.prepare("SELECT * FROM bandwidth_silo_redemptions WHERE id=?").bind(redemptionId).first();
 if(!row)return fail("Redemption not found.",404);
 if(["fulfilled","failed","cancelled"].includes(row.delivery_status))return fail("Redemption is already terminal.",409);
 const providerRef=String(b.providerRef||"").slice(0,160);
 let evidence="";
 if(status==="fulfilled"){try{const u=new URL(String(b.evidenceRef||""));if(u.protocol!=="https:"||u.username||u.password)throw new Error();evidence=u.toString();}catch{return fail("Fulfillment requires durable HTTPS delivery evidence.");}}
 const stamp=now();
 await env.SIGMA_DB.prepare("UPDATE bandwidth_silo_redemptions SET delivery_status=?,provider_ref=?,delivery_evidence_ref=?,updated_at=? WHERE id=?").bind(status,providerRef,evidence,stamp,redemptionId).run();
 if(status==="failed"||status==="cancelled"){
  const release=await env.SIGMA_DB.prepare("INSERT OR IGNORE INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,created_at) VALUES (?,?, 'redemption_release',?,?,'released',?)").bind(id(),row.wallet,row.bytes_requested,"redemption-release:"+redemptionId,stamp).run();
  if(!release.meta?.changes)return fail("Redemption release was already applied.",409);
 }
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),"0x0000000000000000000000000000000000000000","bandwidth_silo.provider_update",redemptionId,JSON.stringify({status,providerRef,evidence}),stamp).run();
 return json({redemptionId,status,creditsRestored:status==="failed"||status==="cancelled",bytes:row.bytes_requested});
}
export async function onRequest({request,env}){
 if(!env.SIGMA_DB)return fail("SIGMA_DB D1 binding is not configured.",503);
 const path=new URL(request.url).pathname.replace(/\/+$/,"");
 try{
  if(request.method==="POST"&&path==="/api/silo/challenge")return await challenge(request,env);
  if(request.method==="GET"&&path==="/api/silo/balance")return await balance(request,env);
  if(request.method==="POST"&&path==="/api/silo/credit")return await credit(request,env);
  if(request.method==="POST"&&path==="/api/silo/redeem")return await redeem(request,env);
  if(request.method==="POST"&&path==="/api/silo/provider/update")return await providerUpdate(request,env);
  return fail("Not found.",404);
 }catch(error){return fail(String(error?.message||"Silo request failed.").slice(0,300),400);}
}
