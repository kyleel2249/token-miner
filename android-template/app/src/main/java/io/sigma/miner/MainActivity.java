package com.sigma.net;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SigmaBackgroundPlugin.class);
        registerPlugin(SigmaUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
