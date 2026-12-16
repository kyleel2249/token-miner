package io.sigma.miner;

import android.content.Intent;
import android.net.Uri;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SigmaBackground")
public class SigmaBackgroundPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        String status = call.getString("status", "Network task active");
        String amount = call.getString("amountMined", "0");
        Intent intent = new Intent(getContext(), SigmaForegroundService.class);
        intent.setAction(SigmaForegroundService.ACTION_START);
        intent.putExtra(SigmaForegroundService.EXTRA_STATUS, status);
        intent.putExtra(SigmaForegroundService.EXTRA_AMOUNT, amount);
        intent.putExtra(SigmaForegroundService.EXTRA_AMOUNT_ATOMS, call.getString("amountAtoms", "0"));
        intent.putExtra(SigmaForegroundService.EXTRA_LAST_BLOCK, call.getString("lastScannedBlock", "0"));
        intent.putExtra(SigmaForegroundService.EXTRA_AMOUNT_ATOMS, call.getString("amountAtoms", "0"));
        intent.putExtra(SigmaForegroundService.EXTRA_TOKEN, call.getString("tokenAddress", ""));
        intent.putExtra(SigmaForegroundService.EXTRA_WALLET, call.getString("walletAddress", ""));
        intent.putExtra(SigmaForegroundService.EXTRA_RPC, call.getString("rpcUrl", "https://public-en.node.kaia.io"));
        intent.putExtra(SigmaForegroundService.EXTRA_TOPIC, call.getString("eventTopic", ""));
        intent.putExtra(SigmaForegroundService.EXTRA_LAST_BLOCK, call.getString("lastScannedBlock", "0"));
        intent.putExtra(SigmaForegroundService.EXTRA_START_BLOCK, call.getString("startBlock", "0"));
        ContextCompat.startForegroundService(getContext(), intent);
        call.resolve();
    }

    @PluginMethod
    public void update(PluginCall call) {
        String status = call.getString("status", "Monitoring");
        String amount = call.getString("amountMined", "0");
        Intent intent = new Intent(getContext(), SigmaForegroundService.class);
        intent.setAction(SigmaForegroundService.ACTION_UPDATE);
        intent.putExtra(SigmaForegroundService.EXTRA_STATUS, status);
        intent.putExtra(SigmaForegroundService.EXTRA_AMOUNT, amount);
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
            Uri.parse("https://link.metamask.io/dapp/" + Uri.encode(url)));
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not open MetaMask. Install MetaMask Mobile and try again.", error);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), SigmaForegroundService.class));
        call.resolve();
    }
}
