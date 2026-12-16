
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
