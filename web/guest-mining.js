// Wallet-free mining: paste a public payout address; no extension, connection or signature.
(() => {
  const el = id => document.getElementById(id);
  const anchor = el("startMiningButton");
  if (!anchor || el("guestAddress")) return;

  const box = document.createElement("div");
  box.innerHTML = '<label for="guestAddress">Payout address (no wallet connection needed)</label>'
    + '<input id="guestAddress" placeholder="0x… your public address" autocomplete="off" spellcheck="false">'
    + '<p class="fine-print">Paste only your public address, never a private key or recovery phrase. Check it carefully: rewards go to this address.</p>';
  anchor.before(box);
  const input = el("guestAddress");
  try { input.value = localStorage.getItem("sigma.payoutAddress") || ""; } catch {}

  async function showBalance(address) {
    const token = el("token").value.trim();
    if (!ethers.isAddress(token)) return;
    const net = window.APP_CONFIG.networks[window.APP_CONFIG.defaultChainId || 8217];
    const provider = new ethers.JsonRpcProvider(net.rpcUrl, net.chainIdDecimal, { staticNetwork: true });
    const balance = await new ethers.Contract(token, CONTRACTS.MineToken.abi, provider).balanceOf(address);
    el("statBalance").textContent = ethers.formatEther(balance) + " SIGMA";
  }

  const baseCheckTask = checkTask;
  checkTask = async function () {
    await baseCheckTask();
    if (!currentTask?.guest || signer) return;
    if (currentProof) el("rateDetail").textContent = "Delivery verified · waiting for on-chain submission";
    else if (!currentTask.direct) el("rateDetail").textContent = "Awaiting independently audited network delivery";
    if (currentProof) {
      el("proofStatus").textContent += " Claiming is an on-chain transaction: any wallet with KAIA gas can submit it, and the reward still goes to your address.";
    } else if (!el("renewProof").hidden) {
      el("renewProof").hidden = true;
      el("proofStatus").textContent = "The proof expired. Start a new network contribution.";
    }
  };

  function follow(task) {
    currentTask = task;
    miningActive = true;
    el("rate").textContent = "Network task issued · awaiting verified delivery";
    el("overviewMining").textContent = el("miningState").textContent = "Task pending";
    watchTask();
  }

  async function startGuest() {
    const raw = input.value.trim();
    if (!ethers.isAddress(raw)) throw new Error("Paste a valid public payout address, or connect a wallet.");
    const address = ethers.getAddress(raw);
    const status = await api("/api/network/status");
    if (!status.verifierConfigured || !status.auditorsConfigured || !status.tokenAddress) {
      throw new Error("Network mining is awaiting verifier, auditor and token configuration on the server.");
    }
    el("token").value = status.tokenAddress;
    el("token").dispatchEvent(new Event("input"));
    const task = await api("/api/network/tasks/guest", { address });
    const saved = { taskId: task.taskId, wallet: address, expiresAt: task.expiresAt, token: status.tokenAddress, guest: true, direct: !!status.auditorsSkipped };
    try {
      localStorage.setItem("sigma.payoutAddress", address);
      localStorage.setItem("sigma.guestTask", JSON.stringify(saved));
    } catch {}
    follow(saved);
    if (saved.direct) startDelivery(saved);
    window.dispatchEvent(new CustomEvent("sigma:holdings-refresh", { detail: { address } }));
    log("Task " + task.taskId + " is open for " + address + (status.auditorsSkipped ? ". Sending data now; no auditors are involved." : ". A registered node must deliver it and two auditors must attest it before any reward exists."));
    showBalance(address).catch(() => {});
  }

  const walletStart = el("start").onclick;
  const start = async event => {
    // A typed address takes priority only when no wallet is connected.
    if (signer) return walletStart(event);
    const button = event.currentTarget;
    button.disabled = true;
    try {
      if (!input.value.trim()) window.SIGMA_NAVIGATION?.showPage("mining");
      stopMining();
      await startGuest();
    } catch (error) {
      window.SIGMA_NAVIGATION?.showPage("mining");
      stopMining(); fail(error);
    } finally { button.disabled = false; }
  };
  el("start").onclick = el("startMiningButton").onclick = start;

  try {
    const saved = JSON.parse(localStorage.getItem("sigma.guestTask") || "null");
    if (saved?.guest && saved.expiresAt > Date.now() / 1000 && !signer) {
      follow(saved);
      if (saved.direct) startDelivery(saved);
    }
  } catch {}
})();
