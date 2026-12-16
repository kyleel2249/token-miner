(() => {
  const $ = id => document.getElementById(id);
  const API = String(window.APP_CONFIG?.apiBaseUrl || "").replace(/\/$/, "");
  let signer, wallet;
  const say = value => ($("status").textContent = value);
  async function post(path, body) {
    const r = await fetch(API + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) throw new Error(d?.error || "Request failed (HTTP " + r.status + ").");
    return d;
  }
  async function signed(path, payload = {}) {
    const c = await post("/api/contributions/challenge", { wallet, purpose: "contribution" });
    const signature = await signer.signMessage(c.message);
    return post(path, { ...payload, wallet, challengeId: c.challengeId, signature });
  }
  $("connect").onclick = async () => {
    try {
      if (!window.ethereum) throw new Error("Open this page with an EVM wallet such as MetaMask.");
      const provider = new ethers.BrowserProvider(window.ethereum);
      await provider.send("eth_requestAccounts", []);
      signer = await provider.getSigner(); wallet = ethers.getAddress(await signer.getAddress());
      $("wallet").textContent = wallet; $("submit").disabled = false; $("history").disabled = false; say("Wallet connected.");
    } catch (e) { say(e.shortMessage || e.message); }
  };
  // The same key is reused while the form is unchanged, so retrying after a lost response cannot duplicate a record.
  let attempt = { key: "", form: "" };
  $("submit").onclick = async () => {
    try {
      $("submit").disabled = true;
      const reportedBytes = Number($("bytes").value), source = $("source").value;
      if ($("bytes").value.trim() === "" || !Number.isSafeInteger(reportedBytes) || reportedBytes < 0) throw new Error("Enter a non-negative whole number of bytes.");
      const form = [wallet, reportedBytes, source].join("|");
      if (attempt.form !== form) attempt = { form, key: crypto.randomUUID() };
      const d = await signed("/api/contributions", { reportedBytes, source, idempotencyKey: attempt.key });
      attempt = { key: "", form: "" };
      say("Record " + d.id + " submitted. Status: " + d.verificationStatus + ". Eligible bytes: 0. SIGMA reward: 0.");
    } catch (e) { say(e.shortMessage || e.message); } finally { $("submit").disabled = !wallet; }
  };
  $("history").onclick = async () => {
    try {
      $("history").disabled = true;
      const { items } = await signed("/api/contributions/mine");
      $("records").replaceChildren(...items.map(item => {
        const li = document.createElement("li");
        li.textContent = new Date(item.submitted_at * 1000).toLocaleString() + " · " + item.source + " · reported " + item.reported_bytes.toLocaleString() + " bytes · eligible " + item.eligible_bytes.toLocaleString() + " · " + item.verification_status;
        return li;
      }));
      say(items.length ? items.length + " record(s) loaded." : "You have no contribution records yet.");
    } catch (e) { say(e.shortMessage || e.message); } finally { $("history").disabled = !wallet; }
  };
})();
