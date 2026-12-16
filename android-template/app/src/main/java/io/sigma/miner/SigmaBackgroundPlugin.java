package io.sigma.miner;

import android.content.Intent;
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
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), SigmaForegroundService.class));
        call.resolve();
    }
}
