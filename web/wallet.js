// Shared wallet access: provider discovery, network switching, MetaMask deep links and readable errors.
(function (root) {
  let metaMask = null, other = null;
  // EIP-6963: prefer MetaMask when several extensions compete for window.ethereum.
  root.addEventListener("eip6963:announceProvider", event => {
    const { info, provider } = event.detail || {};
    if (!provider) return;
    if (info?.rdns === "io.metamask") metaMask = provider;
    else other ||= provider;
  });
  root.dispatchEvent(new Event("eip6963:requestProvider"));
  const provider = () => metaMask || root.ethereum || other;

  // MetaMask Mobile can inject its provider after the page scripts have run.
  function waitForProvider(timeout = 1500) {
    if (provider()) return Promise.resolve(provider());
    return new Promise(resolve => {
      const done = () => {
        clearTimeout(timer);
        root.removeEventListener("ethereum#initialized", done);
        root.removeEventListener("eip6963:announceProvider", done);
        resolve(provider());
      };
      const timer = setTimeout(done, timeout);
      root.addEventListener("ethereum#initialized", done);
      root.addEventListener("eip6963:announceProvider", done);
      root.dispatchEvent(new Event("eip6963:requestProvider"));
    });
  }

  const errorCode = error => error?.data?.originalError?.code ?? error?.info?.error?.code ?? error?.error?.code ?? error?.code;

  function errorMessage(error) {
    const code = errorCode(error);
    if (code === 4001 || code === "ACTION_REJECTED" || error?.code === "ACTION_REJECTED") return "The request was rejected in your wallet.";
    if (code === -32002) return "Your wallet already has a request waiting. Open it, approve or reject that request, then try again.";
    return error?.shortMessage === "could not coalesce error"
      ? error.error?.message || error.message
      : error?.shortMessage || error?.message || "The wallet request failed.";
  }

  // params is a wallet_addEthereumChain object; its chainId is a hex string.
  async function switchChain(params) {
    const injected = provider();
    if (!injected) throw new Error("No wallet found. Open SIGMA in the MetaMask browser.");
    const change = () => injected.request({ method: "wallet_switchEthereumChain", params: [{ chainId: params.chainId }] });
    try { await change(); }
    catch (error) {
      // Desktop reports 4902 directly; MetaMask Mobile nests it or only says the chain is unrecognized.
      if (errorCode(error) !== 4902 && !/unrecognized chain|4902/i.test(error?.message || "")) throw error;
      await injected.request({ method: "wallet_addEthereumChain", params: [params] });
      if (Number(await injected.request({ method: "eth_chainId" })) !== Number(params.chainId)) await change();
    }
    if (Number(await injected.request({ method: "eth_chainId" })) !== Number(params.chainId)) {
      throw new Error("Select " + params.chainName + " in your wallet, then try again.");
    }
  }

  const isNative = () => !!root.Capacitor?.isNativePlatform?.();

  // The Android app runs on https://localhost, which MetaMask cannot open, so it uses the deployed site.
  function dappUrl() {
    const base = isNative() ? root.APP_CONFIG?.apiBaseUrl : root.location.href;
    if (!base) throw new Error("This app build has no public SIGMA address to open in MetaMask.");
    const url = new URL(base);
    return "https://" + url.host + url.pathname.replace(/index\.html$/, "") + url.search;
  }

  // MetaMask expects the dapp address after /dapp/ without a scheme and without percent-encoding.
  const deepLink = () => "https://link.metamask.io/dapp/" + dappUrl().slice("https://".length);

  async function openInMetaMask() {
    const native = root.Capacitor?.Plugins?.SigmaBackground;
    if (isNative() && native?.openMetaMask) return native.openMetaMask({ url: dappUrl() });
    root.location.href = deepLink();
  }

  root.SIGMA_WALLET = { provider, waitForProvider, switchChain, openInMetaMask, deepLink, errorMessage };
})(window);
