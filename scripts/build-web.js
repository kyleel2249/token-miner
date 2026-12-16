const fs = require("fs"), path = require("path");
const { compile } = require("./common");
const root = path.join(__dirname, ".."), dist = path.join(root, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, "web"), dist, { recursive: true });
fs.copyFileSync(path.join(root, "node_modules/ethers/dist/ethers.umd.min.js"), path.join(dist, "ethers.js"));
fs.writeFileSync(path.join(dist, "contracts.js"), "window.CONTRACTS=" + JSON.stringify(compile()));
console.log("Built dist/");
