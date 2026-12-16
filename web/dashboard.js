
(()=> {
 const sidebar=document.getElementById("sidebar");
 const sourceNav=document.querySelector(".nav-list");
 const overview=document.getElementById("view-overview");
 const mining=document.getElementById("view-mining");
 const staking=document.getElementById("view-staking");
 const contracts=document.getElementById("view-contracts");
 const payout=document.getElementById("view-musd");
 if(!sidebar||!sourceNav||!overview||!mining||!payout)return;

 // Build five Android-first destinations from the existing operational modules.
 const wallet=document.createElement("section");
 wallet.className="view";
 wallet.id="view-wallet";
 wallet.setAttribute("aria-label","Wallet");
 while(payout.firstChild) wallet.appendChild(payout.firstChild);
 payout.replaceWith(wallet);

 const convert=document.createElement("section");
 convert.className="view";
 convert.id="view-convert";
 convert.innerHTML='<div class="page-heading"><div><div class="eyebrow">CONVERSION · LIVE INDICATIVE PRICES</div><h1>Convert <em>assets.</em></h1><p>Preview USDT equivalents using indicative market prices. This is not a trade or guaranteed payout quote.</p></div></div>';
 const valuation=overview.querySelector(".usdt-reward-panel");
 if(valuation){valuation.querySelector("h2").textContent="Conversion calculator";convert.appendChild(valuation);}
 const walletSummary=overview.querySelector(".content-grid article:nth-child(2)");
 if(walletSummary) wallet.appendChild(walletSummary);
 const extraLinks=document.createElement("div");
 extraLinks.className="panel wallet-shortcuts";
 extraLinks.innerHTML='<div class="panel-heading"><div><h2>Account tools</h2><p>Additional platform tools remain available without crowding the main navigation.</p></div></div><div class="heading-actions"><a class="secondary-button" href="contributions.html">Contribution records</a><a class="secondary-button" href="admin.html">Administrator review</a></div>';
 wallet.appendChild(extraLinks);

 // Contract administration stays under Mine; Staking is its own primary destination.
 const stakingPage=document.createElement("section");
 stakingPage.className="view";
 stakingPage.id="view-staking";
 stakingPage.setAttribute("aria-label","Staking");
 if(staking){while(staking.firstChild)stakingPage.appendChild(staking.firstChild);staking.remove();}
 document.querySelector(".main-area").insertBefore(stakingPage,document.querySelector(".footer"));
 for(const source of [contracts]){
   if(!source)continue;
   const block=document.createElement("div");
   block.className="mine-secondary-module";
   const heading=document.createElement("div");
   heading.className="module-divider";
   heading.innerHTML='<span>'+ (source.id==="view-staking"?"STAKING":"CONTRACT MANAGEMENT") +'</span>';
   block.appendChild(heading);
   while(source.firstChild)block.appendChild(source.firstChild);
   mining.appendChild(block);
   source.remove();
 }
 document.querySelector(".main-area").insertBefore(wallet,document.querySelector(".footer"));
 document.querySelector(".main-area").insertBefore(convert,document.querySelector(".footer"));

 sourceNav.innerHTML=[
  '<button class="nav-item active" type="button" data-view="overview"><span class="nav-icon">⌂</span> Home</button>',
  '<button class="nav-item" type="button" data-view="mining"><span class="nav-icon">⌁</span> Mine</button>',
  '<button class="nav-item" type="button" data-view="wallet"><span class="nav-icon">◉</span> Wallet</button>',
  '<button class="nav-item" type="button" data-view="convert"><span class="nav-icon">⇄</span> Convert</button>',
  '<button class="nav-item" type="button" data-view="staking"><span class="nav-icon">◇</span> Staking</button>'
 ].join("");
 const nav=[...sourceNav.querySelectorAll("[data-view]")];
 const views=[...document.querySelectorAll(".view")];
 const crumb=document.getElementById("pageCrumb");
 const labels={overview:"Home",mining:"Mine",wallet:"Wallet",convert:"Convert",staking:"Staking"};
 let dock=null;
 function show(name,writeHash=true){
   const target=labels[name]?name:"overview";
   views.forEach(v=>v.classList.toggle("active",v.id==="view-"+target));
   nav.forEach(n=>{const active=n.dataset.view===target;n.classList.toggle("active",active);if(active)n.setAttribute("aria-current","page");else n.removeAttribute("aria-current");});
   if(crumb)crumb.textContent=labels[target];
   sidebar.classList.remove("open");
   if(writeHash&&location.hash!=="#"+target)history.pushState(null,"","#"+target);
   if(dock)dock.querySelectorAll("[data-view]").forEach(n=>n.classList.toggle("active",n.dataset.view===target));
 }
 nav.forEach(n=>n.addEventListener("click",()=>show(n.dataset.view)));
 document.getElementById("menuToggle")?.addEventListener("click",()=>sidebar.classList.toggle("open"));
 document.querySelectorAll("[data-go]").forEach(b=>b.addEventListener("click",()=>show(({contracts:"mining"})[b.dataset.go]||b.dataset.go)));
 document.getElementById("startMiningButton")?.addEventListener("click",()=>document.getElementById("start")?.click());
 document.getElementById("stopMiningButton")?.addEventListener("click",()=>document.getElementById("stop")?.click());
 document.getElementById("refreshPool")?.addEventListener("click",()=>location.reload());
 window.addEventListener("hashchange",()=>show(location.hash.slice(1),false));
 window.addEventListener("popstate",()=>show(location.hash.slice(1),false));
 const initial=location.hash.slice(1);
 show(labels[initial]?initial:"overview",false);
 dock=document.createElement("nav");
 dock.className="mobile-page-dock";
 dock.setAttribute("aria-label","Main pages");
 dock.innerHTML=sourceNav.innerHTML;
 dock.querySelectorAll("[data-view]").forEach(n=>n.addEventListener("click",()=>show(n.dataset.view)));
 document.body.appendChild(dock);
 const syncDock=()=>dock.querySelectorAll("[data-view]").forEach(n=>n.classList.toggle("active",n.dataset.view===(labels[location.hash.slice(1)]?location.hash.slice(1):"overview")));
 window.addEventListener("hashchange",syncDock);window.addEventListener("popstate",syncDock);syncDock();
})();

