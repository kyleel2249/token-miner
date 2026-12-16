import { JsonRpcProvider, Wallet, Contract } from "ethers";
const ABI=["function transfer(address to,uint256 amount) returns (bool)","function balanceOf(address account) view returns (uint256)","function decimals() view returns (uint8)","function symbol() view returns (string)","event Transfer(address indexed from,address indexed to,uint256 value)"];
const CHAIN=59144;
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json","cache-control":"no-store"}});
async function processQueue(env){
 if(!env.SIGMA_DB||!env.MUSD_PAYOUT_PRIVATE_KEY||!env.LINEA_RPC_URL||!env.MUSD_TOKEN_ADDRESS)throw new Error("Missing D1, treasury key, Linea RPC, or verified mUSD contract configuration.");
 const provider=new JsonRpcProvider(env.LINEA_RPC_URL);
 const network=await provider.getNetwork();if(Number(network.chainId)!==CHAIN)throw new Error("Configured RPC is not Linea Mainnet (59144).");
 const signer=new Wallet(env.MUSD_PAYOUT_PRIVATE_KEY,provider),token=new Contract(env.MUSD_TOKEN_ADDRESS,ABI,signer);
 if((await token.symbol()).toLowerCase()!=="musd"||Number(await token.decimals())!==6)throw new Error("Configured token does not validate as 6-decimal mUSD.");
 const rows=await env.SIGMA_DB.prepare("SELECT q.* FROM musd_payout_queue q JOIN usdt_reward_ledger l ON l.id=q.reward_ledger_id JOIN musd_payout_wallets w ON w.wallet=q.wallet WHERE q.status='queued' AND q.chain_id=? AND q.token_contract=? AND l.status='funded' AND w.active=1 AND w.chain_id=q.chain_id ORDER BY q.created_at LIMIT 10").bind(CHAIN,env.MUSD_TOKEN_ADDRESS).all();
 for(const row of rows.results||[]){
  const lock=await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='sending',updated_at=? WHERE id=? AND status='queued'").bind(Math.floor(Date.now()/1000),row.id).run();
  if(!lock.meta?.changes)continue;
  try{
   const amount=BigInt(row.amount_micromusd);if(amount<=0n)throw new Error("Payout amount must be positive.");
   const treasury=await signer.getAddress();const balance=await token.balanceOf(treasury);if(balance<amount)throw new Error("Treasury mUSD balance is insufficient.");if((await provider.getBalance(treasury))===0n)throw new Error("Treasury has no Linea ETH for gas.");
   const tx=await token.transfer(row.wallet,amount);
   await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='submitted',tx_hash=?,submitted_at=?,updated_at=? WHERE id=? AND status='sending'").bind(tx.hash,Math.floor(Date.now()/1000),Math.floor(Date.now()/1000),row.id).run();
   const receipt=await tx.wait(1);
   if(!receipt||receipt.status!==1)throw new Error("mUSD transfer transaction failed on-chain.");
   const transfer=receipt.logs.filter(log=>log.address.toLowerCase()===env.MUSD_TOKEN_ADDRESS.toLowerCase()).map(log=>{try{return token.interface.parseLog(log);}catch{return null;}}).find(log=>log?.name==="Transfer"&&log.args.from.toLowerCase()===treasury.toLowerCase()&&log.args.to.toLowerCase()===row.wallet.toLowerCase()&&log.args.value===amount);if(!transfer)throw new Error("Receipt did not contain the expected mUSD Transfer event.");
   await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='paid',paid_at=?,updated_at=? WHERE id=? AND status='submitted' AND tx_hash=?").bind(Math.floor(Date.now()/1000),Math.floor(Date.now()/1000),row.id,tx.hash).run();
  }catch(error){
   const current=await env.SIGMA_DB.prepare("SELECT status FROM musd_payout_queue WHERE id=?").bind(row.id).first();
   if(current?.status==="sending")await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='manual_review',failure_reason=?,updated_at=? WHERE id=? AND status='sending'").bind(String(error?.message||"Unknown send failure").slice(0,500),Math.floor(Date.now()/1000),row.id).run();
   else if(current?.status==="submitted")await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET failure_reason=?,updated_at=? WHERE id=? AND status='submitted'").bind(String(error?.message||"Receipt pending or failed").slice(0,500),Math.floor(Date.now()/1000),row.id).run();
  }
 }
}
export default {
 async scheduled(_event,env,ctx){ctx.waitUntil(processQueue(env));},
 async fetch(request,env){if(new URL(request.url).pathname!=="/health")return json({error:"Not found"},404);return json({service:"SIGMA mUSD payout worker",status:"ready",network:"Linea",chainId:CHAIN,automaticRetries:"disabled for ambiguous sends"});}
};
