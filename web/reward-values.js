const API_BASE=(window.APP_CONFIG?.apiBaseUrl||location.origin).replace(/\/$/,"");
const apiUrl=path=>API_BASE+path;
(()=>{
 const $=id=>document.getElementById(id),amount=$("usdtPreviewAmount");
 const f={kaia:$("usdtKaiaEquivalent"),sigma:$("usdtSigmaEquivalent"),rk:$("usdtKaiaRate"),rs:$("usdtSigmaRate"),status:$("rewardPriceStatus"),stamp:$("rewardPriceTimestamp")};
 let prices=null;
 const fmt=n=>Number.isFinite(n)?new Intl.NumberFormat(undefined,{maximumFractionDigits:6}).format(n):"Unavailable";
 function render(){
  if(!amount)return;
  const v=Number(amount.value),ok=Number.isFinite(v)&&v>=0&&v<=1e12;
  f.kaia.textContent=ok&&prices?.kaia?.perUsdt?fmt(v*prices.kaia.perUsdt):"Unavailable";
  f.sigma.textContent=ok&&prices?.sigma?.perUsdt?fmt(v*prices.sigma.perUsdt):"Unavailable";
 }
 function addReferenceNote(selector,marker,headingText,bodyText){
  const panel=document.querySelector(selector);
  if(!panel||panel.querySelector("["+marker+"]"))return;
  const note=document.createElement("div");note.className="notice-card";note.setAttribute(marker,"true");
  const heading=document.createElement("strong");heading.textContent=headingText;
  const detail=document.createElement("p");detail.textContent=bodyText;
  note.append(heading,detail);
  const first=panel.querySelector(".panel-heading");if(first)first.insertAdjacentElement("afterend",note);else panel.prepend(note);
 }
 addReferenceNote(".usdt-reward-panel","data-sigma-reference-economics","SIGMA / mUSD mining reference",
  "Initial schedule: 1 SIGMA = 1,000 MetaMask USD (mUSD) + 1,000 USDT reference = 1 GiB (1,073,741,824 bytes) of independently verified network delivery. The initial reference is 1,000 mUSD and 1,000 USDT reference per SIGMA. Reference amounts are not funded balances or automatic transfers.");
 addReferenceNote("#view-mining .token-layout","data-sigma-reference-economics","Mining reward reference",
  "1 SIGMA, 1,000 mUSD reference and 1,000 USDT reference per verified GiB. mUSD is settled separately on Linea; this Kaia mining contract records a reference calculation only and does not transfer mUSD. Actual payouts require a funded, activated Linea payout service.");
 addReferenceNote("#view-musd article.panel","data-sigma-reference-economics","Mining-to-payout reference",
  "Initial target: 1 verified GiB corresponds to 1 SIGMA, 1,000 mUSD reference and 1,000 USDT reference. The payout service remains separately gated by verified funded rewards, wallet registration, a valid fee quote and a funded Linea treasury.");
 if(amount)amount.addEventListener("input",render);
 async function refresh(){
  if(!f.status)return;
  f.status.textContent="Refreshing market rates…";
  try{
   const r=await fetch(apiUrl("/api/prices"),{headers:{accept:"application/json"},cache:"no-store"}),d=await r.json();
   if(!r.ok)throw Error(d.error||"Price service unavailable");
   prices=d;f.rk.textContent=d.kaia.perUsdt?fmt(d.kaia.perUsdt)+" KAIA / USDT":"Unavailable";
   f.rs.textContent=d.sigma.perUsdt?fmt(d.sigma.perUsdt)+" SIGMA / USDT":"Price feed not configured";
   f.stamp.textContent="Updated "+new Date(d.asOf).toLocaleString();
   f.status.textContent="Live indicative prices · "+d.source;render();
  }catch(e){
   prices=null;f.status.textContent=e.message||"Market rates unavailable";
   f.rk.textContent="Unavailable";f.rs.textContent="Unavailable";render();
  }
 }
 if(f.status){refresh();setInterval(refresh,60000);}
})();
