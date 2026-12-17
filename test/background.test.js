// web/background.js: permission-gated alerts and the Android service hand-off.
const assert = require("node:assert"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "..", "web", "background.js"), "utf8");

function load({ permission = "granted", stored = "on", native } = {}) {
  const sent = [], nodes = {};
  const node = () => ({ addEventListener(type, fn) { this[type] = fn; }, after() {}, setAttribute() {}, textContent: "" });
  for (const id of ["start", "startMiningButton", "stop", "stopMiningButton", "proofStatus", "alertsToggle", "alertsStatus"]) if (id !== "alertsToggle") nodes[id] = node();
  const window = { APP_CONFIG: { apiBaseUrl: "https://example.test", networks: { 8217: { rpcUrl: "https://rpc.test" } } }, addEventListener() {} };
  if (native) window.Capacitor = { isNativePlatform: () => true, Plugins: { SigmaBackground: native } };
  function Notification(title) { sent.push(title); }
  Notification.permission = permission;
  window.Notification = Notification;
  const context = {
    window, Notification, console, navigator: {}, ethers: { id: () => "0xtopic" },
    localStorage: { getItem: () => stored, setItem() {} },
    document: { getElementById: id => nodes[id] || null, addEventListener() {}, createElement: () => ({ set innerHTML(_) { nodes.alertsToggle = node(); } }) },
    minedCache: { amount: 0n, block: 0 }, backgroundServiceActive: false, miningActive: true,
    currentTask: { taskId: "0x1", wallet: "0xabc", token: "0xdef" }, currentProof: null,
    checkTask: async () => {}
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return { context, sent };
}

(async () => {
  const web = load();
  web.context.currentProof = {};
  await web.context.checkTask();
  await web.context.checkTask();
  assert.deepStrictEqual(web.sent, ["SIGMA delivery verified"], "one proof alert per task");

  for (const options of [{ permission: "denied" }, { stored: "off" }]) {
    const quiet = load(options);
    quiet.context.currentProof = {};
    await quiet.context.checkTask();
    assert.deepStrictEqual(quiet.sent, [], "no alerts without permission and opt-in");
  }

  const calls = [];
  const app = load({ native: { start: async payload => calls.push(payload) } });
  await app.context.checkTask();
  await app.context.checkTask();
  assert.strictEqual(calls.length, 1, "service starts once per task");
  assert.strictEqual(calls[0].taskId, "0x1");
  assert.strictEqual(calls[0].walletAddress, "0xabc");
  assert.strictEqual(calls[0].apiBaseUrl, "https://example.test");
  assert.deepStrictEqual(app.sent, [], "native app does not duplicate web alerts");
  console.log("background tests passed");
})().catch(error => { console.error(error); process.exit(1); });
