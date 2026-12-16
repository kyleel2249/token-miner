import { JsonRpcProvider, Wallet, Contract, getAddress } from "ethers";
const ABI=["function transfer(address to,uint256 amount) returns (bool)","function balanceOf(address account) view returns (uint256)","function decimals() view returns (uint8)","function symbol() view returns (string)","event Transfer(address indexed from,address indexed to,uint256 value)"];
const CHAIN=59144;
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json","cache-control":"no-store"}});
const ceilDiv=(a,b)=>(a+b-1n)/b;
// ETH/USD is captured in the signed conversion quote as 8-decimal USD. A quote must reserve
// enough mUSD for the maximum transaction gas estimate plus its separately itemized service fee.
function estimateGasFeeMicrousd(gasLimit,maxFeePerGas,ethUsdPriceE8){
 const wei=gasLimit*maxFeePerGas;
 return ceilDiv(wei*ethUsdPriceE8,10n**20n);
}
const stamp=()=>Math.floor(Date.now()/1000);
async function markLedgerPaid(env,row){
 await env.SIGMA_DB.prepare("UPDATE usdt_reward_ledger SET status='paid',updated_at=? WHERE id=? AND status='funded'").bind(stamp(),row.reward_ledger_id).run();
}
// Settles payouts whose receipt was not seen in the run that sent them. Never re-sends anything.
async function reconcile(env,provider,tokenAddress){
 await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='manual_review',failure_reason='Stuck while sending; check the treasury history before any retry.',updated_at=? WHERE status='sending' AND updated_at<?").bind(stamp(),stamp()-900).run();
 const rows=await env.SIGMA_DB.prepare("SELECT * FROM musd_payout_queue WHERE status='submitted' AND tx_hash IS NOT NULL ORDER BY submitted_at LIMIT 20").all();
 for(const row of rows.results||[]){
  const receipt=await provider.getTransactionReceipt(row.tx_hash);
  if(!receipt){
   if(row.submitted_at<stamp()-3600)await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='manual_review',failure_reason='No receipt after one hour.',updated_at=? WHERE id=? AND status='submitted'").bind(stamp(),row.id).run();
   continue;
  }
  const iface=new Contract(tokenAddress,ABI).interface;
  const ok=receipt.status===1&&receipt.logs.some(log=>{if(log.address.toLowerCase()!==tokenAddress.toLowerCase())return false;const parsed=iface.parseLog(log);return parsed?.name==="Transfer"&&parsed.args.to.toLowerCase()===row.wallet.toLowerCase()&&parsed.args.value===BigInt(row.net_amount_micromusd);});
  if(!ok){await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status=?,failure_reason=?,updated_at=? WHERE id=? AND status='submitted'").bind(receipt.status===1?"manual_review":"failed","Receipt did not confirm the expected transfer.",stamp(),row.id).run();continue;}
  const price=receipt.gasPrice??0n,wei=receipt.gasUsed*price;
  await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='paid',paid_at=?,updated_at=?,failure_reason=NULL,gas_used=?,effective_gas_price_wei=?,actual_gas_cost_wei=?,actual_gas_cost_microusd=? WHERE id=? AND status='submitted'").bind(stamp(),stamp(),receipt.gasUsed.toString(),price.toString(),wei.toString(),estimateGasFeeMicrousd(1n,wei,BigInt(row.eth_usd_price_e8)).toString(),row.id).run();
  await markLedgerPaid(env,row);
 }
}
export async function processQueue(env,deps={}){
 if(!env.SIGMA_DB||!env.MUSD_PAYOUT_PRIVATE_KEY||!env.LINEA_RPC_URL||!env.MUSD_TOKEN_ADDRESS)throw new Error("Missing D1, treasury key, Linea RPC, or verified mUSD contract configuration.");
 const provider=deps.provider||new JsonRpcProvider(env.LINEA_RPC_URL);
 const network=await provider.getNetwork();if(Number(network.chainId)!==CHAIN)throw new Error("Configured RPC is not Linea Mainnet (59144).");
 const tokenAddress=getAddress(env.MUSD_TOKEN_ADDRESS);
 const signer=new Wallet(env.MUSD_PAYOUT_PRIVATE_KEY,provider),token=new Contract(tokenAddress,ABI,signer);
 if((await token.symbol()).toLowerCase()!=="musd"||Number(await token.decimals())!==6)throw new Error("Configured token does not validate as 6-decimal mUSD.");
 await reconcile(env,provider,tokenAddress);
 const rows=await env.SIGMA_DB.prepare("SELECT q.* FROM musd_payout_queue q JOIN usdt_reward_ledger l ON l.id=q.reward_ledger_id JOIN musd_payout_wallets w ON w.wallet=q.wallet WHERE q.status='queued' AND q.chain_id=? AND q.token_contract=? AND l.status='funded' AND w.active=1 AND w.chain_id=q.chain_id ORDER BY q.created_at LIMIT 10").bind(CHAIN,tokenAddress).all();
 for(const row of rows.results||[]){
  const lock=await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='sending',updated_at=? WHERE id=? AND status='queued'").bind(Math.floor(Date.now()/1000),row.id).run();
  if(!lock.meta?.changes)continue;
  try{
   const gross=BigInt(row.amount_micromusd),fee=BigInt(row.fee_microusd),net=BigInt(row.net_amount_micromusd);
   const ethUsdPriceE8=BigInt(row.eth_usd_price_e8),quotedGasReserve=BigInt(row.gas_reserve_microusd);
   if(gross<=0n||fee<0n||net<=0n||gross!==fee+net||ethUsdPriceE8<=0n)throw new Error("Payout fee accounting is invalid.");
   if(Number(row.fee_quote_expires_at)<=Math.floor(Date.now()/1000))throw new Error("Payout fee quote expired; obtain a fresh conversion and gas quote.");
   const treasury=await signer.getAddress(),balance=await token.balanceOf(treasury);
   if(balance<net)throw new Error("Treasury mUSD balance is insufficient for the net payout.");
   const feeData=await provider.getFeeData(),maxFeePerGas=feeData.maxFeePerGas??feeData.gasPrice;
   if(!maxFeePerGas||maxFeePerGas<=0n)throw new Error("Unable to obtain a valid Linea gas price.");
   const gasEstimate=await token.transfer.estimateGas(row.wallet,net);
   const gasLimit=(gasEstimate*120n+99n)/100n;
   const requiredGasReserve=estimateGasFeeMicrousd(gasLimit,maxFeePerGas,ethUsdPriceE8);
   if(quotedGasReserve<requiredGasReserve)throw new Error("Quoted gas reserve is below the current maximum estimated Linea gas cost; payout held for a fresh quote.");
   if(fee<quotedGasReserve)throw new Error("Total payout fee does not cover the reserved gas cost.");
   const nativeBalance=await provider.getBalance(treasury),requiredNative=gasLimit*maxFeePerGas;
   if(nativeBalance<requiredNative)throw new Error("Treasury Linea ETH balance is below the maximum gas reserve.");
   const tx=await token.transfer(row.wallet,net,{gasLimit,maxFeePerGas});
   await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='submitted',tx_hash=?,submitted_at=?,updated_at=? WHERE id=? AND status='sending'").bind(tx.hash,Math.floor(Date.now()/1000),Math.floor(Date.now()/1000),row.id).run();
   const receipt=await tx.wait(1);
   if(!receipt||receipt.status!==1)throw new Error("mUSD transfer transaction failed on-chain.");
   const transfer=receipt.logs.filter(log=>log.address.toLowerCase()===env.MUSD_TOKEN_ADDRESS.toLowerCase()).map(log=>{try{return token.interface.parseLog(log);}catch{return null;}}).find(log=>log?.name==="Transfer"&&log.args.from.toLowerCase()===treasury.toLowerCase()&&log.args.to.toLowerCase()===row.wallet.toLowerCase()&&log.args.value===net);
   if(!transfer)throw new Error("Receipt did not contain the expected net mUSD Transfer event.");
   const actualGasWei=receipt.gasUsed*(receipt.gasPrice??tx.gasPrice??maxFeePerGas);
   const actualGasMicrousd=estimateGasFeeMicrousd(1n,actualGasWei,ethUsdPriceE8);
   const paidAt=Math.floor(Date.now()/1000);
   const queuePaid=await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='paid',paid_at=?,updated_at=?,gas_used=?,effective_gas_price_wei=?,actual_gas_cost_wei=?,actual_gas_cost_microusd=? WHERE id=? AND status='submitted' AND tx_hash=?").bind(paidAt,paidAt,receipt.gasUsed.toString(),(receipt.gasPrice??tx.gasPrice??maxFeePerGas).toString(),actualGasWei.toString(),actualGasMicrousd.toString(),row.id,tx.hash).run();
   if(!queuePaid.meta?.changes)throw new Error("Confirmed payout could not be finalized in the payout queue; manual reconciliation required.");
   const ledgerPaid=await env.SIGMA_DB.prepare("UPDATE usdt_reward_ledger SET status='paid',updated_at=? WHERE id=? AND status='funded'").bind(paidAt,row.reward_ledger_id).run();
   if(!ledgerPaid.meta?.changes)throw new Error("Payout is confirmed but the funded reward ledger could not be marked paid; manual reconciliation required.");
   await env.SIGMA_DB.prepare("INSERT INTO audit_log (id,actor_wallet,action,subject_ref,details_json,created_at) VALUES (?,?,?,?,?,?)").bind(crypto.randomUUID(),treasury,"musd.payout.paid",row.id,JSON.stringify({wallet:row.wallet,txHash:tx.hash,netAmountMicromusd:net.toString(),actualGasCostMicrousd:actualGasMicrousd.toString()}),paidAt).run();
  }catch(error){
   console.error("mUSD payout processing failed",row.id,error?.message||"Unknown error");
   const current=await env.SIGMA_DB.prepare("SELECT status FROM musd_payout_queue WHERE id=?").bind(row.id).first();
   if(current?.status==="sending")await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET status='manual_review',failure_reason=?,updated_at=? WHERE id=? AND status='sending'").bind(String(error?.message||"Unknown send failure").slice(0,500),Math.floor(Date.now()/1000),row.id).run();
   else if(current?.status==="submitted")await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET failure_reason=?,updated_at=? WHERE id=? AND status='submitted'").bind(String(error?.message||"Receipt pending or failed").slice(0,500),Math.floor(Date.now()/1000),row.id).run();
   else if(current?.status==="paid")await env.SIGMA_DB.prepare("UPDATE musd_payout_queue SET failure_reason=?,updated_at=? WHERE id=? AND status='paid'").bind(String(error?.message||"Post-payment ledger reconciliation failed").slice(0,500),Math.floor(Date.now()/1000),row.id).run();
  }
 }
}
export default {
 async scheduled(_event,env,ctx){ctx.waitUntil(processQueue(env));},
 async fetch(request,env){if(new URL(request.url).pathname!=="/health")return json({error:"Not found"},404);const configured=!!(env.SIGMA_DB&&env.MUSD_PAYOUT_PRIVATE_KEY&&env.LINEA_RPC_URL&&env.MUSD_TOKEN_ADDRESS);return json({service:"SIGMA mUSD payout worker",status:configured?"ready":"awaiting_configuration",network:"Linea",chainId:CHAIN,feeMode:"net payout after quoted conversion/network/gas fees",automaticRetries:"disabled for ambiguous sends"});}
};
