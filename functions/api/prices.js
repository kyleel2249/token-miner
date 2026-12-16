const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"public, max-age=30, stale-while-revalidate=30","x-content-type-options":"nosniff"}});
const number=(v)=>typeof v==="number"&&Number.isFinite(v)&&v>0?v:null;
export async function onRequestGet({request,env}){
 const sigmaId=String(env.SIGMA_COINGECKO_ID||"").trim().toLowerCase();
 if(sigmaId&&!/^[a-z0-9-]{1,80}$/.test(sigmaId))return json({error:"SIGMA_COINGECKO_ID is invalid."},503);
 const ids=["tether","kaia",...(sigmaId?[sigmaId]:[])];
 const url=new URL("https://api.coingecko.com/api/v3/simple/price");url.searchParams.set("ids",ids.join(","));url.searchParams.set("vs_currencies","usd");
 const headers={accept:"application/json"};if(env.COINGECKO_API_KEY)headers["x-cg-demo-api-key"]=env.COINGECKO_API_KEY;
 try{const response=await fetch(url.toString(),{headers,signal:AbortSignal.timeout(8000)});if(!response.ok)return json({error:"Market price provider is temporarily unavailable.",providerStatus:response.status},503);
 const data=await response.json(),usdtUsd=number(data?.tether?.usd),kaiaUsd=number(data?.kaia?.usd),sigmaUsd=sigmaId?number(data?.[sigmaId]?.usd):null;
 if(!usdtUsd)return json({error:"USDT/USD reference price is unavailable."},503);
 const observedAt=Math.floor(Date.now()/1000);let snapshotId=null;
  if(env.SIGMA_DB){try{const previous=await env.SIGMA_DB.prepare("SELECT id FROM market_price_snapshots WHERE observed_at>=? ORDER BY observed_at DESC LIMIT 1").bind(observedAt-60).first();snapshotId=previous?.id||crypto.randomUUID();if(!previous)await env.SIGMA_DB.prepare("INSERT INTO market_price_snapshots (id,provider,base_currency,usdt_usd,kaia_usd,sigma_usd,sigma_asset_id,observed_at) VALUES (?,?,?,?,?,?,?,?)").bind(snapshotId,"CoinGecko","USDT",String(usdtUsd),kaiaUsd?String(kaiaUsd):null,sigmaUsd?String(sigmaUsd):null,sigmaId||null,observedAt).run();}catch{snapshotId=null;}}
  return json({base:"USDT",quote:"USD",usdtUsd,kaia:{usd:kaiaUsd,perUsdt:kaiaUsd?usdtUsd/kaiaUsd:null},sigma:{usd:sigmaUsd,perUsdt:sigmaUsd?usdtUsd/sigmaUsd:null,configured:Boolean(sigmaId)},source:"CoinGecko",asOf:new Date(observedAt*1000).toISOString(),snapshotId,disclaimer:"Indicative market conversions only. They are not executable exchange quotes or proof of redeemable balances."});
 }catch(error){return json({error:"Unable to retrieve live market prices.",detail:error?.name==="TimeoutError"?"Provider timeout":"Provider request failed."},503);}
}
