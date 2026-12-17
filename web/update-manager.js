(() => {
  "use strict";
  const button = document.getElementById("appUpdateButton");
  if (!button) return;
  const RELEASES = "https://api.github.com/repos/kyleel2249/token-miner/releases/latest";
  let latest = null;
  let checking = false;
  // Phones have no hover tooltips, so results are also written under the header.
  const note = document.createElement("p");
  note.id = "appUpdateStatus";
  note.className = "fine-print";
  note.setAttribute("role", "status");
  button.closest("header")?.after(note);
  const say = text => { note.textContent = text; };
  const compare = (a, b) => {
    const parts = value => String(value || "0").replace(/^v/i, "").split(/[.+-]/).slice(0, 3).map(n => Number.parseInt(n, 10) || 0);
    const x = parts(a), y = parts(b);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  };
  const nativeUpdater = () => window.Capacitor?.isNativePlatform?.() &&
    window.Capacitor?.Plugins?.SigmaUpdater;
  async function check(manual = false) {
    if (checking) return;
    checking = true;
    button.disabled = true;
    button.textContent = "Checking…";
    try {
      const response = await fetch(RELEASES, { cache: "no-store", headers: { Accept: "application/vnd.github+json" } });
      if (response.status === 404) throw new Error("No SIGMA app release has been published yet.");
      if (!response.ok) throw new Error("Update service returned HTTP " + response.status + ".");
      const release = await response.json();
      if (release.draft || release.prerelease) throw new Error("The latest release is not a stable update.");
      const asset = (release.assets || []).find(item => item.name === "app-debug.apk" && item.browser_download_url);
      if (!asset) throw new Error("The latest release does not contain the installable Android APK.");
      let installed = { versionName: "web", versionCode: 0 };
      const updater = nativeUpdater();
      if (updater) installed = await updater.appInfo();
      latest = { release, asset, updater, installed };
      if (!updater) {
        button.textContent = "Get Android update";
        button.title = "Open the latest Android release APK.";
        if (manual) say("Latest Android version: " + release.tag_name);
      } else if (compare(release.tag_name, installed.versionName) > 0) {
        button.textContent = "Update available · " + release.tag_name;
        button.title = "Download and install the latest SIGMA Android version.";
        say("Version " + release.tag_name + " is available. You have " + installed.versionName + ".");
      } else {
        button.textContent = "App is up to date";
        button.title = "Installed " + installed.versionName + "; latest " + release.tag_name;
        if (manual) say("You have the latest version (" + installed.versionName + ").");
      }
    } catch (error) {
      latest = null;
      button.textContent = "Check for updates";
      button.title = error.message || "Unable to check for updates.";
      console.warn("SIGMA update check:", error);
      if (manual) say(button.title);
    } finally {
      checking = false;
      button.disabled = false;
    }
  }
  button.addEventListener("click", async () => {
    if (!latest) return check(true);
    const { asset, updater, installed, release } = latest;
    if (updater && compare(release.tag_name, installed.versionName) <= 0) return check(true);
    if (!updater) {
      window.open(asset.browser_download_url, "_blank", "noopener,noreferrer");
      return;
    }
    button.disabled = true;
    button.textContent = "Downloading update…";
    say("Downloading " + release.tag_name + "…");
    let progress;
    try {
      progress = await updater.addListener?.("updateProgress", event => say("Downloading " + release.tag_name + " · " + event.percent + "%"));
      const digest = String(asset.digest || "").replace(/^sha256:/i, "");
      await updater.installApk({ url: asset.browser_download_url, sha256: digest });
      button.textContent = "Installer opened";
      say("Confirm the installation in Android's screen.");
    } catch (error) {
      button.textContent = "Install update";
      say(error?.message || "The update could not be installed. Check Android's install permission and try again.");
    } finally {
      progress?.remove?.();
      button.disabled = false;
    }
  });
  check();
  // Look again when the app returns to the foreground.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
})();
