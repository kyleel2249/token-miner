// Token-owner action. The wallet signs; no key ever reaches this page or the server.
(() => {
  const TOKEN = "0x59673B71aed164E9A52C15a8b11C22222FaDAD5e";
  const SIGNER = "0xc5CF32d2353541f9D7cBa77D7158969940BaE981";
  const ABI = ["function owner() view returns (address)", "function verifiers(address) view returns (bool)",
    "function bandwidthSilo() view returns (address)", "function setVerifier(address,bool)"];
  const $ = id => document.getElementById(id), say = text => { $("status").textContent = text; };
  $("tokenAddress").textContent = TOKEN;
  $("signerAddress").textContent = SIGNER;

  async function connect() {
    const injected = window.ethereum;
    if (!injected) throw new Error("No wallet found. Open this page in your wallet's browser.");
    await injected.request({ method: "eth_requestAccounts" });
    try { await injected.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x2019" }] }); }
    catch (error) {
      if (error.code !== 4902) throw error;
      await injected.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0x2019", chainName: "Kaia Mainnet",
        nativeCurrency: { name: "KAIA", symbol: "KAIA", decimals: 18 }, rpcUrls: ["https://public-en.node.kaia.io"], blockExplorerUrls: ["https://kaiascan.io"] }] });
    }
    const provider = new ethers.BrowserProvider(injected, "any");
    if (Number((await provider.getNetwork()).chainId) !== 8217) throw new Error("Switch the wallet to Kaia Mainnet (8217).");
    const signer = await provider.getSigner();
    return { account: await signer.getAddress(), token: new ethers.Contract(TOKEN, ABI, signer) };
  }

  async function set(enabled) {
    say("Checking the contract…");
    const { account, token } = await connect();
    const [owner, current, silo] = await Promise.all([token.owner(), token.verifiers(SIGNER), token.bandwidthSilo()]);
    const siloNote = silo === ethers.ZeroAddress ? " Warning: no bandwidth silo is linked, so rewards will still fail." : "";
    if (current === enabled) return say((enabled ? "The signer is already authorised. Nothing to send." : "The signer is not authorised. Nothing to revoke.") + siloNote);
    if (owner.toLowerCase() !== account.toLowerCase()) throw new Error("This wallet is not the token owner. Switch to " + owner + ".");
    say("Confirm the transaction in your wallet…");
    const tx = await token.setVerifier(SIGNER, enabled);
    say("Waiting for confirmation: " + tx.hash);
    await tx.wait();
    if (await token.verifiers(SIGNER) !== enabled) throw new Error("The transaction confirmed but the signer state did not change.");
    say((enabled ? "Authorised. All miners can now receive rewards." : "Revoked.") + " Transaction " + tx.hash + siloNote);
  }

  for (const [id, enabled] of [["authorize", true], ["revoke", false]]) $(id).onclick = async () => {
    $("authorize").disabled = $("revoke").disabled = true;
    try { await set(enabled); } catch (error) { say(error.shortMessage || error.message); }
    finally { $("authorize").disabled = $("revoke").disabled = false; }
  };
})();
