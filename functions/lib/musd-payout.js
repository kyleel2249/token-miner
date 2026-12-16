import { isAddress, getAddress } from "ethers";
const digits=value=>typeof value==="string"&&/^[0-9]{1,40}$/.test(value)&&BigInt(value)>=0n;
export async function enqueueMusdPayout(env,{rewardLedgerId,wallet,usdtAmountMicrousd,musdAmountMicrousd,feeMicrousd,conversionFeeMicrousd,networkFeeMicrousd,gasReserveMicrousd,ethUsdPriceE8,feeQuoteExpiresAt,netAmountMicrousd,feeBreakdown,quoteRef,tokenContract}){
 if(!env?.SIGMA_DB)throw new Error("SIGMA_DB is required.");
 if(typeof rewardLedgerId!=="string"||!rewardLedgerId||!isAddress(wallet)||!isAddress(tokenContract))throw new Error("Valid reward ledger ID, wallet and token contract are required.");
 for(const [name,value] of Object.entries({usdtAmountMicrousd,musdAmountMicrousd,feeMicrousd,conversionFeeMicrousd,networkFeeMicrousd,gasReserveMicrousd,ethUsdPriceE8,netAmountMicrousd}))if(!digits(value))throw new Error(name+" must be a non-negative integer string.");
 const gross=BigInt(musdAmountMicrousd),fee=BigInt(feeMicrousd),conversionFee=BigInt(conversionFeeMicrousd),networkFee=BigInt(networkFeeMicrousd),gasReserve=BigInt(gasReserveMicrousd),net=BigInt(netAmountMicrousd);
 if(gross<=0n||net<=0n||fee!==conversionFee+networkFee+gasReserve||gross!==fee+net||gasReserve<=0n||BigInt(ethUsdPriceE8)<=0n||!Number.isSafeInteger(feeQuoteExpiresAt)||feeQuoteExpiresAt<=Math.floor(Date.now()/1000)||feeQuoteExpiresAt>Math.floor(Date.now()/1000)+300)throw new Error("Fee quote must reconcile: gross mUSD = net payout + network fee + gas reserve.");
 if(typeof feeBreakdown!=="object"||!feeBreakdown||feeBreakdown.currency!=="mUSD"||feeBreakdown.conversionFeeMicrousd!==conversionFeeMicrousd||feeBreakdown.networkFeeMicrousd!==networkFeeMicrousd||feeBreakdown.gasReserveMicrousd!==gasReserveMicrousd)throw new Error("A matching itemized mUSD conversion, network and gas fee breakdown is required.");
 if(typeof quoteRef!=="string"||quoteRef.trim().length<8||quoteRef.length>500)throw new Error("A verifiable USDT-to-mUSD quote reference is required.");
 if(!env.MUSD_TOKEN_ADDRESS||getAddress(tokenContract)!==getAddress(env.MUSD_TOKEN_ADDRESS))throw new Error("Token contract does not match the configured verified mUSD contract.");
 const owner=getAddress(wallet),destination=await env.SIGMA_DB.prepare("SELECT chain_id FROM musd_payout_wallets WHERE wallet=? AND active=1").bind(owner).first();
 if(!destination||destination.chain_id!==59144)throw new Error("Wallet must be verified and active on Linea Mainnet.");
 const reward=await env.SIGMA_DB.prepare("SELECT wallet,status,amount_microusd FROM usdt_reward_ledger WHERE id=? AND entry_type='bandwidth_reward'").bind(rewardLedgerId).first();
 if(!reward||reward.status!=="funded"||reward.wallet.toLowerCase()!==owner.toLowerCase())throw new Error("Only funded, verified bandwidth reward entries for this wallet can be paid.");
 if(BigInt(reward.amount_microusd)!==BigInt(usdtAmountMicrousd))throw new Error("USDT payout amount does not match the funded reward ledger entry.");
 const payoutId=crypto.randomUUID(),timestamp=Math.floor(Date.now()/1000);
 await env.SIGMA_DB.prepare("INSERT INTO musd_payout_queue (id,reward_ledger_id,wallet,chain_id,token_contract,usdt_amount_microusd,amount_micromusd,quote_ref,status,created_at,updated_at,fee_microusd,conversion_fee_microusd,network_fee_microusd,gas_reserve_microusd,eth_usd_price_e8,fee_quote_expires_at,net_amount_micromusd,fee_breakdown_json) VALUES (?,?,?,?,?,?,?,?, 'queued',?,?,?,?,?,?,?,?,?,?)").bind(payoutId,rewardLedgerId,owner,59144,getAddress(tokenContract),usdtAmountMicrousd,musdAmountMicrousd,quoteRef.trim(),timestamp,timestamp,feeMicrousd,conversionFeeMicrousd,networkFeeMicrousd,gasReserveMicrousd,ethUsdPriceE8,feeQuoteExpiresAt,netAmountMicrousd,JSON.stringify(feeBreakdown)).run();
 return {id:payoutId,status:"queued",wallet:owner,chainId:59144,grossAmountMicrousd:musdAmountMicrousd,feeMicrousd,conversionFeeMicrousd,networkFeeMicrousd,gasReserveMicrousd,netAmountMicrousd,feeBreakdown,quoteRef};
}
