// SIGMA bandwidth node. Sends your chosen dataset to two auditors, who measure it.
// Usage: node node/agent.js config.json   (dashboard on http://127.0.0.1:8787)
const fs = require("fs"), crypto = require("crypto"), http = require("http"), { execFileSync } = require("child_process");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { discoverAuditors } = require("./gateway-discovery");

function onWifi() { // fails closed: anything unrecognised counts as not Wi-Fi
  try {
    const run = (c, a) => execFileSync(c, a, { encoding: "utf8", timeout: 5000 });
    if (process.platform === "linux") {
      const dev = fs.readFileSync("/proc/net/route", "utf8").split("\n").map(l => l.split("\t")).find(f => f[1] === "00000000")?.[0];
      return !!dev && fs.existsSync(`/sys/class/net/${dev}/wireless`);
    }
    if (process.platform === "darwin") {
      const dev = /interface: (\S+)/.exec(run("route", ["-n", "get", "default"]))?.[1];
      return run("networksetup", ["-listallhardwareports"]).split("\n\n").some(b => /Wi-Fi/.test(b) && b.split("\n").includes("Device: " + dev));
    }
    if (process.platform === "win32") return /802\.11/.test(run("powershell", ["-NoProfile", "-Command",
      "(Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object RouteMetric | Select-Object -First 1 | Get-NetAdapter).PhysicalMediaType"]));
  } catch {}
  return false;
}

