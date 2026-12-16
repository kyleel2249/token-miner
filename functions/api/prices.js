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
 return json({base:"USDT",quote:"USD",usdtUsd,kaia:{usd:kaiaUsd,perUsdt:kaiaUsd?usdtUsd/kaiaUsd:null},sigma:{usd:sigmaUsd,perUsdt:sigmaUsd?usdtUsd/sigmaUsd:null,configured:Boolean(sigmaId)},source:"CoinGecko",asOf:new Date().toISOString(),disclaimer:"Indicative market conversions only. They are not executable exchange quotes or proof of redeemable balances."});
 }catch(error){return json({error:"Unable to retrieve live market prices.",detail:error?.name==="TimeoutError"?"Provider timeout":"Provider request failed."},503);}
}
