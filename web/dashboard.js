
(()=>{const sidebar=document.getElementById('sidebar');document.getElementById('menuToggle')?.addEventListener('click',()=>sidebar.classList.toggle('open'));const nav=[...document.querySelectorAll('[data-view]')];const views=[...document.querySelectorAll('.view')];const crumb=document.getElementById('pageCrumb');function show(name){views.forEach(v=>v.classList.toggle('active',v.id==='view-'+name));nav.forEach(n=>n.classList.toggle('active',n.dataset.view===name));if(crumb)crumb.textContent=name[0].toUpperCase()+name.slice(1);sidebar.classList.remove('open')}nav.forEach(n=>n.addEventListener('click',()=>show(n.dataset.view)));document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>show(b.dataset.go)));document.getElementById('startMiningButton')?.addEventListener('click',()=>document.getElementById('start').click());document.getElementById('stopMiningButton')?.addEventListener('click',()=>document.getElementById('stop').click());document.getElementById('refreshPool')?.addEventListener('click',()=>location.reload());})();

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
