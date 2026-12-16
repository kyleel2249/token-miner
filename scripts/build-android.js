const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const androidDir = path.join(root, "android");
const gradle = process.platform === "win32"
  ? path.join(androidDir, "gradlew.bat")
  : path.join(androidDir, "gradlew");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
    ...options
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

if (!fs.existsSync(path.join(root, "dist", "index.html"))) {
  throw new Error("Missing dist/index.html. Run npm run build before the Android build.");
}

if (!fs.existsSync(androidDir)) {
  run(process.platform === "win32" ? "npx.cmd" : "npx", ["cap", "add", "android"]);
} else if (!fs.existsSync(gradle)) {
  throw new Error("The android/ directory exists but its Gradle wrapper is missing. Inspect the native project; it was not deleted or overwritten.");
}

run(process.platform === "win32" ? "npx.cmd" : "npx", ["cap", "sync", "android"]);
if (!fs.existsSync(gradle)) throw new Error("Capacitor sync completed without creating the Android Gradle wrapper.");

run(process.platform === "win32" ? "cmd.exe" : gradle,
  process.platform === "win32" ? ["/d", "/s", "/c", gradle + " --no-daemon assembleDebug"] : ["--no-daemon", "assembleDebug"],
  { cwd: androidDir });

const apk = path.join(androidDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
if (!fs.existsSync(apk) || fs.statSync(apk).size === 0) {
  throw new Error("Gradle reported success but app-debug.apk was not produced.");
}
console.log("SIGMA Android APK built successfully: " + apk);
