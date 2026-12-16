const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"public, max-age=30, stale-while-revalidate=30","x-content-type-options":"nosniff"}});
const number=(v)=>{const n=typeof v==="string"&&v.trim()!==""?Number(v):v;return typeof n==="number"&&Number.isFinite(n)&&n>0?n:null;};
const address=(v)=>typeof v==="string"&&/^0x[a-fA-F0-9]{40}$/.test(v)&&!/^0x0{40}$/i.test(v);\nconst finite=(v)=>{const n=typeof v==="string"&&v.trim()!==""?Number(v):v;return typeof n==="number"&&Number.isFinite(n)?n:null;};
const median=(values)=>{const sorted=[...values].sort((a,b)=>a-b),m=Math.floor(sorted.length/2);return sorted.length%2?sorted[m]:(sorted[m-1]+sorted[m])/2;};
async function coingeckoPrices(env){
 const ids=["tether","kaia",...(env.SIGMA_COINGECKO_ID?[String(env.SIGMA_COINGECKO_ID).trim().toLowerCase()]:[])];
 const url=new URL("https://api.coingecko.com/api/v3/simple/price");url.searchParams.set("ids",[...new Set(ids)].join(","));url.searchParams.set("vs_currencies","usd");
 const headers={accept:"application/json"};if(env.COINGECKO_API_KEY)headers["x-cg-demo-api-key"]=env.COINGECKO_API_KEY;
 const response=await fetch(url.toString(),{headers,signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw new Error("CoinGecko market provider returned HTTP "+response.status);
 return response.json();
}
async function sigmaDexMarket(tokenAddress,env){
 const minimumLiquidity=number(env.SIGMA_MIN_POOL_LIQUIDITY_USD)||10000;
 const minimumVolume=number(env.SIGMA_MIN_POOL_VOLUME_24H_USD)||1000;
 const minimumTrades=Number.isSafeInteger(Number(env.SIGMA_MIN_POOL_TRADES_24H))?Math.max(0,Number(env.SIGMA_MIN_POOL_TRADES_24H)):10;
 const maxDeviationBps=Number.isSafeInteger(Number(env.SIGMA_MAX_POOL_PRICE_DEVIATION_BPS))?Math.min(5000,Math.max(100,Number(env.SIGMA_MAX_POOL_PRICE_DEVIATION_BPS))):1500;
 const url="https://api.geckoterminal.com/api/v2/networks/kaia/tokens/"+tokenAddress+"/pools?include=base_token,quote_token,dex";
 const response=await fetch(url,{headers:{accept:"application/json;version=20230203"},signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw new Error("Kaia DEX market provider returned HTTP "+response.status);
 const payload=await response.json(),pools=Array.isArray(payload?.data)?payload.data:[];
 const qualified=[];
 for(const pool of pools){
  const a=pool?.attributes||{},base=String(pool?.relationships?.base_token?.data?.id||"").split("_").pop().toLowerCase(),quote=String(pool?.relationships?.quote_token?.data?.id||"").split("_").pop().toLowerCase();
  const price=base===tokenAddress.toLowerCase()?number(a.base_token_price_usd):quote===tokenAddress.toLowerCase()?number(a.quote_token_price_usd):null;
  const liquidity=number(a.reserve_in_usd),volume=number(a.volume_usd?.h24)||0;
  const trades=Number(a.transactions?.h24?.buys||0)+Number(a.transactions?.h24?.sells||0);
  if(price&&liquidity>=minimumLiquidity&&volume>=minimumVolume&&trades>=minimumTrades)qualified.push({price,liquidity,volume,trades,marketCapUsd:number(a.market_cap_usd),fdvUsd:number(a.fdv_usd),priceChange24h:finite(a.price_change_percentage?.h24),address:a.address||null,name:a.name||null});
 }
 if(!qualified.length)return {usd:null,perUsdt:null,configured:true,source:"GeckoTerminal · Kaia DEX",poolCount:0,liquidityUsd:0,volume24hUsd:0,trades24h:0,marketCapUsd:null,fdvUsd:null,priceChange24h:null,confidence:"unavailable",reason:"No Kaia SIGMA pool currently meets the minimum liquidity, 24-hour volume and trade-count requirements."};
 const prices=qualified.map(p=>p.price),price=median(prices),deviationBps=Math.max(...prices.map(p=>Math.abs(p-price)/price*10000));
 const liquidityUsd=qualified.reduce((s,p)=>s+p.liquidity,0),volume24hUsd=qualified.reduce((s,p)=>s+p.volume,0),trades24h=qualified.reduce((s,p)=>s+p.trades,0);
 if(qualified.length>1&&deviationBps>maxDeviationBps)return {usd:null,perUsdt:null,configured:true,source:"GeckoTerminal · Kaia DEX",poolCount:qualified.length,liquidityUsd,volume24hUsd,trades24h,marketCapUsd:null,fdvUsd:null,priceChange24h:null,confidence:"rejected",reason:"Qualified Kaia pools disagree on price beyond the configured deviation limit."};
 return {usd:price,perUsdt:null,configured:true,source:"GeckoTerminal · Kaia DEX",poolCount:qualified.length,liquidityUsd,volume24hUsd,trades24h,marketCapUsd:qualified.find(p=>p.marketCapUsd)?.marketCapUsd||null,fdvUsd:qualified.find(p=>p.fdvUsd)?.fdvUsd||null,priceChange24h:qualified.find(p=>p.priceChange24h!==null)?.priceChange24h??null,priceDeviationBps:Math.round(deviationBps),confidence:qualified.length>=2?"multi-pool":"single-pool",reason:qualified.length===1?"Price is based on one qualifying pool; treat it as indicative until independent pools are available.":null};
}
export async function onRequestGet({request,env}){
 const sigmaId=String(env.SIGMA_COINGECKO_ID||"").trim().toLowerCase(),sigmaAddress=String(env.SIGMA_TOKEN_ADDRESS||"").trim();
 if(sigmaId&&!/^[a-z0-9-]{1,80}$/.test(sigmaId))return json({error:"SIGMA_COINGECKO_ID is invalid."},503);
 if(sigmaAddress&&!address(sigmaAddress))return json({error:"SIGMA_TOKEN_ADDRESS must be a valid deployed EVM token address."},503);
 try{
  const [data,market]=await Promise.all([coingeckoPrices(env),sigmaAddress?sigmaDexMarket(sigmaAddress,env).catch(error=>({usd:null,perUsdt:null,configured:true,source:"GeckoTerminal · Kaia DEX",poolCount:0,liquidityUsd:0,volume24hUsd:0,trades24h:0,marketCapUsd:null,fdvUsd:null,priceChange24h:null,confidence:"unavailable",reason:error?.name==="TimeoutError"?"Kaia DEX price provider timed out.":"Kaia DEX price provider is temporarily unavailable."})):Promise.resolve(null)]);
  const usdtUsd=number(data?.tether?.usd),kaiaUsd=number(data?.kaia?.usd);
  if(!usdtUsd)return json({error:"USDT/USD reference price is unavailable."},503);
  let sigma;
  if(sigmaAddress){sigma=market;sigma.perUsdt=sigma.usd?usdtUsd/sigma.usd:null;}
  else{
   const sigmaUsd=sigmaId?number(data?.[sigmaId]?.usd):null;
   sigma={usd:sigmaUsd,perUsdt:sigmaUsd?usdtUsd/sigmaUsd:null,configured:Boolean(sigmaId),source:sigmaId?"CoinGecko asset ID":"Not configured",poolCount:null,liquidityUsd:null,volume24hUsd:null,trades24h:null,confidence:sigmaUsd?"aggregated-market":"unavailable",reason:sigmaUsd?"This is an aggregated CoinGecko listing price. Configure SIGMA_TOKEN_ADDRESS to use Kaia DEX pool validation.":"Set SIGMA_TOKEN_ADDRESS after SIGMA is deployed and traded on Kaia."};
  }
  const observedAt=Math.floor(Date.now()/1000);let snapshotId=null;
  if(env.SIGMA_DB){try{const previous=await env.SIGMA_DB.prepare("SELECT id FROM market_price_snapshots WHERE observed_at>=? ORDER BY observed_at DESC LIMIT 1").bind(observedAt-60).first();snapshotId=previous?.id||crypto.randomUUID();if(!previous)await env.SIGMA_DB.prepare("INSERT INTO market_price_snapshots (id,provider,base_currency,usdt_usd,kaia_usd,sigma_usd,sigma_asset_id,observed_at) VALUES (?,?,?,?,?,?,?,?)").bind(snapshotId,sigmaAddress?"CoinGecko + GeckoTerminal":"CoinGecko","USDT",String(usdtUsd),kaiaUsd?String(kaiaUsd):null,sigma.usd?String(sigma.usd):null,sigmaAddress||sigmaId||null,observedAt).run();}catch{snapshotId=null;}}
  return json({base:"USDT",quote:"USD",usdtUsd,kaia:{usd:kaiaUsd,perUsdt:kaiaUsd?usdtUsd/kaiaUsd:null,source:"CoinGecko"},sigma,source:sigma.source,asOf:new Date(observedAt*1000).toISOString(),snapshotId,disclaimer:"Indicative market conversions only. They are not executable exchange quotes, guaranteed sale proceeds, or proof of redeemable balances."});
 }catch(error){return json({error:"Unable to retrieve live market prices.",detail:error?.name==="TimeoutError"?"Provider timeout":"Market provider request failed."},503);}
}
