(()=>{
 const $=id=>document.getElementById(id),amount=$("usdtPreviewAmount");
 if(!amount)return;
 const f={kaia:$("usdtKaiaEquivalent"),sigma:$("usdtSigmaEquivalent"),rk:$("usdtKaiaRate"),rs:$("usdtSigmaRate"),status:$("rewardPriceStatus"),stamp:$("rewardPriceTimestamp")};
 let prices=null;
 const fmt=n=>Number.isFinite(n)?new Intl.NumberFormat(undefined,{maximumFractionDigits:6}).format(n):"Unavailable";
 function render(){
  const v=Number(amount.value),ok=Number.isFinite(v)&&v>=0&&v<=1e12;
  f.kaia.textContent=ok&&prices?.kaia?.perUsdt?fmt(v*prices.kaia.perUsdt):"Unavailable";
  f.sigma.textContent=ok&&prices?.sigma?.perUsdt?fmt(v*prices.sigma.perUsdt):"Unavailable";
 }
 amount.addEventListener("input",render);
 const panel=document.querySelector(".usdt-reward-panel");
 if(panel&&!panel.querySelector("[data-sigma-reference-economics]")){
  const note=document.createElement("div");note.className="notice-card";note.dataset.sigmaReferenceEconomics="true";
  const heading=document.createElement("strong");heading.textContent="SIGMA mining reference economics";
  const detail=document.createElement("p");detail.textContent="50 SIGMA = USD 1,000,000 reference accounting = 1 GiB (1,073,741,824 bytes) of independently verified network delivery. This is a fixed protocol accounting reference, not SIGMA's market price, a fiat peg, a funded reserve, a redeemable balance or a payout promise.";
  note.append(heading,detail);
  const first=panel.querySelector(".panel-heading");if(first)first.insertAdjacentElement("afterend",note);else panel.prepend(note);
 }
 const miningNote=document.querySelector("#view-mining .notice-card");
 if(miningNote&&!miningNote.querySelector("[data-sigma-reference-economics]")){
  const detail=document.createElement("p");detail.dataset.sigmaReferenceEconomics="true";
  detail.textContent="Reference economics: 50 SIGMA per verified GiB, corresponding to USD 1,000,000 of non-redeemable protocol reference accounting per GiB. The reference amount is not market value or a user cash reward.";
  miningNote.append(detail);
 }
 async function refresh(){
  f.status.textContent="Refreshing market rates…";
  try{
   const r=await fetch("/api/prices",{headers:{accept:"application/json"},cache:"no-store"}),d=await r.json();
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
 refresh();setInterval(refresh,60000);
})();
