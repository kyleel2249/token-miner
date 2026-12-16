const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const androidDir = path.join(root, "android");
const gradle = process.platform === "win32"
  ? path.join(androidDir, "gradlew.bat")
  : path.join(androidDir, "gradlew");
const MAVEN_CENTRAL_MIRROR = "https://maven-central.storage-download.googleapis.com/maven2/";

function patchMavenRepositories(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (![".gradle", "build"].includes(entry.name)) patchMavenRepositories(file);
      continue;
    }
    if (!/\.gradle(?:\.kts)?$/.test(entry.name)) continue;
    let source = fs.readFileSync(file, "utf8");
    if (source.includes(MAVEN_CENTRAL_MIRROR)) continue;
    const before = source;
    if (entry.name.endsWith(".gradle.kts")) {
      source = source.replace(/^(\s*)mavenCentral\(\)/gm, (_match, indent) =>
        `${indent}maven { url = uri("${MAVEN_CENTRAL_MIRROR}") }\n${indent}mavenCentral()`);
    } else {
      source = source.replace(/^(\s*)mavenCentral\(\)/gm, (_match, indent) =>
        `${indent}maven { url '${MAVEN_CENTRAL_MIRROR}' }\n${indent}mavenCentral()`);
    }
    if (source !== before) fs.writeFileSync(file, source);
  }
}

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
patchMavenRepositories(androidDir);
if (!fs.existsSync(gradle)) {
  throw new Error("Capacitor sync completed without creating the Android Gradle wrapper.");
}

const gradleArgs = ["--no-daemon", "--max-workers=2", "--console=plain", "assembleDebug"];
run(process.platform === "win32" ? "cmd.exe" : gradle,
  process.platform === "win32" ? ["/d", "/s", "/c", "\"" + gradle + "\" " + gradleArgs.join(" ")] : gradleArgs,
  { cwd: androidDir });

const apk = path.join(androidDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
if (!fs.existsSync(apk) || fs.statSync(apk).size === 0) {
  throw new Error("Gradle reported success but app-debug.apk was not produced.");
}
console.log("SIGMA Android APK built successfully: " + apk);