if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("./service-worker.js").catch(()=>{}));

const mirror = (source, targets, transform = value => value) => {
  const node = document.getElementById(source);
  if (!node) return;
  const update = () => targets.forEach(id => { const target=document.getElementById(id); if(target) target.textContent=transform(node.textContent); });
  new MutationObserver(update).observe(node,{childList:true,subtree:true,characterData:true});
  update();
};
mirror("rate",["overviewMining","miningState","rateDetail","hashrate"]);
mirror("account",["walletAddress"],value=>value.length>22?value.slice(0,10)+"…"+value.slice(-8):value);
const token=document.getElementById("token"),pool=document.getElementById("pool");
const tokenSummary=document.getElementById("tokenSummary"),poolSummary=document.getElementById("poolSummary");
const refreshAddresses=()=>{if(tokenSummary)tokenSummary.textContent=token?.value?token.value.slice(0,8)+"…"+token.value.slice(-6):"Not configured";if(poolSummary)poolSummary.textContent=pool?.value?pool.value.slice(0,8)+"…"+pool.value.slice(-6):"Not configured";};
[token,pool].forEach(node=>node?.addEventListener("input",refreshAddresses));
refreshAddresses();
const accountNode=document.getElementById("account");
if(accountNode)new MutationObserver(()=>{const p=document.getElementById("profileName"),s=document.getElementById("profileSub");if(p)p.textContent=accountNode.textContent.includes("Not connected")?"Wallet not connected":accountNode.textContent;if(s)s.textContent=accountNode.textContent.includes("Not connected")?"Connect to Kaia":"Wallet connected";}).observe(accountNode,{childList:true,characterData:true,subtree:true});

(()=> {
 const cfg=window.APP_CONFIG||{}, nets=cfg.networks||{}, main=nets[8217], test=nets[1001];
 const mining=document.getElementById("view-mining");
 if(!mining||!main||!test)return;
 const panel=document.createElement("section");panel.className="panel rpc-panel";
 const heading=document.createElement("div");heading.className="panel-heading";
 heading.innerHTML='<div><h2>Kaia RPC endpoints</h2><p>Network settings for wallet setup and endpoint diagnostics.</p></div>';
 const badge=document.createElement("span");badge.id="rpcHealth";badge.className="status pending";badge.textContent="CHECKING";heading.appendChild(badge);panel.appendChild(heading);
 for(const net of [main,test]){
   const row=document.createElement("div");row.className="rpc-network";
   const info=document.createElement("div");info.className="rpc-info";
   const name=document.createElement("strong");name.textContent=net.name+" · Chain "+net.chainIdDecimal;
   const url=document.createElement("code");url.textContent=net.rpcUrl;
   const explorer=document.createElement("a");explorer.href=net.explorerUrl;explorer.target="_blank";explorer.rel="noopener";explorer.textContent="Open explorer ↗";
   info.append(name,url,explorer);
   const actions=document.createElement("div");actions.className="rpc-actions";
   const copy=document.createElement("button");copy.type="button";copy.className="secondary-button";copy.textContent="Copy RPC";copy.addEventListener("click",async()=>{try{await navigator.clipboard.writeText(net.rpcUrl);copy.textContent="Copied";}catch{copy.textContent="Copy unavailable";}});
   const change=document.createElement("button");change.type="button";change.className="secondary-button";change.textContent="Add / switch wallet";change.addEventListener("click",async()=>{
     if(!window.ethereum){window.alert("Connect an EVM wallet first.");return;}
     try{await window.ethereum.request({method:"wallet_switchEthereumChain",params:[{chainId:net.chainId}]});}
     catch(err){if(err.code!==4902){window.alert(err.message||"Network switch rejected.");return;}
       try{await window.ethereum.request({method:"wallet_addEthereumChain",params:[{chainId:net.chainId,chainName:net.name,nativeCurrency:net.nativeCurrency,rpcUrls:[net.rpcUrl],blockExplorerUrls:[net.explorerUrl]}]});}
       catch(addErr){window.alert(addErr.message||"Could not add network.");}
     }
   });
   actions.append(copy,change);row.append(info,actions);panel.appendChild(row);
 }
 const note=document.createElement("p");note.className="fine-print";note.textContent="Wallet transactions are signed by your connected wallet. Public RPC availability and rate limits are controlled by the endpoint operator.";panel.appendChild(note);
 const notice=mining.querySelector(".notice-card");if(notice)notice.insertAdjacentElement("afterend",panel);else mining.prepend(panel);
 async function check(){try{const res=await fetch(main.rpcUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_chainId",params:[]})});if(!res.ok)throw Error("HTTP "+res.status);const data=await res.json();if(data.result!==main.chainId)throw Error("Wrong chain");badge.textContent="MAINNET RPC ONLINE";badge.className="status verified";}catch{badge.textContent="RPC CHECK FAILED";badge.className="status pending";}}
 check();
})();
