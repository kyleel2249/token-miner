const fs = require("fs"), path = require("path");
const { compile } = require("./common");
const root = path.join(__dirname, ".."), dist = path.join(root, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, "web"), dist, { recursive: true });
fs.copyFileSync(path.join(root, "node_modules/ethers/dist/ethers.umd.min.js"), path.join(dist, "ethers.js"));
fs.writeFileSync(path.join(dist, "contracts.js"), "window.CONTRACTS=" + JSON.stringify(compile()));
// Optional gasless relayer: RELAYER_URL=https://relayer.example.com npm run build
// Only that origin is added to the Content-Security-Policy; the rest stays locked to 'self'.
let relayerUrl = "";
if (process.env.RELAYER_URL) {
  const u = new URL(process.env.RELAYER_URL);
  if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error("RELAYER_URL must use https");
  relayerUrl = u.origin;
  const headers = path.join(dist, "_headers");
  fs.writeFileSync(headers, fs.readFileSync(headers, "utf8").replace("connect-src 'self'", `connect-src 'self' ${relayerUrl}`));
}
const networks = {
  8217: { name: "Kaia Mainnet", chainId: "0x2019", chainIdDecimal: 8217, rpcUrl: "https://public-en.node.kaia.io", explorerUrl: "https://kaiascan.io", nativeCurrency: { name: "KAIA", symbol: "KAIA", decimals: 18 } },
  1001: { name: "Kairos Testnet", chainId: "0x3e9", chainIdDecimal: 1001, rpcUrl: "https://public-en-kairos.node.kaia.io", explorerUrl: "https://kairos.kaiascan.io", nativeCurrency: { name: "KAIA", symbol: "KAIA", decimals: 18 } }
};
fs.writeFileSync(path.join(dist, "config.js"), "window.APP_CONFIG=" + JSON.stringify({ relayerUrl, networks }) + ";");
console.log("Built dist/" + (relayerUrl ? ` with gasless relayer ${relayerUrl}` : ""));
