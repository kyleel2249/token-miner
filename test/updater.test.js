// In-app updater: what the button shows and installs, against a stubbed release feed and native plugin.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../web/update-manager.js"), "utf8");

async function load({ status = 200, tag = "v1.1.50", installed = "1.1.40" } = {}) {
  let note, click; const installs = [];
  const button = { textContent: "", closest: () => ({ after: n => (note = n) }), addEventListener: (_, fn) => (click = fn) };
  const updater = { appInfo: async () => ({ versionName: installed }), installApk: async args => installs.push(args), addListener: async () => ({ remove() {} }) };
  vm.runInNewContext(source, { console: { warn() {} },
    document: { getElementById: () => button, createElement: () => ({ setAttribute() {} }), addEventListener() {} },
    window: { Capacitor: { isNativePlatform: () => true, Plugins: { SigmaUpdater: updater } } },
    fetch: async () => ({ status, ok: status === 200, json: async () => ({ tag_name: tag, assets: [{ name: "app-debug.apk", browser_download_url: "https://github.com/x/app-debug.apk", digest: "sha256:" + "a".repeat(64) }] }) }) });
  await new Promise(setImmediate);
  return { button, installs, click: () => click(), note: () => note.textContent };
}

(async () => {
  const newer = await load();
  assert.equal(newer.button.textContent, "Update available · v1.1.50");
  await newer.click();
  assert.equal(newer.installs[0].sha256, "a".repeat(64));
  const same = await load({ installed: "1.1.50" });
  assert.equal(same.button.textContent, "App is up to date");
  await same.click();
  assert.equal(same.installs.length, 0);
  assert.match(same.note(), /latest version/);
  const none = await load({ status: 404 });
  await none.click();
  assert.match(none.note(), /No SIGMA app release/);
  assert.match(fs.readFileSync(path.join(__dirname, "../web/_headers"), "utf8"), /connect-src[^\n]*https:\/\/api\.github\.com/);
  console.log("PASS in-app updater: detects, installs with checksum, and explains failures");
})().catch(e => { console.error("FAIL", e); process.exit(1); });
