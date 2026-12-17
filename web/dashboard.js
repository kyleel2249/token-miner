// Android five-page navigation. One delegated handler owns every navigation control.
(() => {
  const pages = {
    overview: { id: "view-overview", label: "Home" },
    mining: { id: "view-mining", label: "Mine" },
    wallet: { id: "view-wallet", label: "Wallet" },
    convert: { id: "view-convert", label: "Convert" },
    staking: { id: "view-staking", label: "Staking" }
  };
  const aliases = { home: "overview", mine: "mining" };
  const pageNodes = Object.fromEntries(Object.entries(pages).map(([key, page]) => [key, document.getElementById(page.id)]));
  const dock = document.getElementById("mainPageNavigation");
  const missing = Object.entries(pageNodes).filter(([, node]) => !node).map(([key]) => key);
  if (!dock || missing.length) {
    console.error("SIGMA navigation unavailable", { dock: !!dock, missing });
    document.body.dataset.navigationStatus = "error";
    return;
  }

  // Move existing modules only after all destination roots have been verified.
  const overview = pageNodes.overview, mining = pageNodes.mining, wallet = pageNodes.wallet, convert = pageNodes.convert;
  const valuation = overview.querySelector(".usdt-reward-panel");
  if (valuation) {
    const heading = convert.querySelector(".page-heading");
    if (heading) heading.insertAdjacentElement("afterend", valuation);
    valuation.querySelector("h2")?.replaceChildren(document.createTextNode("Indicative conversion calculator"));
  }
  const accountPanel = overview.querySelector(".content-grid article:nth-child(2)");
  if (accountPanel) wallet.appendChild(accountPanel);
  const connectButton = document.getElementById("connect");
  if (connectButton) {
    connectButton.textContent = "Connect MetaMask";
    connectButton.classList.add("full-button");
    wallet.insertBefore(connectButton, wallet.firstChild);
  }
  const contracts = document.getElementById("view-contracts");
  if (contracts) {
    const module = document.createElement("div");
    module.className = "mine-secondary-module";
    const divider = document.createElement("div");
    divider.className = "module-divider";
    divider.textContent = "CONTRACT MANAGEMENT";
    module.appendChild(divider);
    while (contracts.firstChild) module.appendChild(contracts.firstChild);
    mining.appendChild(module);
    contracts.remove();
  }
  const economics = document.createElement("article");
  economics.className = "panel network-economics";
  economics.setAttribute("aria-label", "Network reward schedule");
  economics.innerHTML = '<div class="panel-heading"><div><h2>Network reward schedule</h2><p>Per 1 GiB of independently verified network delivery.</p></div><span class="status pending">FUNDED SETTLEMENT REQUIRED</span></div><div class="wallet-line"><span>SIGMA reference issuance</span><strong>1 SIGMA</strong></div><div class="wallet-line"><span>MetaMask USD reference</span><strong>1,000 mUSD</strong></div><div class="wallet-line"><span>USDT reference</span><strong>1,000 USDT</strong></div><p class="fine-print">Stablecoins are not created by measuring bandwidth. Transfers require real reserves, valid token contracts, independently verified delivery and confirmed transactions. Network and gas fees are deducted from the gross reward before settlement.</p>';
  mining.insertBefore(economics, mining.firstChild);
  const shortcuts = document.createElement("article");
  shortcuts.className = "panel wallet-shortcuts";
  shortcuts.innerHTML = '<div class="panel-heading"><div><h2>Wallet records</h2><p>Review your contribution history.</p></div></div><a class="secondary-button" href="contributions.html">Contribution records</a>';
  wallet.appendChild(shortcuts);

  function showPage(requested, updateHistory = true) {
    const requestedKey = aliases[requested] || requested;
    const key = Object.prototype.hasOwnProperty.call(pages, requestedKey) ? requestedKey : "overview";
    for (const [page, node] of Object.entries(pageNodes)) {
      const active = page === key;
      node.classList.toggle("active", active);
      node.setAttribute("aria-hidden", active ? "false" : "true");
    }
    // Keep the bottom dock and any legacy/secondary navigation in sync.
    document.querySelectorAll("[data-view]").forEach(button => {
      const active = button.getAttribute("data-view") === key;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    const crumb = document.getElementById("pageCrumb");
    if (crumb) crumb.textContent = pages[key].label;
    document.body.dataset.activePage = key;
    document.body.dataset.navigationStatus = "ready";
    if (updateHistory && location.hash !== "#" + key) {
      try { history.pushState({ sigmaPage: key }, "", "#" + key); }
      catch (error) { console.warn("SIGMA navigation history unavailable", error); }
    }
    try { window.scrollTo(0, 0); } catch (_) {}
    return key;
  }

  // Capture-phase delegation makes taps work even when the icon/label is the tap target
  // and prevents unrelated app handlers from swallowing navigation.
  document.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    const navButton = target?.closest("[data-view]");
    if (navButton && (dock.contains(navButton) || navButton.closest(".nav-list"))) {
      const requested = navButton.getAttribute("data-view");
      if (Object.prototype.hasOwnProperty.call(pages, requested)) {
        event.preventDefault();
        showPage(requested);
        return;
      }
    }
    const shortcut = target?.closest("[data-go]");
    if (shortcut) {
      const requested = shortcut.getAttribute("data-go") === "contracts" ? "mining" : shortcut.getAttribute("data-go");
      if (Object.prototype.hasOwnProperty.call(pages, requested)) {
        event.preventDefault();
        showPage(requested);
      }
    }
  }, true);

  window.addEventListener("hashchange", () => showPage(location.hash.slice(1), false));
  window.addEventListener("popstate", () => showPage(location.hash.slice(1), false));
  showPage(location.hash.slice(1), false);
  window.SIGMA_NAVIGATION = { showPage, pages: Object.keys(pages) };
  console.info("SIGMA Android navigation ready", Object.keys(pages));
})();
if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("./service-worker.js").catch(()=>{}));

