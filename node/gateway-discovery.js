"use strict";
// Discovers HTTPS auditor gateways from the SIGMA API registry.
// Endpoint URLs are transport only: every endpoint must prove the on-chain auditor identity.
async function discoverAuditors(apiBaseUrl, fetchImpl = fetch) {
  const base = String(apiBaseUrl || "").replace(/\/+$/, "");
  if (!base.startsWith("https://")) throw new Error("A trusted HTTPS SIGMA API URL is required for gateway discovery.");
  const response = await fetchImpl(base + "/api/network/gateways", { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Gateway registry unavailable (HTTP " + response.status + ").");
  const registry = await response.json();
  const authorized = Array.isArray(registry.authorizedAuditors) ? registry.authorizedAuditors : [];
  const gateways = Array.isArray(registry.gateways) ? registry.gateways : [];
  if (authorized.length !== 2 || new Set(authorized.map(a => String(a).toLowerCase())).size !== 2) {
    throw new Error("The registry does not expose exactly two independent authorised auditor identities.");
  }
  const selected = [];
  for (const auditor of authorized) {
    const candidates = gateways.filter(g => String(g.auditor).toLowerCase() === String(auditor).toLowerCase())
      .map(g => String(g.url || "").replace(/\/+$/, "")).filter(u => u.startsWith("https://"));
    let live = null;
    for (const url of candidates) {
      try {
        const health = await fetchImpl(url + "/health", { signal: AbortSignal.timeout(5000) });
        if (!health.ok) continue;
        const data = await health.json();
        if (String(data.auditor).toLowerCase() === String(auditor).toLowerCase() && data.status === "ok") {
          live = url; break;
        }
      } catch {}
    }
    if (!live) throw new Error("No healthy gateway currently proves authorised auditor " + auditor + ".");
    selected.push(live);
  }
  return selected;
}
module.exports = { discoverAuditors };
