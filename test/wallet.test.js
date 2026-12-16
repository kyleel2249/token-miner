// Unit tests for web/wallet.js: deep links, network switching and error messages.
const assert = require("node:assert"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "..", "web", "wallet.js"), "utf8");

function load({ href = "https://token-miner.pages.dev/index.html#wallet", ethereum, native, apiBaseUrl } = {}) {
  const window = new EventTarget();
  Object.assign(window, { location: { href }, ethereum, APP_CONFIG: { apiBaseUrl } });
  if (native) window.Capacitor = { isNativePlatform: () => true, Plugins: { SigmaBackground: native } };
  vm.runInNewContext(source, { window, Event, URL, setTimeout, clearTimeout });
  return window;
}

function fakeWallet(switchError) {
  const calls = [];
  let chainId = "0x1", failed = false;
  return { calls, request: async ({ method, params }) => {
    calls.push(method);
    if (method === "eth_chainId") return chainId;
    if (method === "wallet_switchEthereumChain") {
      if (switchError && !failed) { failed = true; throw switchError; }
      chainId = params[0].chainId;
    }
    return null;
  } };
}

(async () => {
  assert.strictEqual(load().SIGMA_WALLET.deepLink(), "https://link.metamask.io/dapp/token-miner.pages.dev/");

  let opened;
  const app = load({ href: "https://localhost/", apiBaseUrl: "https://token-miner.pages.dev", native: { openMetaMask: async o => { opened = o.url; } } });
  await app.SIGMA_WALLET.openInMetaMask();
  assert.strictEqual(opened, "https://token-miner.pages.dev/", "the Android app must never send localhost to MetaMask");

  const chain = { chainId: "0x2019", chainName: "Kaia Mainnet" };
  for (const error of [{ code: 4902 }, { code: -32603, data: { originalError: { code: 4902 } } }, new Error("Unrecognized chain ID")]) {
    const ethereum = fakeWallet(error);
    await load({ ethereum }).SIGMA_WALLET.switchChain(chain);
    assert.ok(ethereum.calls.includes("wallet_addEthereumChain"), "an unknown chain must be added");
  }
  const rejected = fakeWallet({ code: 4001 });
  await assert.rejects(load({ ethereum: rejected }).SIGMA_WALLET.switchChain(chain));
  assert.ok(!rejected.calls.includes("wallet_addEthereumChain"));

  const { errorMessage } = load().SIGMA_WALLET;
  assert.match(errorMessage({ code: 4001 }), /rejected/);
  assert.match(errorMessage({ code: "UNKNOWN_ERROR", error: { code: -32002 } }), /already has a request/);

  // A provider injected after load is still found.
  const late = load();
  setTimeout(() => { late.ethereum = { late: true }; late.dispatchEvent(new Event("ethereum#initialized")); }, 10);
  assert.deepStrictEqual(await late.SIGMA_WALLET.waitForProvider(500), { late: true });
  assert.ok(!await load().SIGMA_WALLET.waitForProvider(20));
  console.log("wallet tests passed");
})().catch(error => { console.error(error); process.exit(1); });