{ // block scope: app.js already owns the global name "pool"
  const mirror = (source, targets, transform = value => value) => {
    const node = document.getElementById(source);
    if (!node) return;
    const update = () => targets.forEach(id => { const target=document.getElementById(id); if(target) target.textContent=transform(node.textContent); });
    new MutationObserver(update).observe(node,{childList:true,subtree:true,characterData:true});
    update();
  };
  mirror("rate",["hashrate"]);
  mirror("account",["walletAddress"],value=>value.length>22?value.slice(0,10)+"…"+value.slice(-8):value);
  const token=document.getElementById("token"),pool=document.getElementById("pool");
  const tokenSummary=document.getElementById("tokenSummary"),poolSummary=document.getElementById("poolSummary");
  const refreshAddresses=()=>{if(tokenSummary)tokenSummary.textContent=token?.value?token.value.slice(0,8)+"…"+token.value.slice(-6):"Not configured";if(poolSummary)poolSummary.textContent=pool?.value?pool.value.slice(0,8)+"…"+pool.value.slice(-6):"Not configured";};
  [token,pool].forEach(node=>node?.addEventListener("input",refreshAddresses));
  refreshAddresses();
  const accountNode=document.getElementById("account");
  if(accountNode)new MutationObserver(()=>{const p=document.getElementById("profileName"),s=document.getElementById("profileSub");if(p)p.textContent=accountNode.textContent.includes("Not connected")?"Wallet not connected":accountNode.textContent;if(s)s.textContent=accountNode.textContent.includes("Not connected")?"Connect to Kaia":"Wallet connected";}).observe(accountNode,{childList:true,characterData:true,subtree:true});

}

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
       try{await SIGMA_WALLET.switchChain({chainId:net.chainId,chainName:net.name,nativeCurrency:net.nativeCurrency,rpcUrls:[net.rpcUrl],blockExplorerUrls:[net.explorerUrl]});}
       catch(err){window.alert(SIGMA_WALLET.errorMessage(err));}
     });
     actions.append(copy,change);row.append(info,actions);panel.appendChild(row);
   }
   const note=document.createElement("p");note.className="fine-print";note.textContent="Wallet transactions are signed by your connected wallet. Public RPC availability and rate limits are controlled by the endpoint operator.";panel.appendChild(note);
   const notice=mining.querySelector(".notice-card");if(notice)notice.insertAdjacentElement("afterend",panel);else mining.prepend(panel);
   async function check(){try{const res=await fetch(main.rpcUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_chainId",params:[]})});if(!res.ok)throw Error("HTTP "+res.status);const data=await res.json();if(data.result!==main.chainId)throw Error("Wrong chain");badge.textContent="MAINNET RPC ONLINE";badge.className="status verified";}catch{badge.textContent="RPC CHECK FAILED";badge.className="status pending";}}
   check();
  })();

// Reversible bandwidth silo controls. Credits are issued only after receipt verification.
(() => {
 const mining=document.getElementById("view-mining");
 if(!mining||document.getElementById("bandwidthSiloPanel"))return;
 const panel=document.createElement("section");panel.id="bandwidthSiloPanel";panel.className="panel bandwidth-silo-panel";
 panel.innerHTML='<div class="panel-heading"><div><h2>Network bandwidth silo</h2><p>Store confirmed mining data as byte-denominated credits and redeem it for data delivered through the SIGMA edge.</p></div><span class="status pending" id="siloStatus">WALLET REQUIRED</span></div><div class="silo-balance-grid"><div class="silo-balance"><span>Available data credits</span><strong id="siloAvailable">—</strong><small id="siloAvailableGiB">Connect wallet to load</small></div><div class="silo-balance"><span>Reserved for download</span><strong id="siloReserved">—</strong><small id="siloReservedGiB">Waiting on your data pass</small></div></div><div class="silo-actions"><label for="siloTaskId">Verified network task ID</label><input id="siloTaskId" placeholder="0x… task ID" autocomplete="off"><label for="siloTxHash">Successful SIGMA mining transaction</label><input id="siloTxHash" placeholder="0x… transaction hash" autocomplete="off"><button class="primary-button full-button" id="siloConfirmCredit" type="button">Verify transaction and store data in silo</button><p class="fine-print">The transaction must contain the matching SIGMA NetworkContributionMined event and have at least two block confirmations. A proof cannot be credited twice.</p><div class="module-divider"></div><label for="siloRedeemBytes">Data to convert back to network delivery (bytes)</label><input id="siloRedeemBytes" inputmode="numeric" type="number" min="1" step="1" placeholder="Enter bytes to redeem"><button class="secondary-button full-button" id="siloRedeem" type="button">Redeem data credits</button><button class="secondary-button full-button" id="siloRefresh" type="button">Refresh silo balance</button><label for="siloPass">Data pass (keep it private; it never expires)</label><input id="siloPass" placeholder="sdp_…" autocomplete="off"><label for="siloUrl">File address to download with the pass</label><input id="siloUrl" type="url" placeholder="https://…" autocomplete="off"><button class="primary-button full-button" id="siloDownload" type="button">Download with data pass</button><p class="fine-print" id="siloMessage" role="status" aria-live="polite">Redeeming creates a data pass. Downloads are metered against it. Your mobile or internet provider still counts the data you receive.</p></div><div class="silo-history"><strong>Recent network-data redemptions</strong><div id="siloHistory">No redemption records loaded.</div></div>';
 mining.appendChild(panel);
 const api=(window.APP_CONFIG?.apiBaseUrl||location.origin).replace(/\/$/,"");
 const el=id=>document.getElementById(id),fmt=value=>{const n=BigInt(value||0);return n.toLocaleString()+" bytes";},gib=value=>(Number(value||0)/1073741824).toFixed(6)+" GiB";
 async function wallet(){const accounts=await SIGMA_WALLET.provider()?.request({method:"eth_accounts"});if(!accounts?.length)throw Error("Connect MetaMask before using the bandwidth silo.");return accounts[0];}
 async function signedPost(path,action,payload){
  const address=await wallet();
  const challengeResponse=await fetch(api+"/api/silo/challenge",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({wallet:address,action})});
  const challenge=await challengeResponse.json();if(!challengeResponse.ok)throw Error(challenge.error||"Could not authorize silo action.");
  const signature=await SIGMA_WALLET.provider().request({method:"personal_sign",params:[challenge.message,address]});
  const response=await fetch(api+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...payload,wallet:address,challengeId:challenge.challengeId,signature})});
  const data=await response.json();if(!response.ok)throw Error(data.error||"Silo operation failed.");return data;
 }
 const keep=token=>{el("siloPass").value=token;try{localStorage.setItem("sigma.dataPass",token);}catch{}};
 try{el("siloPass").value=localStorage.getItem("sigma.dataPass")||"";}catch{}
 const action=(label,fn)=>{const button=document.createElement("button");button.type="button";button.className="secondary-button";button.textContent=label;button.addEventListener("click",()=>run(button,fn));return button;};
 async function refresh(){
  const address=await wallet(),response=await fetch(api+"/api/silo/balance?wallet="+encodeURIComponent(address),{cache:"no-store"}),data=await response.json();
  if(!response.ok)throw Error(data.error||"Could not load silo balance.");
  el("siloAvailable").textContent=fmt(data.availableBytes);el("siloAvailableGiB").textContent=gib(data.availableBytes);
  el("siloReserved").textContent=fmt(data.reservedBytes);el("siloReservedGiB").textContent=gib(data.reservedBytes);
  el("siloStatus").textContent="CONNECTED";el("siloStatus").className="status verified";
  el("siloHistory").replaceChildren();
  if(!data.redemptions.length){el("siloHistory").textContent="No redemption records yet.";return;}
  for(const item of data.redemptions){const row=document.createElement("div");row.className="silo-history-row";const detail=document.createElement("span");detail.textContent=fmt(item.bytes_requested)+" · "+fmt(item.bytes_used||0)+" delivered";const status=document.createElement("strong");status.textContent=item.delivery_status.toUpperCase();row.append(detail,status);if(["queued","fulfilling"].includes(item.delivery_status)){row.append(action("New pass",async()=>{const data=await signedPost("/api/silo/pass","redeem",{redemptionId:item.id});keep(data.passToken);return "New data pass ready. The old one no longer works.";}),action("Return unused",async()=>{const data=await signedPost("/api/silo/cancel","redeem",{redemptionId:item.id});return "Returned "+fmt(data.restoredBytes)+" to the silo.";}));}el("siloHistory").append(row);}
 }
 const run=async(button,fn)=>{button.disabled=true;try{el("siloMessage").textContent=await fn();await refresh();}catch(error){el("siloMessage").textContent=error.message||"Silo operation failed.";el("siloStatus").textContent="ACTION FAILED";el("siloStatus").className="status pending";}finally{button.disabled=false;}};
 el("siloConfirmCredit").addEventListener("click",()=>run(el("siloConfirmCredit"),async()=>{
  const taskId=el("siloTaskId").value.trim(),txHash=el("siloTxHash").value.trim();
  const verified=await fetch(api+"/api/silo/confirm",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({taskId,txHash})});
  const proof=await verified.json();if(!verified.ok)throw Error(proof.error||"On-chain proof verification failed.");
  const credited=await signedPost("/api/silo/credit","credit",{taskId});
  return "Stored "+fmt(credited.bytes)+" ("+gib(credited.bytes)+") as verified silo credits.";
 }));
 el("siloRedeem").addEventListener("click",()=>run(el("siloRedeem"),async()=>{
  const bytes=el("siloRedeemBytes").value.trim();if(!/^\d+$/.test(bytes)||BigInt(bytes)<=0n)throw Error("Enter a positive whole number of bytes.");
  const data=await signedPost("/api/silo/redeem","redeem",{bytes,idempotencyKey:"silo:"+crypto.randomUUID()});
  keep(data.passToken);return "Data pass ready for "+fmt(data.bytes)+".";
 }));
 // A form post lets the browser stream the file to disk without holding it in memory.
 el("siloDownload").addEventListener("click",async()=>{
  const token=el("siloPass").value.trim(),url=el("siloUrl").value.trim();
  if(!token||!/^https:\/\//i.test(url)){el("siloMessage").textContent="Enter your data pass and an https:// file address.";return;}
  keep(token);
  const form=document.createElement("form");form.method="POST";form.action=api+"/api/silo/deliver";form.target="_blank";
  for(const [name,value] of Object.entries({token,url})){const input=document.createElement("input");input.type="hidden";input.name=name;input.value=value;form.append(input);}
  document.body.append(form);form.submit();form.remove();
  el("siloMessage").textContent="Download requested. Refresh the balance to see what was delivered.";
 });
 el("siloRefresh").addEventListener("click",()=>run(el("siloRefresh"),async()=>{await refresh();return "Silo balance refreshed.";}));
 window.SIGMA_BANDWIDTH_SILO={refresh};
 window.addEventListener("sigma:wallet",event=>{
  if(event.detail.account){refresh().catch(error=>{el("siloMessage").textContent=error.message;});return;}
  el("siloStatus").textContent="WALLET REQUIRED TO REDEEM";el("siloStatus").className="status pending";
 });
})();
