// Pool-only gas sponsor for SIGMA staking. CPU/proof-of-work mining relay endpoints are retired.
const http = require("http");
const { ethers } = require("ethers");

const { createRelayer } = require("../functions/lib/relayer.cjs");
const bad = (status, error) => Object.assign(new Error(error), { status });

function startServer(relayer, { port = 8787, host = "127.0.0.1", corsOrigin = "" } = {}) {
  const server = http.createServer(async (request, response) => {
    const send = (status, body) => {
      const headers = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" };
      if (corsOrigin) { headers["access-control-allow-origin"] = corsOrigin; headers.vary = "origin"; }
      response.writeHead(status, headers);
      response.end(JSON.stringify(body));
    };
    try {
      if (request.method === "OPTIONS") {
        response.writeHead(204, corsOrigin ? {
          "access-control-allow-origin": corsOrigin,
          "access-control-allow-methods": "GET,POST",
          "access-control-allow-headers": "content-type",
          vary: "origin"
        } : {});
        return response.end();
      }
      const url = new URL(request.url, "http://localhost");
      if (request.method === "GET" && url.pathname === "/health") {
        return send(200, { ok: true, service: "SIGMA staking gas sponsor", relayer: await relayer.address() });
      }
      if (request.method === "GET" && url.pathname === "/forward-info") {
        return send(200, await relayer.forwardInfo(url.searchParams.get("pool"), url.searchParams.get("from")));
      }
      if (request.method === "POST" && url.pathname === "/forward") {
        if (!String(request.headers["content-type"] || "").startsWith("application/json")) throw bad(415, "Send application/json");
        let size = 0;
        const chunks = [];
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 4096) throw bad(413, "Body too large");
          chunks.push(chunk);
        }
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString()); }
        catch { throw bad(400, "Invalid JSON"); }
        return send(200, await relayer.forward(body));
      }
      return send(404, { error: "Not found" });
    } catch (error) {
      return send(error.status || 500, { error: error.status ? error.message : "Internal error" });
    }
  });
  return new Promise(resolve => server.listen(port, host, () => resolve(server)));
}

module.exports = { createRelayer, startServer };

if (require.main === module) (async () => {
  const { env, signer } = require("./common");
  await require("./chains").ensureRpc();
  const wallet = signer(process.env.RELAYER_PRIVATE_KEY ? "RELAYER_PRIVATE_KEY" : "PRIVATE_KEY");
  const pools = (process.env.RELAYER_POOLS || "").split(",").map(value => value.trim()).filter(Boolean);
  const relayer = createRelayer({
    wallet,
    pools,
    minBalance: ethers.parseEther(process.env.RELAYER_MIN_BALANCE || "0"),
    maxForwardGas: BigInt(process.env.RELAYER_MAX_FORWARD_GAS || "600000"),
    maxPerMinerPerHour: Number(process.env.RELAYER_MAX_PER_MINER_HOUR || 120),
    maxPerMinute: Number(process.env.RELAYER_MAX_PER_MINUTE || 60)
  });
  await require("./chains").verifyChain(wallet.provider);
  const server = await startServer(relayer, {
    port: Number(process.env.RELAYER_PORT || 8787),
    host: process.env.RELAYER_HOST || "127.0.0.1",
    corsOrigin: process.env.RELAYER_CORS_ORIGIN || ""
  });
  console.log(`SIGMA staking relayer ${await relayer.address()} sponsoring ${pools.length} pool(s) on port ${server.address().port}`);
})().catch(error => { console.error(error.message); process.exit(1); });
