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
  let u;
  try { u = new URL(process.env.RELAYER_URL); }
  catch { throw new Error("RELAYER_URL must be a valid absolute URL."); }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) {
    throw new Error("RELAYER_URL must use https, except for localhost during local development.");
  }
  relayerUrl = u.origin;
  const headers = path.join(dist, "_headers");
  if (fs.existsSync(headers)) {
    const source = fs.readFileSync(headers, "utf8");
    fs.writeFileSync(headers, source.replace("connect-src 'self'", `connect-src 'self' ${relayerUrl}`));
  }
}

// Preserve the checked-in settings when generating the deployment config.
// The previous build replaced this object with only relayerUrl and networks,
// silently dropping the Linea MUSD contract and mining deployment block.
const vm = require("vm");
const configSandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(web, "config.js"), "utf8"), configSandbox, { timeout: 1000 });
const appConfig = configSandbox.window.APP_CONFIG;
if (!appConfig || !appConfig.networks || !appConfig.musd) {
  throw new Error("web/config.js must define networks and the MetaMask USD configuration.");
}
appConfig.relayerUrl = relayerUrl || appConfig.relayerUrl || "";
if (process.env.SIGMA_API_BASE_URL) {
  let api;
  try { api = new URL(process.env.SIGMA_API_BASE_URL); } catch { throw new Error("SIGMA_API_BASE_URL must be a valid absolute URL."); }
  if (api.protocol !== "https:") throw new Error("SIGMA_API_BASE_URL must use HTTPS.");
  appConfig.apiBaseUrl = api.origin;
}
if (!appConfig.apiBaseUrl || !/^https:\/\//.test(appConfig.apiBaseUrl)) throw new Error("A valid HTTPS apiBaseUrl is required for Android API connectivity.");
fs.writeFileSync(path.join(dist, "config.js"), "window.APP_CONFIG=" + JSON.stringify(appConfig) + ";");
const builtConfigSource = fs.readFileSync(path.join(dist, "config.js"), "utf8");
if (!builtConfigSource.includes(appConfig.musd.address) || !builtConfigSource.includes('"chainId":59144')) {
  throw new Error("Generated Pages config lost the expected Linea MetaMask USD settings.");
}
console.log("SIGMA Cloudflare Pages assets prepared in ./dist");