function createAgent(cfg, { wifi = onWifi } = {}) {
  let s = { optedIn: false, paused: false, wifiOnly: true, dailyCapMB: 500, monthlyCapMB: 5000, day: "", dayBytes: 0, month: "", monthBytes: 0 };
  try { s = { ...s, ...JSON.parse(fs.readFileSync(cfg.stateFile, "utf8")) }; } catch {}
  let status = "Waiting for opt-in", busy = false, activeAuditors = [];
  async function refreshAuditors() {
    try { activeAuditors = await discoverAuditors(cfg.apiBaseUrl); }
    catch (error) {
      // Backward-compatible explicit endpoints are used only when supplied by an existing node config.
      // New production installs need no URL list and use the signed registry exclusively.
      if (Array.isArray(cfg.auditors) && cfg.auditors.length === 2) activeAuditors = cfg.auditors.map(a => { let u = String(a); while (u.endsWith("/")) u = u.slice(0, -1); return u; });
      else throw error;
    }
    if (activeAuditors.length !== 2 || new Set(activeAuditors).size !== 2) throw new Error("Exactly two independent healthy auditor gateways are required.");
    return activeAuditors;
  }
  const save = () => fs.writeFileSync(cfg.stateFile, JSON.stringify(s));
  function roll() {
    const now = new Date().toISOString(), day = now.slice(0, 10), month = now.slice(0, 7);
    if (s.day !== day) { s.day = day; s.dayBytes = 0; }
    if (s.month !== month) { s.month = month; s.monthBytes = 0; }
  }
  function blocked(next = 0) {
    roll();
    if (!s.optedIn) return "Waiting for opt-in";
    if (s.paused) return "Paused";
    if (s.wifiOnly && !wifi()) return "Waiting for Wi-Fi";
    if (s.dayBytes + next > s.dailyCapMB * 1e6) return "Daily data cap reached";
    if (s.monthBytes + next > s.monthlyCapMB * 1e6) return "Monthly data cap reached";
    return null;
  }
  async function json(url, body) {
    const res = await fetch(url, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status} from ${new URL(url).host}`);
    return data;
  }
  // "attested" = done automatically, a string = the auditors' own failure message, null = sign and submit manually from here.
  async function autoOutcome(taskId) {
    const end = Date.now() + (cfg.autoWaitSeconds ?? 240) * 1000;
    for (;;) {
      const seen = await Promise.all(activeAuditors.map(a => json(`${a}/receipt/${taskId}`).catch(() => ({ state: "disabled" }))));
      if (seen.some(r => r.state === "attested")) return "attested";
      const failed = seen.find(r => r.state === "failed");
      if (failed) return failed.error || "Auditors could not finish the attestation";
      if (!seen.some(r => r.state === "pending") || Date.now() > end) return null;
      await sleep(cfg.autoPollMs ?? 2000);
    }
  }
  const probe = async (a, taskId) => { // the auditor times this round trip itself; failures just leave the latency score lower
    try { const { nonce } = await json(`${a}/ping/${taskId}`); await fetch(`${a}/pong/${taskId}?nonce=${nonce}`, { method: "POST" }); } catch {}
  };
  async function runTask() {
    if (busy) return; if ((status = blocked())) return;
    busy = true;
    try {
      // Issue the work task immediately. Auditor discovery is deliberately downstream:
      // unavailable/slow auditors must never prevent the miner from starting a task.
      const task = await json(cfg.apiBaseUrl + "/api/network/tasks/guest", { address: cfg.wallet });
      // Servers running without auditors measure the bytes themselves.
      const server = await json(cfg.apiBaseUrl + "/api/network/status").catch(() => ({}));
      if (server.auditorsSkipped === true) return await deliverDirect(task.taskId);
      status = "Task started; discovering independent auditors";
      const auditors = await refreshAuditors();
      const data = fs.readFileSync(cfg.dataFile);
      // At least 8 chunks, so first-to-last arrival spans the server's minimum session.
      const chunk = Math.min(cfg.chunkBytes || 262144, Math.ceil(data.length / 8));
      const total = data.length * auditors.length;
      if (blocked(total)) { status = "Not enough cap left for one delivery"; return; }
      const lastProbe = {}, pace = (cfg.minSeconds ?? 65) * 1000 / Math.max(1, Math.ceil(data.length / chunk) - 1);
      for (let at = 0; at < data.length; at += chunk) {
        const part = data.subarray(at, at + chunk);
        for (const auditor of auditors) {
          const stop = blocked(part.length);
          if (stop) { status = stop + " (delivery abandoned)"; return; }
          s.dayBytes += part.length; s.monthBytes += part.length; save(); // counted before sending
          const res = await fetch(`${auditor}/deliver/${task.taskId}?wallet=${cfg.wallet}&offset=${at}&size=${data.length}`, { method: "POST", body: part });
          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Auditor refused data");
          if (at + chunk < data.length && (!lastProbe[auditor] || Date.now() - lastProbe[auditor] >= (cfg.probeMs ?? 5000))) {
            for (let i = lastProbe[auditor] ? 1 : 3; i > 0; i--) await probe(auditor, task.taskId); // three at the start, then every few seconds
            lastProbe[auditor] = Date.now();
          }
        }
        status = `Delivering ${Math.round(100 * (at + part.length) / data.length)}%`;
        if (at + chunk < data.length) await sleep(pace);
      }
      const seen = await Promise.all(auditors.map(a => json(`${a}/evidence/${task.taskId}`)));
      const local = crypto.createHash("sha256").update(data).digest("hex"); // what we actually sent
      const bad = auditors.filter((a, i) => seen[i].sha256 !== local);
      if (bad.length) throw new Error("An auditor's SHA-256 differs from the data sent: " + bad.join(", "));
      if (seen.some(m => !Number.isInteger(m.qualityBps))) throw new Error("An auditor did not report a quality measurement");
      const quality = Math.min(...seen.map(m => m.qualityBps)), minQuality = cfg.minQualityBps ?? 7000;
      if (quality < minQuality) throw new Error(`Measured delivery quality ${quality} bps is below the minimum ${minQuality}`);
      const receipt = { chainId: cfg.chainId, tokenAddress: cfg.tokenAddress, taskId: task.taskId, wallet: cfg.wallet,
        verifiedBytes: Math.min(...seen.map(m => m.bytes)), durationSeconds: Math.min(...seen.map(m => m.seconds)),
        qualityBps: quality, evidenceRef: seen[0].evidenceRef, observedAt: Math.floor(Date.now() / 1000) };
      // If the lead auditor runs in automatic mode it signs with its peers and submits the attestation itself.
      const auto = await autoOutcome(task.taskId);
      if (auto === "attested") status = `Verified ${receipt.verifiedBytes} bytes, signed by both auditors automatically. Submit the proof in SIGMA to claim.`;
      else if (auto) status = "Error: " + auto;
      else {
        const prepared = await json(cfg.apiBaseUrl + "/api/network/prepare", receipt);
        const signingRequest = { ...receipt, sha256: local, proof: prepared.proof, domain: prepared.domain, types: prepared.types };
        const auditorReceipts = await Promise.all(auditors.map(a => json(a + "/sign", signingRequest)));
        await json(cfg.apiBaseUrl + "/api/network/attest", { ...receipt, proof: prepared.proof, auditorReceipts });
        status = `Verified ${receipt.verifiedBytes} bytes. Submit the proof in SIGMA to claim.`;
      }
    } catch (e) { status = "Error: " + e.message; }
    finally { busy = false; }
  }
  async function deliverDirect(taskId) {
    const data = fs.readFileSync(cfg.dataFile), chunk = Math.min(cfg.chunkBytes || 262144, 1048576);
    if (blocked(data.length)) { status = "Not enough cap left for one delivery"; return; }
    const pace = (cfg.minSeconds ?? 65) * 1000 / Math.max(1, Math.ceil(data.length / chunk));
    for (let at = 0; at < data.length; at += chunk) {
      const part = data.subarray(at, at + chunk), stop = blocked(part.length);
      if (stop) { status = stop + " (delivery abandoned)"; return; }
      s.dayBytes += part.length; s.monthBytes += part.length; save(); // counted before sending
      const res = await fetch(`${cfg.apiBaseUrl}/api/network/deliver?wallet=${cfg.wallet}&taskId=${taskId}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: part });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Server refused data");
      status = `Delivering ${Math.round(100 * (at + part.length) / data.length)}%`;
      await sleep(pace);
    }
    const done = await json(cfg.apiBaseUrl + "/api/network/complete", { wallet: cfg.wallet, taskId });
    status = `Verified ${done.verifiedBytes} bytes. Submit the proof in SIGMA to claim.`;
  }
  function update(body) {
    for (const k of ["optedIn", "paused", "wifiOnly"]) if (typeof body[k] === "boolean") s[k] = body[k];
    for (const k of ["dailyCapMB", "monthlyCapMB"]) if (Number.isFinite(body[k]) && body[k] >= 0) s[k] = body[k];
    status = blocked() || "Ready"; save();
  }
  const view = () => (roll(), { ...s, status: busy ? status : blocked() || status || "Ready" });
  const page = `<!doctype html><meta name="viewport" content="width=device-width"><title>SIGMA node</title>
<style>:root{color-scheme:light dark}body{font:16px system-ui;max-width:32rem;margin:2rem auto;padding:0 1rem}label,button{display:block;margin:.8rem 0}button{padding:.6rem 1rem}</style>
<h1>SIGMA bandwidth node</h1><p id=st role=status></p><p id=use></p>
<p>Opting in uploads your configured dataset to the listed auditors using your internet data. Your IP address is visible to them.</p>
<label><input type=checkbox id=optedIn> I opt in</label><label><input type=checkbox id=wifiOnly> Wi-Fi only</label>
<label>Daily cap (MB) <input type=number min=0 id=dailyCapMB></label><label>Monthly cap (MB) <input type=number min=0 id=monthlyCapMB></label>
<button id=pause></button><script>
const $=i=>document.getElementById(i);let s;
async function load(b){s=await(await fetch("/state",b&&{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)})).json();
$("st").textContent=s.status;$("use").textContent="Today "+(s.dayBytes/1e6).toFixed(1)+" MB, this month "+(s.monthBytes/1e6).toFixed(1)+" MB";
for(const k of["optedIn","wifiOnly"])$(k).checked=s[k];for(const k of["dailyCapMB","monthlyCapMB"])if(document.activeElement!==$(k))$(k).value=s[k];$("pause").textContent=s.paused?"Resume":"Pause"}
for(const k of["optedIn","wifiOnly"])$(k).onchange=e=>load({[k]:e.target.checked});
for(const k of["dailyCapMB","monthlyCapMB"])$(k).onchange=e=>load({[k]:+e.target.value});
$("pause").onclick=()=>load({paused:!s.paused});load();setInterval(load,3000)</script>`;
  const server = http.createServer((req, res) => {
    // Loopback Host + JSON content type blocks other websites from driving the controls.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || "")) return res.writeHead(403).end();
    const send = () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(view()));
    if (req.url === "/") return res.writeHead(200, { "content-type": "text/html" }).end(page);
    if (req.url !== "/state") return res.writeHead(404).end();
    if (req.method !== "POST") return send();
    if (req.headers["content-type"] !== "application/json") return res.writeHead(415).end();
    let text = ""; req.on("data", d => { text += d; if (text.length > 1024) req.destroy(); });
    req.on("end", () => { try { update(JSON.parse(text)); send(); } catch { res.writeHead(400).end(); } });
  });
  return { runTask, update, view, server };
}
module.exports = { createAgent, onWifi };
if (require.main === module) {
  const cfg = { stateFile: "node-state.json", ...JSON.parse(fs.readFileSync(process.argv[2], "utf8")) };
  if (!cfg.apiBaseUrl || !cfg.apiBaseUrl.startsWith("https://")) throw new Error("Set the trusted HTTPS SIGMA API URL; auditor gateway URLs are discovered automatically.");
  const agent = createAgent(cfg);
  agent.server.listen(8787, "127.0.0.1", () => console.log("Dashboard: http://127.0.0.1:8787"));
  setInterval(agent.runTask, (cfg.intervalSeconds || 900) * 1000); agent.runTask();
}
