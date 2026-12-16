(() => {
  "use strict";
  const button = document.getElementById("checkForUpdates");
  const status = document.getElementById("updateStatus");
  if (!button || !status) return;

  const RELEASES_API = "https://api.github.com/repos/kyleel2249/token-miner/releases/latest";
  const RELEASES_PAGE = "https://github.com/kyleel2249/token-miner/releases/latest";
  const nativeUpdater = window.Capacitor?.Plugins?.SigmaUpdater;
  const parseVersion = value => String(value || "").replace(/^v/i, "").split(".").map(part => Number.parseInt(part, 10) || 0);
  const compareVersions = (a, b) => {
    const left = parseVersion(a), right = parseVersion(b);
    for (let i = 0; i < 3; i++) if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) - (right[i] || 0);
    return 0;
  };

  async function checkForUpdates() {
    button.disabled = true;
    status.textContent = "Checking official releases…";
    try {
      const response = await fetch(RELEASES_API, {
        cache: "no-store",
        headers: { Accept: "application/vnd.github+json" }
      });
      if (response.status === 404) throw new Error("No published SIGMA Android release is available yet.");
      if (!response.ok) throw new Error("GitHub release check failed (HTTP " + response.status + "). Try again later.");
      const release = await response.json();
      if (release.draft || release.prerelease) throw new Error("The latest release is not a stable public release.");
      const latestVersion = String(release.tag_name || "").replace(/^v/i, "");
      if (!/^\d+\.\d+\.\d+$/.test(latestVersion)) throw new Error("The published release has an invalid version tag.");
      let installedVersion = "0.0.0";
      if (nativeUpdater?.getAppInfo) {
        const info = await nativeUpdater.getAppInfo();
        installedVersion = info.versionName || installedVersion;
      } else {
        installedVersion = document.querySelector('meta[name="sigma-app-version"]')?.content || "0.0.0";
      }
      if (compareVersions(latestVersion, installedVersion) <= 0) {
        status.textContent = "You're up to date · v" + installedVersion;
        return;
      }
      const apk = (release.assets || []).find(asset => asset.name === "sigma-release.apk" && asset.content_type === "application/vnd.android.package-archive");
      if (!apk || !apk.browser_download_url || !/^https:\/\/(github\.com|release-assets\.githubusercontent\.com|objects\.githubusercontent\.com)\//.test(apk.browser_download_url)) {
        throw new Error("The release does not contain the expected official Android APK.");
      }
      status.textContent = "Update available · v" + latestVersion;
      if (nativeUpdater?.downloadApk) {
        const result = await nativeUpdater.downloadApk({ url: apk.browser_download_url });
        status.textContent = "v" + latestVersion + " downloading. " + result.message;
      } else {
        status.textContent = "Update v" + latestVersion + " is available. Opening the official release page.";
        window.open(RELEASES_PAGE, "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      status.textContent = error?.message || "Unable to check for updates.";
    } finally {
      button.disabled = false;
    }
  }

  button.addEventListener("click", checkForUpdates);
})();