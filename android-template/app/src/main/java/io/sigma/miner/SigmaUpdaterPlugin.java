package com.sigma.net;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

@CapacitorPlugin(name = "SigmaUpdater")
public class SigmaUpdaterPlugin extends Plugin {
    @PluginMethod
    public void appInfo(PluginCall call) {
        try {
            android.content.pm.PackageInfo info = getContext().getPackageManager()
                .getPackageInfo(getContext().getPackageName(), 0);
            JSObject result = new JSObject();
            result.put("versionName", info.versionName == null ? "0.0.0" : info.versionName);
            result.put("versionCode", Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to read installed app version.", error);
        }
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String url = call.getString("url");
        String expectedSha256 = call.getString("sha256", "");
        if (url == null || !(url.startsWith("https://github.com/") ||
            url.startsWith("https://objects.githubusercontent.com/") ||
            url.startsWith("https://release-assets.githubusercontent.com/"))) {
            call.reject("Updates must be downloaded from official GitHub release assets.");
            return;
        }
        if (!expectedSha256.isEmpty() && !expectedSha256.matches("(?i)^[a-f0-9]{64}$")) {
            call.reject("Invalid update checksum.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
                startActivityForResult(call, settings, "installPermission");
                return;
            }
            downloadAndInstall(call, url, expectedSha256);
        });
    }

    @com.getcapacitor.annotation.ActivityCallback
    private void installPermission(PluginCall call, androidx.activity.result.ActivityResult result) {
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            call.reject("Allow SIGMA to install updates, then tap Install update again.");
            return;
        }
        String url = call.getString("url");
        String checksum = call.getString("sha256", "");
        downloadAndInstall(call, url, checksum);
    }

    private void downloadAndInstall(PluginCall call, String url, String checksum) {
        new Thread(() -> {
            File apk = new File(getContext().getCacheDir(), "sigma-update.apk");
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setConnectTimeout(20000);
                connection.setReadTimeout(60000);
                connection.setInstanceFollowRedirects(true);
                connection.setRequestProperty("Accept", "application/vnd.android.package-archive");
                connection.connect();
                if (connection.getResponseCode() != 200) throw new Exception("Release download returned HTTP " + connection.getResponseCode());
                String finalHost = connection.getURL().getHost().toLowerCase(Locale.ROOT);
                if (!(finalHost.equals("github.com") || finalHost.endsWith(".githubusercontent.com"))) {
                    throw new Exception("Update redirected to an untrusted download host.");
                }
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(apk)) {
                    byte[] buffer = new byte[65536];
                    int count;
                    long total = 0;
                    long expected = connection.getContentLengthLong();
                    int shown = -1;
                    while ((count = input.read(buffer)) != -1) {
                        total += count;
                        if (total > 250L * 1024L * 1024L) throw new Exception("APK exceeds the 250 MiB safety limit.");
                        digest.update(buffer, 0, count);
                        output.write(buffer, 0, count);
                        int percent = expected > 0 ? (int) (total * 100 / expected) : -1;
                        if (percent > shown) {
                            shown = percent;
                            JSObject progress = new JSObject();
                            progress.put("percent", percent);
                            notifyListeners("updateProgress", progress);
                        }
                    }
                }
                if (apk.length() < 1024 * 1024) throw new Exception("Downloaded APK is unexpectedly small.");
                StringBuilder actual = new StringBuilder();
                for (byte value : digest.digest()) actual.append(String.format(Locale.ROOT, "%02x", value));
                if (!checksum.isEmpty() && !actual.toString().equalsIgnoreCase(checksum)) {
                    throw new Exception("Update checksum verification failed. The downloaded APK was not installed.");
                }
                Uri contentUri = FileProvider.getUriForFile(getContext(),
                    getContext().getPackageName() + ".fileprovider", apk);
                Intent install = new Intent(Intent.ACTION_INSTALL_PACKAGE);
                install.setData(contentUri);
                install.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getContext().startActivity(install);
                JSObject result = new JSObject();
                result.put("sha256", actual.toString());
                result.put("bytes", apk.length());
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Could not install SIGMA update: " + error.getMessage(), error);
            } finally {
                if (connection != null) connection.disconnect();
            }
        }, "sigma-apk-updater").start();
    }
}
