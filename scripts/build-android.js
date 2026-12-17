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


function copyAndroidTemplates() {
  const sourceRoot = path.join(root, "android-template", "app", "src", "main", "java", "io", "sigma", "miner");
  const targetRoot = path.join(androidDir, "app", "src", "main", "java", "com", "sigma", "net");
  fs.mkdirSync(targetRoot, { recursive: true });
  for (const name of ["MainActivity.java", "SigmaBackgroundPlugin.java", "SigmaForegroundService.java", "SigmaUpdaterPlugin.java"]) {
    const source = path.join(sourceRoot, name);
    if (!fs.existsSync(source)) throw new Error("Missing Android native template: " + source);
    fs.copyFileSync(source, path.join(targetRoot, name));
  }
  const firebaseSource = path.join(root, "android-template", "app", "google-services.json");
  if (!fs.existsSync(firebaseSource)) throw new Error("Missing registered Android Firebase configuration: " + firebaseSource);
  const firebaseConfig = JSON.parse(fs.readFileSync(firebaseSource, "utf8"));
  const capacitorConfig = JSON.parse(fs.readFileSync(path.join(root, "capacitor.config.json"), "utf8"));
  const registeredPackage = firebaseConfig.client?.[0]?.client_info?.android_client_info?.package_name;
  if (!registeredPackage || registeredPackage !== capacitorConfig.appId) {
    throw new Error("Android Firebase package mismatch: google-services.json registers " + registeredPackage + " but capacitor.config.json uses " + capacitorConfig.appId);
  }
  fs.copyFileSync(firebaseSource, path.join(androidDir, "app", "google-services.json"));
}

function insertDependencies(source, kotlin) {
  if (source.includes("firebase-bom:35.3.0")) return source;
  const marker = "dependencies {";
  const start = source.indexOf(marker);
  if (start < 0) throw new Error("Could not locate Android app dependencies block.");
  let depth = 0, end = -1, inString = false, quote = "";
  for (let i = start + marker.length - 1; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (ch === quote && source[i - 1] !== "\\") inString = false;
      continue;
    }
    if (ch === "'" || ch === '"') { inString = true; quote = ch; continue; }
    if (ch === "{") depth++;
    if (ch === "}" && --depth === 0) { end = i; break; }
  }
  if (end < 0) throw new Error("Android app dependencies block is unbalanced.");
  const deps = kotlin
    ? '    implementation(platform("com.google.firebase:firebase-bom:35.3.0"))\n    implementation("com.google.firebase:firebase-auth")\n    implementation("com.google.firebase:firebase-firestore")\n    implementation("com.google.firebase:firebase-messaging")\n'
    : "    implementation platform('com.google.firebase:firebase-bom:35.3.0')\n    implementation 'com.google.firebase:firebase-auth'\n    implementation 'com.google.firebase:firebase-firestore'\n    implementation 'com.google.firebase:firebase-messaging'\n";
  return source.slice(0, end) + deps + source.slice(end);
}

