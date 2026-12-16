const PAYOUT_API_BASE=(window.APP_CONFIG?.apiBaseUrl||location.origin).replace(/\/$/,"");
const payoutApiUrl=path=>PAYOUT_API_BASE+path;
(() => {
  const $ = id => document.getElementById(id);
  const injected = () => SIGMA_WALLET.provider();
  const registerButton = $("registerMusdWallet");
  if (!registerButton) return;
  const status = $("musdWalletStatus"), addressNode = $("musdWalletAddress");
  const message = $("musdWalletMessage"), balanceNode = $("musdBalance");
  const txStatus = $("musdTxStatus"), refreshButton = $("refreshMusdBalance");
  const withdrawButton = $("withdrawMusd");
  const openMetaMaskButton = $("openInMetaMask");
  const MUSD = window.APP_CONFIG?.musd || { address: "0xacA92E438df0B2401fF60dA7E4337B687a2435DA", chainId: 59144, decimals: 6 };
  const TOKEN = ethers.getAddress(MUSD.address);
  const CHAIN_ID = Number(MUSD.chainId);
  const chain = {
    chainId: "0xe708", chainName: "Linea Mainnet",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://rpc.linea.build"], blockExplorerUrls: ["https://lineascan.build"]
  };
  const ABI = [
    "function name() view returns (string)",
    "function symbol() view returns (string)",
    "function decimals() view returns (uint8)",
    "function balanceOf(address) view returns (uint256)",
    "function transfer(address,uint256) returns (bool)"
  ];
  let wallet = null, provider = null, signer = null, token = null;
  const setStatus = (value, kind = "pending") => {
    status.textContent = value;
    status.className = "status " + kind;
  };
  async function ensureLinea() {
    if (!injected()) throw new Error("MetaMask or a compatible EVM wallet is required.");
    await SIGMA_WALLET.switchChain(chain);
  }
  async function getWallet(request = false) {
    if (!injected()) throw new Error("Open SIGMA in MetaMask or install a compatible wallet.");
    const accounts = await injected().request({ method: request ? "eth_requestAccounts" : "eth_accounts" });
    if (!accounts?.length) throw new Error("Connect your MetaMask wallet first.");
    wallet = ethers.getAddress(accounts[0]);
    provider = new ethers.BrowserProvider(injected(), "any", { cacheTimeout: -1 });
    signer = await provider.getSigner();
    return wallet;
  }
  async function getToken() {
    await getWallet(false);
    const network = await provider.getNetwork();
    if (Number(network.chainId) !== CHAIN_ID) throw new Error("Switch to Linea Mainnet (59144).");
    const code = await provider.getCode(TOKEN);
    if (code === "0x") throw new Error("The configured mUSD contract has no code on Linea Mainnet.");
    token = new ethers.Contract(TOKEN, ABI, signer);
    const [name, symbol, decimals] = await Promise.all([token.name(), token.symbol(), token.decimals()]);
    if (!String(name).toLowerCase().includes("metamask") || String(symbol).toUpperCase() !== "MUSD" || Number(decimals) !== Number(MUSD.decimals || 6)) {
      throw new Error("The configured contract did not validate as 6-decimal MetaMask USD.");
    }
    return token;
  }
  async function refreshRegistrationStatus() {
    if (!wallet) return;
    try {
      const response = await fetch(payoutApiUrl("/api/payouts/musd/wallet?wallet=" + encodeURIComponent(wallet)), { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Registration status unavailable.");
      if (result.registered) {
        setStatus("VERIFIED", "verified");
        addressNode.textContent = wallet + " · Linea Mainnet";
      } else {
        setStatus("NOT REGISTERED");
      }
    } catch (error) {
      console.warn("Could not restore mUSD registration status.", error);
    }
  }
  async function refreshBalance() {
    const t = await getToken();
    const balance = await t.balanceOf(wallet);
    balanceNode.textContent = ethers.formatUnits(balance, 6) + " mUSD";
    addressNode.textContent = wallet + " · Linea Mainnet";
    return balance;
  }
  async function register() {
    registerButton.disabled = true;
    setStatus("CONNECTING");
    message.textContent = "Connecting to MetaMask and switching to Linea Mainnet…";
    try {
      if (!await SIGMA_WALLET.waitForProvider()) {
        setStatus("NOT CONNECTED");
        message.textContent = "Opening MetaMask. Register from the SIGMA page inside MetaMask's browser.";
        await SIGMA_WALLET.openInMetaMask();
        return;
      }
      await getWallet(true);
      await ensureLinea();
      await getToken();
      try {
        await injected().request({ method: "wallet_watchAsset", params: {
          type: "ERC20", options: { address: TOKEN, symbol: "MUSD", decimals: Number(MUSD.decimals || 6) }
        }});
      } catch {}
      const challengeResponse = await fetch(payoutApiUrl("/api/payouts/musd/challenge"), {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet, chainId: CHAIN_ID })
      });
      const challenge = await challengeResponse.json();
      if (!challengeResponse.ok) throw new Error(challenge.error || "Could not create payout wallet challenge.");
      const signature = await injected().request({
        method: "personal_sign",
        params: ["0x" + Array.from(new TextEncoder().encode(challenge.message), b => b.toString(16).padStart(2, "0")).join(""), wallet]
      });
      const saved = await fetch(payoutApiUrl("/api/payouts/musd/wallet"), {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet, challengeId: challenge.challengeId, signature })
      });
      const result = await saved.json();
      if (!saved.ok) throw new Error(result.error || "Wallet registration failed.");
      setStatus("VERIFIED", "verified");
      message.textContent = "Wallet ownership verified. Eligible funded rewards can be paid to this Linea address. No spending approval was granted.";
      await refreshBalance();
      await refreshRegistrationStatus();
    } catch (error) {
      setStatus("NOT REGISTERED");
      message.textContent = SIGMA_WALLET.errorMessage(error);
      throw error;
    } finally {
      registerButton.disabled = false;
    }
  }
  async function withdraw() {
    withdrawButton.disabled = true;
    txStatus.textContent = "Checking wallet, network, token contract and balance…";
    try {
      await getWallet(true);
      await ensureLinea();
      const t = await getToken();
      const amountText = $("musdAmount").value.trim();
      if (!/^(?:\d+)(?:\.\d{1,6})?$/.test(amountText) || Number(amountText) <= 0) {
        throw new Error("Enter a positive mUSD amount with no more than 6 decimal places.");
      }
      const amount = ethers.parseUnits(amountText, 6);
      const recipientText = $("musdRecipient").value.trim();
      if (!ethers.isAddress(recipientText)) throw new Error("Enter a valid destination wallet address.");
      const recipient = ethers.getAddress(recipientText);
      if (recipient.toLowerCase() === wallet.toLowerCase()) throw new Error("The destination is already the connected wallet.");
      const balance = await t.balanceOf(wallet);
      if (balance < amount) throw new Error("Insufficient mUSD balance in the connected wallet.");
      txStatus.textContent = "Confirm the mUSD transfer in MetaMask. Linea ETH is required for gas.";
      const gas = await t.transfer.estimateGas(recipient, amount);
      const tx = await t.transfer(recipient, amount, { gasLimit: gas + gas / 5n });
      txStatus.textContent = "Transaction submitted: " + tx.hash;
      const receipt = await tx.wait();
      if (receipt.status !== 1) throw new Error("The mUSD transfer was reverted.");
      txStatus.innerHTML = 'Withdrawal confirmed · <a href="https://lineascan.build/tx/' + tx.hash + '" target="_blank" rel="noopener noreferrer">View transaction</a>';
      $("musdAmount").value = "";
      await refreshBalance();
    } catch (error) {
      txStatus.textContent = SIGMA_WALLET.errorMessage(error);
      throw error;
    } finally {
      withdrawButton.disabled = false;
    }
  }
  openMetaMaskButton?.addEventListener("click", () => SIGMA_WALLET.openInMetaMask()
    .catch(error => { txStatus.textContent = SIGMA_WALLET.errorMessage(error); }));
  registerButton.addEventListener("click", () => register().catch(() => {}));
  refreshButton?.addEventListener("click", () => refreshBalance().catch(error => { txStatus.textContent = SIGMA_WALLET.errorMessage(error); }));
  withdrawButton?.addEventListener("click", () => withdraw().catch(() => {}));
  // app.js reports every account and chain change; restore an authorised session without a prompt.
  // This can run while register() or withdraw() is switching chains, so it must not clear their signer.
  async function restore({ detail }) {
    if (!detail.account) {
      wallet = token = signer = provider = null;
      balanceNode.textContent = "Wallet disconnected";
      addressNode.textContent = "No payout wallet registered.";
      setStatus("NOT CONNECTED");
      return;
    }
    await getWallet(false);
    addressNode.textContent = wallet + " · Linea Mainnet";
    await refreshRegistrationStatus();
    if (Number((await provider.getNetwork()).chainId) === CHAIN_ID) await refreshBalance();
    else balanceNode.textContent = "Switch to Linea to view mUSD";
  }
  window.addEventListener("sigma:wallet", event => restore(event).catch(error => console.warn("Could not restore the mUSD view.", error)));
})();
