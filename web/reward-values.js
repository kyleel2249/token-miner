const REWARD_API_BASE=(window.APP_CONFIG?.apiBaseUrl||location.origin).replace(/\/$/,"");
const rewardApiUrl=path=>REWARD_API_BASE+path;
(()=>{
 const $=id=>document.getElementById(id),amount=$("usdtPreviewAmount");
 const f={kaia:$("usdtKaiaEquivalent"),sigma:$("usdtSigmaEquivalent"),rk:$("usdtKaiaRate"),rs:$("usdtSigmaRate"),status:$("rewardPriceStatus"),stamp:$("rewardPriceTimestamp")};
 let prices=null;
 const fmt=n=>Number.isFinite(n)?new Intl.NumberFormat(undefined,{maximumFractionDigits:6}).format(n):"Unavailable";
 const usd=n=>Number.isFinite(n)?new Intl.NumberFormat(undefined,{style:"currency",currency:"USD",maximumFractionDigits:2}).format(n):"Unavailable";
 function addMarketDetails(){
  const panel=document.querySelector(".usdt-reward-panel");if(!panel||panel.querySelector("[data-sigma-market-details]"))return;
  const box=document.createElement("div");box.className="market-detail-grid";box.setAttribute("data-sigma-market-details","true");
  for(const [key,label] of [["sigmaPrice","SIGMA market price"],["liquidity","Qualifying Kaia DEX liquidity"],["volume","24-hour DEX volume"],["pools","Qualifying pools"],["trades","24-hour trades"],["marketCap","SIGMA market cap"],["fdv","Fully diluted value"],["change","24-hour price change"]]){
   const item=document.createElement("div");item.className="market-detail";
   const name=document.createElement("span");name.textContent=label;
   const value=document.createElement("strong");value.id="sigmaMarket_"+key;value.textContent="Unavailable";
   item.append(name,value);box.append(item);
  }
  const first=panel.querySelector(".panel-heading");if(first)first.insertAdjacentElement("afterend",box);else panel.prepend(box);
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
 function render(){
  if(!amount)return;
  const v=Number(amount.value),ok=Number.isFinite(v)&&v>=0&&v<=1e12;
  f.kaia.textContent=ok&&prices?.kaia?.perUsdt?fmt(v*prices.kaia.perUsdt):"Unavailable";
  f.sigma.textContent=ok&&prices?.sigma?.perUsdt?fmt(v*prices.sigma.perUsdt):"Unavailable";
 }
 function renderDetails(d){
  const set=(key,value)=>{const node=$("sigmaMarket_"+key);if(node)node.textContent=value;};
  set("sigmaPrice",d.sigma?.usd?usd(d.sigma.usd):"Not priced");
  set("liquidity",Number.isFinite(d.sigma?.liquidityUsd)?usd(d.sigma.liquidityUsd):"Unavailable");
  set("volume",Number.isFinite(d.sigma?.volume24hUsd)?usd(d.sigma.volume24hUsd):"Unavailable");
  set("pools",Number.isFinite(d.sigma?.poolCount)?String(d.sigma.poolCount):"Unavailable");
  set("trades",Number.isFinite(d.sigma?.trades24h)?fmt(d.sigma.trades24h):"Unavailable");
  set("marketCap",Number.isFinite(d.sigma?.marketCapUsd)?usd(d.sigma.marketCapUsd):"Not supplied by DEX feed");
  set("fdv",Number.isFinite(d.sigma?.fdvUsd)?usd(d.sigma.fdvUsd):"Not supplied by DEX feed");
  set("change",Number.isFinite(d.sigma?.priceChange24h)?d.sigma.priceChange24h.toFixed(2)+"%":"Unavailable");
 }
 addMarketDetails();
 addReferenceNote(".usdt-reward-panel","data-sigma-reference-economics","SIGMA / mUSD mining reference",
  "Initial schedule: 1 SIGMA = 1,000 MetaMask USD (mUSD) + 1,000 USDT reference = 1 GiB (1,073,741,824 bytes) of independently verified network delivery. Reference amounts are not funded balances or automatic transfers; market price is independent.");
 addReferenceNote("#view-mining .token-layout","data-sigma-reference-economics","Mining reward reference",
  "1 SIGMA, 1,000 mUSD reference and 1,000 USDT reference per verified GiB. These accounting references are not the SIGMA market price or automatic transfers.");
 addReferenceNote("#view-musd article.panel","data-sigma-reference-economics","Mining-to-payout reference",
  "Initial target: 1 verified GiB corresponds to 1 SIGMA, 1,000 mUSD reference and 1,000 USDT reference. Payout services remain separately gated by verified funded rewards and funded treasuries.");
 if(amount)amount.addEventListener("input",render);
 async function refresh(){
  if(!f.status)return;
  f.status.textContent="Refreshing market rates…";
  try{
   const r=await fetch(rewardApiUrl("/api/prices"),{headers:{accept:"application/json"},cache:"no-store"}),d=await r.json();
   if(!r.ok)throw Error(d.error||"Price service unavailable");
   prices=d;f.rk.textContent=d.kaia?.perUsdt?fmt(d.kaia.perUsdt)+" KAIA / USDT":"Unavailable";
   f.rs.textContent=d.sigma?.perUsdt?fmt(d.sigma.perUsdt)+" SIGMA / USDT":(d.sigma?.reason||"Price feed not configured");
   f.stamp.textContent="Updated "+new Date(d.asOf).toLocaleString()+" · "+(d.sigma?.source||d.source)+(d.sigma?.confidence==="single-pool"?" · single-pool estimate":"");
   f.status.textContent=d.sigma?.usd?"Live indicative prices · "+(d.sigma.source||d.source):"KAIA live · SIGMA market price unavailable";
   renderDetails(d);render();
  }catch(e){
   prices=null;f.status.textContent=e.message||"Market rates unavailable";
   f.rk.textContent="Unavailable";f.rs.textContent="Unavailable";f.stamp.textContent="Market data unavailable. No price is estimated.";render();renderDetails({});
  }
 }
 if(f.status){refresh();setInterval(refresh,60000);}
})();
