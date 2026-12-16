(function () {
  "use strict";
  const config = window.APP_CONFIG || {};
  const networks = config.networks || {};
  const byId = id => document.getElementById(id);
  const mainnet = networks[8217], kairos = networks[1001];
  const target = document.querySelector("#view-mining .page-heading");
  if (target && mainnet && kairos) {
    const panel = document.createElement("section");
    panel.className = "panel network-endpoints";
    panel.innerHTML = '<div class="panel-heading"><div><h2>Kaia network endpoints</h2><p>RPC details for wallet configuration and network diagnostics.</p></div><span class="status pending" id="rpcHealth">CHECKING RPC</span></div>' +
      '<div class="allocation-rows">' +
      '<div><span>Kaia Mainnet · Chain 8217</span><strong><a href="' + mainnet.explorerUrl + '" target="_blank" rel="noopener">Explorer ↗</a></strong></div>' +
      '<div class="rpc-row"><span class="rpc-url">' + mainnet.rpcUrl + '</span><button class="secondary-button" data-copy-rpc="8217">Copy RPC</button><button class="secondary-button" data-switch-network="8217">Switch wallet</button></div>' +
      '<div><span>Kairos Testnet · Chain 1001</span><strong><a href="' + kairos.explorerUrl + '" target="_blank" rel="noopener">Explorer ↗</a></strong></div>' +
      '<div class="rpc-row"><span class="rpc-url">' + kairos.rpcUrl + '</span><button class="secondary-button" data-copy-rpc="1001">Copy RPC</button><button class="secondary-button" data-switch-network="1001">Switch wallet</button></div>' +
      '</div><p class="muted">Wallet transactions are signed through your connected wallet. These public RPC endpoints are also used for endpoint health checks; public-node capacity and availability are not guaranteed.</p>';
    target.insertAdjacentElement("afterend", panel);
  }
  async function healthCheck() {
    const badge = byId("rpcHealth");
    if (!badge || !mainnet) return;
    try {
      const response = await fetch(mainnet.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      if (data.result !== mainnet.chainId) throw new Error("Unexpected chain");
      badge.textContent = "MAINNET RPC ONLINE";
      badge.className = "status verified";
    } catch (_) {
      badge.textContent = "RPC CHECK FAILED";
      badge.className = "status pending";
    }
  }
  document.addEventListener("click", async event => {
    const copy = event.target.closest("[data-copy-rpc]");
    if (copy) {
      const network = networks[copy.dataset.copyRpc];
      if (!network) return;
      try { await navigator.clipboard.writeText(network.rpcUrl); copy.textContent = "Copied"; }
      catch (_) { copy.textContent = "Copy unavailable"; }
      return;
    }
    const button = event.target.closest("[data-switch-network]");
    if (!button) return;
    const network = networks[button.dataset.switchNetwork];
    if (!network) return;
    if (!window.ethereum) { window.alert("Install or connect an EVM wallet first."); return; }
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: network.chainId }] });
    } catch (error) {
      if (error.code !== 4902) { window.alert(error.message || "Network switch was rejected."); return; }
      try {
        await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{
          chainId: network.chainId, chainName: network.name,
          nativeCurrency: network.nativeCurrency, rpcUrls: [network.rpcUrl],
          blockExplorerUrls: [network.explorerUrl]
        }] });
      } catch (addError) { window.alert(addError.message || "Could not add network to wallet."); }
    }
  });
  healthCheck();
})();
