const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const source=fs.readFileSync("functions/api/prices.js","utf8").replace("export async function onRequestGet","async function onRequestGet");
function load(fetchImpl){
 const context={fetch:fetchImpl,URL,Response,AbortSignal,crypto:{randomUUID:()=>"snapshot-test"},Date,console};
 vm.runInNewContext(source+"\nthis.handler=onRequestGet;",context);
 return context.handler;
}
const token="0x1111111111111111111111111111111111111111";
const pool=(price,liquidity,volume,trades,address)=>({attributes:{base_token_price_usd:String(price),reserve_in_usd:String(liquidity),volume_usd:{h24:String(volume)},transactions:{h24:{buys:trades/2,sells:trades/2}},market_cap_usd:"1000000",fdv_usd:"21000000",price_change_percentage:{h24:"-2.5"},address},relationships:{base_token:{data:{id:"kaia_"+token}},quote_token:{data:{id:"kaia_0x2222222222222222222222222222222222222222"}}}});
function fakeFetch(pools,options={}){
 return async url=>{
  if(String(url).includes("api.coingecko.com"))return {ok:true,json:async()=>({tether:{usd:1},kaia:{usd:0.1}})};
  if(String(url).includes("api.geckoterminal.com")){if(options.dexError)throw Error("provider down");return {ok:true,json:async()=>({data:pools})};}
  throw Error("Unexpected URL "+url);
 };
}
(async()=>{
 let handler=load(fakeFetch([]));
 let response=await handler({request:new Request("https://app.test/api/prices"),env:{}});
 let data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.kaia.usd,0.1);
 assert.equal(data.sigma.usd,null);
 assert.equal(data.sigma.confidence,"unavailable");

 handler=load(fakeFetch([pool(0.02,20000,3000,30,"0xaaa"),pool(0.021,15000,2500,20,"0xbbb"),pool(0.05,100,10,2,"0xccc")]));
 response=await handler({request:new Request("https://app.test/api/prices"),env:{SIGMA_TOKEN_ADDRESS:token}});
 data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.sigma.usd,0.0205);
 assert.equal(data.sigma.perUsdt,1/0.0205);
 assert.equal(data.sigma.poolCount,2);
 assert.equal(data.sigma.liquidityUsd,35000);
 assert.equal(data.sigma.volume24hUsd,5500);
 assert.equal(data.sigma.trades24h,50);
 assert.equal(data.sigma.confidence,"multi-pool");
 assert.equal(data.sigma.priceChange24h,-2.5);
 assert.equal(data.sigma.fdvUsd,21000000);

 handler=load(fakeFetch([pool(0.01,20000,3000,30,"0xaaa"),pool(0.03,15000,2500,20,"0xbbb")]));
 response=await handler({request:new Request("https://app.test/api/prices"),env:{SIGMA_TOKEN_ADDRESS:token}});
 data=await response.json();
 assert.equal(data.sigma.usd,null);
 assert.equal(data.sigma.confidence,"rejected");
 assert.match(data.sigma.reason,/disagree/);

 handler=load(fakeFetch([],{dexError:true}));
 response=await handler({request:new Request("https://app.test/api/prices"),env:{SIGMA_TOKEN_ADDRESS:token}});
 data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.kaia.usd,0.1);
 assert.equal(data.sigma.usd,null);
 assert.match(data.sigma.reason,/temporarily unavailable/);

 handler=load(fakeFetch([]));
 response=await handler({request:new Request("https://app.test/api/prices"),env:{SIGMA_TOKEN_ADDRESS:"not-an-address"}});
 assert.equal(response.status,503);
 console.log("PASS SIGMA market pricing API: contract matching, pool quality filters, median price, divergence rejection, signed price change and graceful DEX outage");
})().catch(error=>{console.error("FAIL SIGMA market pricing API",error);process.exit(1);});
