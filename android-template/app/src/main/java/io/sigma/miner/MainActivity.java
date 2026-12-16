package io.sigma.miner;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SigmaBackgroundPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
