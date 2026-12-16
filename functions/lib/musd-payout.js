import { isAddress, getAddress } from "ethers";
const digits=value=>typeof value==="string"&&/^[0-9]{1,40}$/.test(value)&&BigInt(value)>0n;
export async function enqueueMusdPayout(env,{rewardLedgerId,wallet,usdtAmountMicrousd,musdAmountMicrousd,quoteRef,tokenContract}){
 if(!env?.SIGMA_DB)throw new Error("SIGMA_DB is required.");
 if(typeof rewardLedgerId!=="string"||!rewardLedgerId||!isAddress(wallet)||!isAddress(tokenContract))throw new Error("Valid reward ledger ID, wallet and token contract are required.");
 if(!digits(usdtAmountMicrousd)||!digits(musdAmountMicrousd))throw new Error("USDT and mUSD amounts must be positive integer micro-units.");
 if(typeof quoteRef!=="string"||quoteRef.trim().length<8||quoteRef.length>500)throw new Error("A verifiable USDT-to-mUSD quote reference is required.");
 if(!env.MUSD_TOKEN_ADDRESS||getAddress(tokenContract)!==getAddress(env.MUSD_TOKEN_ADDRESS))throw new Error("Token contract does not match the configured verified mUSD contract.");
 const owner=getAddress(wallet),destination=await env.SIGMA_DB.prepare("SELECT chain_id FROM musd_payout_wallets WHERE wallet=? AND active=1").bind(owner).first();
 if(!destination||destination.chain_id!==59144)throw new Error("Wallet must be verified and active on Linea Mainnet.");
 const reward=await env.SIGMA_DB.prepare("SELECT wallet,status,amount_microusd FROM usdt_reward_ledger WHERE id=? AND entry_type='bandwidth_reward'").bind(rewardLedgerId).first();
 if(!reward||reward.status!=="funded"||reward.wallet.toLowerCase()!==owner.toLowerCase())throw new Error("Only funded, verified bandwidth reward entries for this wallet can be paid.");
 if(BigInt(reward.amount_microusd)!==BigInt(usdtAmountMicrousd))throw new Error("USDT payout amount does not match the funded reward ledger entry.");
 const payoutId=crypto.randomUUID(),timestamp=Math.floor(Date.now()/1000);
 await env.SIGMA_DB.prepare("INSERT INTO musd_payout_queue (id,reward_ledger_id,wallet,chain_id,token_contract,usdt_amount_microusd,amount_micromusd,quote_ref,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?, 'queued',?,?)").bind(payoutId,rewardLedgerId,owner,59144,getAddress(tokenContract),usdtAmountMicrousd,musdAmountMicrousd,quoteRef.trim(),timestamp,timestamp).run();
 return {id:payoutId,status:"queued",wallet:owner,chainId:59144,usdtAmountMicrousd,musdAmountMicrousd,quoteRef};
}
