"use strict";
const assert = require("assert");
const { discoverAuditors } = require("./gateway-discovery");
const { resolvePublicUrl } = require("./receiver");
(async () => {
  assert.strictEqual(resolvePublicUrl({ RAILWAY_PUBLIC_DOMAIN: "sigma-auditor.up.railway.app" }), "https://sigma-auditor.up.railway.app");
  assert.strictEqual(resolvePublicUrl({ RENDER_EXTERNAL_URL: "https://sigma-auditor.onrender.com/" }), "https://sigma-auditor.onrender.com");
  assert.throws(() => resolvePublicUrl({ PUBLIC_URL: "http://insecure.example" }), /HTTPS/);
  const a="0x1111111111111111111111111111111111111111";
  const b="0x2222222222222222222222222222222222222222";
  const calls=[];
  const fake=async url=>{
    calls.push(url);
    if(url.endsWith("/api/network/gateways")) return {ok:true,json:async()=>({authorizedAuditors:[a,b],gateways:[
      {auditor:a,url:"https://a-primary.example"},{auditor:a,url:"https://a-backup.example"},{auditor:b,url:"https://b.example"}
    ]})};
    if(url==="https://a-primary.example/health") return {ok:false};
    if(url==="https://a-backup.example/health") return {ok:true,json:async()=>({status:"ok",auditor:a})};
    if(url==="https://b.example/health") return {ok:true,json:async()=>({status:"ok",auditor:b})};
    throw new Error("unexpected URL "+url);
  };
  const result=await discoverAuditors("https://token-miner.pages.dev",fake);
  assert.deepStrictEqual(result,["https://a-backup.example","https://b.example"]);
  assert(calls.includes("https://a-primary.example/health"));
  await assert.rejects(()=>discoverAuditors("http://untrusted.example",fake),/HTTPS/);
  console.log("PASS automatic gateway discovery, endpoint health checks and same-identity failover");
})().catch(e=>{console.error(e);process.exit(1);});
