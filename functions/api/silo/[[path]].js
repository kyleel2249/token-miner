import { verifyMessage, getAddress, isAddress, id as ethersId } from "ethers";
import { deliver, newPassToken, passHash, passByToken } from "../../lib/delivery.js";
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
const rpcUrlOf=env=>env.SIGMA_RPC_URL||(Number(env.SIGMA_CHAIN_ID||8217)===8217?"https://public-en.node.kaia.io":"https://public-en-kairos.node.kaia.io");
// Credits every verified proof that the token contract reports as mined but the ledger does not hold yet.
// No signature is needed: the chain is the evidence, and bytes can only go to the proof's own wallet.
async function reconcile(env,wallet){
 const token=String(env.SIGMA_TOKEN_ADDRESS||"");
 if(!isAddress(token))return;
 const pending=await env.SIGMA_DB.prepare("SELECT p.task_id,p.verified_bytes,p.evidence_ref FROM network_proofs p WHERE p.wallet=? AND p.status IN ('signed','submitted','confirmed') AND NOT EXISTS (SELECT 1 FROM bandwidth_silo_ledger l WHERE l.source_ref='network-proof:'||p.task_id) ORDER BY CASE p.status WHEN 'confirmed' THEN 0 ELSE 1 END,p.created_at DESC LIMIT 10").bind(wallet).all();
 for(const proof of pending.results||[]){
  const data=ethersId("usedTaskIds(bytes32)").slice(0,10)+String(proof.task_id).slice(2).padStart(64,"0");
  const response=await fetch(rpcUrlOf(env),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_call",params:[{to:token,data},"latest"]}),signal:AbortSignal.timeout(8000)});
  const result=response.ok?(await response.json()).result:null;
  if(typeof result!=="string"||!/^0x[0-9a-f]+$/i.test(result))throw new Error("Could not read the SIGMA contract.");
  if(BigInt(result)!==1n)continue;
  const stamp=now();
  await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='confirmed' WHERE task_id=? AND status IN ('signed','submitted')").bind(proof.task_id).run();
  const inserted=await env.SIGMA_DB.prepare("INSERT OR IGNORE INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,evidence_ref,created_at) VALUES (?,?,'credit',?,?,'available',?,?)").bind(id(),wallet,String(proof.verified_bytes),"network-proof:"+proof.task_id,proof.evidence_ref,stamp).run();
  if(inserted.meta?.changes)await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),wallet,"bandwidth_silo.auto_credit",proof.task_id,JSON.stringify({bytes:String(proof.verified_bytes),source:"usedTaskIds"}),stamp).run();
 }
}
// Balance reads can trigger chain lookups, so each client is limited per minute.
async function withinLimit(request,env){
 const start=now()-(now()%60),bucket="silo-balance:"+(request.headers.get("cf-connecting-ip")||"unknown");
 try{const row=await env.SIGMA_DB.prepare("INSERT INTO rate_limits (bucket,window_start,count) VALUES (?,?,1) ON CONFLICT(bucket,window_start) DO UPDATE SET count=count+1 RETURNING count").bind(bucket,start).first();return Number(row?.count)<=60;}
 catch(error){console.warn("Rate limiter unavailable:",error?.message);return true;}
}
async function balance(request,env){
 const wallet=walletOf(new URL(request.url).searchParams.get("wallet")||"");
 if(!await withinLimit(request,env))return fail("Too many requests. Wait a moment and try again.",429);
 // An RPC outage must never hide balances the ledger already holds.
 try{await reconcile(env,wallet);}catch(error){console.warn("Silo reconciliation deferred:",error?.message);}
 const mined=await env.SIGMA_DB.prepare("SELECT COALESCE(SUM(CAST(bytes_delta AS INTEGER)),0) AS mined_bytes FROM bandwidth_silo_ledger WHERE wallet=? AND entry_type='credit'").bind(wallet).first();
 const row=await env.SIGMA_DB.prepare("SELECT COALESCE(SUM(CASE WHEN entry_type IN ('credit','redemption_release','adjustment') THEN CAST(bytes_delta AS INTEGER) ELSE -CAST(bytes_delta AS INTEGER) END),0) AS available_bytes FROM bandwidth_silo_ledger WHERE wallet=? AND status IN ('available','released')").bind(wallet).first();
 const reserved=await env.SIGMA_DB.prepare("SELECT COALESCE(SUM(CAST(r.bytes_requested AS INTEGER)-COALESCE(p.bytes_used,0)),0) AS reserved_bytes FROM bandwidth_silo_redemptions r LEFT JOIN bandwidth_passes p ON p.redemption_id=r.id WHERE r.wallet=? AND delivery_status IN ('queued','fulfilling')").bind(wallet).first();
 const history=await env.SIGMA_DB.prepare("SELECT id,bytes_requested,delivery_status,provider_ref,delivery_evidence_ref,created_at,updated_at,(SELECT bytes_used FROM bandwidth_passes p WHERE p.redemption_id=bandwidth_silo_redemptions.id) AS bytes_used FROM bandwidth_silo_redemptions WHERE wallet=? ORDER BY created_at DESC LIMIT 25").bind(wallet).all();
 return json({wallet,unit:"bytes",availableBytes:String(row?.available_bytes||0),reservedBytes:String(reserved?.reserved_bytes||0),minedBytes:String(mined?.mined_bytes||0),redemptions:history.results||[],redemptionMode:"edge-delivered",physicalBandwidthStored:false});
}
async function confirmProof(request,env){
 const b=await bodyOf(request),taskId=String(b.taskId||""),txHash=String(b.txHash||"");
 if(!/^0x[0-9a-f]{64}$/i.test(taskId)||!/^0x[0-9a-f]{64}$/i.test(txHash))return fail("A valid task ID and transaction hash are required.");
 const proof=await env.SIGMA_DB.prepare("SELECT task_id,wallet,verified_bytes,status,tx_hash FROM network_proofs WHERE task_id=?").bind(taskId).first();
 if(!proof)return fail("Network proof not found.",404);
 if(proof.status==="confirmed"&&proof.tx_hash?.toLowerCase()===txHash.toLowerCase())return json({confirmed:true,taskId,txHash,verifiedBytes:proof.verified_bytes});
 if(!["signed","submitted"].includes(proof.status)&&!(proof.status==="confirmed"&&!proof.tx_hash))return fail("Only signed or submitted proofs can be confirmed.",409);
 const chainId=Number(env.SIGMA_CHAIN_ID||8217);
 const rpc=env.SIGMA_RPC_URL||(chainId===8217?"https://public-en.node.kaia.io":"https://public-en-kairos.node.kaia.io");
 const rpcCall=async(method,params)=>{const response=await fetch(rpc,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});const data=await response.json().catch(()=>({}));if(!response.ok||data.error||data.result==null)throw new Error("Could not verify the Kaia transaction receipt.");return data.result;};
 const actualChain=Number(BigInt(await rpcCall("eth_chainId",[])));
 if(actualChain!==chainId)return fail("Configured RPC chain does not match SIGMA proof network.",503);
 const receipt=await rpcCall("eth_getTransactionReceipt",[txHash]);
 if(!receipt||receipt.status!=="0x1")return fail("The proof transaction is not successfully confirmed.",409);
 const latest=BigInt(await rpcCall("eth_blockNumber",[])),included=BigInt(receipt.blockNumber);
 if(latest<included+1n)return fail("Waiting for at least two block confirmations.",409);
 const token=String(env.SIGMA_TOKEN_ADDRESS||"").toLowerCase();
 if(!/^0x[0-9a-f]{40}$/.test(token))return fail("SIGMA token contract is not configured.",503);
 const topic=ethersId("NetworkContributionMined(bytes32,address,address,uint256,uint32,uint16,uint256,uint256,uint256,uint256)").toLowerCase();
 const expectedTask=taskId.toLowerCase(),expectedWallet=proof.wallet.toLowerCase(),expectedBytes=BigInt(proof.verified_bytes);
 const event=(receipt.logs||[]).find(log=>String(log.address).toLowerCase()===token&&String(log.topics?.[0]).toLowerCase()===topic&&String(log.topics?.[1]).toLowerCase()===expectedTask&&("0x"+String(log.topics?.[2]||"").slice(-40)).toLowerCase()===expectedWallet&&BigInt("0x"+String(log.data||"").slice(2,66))===expectedBytes);
 if(!event)return fail("Transaction does not contain the matching SIGMA mining event.",403);
 const result=await env.SIGMA_DB.prepare("UPDATE network_proofs SET status='confirmed',tx_hash=? WHERE task_id=? AND wallet=? AND (status IN ('signed','submitted') OR (status='confirmed' AND tx_hash IS NULL))").bind(txHash,taskId,proof.wallet).run();
 if(!result.meta?.changes)return fail("Proof confirmation was already processed or changed concurrently.",409);
 await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),proof.wallet,"network.proof.confirmed",taskId,JSON.stringify({txHash,verifiedBytes:proof.verified_bytes,blockNumber:receipt.blockNumber}),now()).run();
 return json({confirmed:true,taskId,txHash,verifiedBytes:proof.verified_bytes,blockNumber:receipt.blockNumber});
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
 const earlier=await env.SIGMA_DB.prepare("SELECT id,bytes_requested,delivery_status FROM bandwidth_silo_redemptions WHERE idempotency_key=? AND wallet=?").bind(key,wallet).first();
 if(earlier)return json({redemptionId:earlier.id,bytes:earlier.bytes_requested,unit:"bytes",status:earlier.delivery_status,message:"This redemption already exists. Request a new pass for it if the token was lost."});
 const redemptionId=id(),ledgerId=id(),created=now(),passToken=newPassToken();
 const reserve=await env.SIGMA_DB.prepare("INSERT INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,created_at) SELECT ?,?, 'redemption_reserve',?,?,'available',? WHERE COALESCE((SELECT SUM(CASE WHEN entry_type IN ('credit','redemption_release','adjustment') THEN CAST(bytes_delta AS INTEGER) ELSE -CAST(bytes_delta AS INTEGER) END) FROM bandwidth_silo_ledger WHERE wallet=? AND status IN ('available','released')),0)>=CAST(? AS INTEGER)").bind(ledgerId,wallet,bytes.toString(),"redemption:"+redemptionId,created,wallet,bytes.toString()).run();
 if(!reserve.meta?.changes)return fail("Insufficient available bandwidth credits.",409);
 try {
  await env.SIGMA_DB.batch([
   env.SIGMA_DB.prepare("INSERT INTO bandwidth_silo_redemptions (id,wallet,bytes_requested,delivery_status,idempotency_key,created_at,updated_at) VALUES (?,?,?,'queued',?,?,?)").bind(redemptionId,wallet,bytes.toString(),key,created,created),
   env.SIGMA_DB.prepare("INSERT INTO bandwidth_passes (redemption_id,token_hash,bytes_total,created_at,updated_at) VALUES (?,?,?,?,?)").bind(redemptionId,passHash(passToken),Number(bytes),created,created),
   env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),wallet,"bandwidth_silo.redemption_queued",redemptionId,JSON.stringify({bytes:bytes.toString(),fulfillment:"sigma-edge"}),created)
  ]);
 } catch(error) {
  await env.SIGMA_DB.prepare("INSERT INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,created_at) VALUES (?,?, 'redemption_release',?,?,'released',?)").bind(id(),wallet,bytes.toString(),"redemption-rollback:"+redemptionId,now()).run();
  throw error;
 }
 return json({redemptionId,bytes:bytes.toString(),unit:"bytes",status:"queued",passToken,message:"Data pass ready. Use it to download through the SIGMA edge. It does not expire."},202);
}
async function ownedRedemption(request,env){
 const b=await bodyOf(request);b.action="redeem";const wallet=await authorize(env,b);
 const row=await env.SIGMA_DB.prepare("SELECT * FROM bandwidth_silo_redemptions WHERE id=? AND wallet=?").bind(String(b.redemptionId||""),wallet).first();
 if(!row||!["queued","fulfilling"].includes(row.delivery_status))return{wallet};
 return{wallet,row};
}
// Replaces a lost token, or gives an older queued redemption its first pass. The previous token stops working.
async function reissue(request,env){
 const{row}=await ownedRedemption(request,env);
 if(!row)return fail("No open redemption with that ID for this wallet.",404);
 const passToken=newPassToken(),stamp=now();
 await env.SIGMA_DB.prepare("INSERT INTO bandwidth_passes (redemption_id,token_hash,bytes_total,created_at,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(redemption_id) DO UPDATE SET token_hash=excluded.token_hash,updated_at=excluded.updated_at").bind(row.id,passHash(passToken),Number(row.bytes_requested),stamp,stamp).run();
 return json({redemptionId:row.id,passToken,bytes:row.bytes_requested,unit:"bytes"});
}
// Returns every undelivered byte to the silo.
async function cancel(request,env){
 const{wallet,row}=await ownedRedemption(request,env);
 if(!row)return fail("No open redemption with that ID for this wallet.",404);
 await env.SIGMA_DB.prepare("UPDATE bandwidth_passes SET revoked=1,updated_at=? WHERE redemption_id=?").bind(now(),row.id).run();
 const pass=await env.SIGMA_DB.prepare("SELECT bytes_used FROM bandwidth_passes WHERE redemption_id=?").bind(row.id).first();
 const unused=BigInt(row.bytes_requested)-BigInt(pass?.bytes_used||0);
 const release=await env.SIGMA_DB.prepare("INSERT OR IGNORE INTO bandwidth_silo_ledger (id,wallet,entry_type,bytes_delta,source_ref,status,created_at) VALUES (?,?,'redemption_release',?,?,'released',?)").bind(id(),wallet,unused.toString(),"redemption-release:"+row.id,now()).run();
 if(!release.meta?.changes)return fail("Redemption release was already applied.",409);
 await env.SIGMA_DB.batch([
  env.SIGMA_DB.prepare("UPDATE bandwidth_silo_redemptions SET delivery_status='cancelled',updated_at=? WHERE id=?").bind(now(),row.id),
  env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(id(),wallet,"bandwidth_silo.redemption_cancelled",row.id,JSON.stringify({restoredBytes:unused.toString()}),now())
 ]);
 return json({redemptionId:row.id,status:"cancelled",restoredBytes:unused.toString()});
}
async function passStatus(request,env){
 const pass=await passByToken(env.SIGMA_DB,String((await bodyOf(request)).token||""));
 if(!pass||pass.revoked)return fail("This data pass is not valid.",403);
 return json({redemptionId:pass.redemption_id,totalBytes:String(pass.bytes_total),usedBytes:String(pass.bytes_used),remainingBytes:String(pass.bytes_total-pass.bytes_used),expiresAt:null});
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
 // An outside provider must not take over, or release in full, data the edge has already delivered.
 const used=await env.SIGMA_DB.prepare("SELECT bytes_used FROM bandwidth_passes WHERE redemption_id=?").bind(redemptionId).first();
 if(Number(used?.bytes_used)>0)return fail("The SIGMA edge is already delivering this redemption.",409);
 await env.SIGMA_DB.prepare("UPDATE bandwidth_passes SET revoked=1 WHERE redemption_id=?").bind(redemptionId).run();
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
  if(request.method==="POST"&&path==="/api/silo/confirm")return await confirmProof(request,env);
  if(request.method==="POST"&&path==="/api/silo/credit")return await credit(request,env);
  if(request.method==="POST"&&path==="/api/silo/redeem")return await redeem(request,env);
  if(request.method==="POST"&&path==="/api/silo/provider/update")return await providerUpdate(request,env);
  if(request.method==="POST"&&path==="/api/silo/pass")return await reissue(request,env);
  if(request.method==="POST"&&path==="/api/silo/cancel")return await cancel(request,env);
  if(request.method==="POST"&&path==="/api/silo/pass/status")return await passStatus(request,env);
  if(request.method==="POST"&&path==="/api/silo/deliver")return await deliver(request,env);
  return fail("Not found.",404);
 }catch(error){return fail(String(error?.message||"Silo request failed.").slice(0,300),400);}
}
