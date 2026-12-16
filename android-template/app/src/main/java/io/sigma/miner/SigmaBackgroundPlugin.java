package com.sigma.net;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.PermissionState;
import android.net.Uri;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "SigmaBackground", permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class SigmaBackgroundPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "startAfterNotificationPermission");
            return;
        }
        startForegroundMining(call);
    }

    @PermissionCallback
    private void startAfterNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            call.reject("Notification permission is required to show background SIGMA mining status.");
            return;
        }
        startForegroundMining(call);
    }

    private void startForegroundMining(PluginCall call) {
        Intent intent = new Intent(getContext(), SigmaForegroundService.class);
        intent.setAction(SigmaForegroundService.ACTION_START);
        intent.putExtra(SigmaForegroundService.EXTRA_STATUS, call.getString("status", "Network task pending"));
        intent.putExtra(SigmaForegroundService.EXTRA_AMOUNT_ATOMS, call.getString("amountAtoms", "0"));
        intent.putExtra(SigmaForegroundService.EXTRA_TOKEN, call.getString("tokenAddress", ""));
        intent.putExtra(SigmaForegroundService.EXTRA_WALLET, call.getString("walletAddress", ""));
        intent.putExtra(SigmaForegroundService.EXTRA_RPC, call.getString("rpcUrl", "https://public-en.node.kaia.io"));
        intent.putExtra(SigmaForegroundService.EXTRA_TOPIC, call.getString("eventTopic", ""));
        intent.putExtra(SigmaForegroundService.EXTRA_LAST_BLOCK, call.getString("lastScannedBlock", "0"));
        intent.putExtra(SigmaForegroundService.EXTRA_START_BLOCK, call.getString("startBlock", "0"));
        intent.putExtra(SigmaForegroundService.EXTRA_TASK_ID, call.getString("taskId", ""));
        intent.putExtra(SigmaForegroundService.EXTRA_API, call.getString("apiBaseUrl", ""));
        ContextCompat.startForegroundService(getContext(), intent);
        call.resolve();
    }

    @PluginMethod
    public void update(PluginCall call) {
        // After Stop in the notification, a status refresh must not bring the service back.
        if (!SigmaForegroundService.isActive(getContext())) {
            call.resolve();
            return;
        }
        Intent intent = new Intent(getContext(), SigmaForegroundService.class);
        intent.setAction(SigmaForegroundService.ACTION_UPDATE);
        intent.putExtra(SigmaForegroundService.EXTRA_STATUS, call.getString("status", "Monitoring"));
        intent.putExtra(SigmaForegroundService.EXTRA_AMOUNT_ATOMS, call.getString("amountAtoms", "0"));
        intent.putExtra(SigmaForegroundService.EXTRA_LAST_BLOCK, call.getString("lastScannedBlock", "0"));
        ContextCompat.startForegroundService(getContext(), intent);
        call.resolve();
    }

    @PluginMethod
    public void openMetaMask(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://")) {
            call.reject("Only an HTTPS SIGMA app URL can be opened in MetaMask.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW,
            // MetaMask expects the address without a scheme and without percent-encoding.
            Uri.parse("https://link.metamask.io/dapp/" + url.substring("https://".length())));
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not open MetaMask. Install MetaMask Mobile and try again.", error);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().getSharedPreferences("sigma_mining_background", android.content.Context.MODE_PRIVATE)
            .edit().putBoolean("active", false).apply();
        getContext().stopService(new Intent(getContext(), SigmaForegroundService.class));
        call.resolve();
    }
}
