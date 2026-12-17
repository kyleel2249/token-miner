// The owner page against the real token on a local chain (reported to the page as Kaia Mainnet).
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { network } = require("hardhat");
const { ethers, compile } = require("../scripts/common");

(async () => {
  const art = compile(), provider = new ethers.BrowserProvider(network.provider, "any", { cacheTimeout: -1 });
  const owner = await provider.getSigner(0), stranger = await provider.getSigner(1);
  const deployed = await new ethers.ContractFactory(art.MineToken.abi, art.MineToken.bytecode, owner).deploy("SIGMA", "SIGMA", 210000n, 60, 7000);
  await deployed.waitForDeployment();
  let account = stranger.address;
  const nodes = {}, node = () => ({ textContent: "", disabled: false });
  const sandbox = {
    document: { getElementById: id => (nodes[id] ||= node()) },
    window: { ethereum: { request: async () => null } },
    ethers: { ...ethers, ZeroAddress: ethers.ZeroAddress,
      BrowserProvider: class { async getNetwork() { return { chainId: 8217n }; } async getSigner() { return provider.getSigner(account); } },
      // the page hardcodes the mainnet token; point it at the local deployment
      Contract: class { constructor(_, abi, signer) { return new ethers.Contract(deployed.target, abi, signer); } } },
  };
  const source = fs.readFileSync(path.join(__dirname, "../web/authorize.js"), "utf8");
  vm.runInNewContext(source, sandbox);
  const signer = source.match(/SIGNER = "(0x[0-9a-fA-F]{40})"/)[1];
  assert.ok(fs.readFileSync(path.join(__dirname, "../wrangler.toml"), "utf8").includes(signer), "page signer matches the server configuration");

  await nodes.authorize.onclick();
  assert.match(nodes.status.textContent, /not the token owner/);
  assert.equal(await deployed.verifiers(signer), false);
  account = owner.address;
  await nodes.authorize.onclick();
  assert.match(nodes.status.textContent, /^Authorised/);
  assert.equal(await deployed.verifiers(signer), true);
  await nodes.authorize.onclick();
  assert.match(nodes.status.textContent, /already authorised/);
  await nodes.revoke.onclick();
  assert.equal(await deployed.verifiers(signer), false);
  console.log("PASS owner page authorises and revokes the signer, and refuses other wallets");
  process.exit(0);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