function patchAndroidPackage(directory) {
  const capacitorConfig = JSON.parse(fs.readFileSync(path.join(root, "capacitor.config.json"), "utf8"));
  const packageName = capacitorConfig.appId;
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) {
    throw new Error("Invalid Android application ID: " + packageName);
  }

  const appGradle = ["app/build.gradle.kts", "app/build.gradle"]
    .map(name => path.join(directory, name))
    .find(fs.existsSync);
  if (!appGradle) throw new Error("Generated Android app Gradle file is missing.");

  const kotlin = appGradle.endsWith(".kts");
  let source = fs.readFileSync(appGradle, "utf8");
  const quote = kotlin ? '"' : "'";
  const declaration = key => new RegExp(
    "^(\\s*" + key + "\\s*(?:=\\s*)?)([\\\"'])([^\\\"']*)\\2",
    "m"
  );

  for (const key of ["namespace", "applicationId"]) {
    const pattern = declaration(key);
    if (pattern.test(source)) {
      source = source.replace(pattern, (_match, prefix) => prefix + quote + packageName + quote);
      continue;
    }

    if (key === "namespace") {
      const androidBlock = source.match(/android\s*\{/);
      if (!androidBlock) throw new Error("Could not locate Android Gradle configuration block.");
      const index = androidBlock.index + androidBlock[0].length;
      const statement = kotlin
        ? "\n    namespace = " + quote + packageName + quote
        : "\n    namespace " + quote + packageName + quote;
      source = source.slice(0, index) + statement + source.slice(index);
      continue;
    }

    const defaultConfig = source.match(/defaultConfig\s*\{/);
    if (!defaultConfig) throw new Error("Could not locate defaultConfig block to set applicationId.");
    const index = defaultConfig.index + defaultConfig[0].length;
    const statement = kotlin
      ? "\n        applicationId = " + quote + packageName + quote
      : "\n        applicationId " + quote + packageName + quote;
    source = source.slice(0, index) + statement + source.slice(index);
  }

  fs.writeFileSync(appGradle, source);
}
function patchAndroidVersion(directory) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  // CI sets SIGMA_APP_VERSION so every released build is newer than the installed one.
  const version = process.env.SIGMA_APP_VERSION || pkg.version || "1.0.0";
  const match = String(version).match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) throw new Error("package.json version must use major.minor.patch.");
  const versionCode = Number(match[1]) * 10000000 + Number(match[2]) * 100000 + Number(match[3]);
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) throw new Error("Invalid Android versionCode.");
  const appGradle = ["app/build.gradle.kts", "app/build.gradle"].map(name => path.join(directory, name)).find(fs.existsSync);
  let source = fs.readFileSync(appGradle, "utf8");
  if (/versionCode\s*(?:=\s*)?\d+/.test(source)) source = source.replace(/versionCode\s*(?:=\s*)?\d+/, match => match.replace(/\d+$/, String(versionCode)));
  else source = source.replace(/defaultConfig\s*\{/, match => match + (appGradle.endsWith(".kts") ? "\n        versionCode = " : "\n        versionCode ") + versionCode);
  if (/versionName\s*(?:=\s*)?["'][^"']*["']/.test(source)) source = source.replace(/versionName\s*(?:=\s*)?["'][^"']*["']/, appGradle.endsWith(".kts") ? 'versionName = "' + version + '"' : 'versionName "' + version + '"');
  else source = source.replace(/defaultConfig\s*\{/, match => match + (appGradle.endsWith(".kts") ? '\n        versionName = "' + version + '"' : '\n        versionName "' + version + '"'));
  fs.writeFileSync(appGradle, source);
}

// Android only installs an update signed with the same key as the installed app, so CI supplies a permanent one.
function patchAndroidSigning(directory) {
  if (!process.env.SIGMA_KEYSTORE_FILE) return;
  const appGradle = path.join(directory, "app", "build.gradle");
  if (!fs.existsSync(appGradle)) throw new Error("Release signing expects the Groovy app/build.gradle.");
  const source = fs.readFileSync(appGradle, "utf8");
  if (source.includes("SIGMA_KEYSTORE_FILE")) return;
  fs.writeFileSync(appGradle, source + `
android.signingConfigs.debug {
    storeFile file(System.getenv("SIGMA_KEYSTORE_FILE"))
    storePassword System.getenv("SIGMA_KEYSTORE_PASSWORD")
    keyAlias "sigma"
    keyPassword System.getenv("SIGMA_KEYSTORE_PASSWORD")
    storeType "pkcs12"
}
`);
}

function patchFirebaseGradle(directory) {
  const rootGradle = ["build.gradle.kts", "build.gradle"].map(name => path.join(directory, name)).find(fs.existsSync);
  const appGradle = ["app/build.gradle.kts", "app/build.gradle"].map(name => path.join(directory, name)).find(fs.existsSync);
  if (!rootGradle || !appGradle) throw new Error("Generated Android project is missing its root or app Gradle file.");
  const rootKotlin = rootGradle.endsWith(".kts");
  let rootSource = fs.readFileSync(rootGradle, "utf8");
  const plugin = rootKotlin
    ? 'id("com.google.gms.google-services") version "4.6.0" apply false'
    : "id 'com.google.gms.google-services' version '4.6.0' apply false";
  if (!rootSource.includes("com.google.gms.google-services") && !rootSource.includes("com.google.gms:google-services:4.6.0")) {
    if (rootSource.includes("buildscript {")) {
      const classpath = rootKotlin
        ? 'classpath("com.google.gms:google-services:4.6.0")'
        : "classpath 'com.google.gms:google-services:4.6.0'";
      const dependencyBlock = /(buildscript\s*\{[\s\S]*?dependencies\s*\{)/;
      if (!dependencyBlock.test(rootSource)) throw new Error("Could not locate root buildscript dependencies for Google Services.");
      rootSource = rootSource.replace(dependencyBlock, "$1\n        " + classpath);
    } else {
      const block = rootSource.match(/plugins\s*\{[\s\S]*?\}/);
      if (block) rootSource = rootSource.replace(block[0], block[0].replace(/\}\s*$/, "    " + plugin + "\n}"));
      else rootSource = "plugins {\n    " + plugin + "\n}\n\n" + rootSource;
    }
    fs.writeFileSync(rootGradle, rootSource);
  }
  const appKotlin = appGradle.endsWith(".kts");
  let appSource = fs.readFileSync(appGradle, "utf8");
  appSource = insertDependencies(appSource, appKotlin);
  const applyPlugin = appKotlin
    ? '\nif (file("google-services.json").exists()) {\n    apply(plugin = "com.google.gms.google-services")\n}\n'
    : "\nif (file('google-services.json').exists()) {\n    apply plugin: 'com.google.gms.google-services'\n}\n";
  if (!appSource.includes("com.google.gms.google-services")) appSource += applyPlugin;
  fs.writeFileSync(appGradle, appSource);
}

function patchAndroidManifest(directory) {
  const capacitorConfig = JSON.parse(fs.readFileSync(path.join(root, "capacitor.config.json"), "utf8"));
  const packageName = capacitorConfig.appId;
  const manifest = path.join(directory, "app", "src", "main", "AndroidManifest.xml");
  if (!fs.existsSync(manifest)) throw new Error("Generated Android manifest is missing.");
  let source = fs.readFileSync(manifest, "utf8");
  const permissions = [
    "android.permission.INTERNET",
    "android.permission.REQUEST_INSTALL_PACKAGES",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_DATA_SYNC"
  ];
  for (const permission of permissions) {
    const declaration = '<uses-permission android:name="' + permission + '" />';
    if (!source.includes(permission)) source = source.replace("<application", declaration + "\n    <application");
  }
  source = source.replaceAll("io.sigma.miner.SigmaForegroundService", "com.sigma.net.SigmaForegroundService");
  if (!source.includes("SigmaForegroundService")) {
    source = source.replace("</application>", '        <service android:name="com.sigma.net.SigmaForegroundService" android:enabled="true" android:exported="false" android:stopWithTask="false" android:foregroundServiceType="dataSync" />\n    </application>');
  }
  if (!source.includes("androidx.core.content.FileProvider")) {
    source = source.replace("</application>", `        <provider android:name="androidx.core.content.FileProvider" android:authorities="${packageName}.fileprovider" android:exported="false" android:grantUriPermissions="true"><meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/sigma_file_paths" /></provider>\n    </application>`);
  }
  const pathsDir = path.join(directory, "app", "src", "main", "res", "xml");
  fs.mkdirSync(pathsDir, { recursive: true });
  fs.writeFileSync(path.join(pathsDir, "sigma_file_paths.xml"), '<?xml version="1.0" encoding="utf-8"?><paths xmlns:android="http://schemas.android.com/apk/res/android"><cache-path name="updates" path="."/></paths>');
  fs.writeFileSync(manifest, source);
}


function installLauncherIcon(directory) {
  const res = path.join(directory, "app", "src", "main", "res");
  const mipmap = path.join(res, "mipmap-anydpi-v26");
  const legacyMipmap = path.join(res, "mipmap-anydpi");
  const vector = path.join(res, "drawable");
  fs.mkdirSync(mipmap, { recursive: true });
  fs.mkdirSync(legacyMipmap, { recursive: true });
  fs.mkdirSync(vector, { recursive: true });
  const foreground = `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="512" android:viewportHeight="512"><path android:fillColor="#0B1D32" android:pathData="M0,0h512v512h-512z"/><path android:fillColor="#FFC43D" android:strokeColor="#A65B08" android:strokeWidth="7" android:pathData="M155,157h202v43h-139l77,56 -77,56h139v43h-202v-25l91,-74 -91,-74z"/><path android:fillColor="#DCE8F2" android:pathData="M343,156l65,-67 17,17 -65,67z"/></vector>`;
  const background = `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="512" android:viewportHeight="512"><path android:fillColor="#071629" android:pathData="M0,0h512v512h-512z"/><path android:fillColor="#071629" android:strokeColor="#FFC43D" android:strokeWidth="19" android:pathData="M256,66a190,190 0,1 0,0 380a190,190 0,1 0,0 -380"/></vector>`;
  const adaptive = `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@drawable/sigma_launcher_background"/><foreground android:drawable="@drawable/sigma_launcher_foreground"/></adaptive-icon>`;
  fs.writeFileSync(path.join(vector, "sigma_launcher_foreground.xml"), foreground);
  fs.writeFileSync(path.join(vector, "sigma_launcher_background.xml"), background);
  fs.writeFileSync(path.join(mipmap, "ic_launcher.xml"), adaptive);
  fs.writeFileSync(path.join(mipmap, "ic_launcher_round.xml"), adaptive);
  const legacy = `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="512" android:viewportHeight="512"><path android:fillColor="#071629" android:pathData="M0,0h512v512h-512z"/><path android:fillColor="#071629" android:strokeColor="#FFC43D" android:strokeWidth="19" android:pathData="M256,66a190,190 0,1 0,0 380a190,190 0,1 0,0 -380"/><path android:fillColor="#FFC43D" android:strokeColor="#A65B08" android:strokeWidth="7" android:pathData="M155,157h202v43h-139l77,56 -77,56h139v43h-202v-25l91,-74 -91,-74z"/></vector>`;
  fs.writeFileSync(path.join(legacyMipmap, "ic_launcher.xml"), legacy);
  fs.writeFileSync(path.join(legacyMipmap, "ic_launcher_round.xml"), legacy);
  const manifest = path.join(directory, "app", "src", "main", "AndroidManifest.xml");
  let source = fs.readFileSync(manifest, "utf8");
  source = source.replace(/android:icon="[^"]+"/, 'android:icon="@mipmap/ic_launcher"');
  if (/android:roundIcon="[^"]+"/.test(source)) source = source.replace(/android:roundIcon="[^"]+"/, 'android:roundIcon="@mipmap/ic_launcher_round"');
  else source = source.replace(/android:icon="@mipmap\/ic_launcher"/, 'android:icon="@mipmap/ic_launcher" android:roundIcon="@mipmap/ic_launcher_round"');
  fs.writeFileSync(manifest, source);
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
copyAndroidTemplates();
patchAndroidPackage(androidDir);
patchAndroidVersion(androidDir);
patchFirebaseGradle(androidDir);
patchAndroidSigning(androidDir);
patchAndroidManifest(androidDir);
installLauncherIcon(androidDir);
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
