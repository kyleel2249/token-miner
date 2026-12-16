const fs = require("fs"), path = require("path");
const { compile } = require("./common");
const root = path.join(__dirname, ".."), web = path.join(root, "web"), dist = path.join(root, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(web, dist, { recursive: true });
fs.copyFileSync(path.join(root, "node_modules/ethers/dist/ethers.umd.min.js"), path.join(dist, "ethers.js"));
fs.writeFileSync(path.join(dist, "contracts.js"), "window.CONTRACTS=" + JSON.stringify(compile()));
// Keep the Pages output deterministic and fail early on missing local assets.
const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const referenced = [...html.matchAll(/(?:src|href)="(?!https?:|#)([^"]+)"/g)]
  .map(match => match[1].split(/[?#]/)[0]).filter(value => !value.startsWith("data:"));
const missing = [...new Set(referenced)].filter(file => !fs.existsSync(path.join(dist, file)));
for (const required of ["ethers.js", "contracts.js", "config.js", "adapter.js", "worker.js", "service-worker.js", "manifest.webmanifest", "offline.html", "assets/sigma-icon.svg"]) {
  if (!fs.existsSync(path.join(dist, required))) missing.push(required);
}
if (missing.length) throw new Error("Pages output is missing required assets: " + [...new Set(missing)].join(", "));
let relayerUrl = "";
if (process.env.RELAYER_URL) {
  const u = new URL(process.env.RELAYER_URL);
  if (u.protocol !== "https:" && !/^(localhost|127\\.0\\.1)$/.test(u.hostname)) throw new Error("RELAYER_URL must use https");
  relayerUrl = u.origin;
  const headers = path.join(dist, "_headers");
  if (fs.existsSync(headers)) fs.writeFileSync(headers, fs.readFileSync(headers, "utf8").replace("connect-src 'self'", `connect-src 'self' ${relayerUrl}`));
}
fs.writeFileSync(path.join(dist, "config.js"), "window.APP_CONFIG=" + JSON.stringify({ relayerUrl }));
console.log("SIGMA Cloudflare Pages assets prepared in ./dist");
