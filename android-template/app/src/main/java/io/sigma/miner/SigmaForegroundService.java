package com.sigma.net;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.IBinder;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class SigmaForegroundService extends Service {
    public static final String ACTION_START = "com.sigma.net.action.START";
    public static final String ACTION_UPDATE = "com.sigma.net.action.UPDATE";
    public static final String ACTION_STOP = "com.sigma.net.action.STOP";
    public static final String EXTRA_TASK_ID = "taskId";
    public static final String EXTRA_API = "apiBaseUrl";
    private static final String ALERT_CHANNEL_ID = "sigma_mining_alerts";
    private static final int ALERT_ID = 8218;
    private String taskId = "";
    private String apiBaseUrl = "";
    private String alerted = "";

    public static boolean isActive(Context context) {
        return context.getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean("active", false);
    }

    private void setActive(boolean active) {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean("active", active).apply();
    }
    public static final String EXTRA_STATUS = "status";
    public static final String EXTRA_AMOUNT = "amountMined";
    public static final String EXTRA_AMOUNT_ATOMS = "amountAtoms";
    public static final String EXTRA_TOKEN = "tokenAddress";
    public static final String EXTRA_WALLET = "walletAddress";
    public static final String EXTRA_RPC = "rpcUrl";
    public static final String EXTRA_TOPIC = "eventTopic";
    public static final String EXTRA_LAST_BLOCK = "lastScannedBlock";
    public static final String EXTRA_START_BLOCK = "startBlock";
    private static final String CHANNEL_ID = "sigma_mining_status";
    private static final int NOTIFICATION_ID = 8217;
    private static final String PREFS = "sigma_mining_background";
    private String status = "Waiting for network task";
    private String tokenAddress = "";
    private String walletAddress = "";
    private String rpcUrl = "https://public-en.node.kaia.io";
    private String eventTopic = "";
    private BigInteger minedAtoms = BigInteger.ZERO;
    private long lastScannedBlock = 0;
    private long configuredStartBlock = 0;
    private ScheduledExecutorService poller;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            if (ACTION_STOP.equals(intent.getAction())) {
                setActive(false);
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                return START_NOT_STICKY;
            }
            // Recover saved state first, so a restarted service never overwrites it with blanks.
            if (tokenAddress.isEmpty() && walletAddress.isEmpty()) restore();
            String nextStatus = intent.getStringExtra(EXTRA_STATUS);
            if (nextStatus != null) status = nextStatus;
            if (ACTION_START.equals(intent.getAction())) {
                setActive(true);
                String nextToken = value(intent, EXTRA_TOKEN, "");
                String nextWallet = value(intent, EXTRA_WALLET, "");
                if (!tokenAddress.equalsIgnoreCase(nextToken) || !walletAddress.equalsIgnoreCase(nextWallet)) {
                    minedAtoms = BigInteger.ZERO;
                    lastScannedBlock = 0;
                }
                tokenAddress = nextToken;
                walletAddress = nextWallet;
                rpcUrl = value(intent, EXTRA_RPC, rpcUrl);
                eventTopic = value(intent, EXTRA_TOPIC, eventTopic);
                configuredStartBlock = longValue(intent, EXTRA_START_BLOCK, configuredStartBlock);
                // Never rewind for the same wallet: rescanning would count rewards twice.
                lastScannedBlock = Math.max(lastScannedBlock, longValue(intent, EXTRA_LAST_BLOCK, lastScannedBlock));
                taskId = value(intent, EXTRA_TASK_ID, taskId);
                apiBaseUrl = value(intent, EXTRA_API, apiBaseUrl);
            }
            String amount = intent.getStringExtra(EXTRA_AMOUNT_ATOMS);
            if (amount != null) {
                try {
                    BigInteger next = new BigInteger(amount);
                    if (next.compareTo(minedAtoms) > 0) minedAtoms = next;
                } catch (NumberFormatException ignored) { }
            }
            if (ACTION_UPDATE.equals(intent.getAction())) {
                lastScannedBlock = Math.max(lastScannedBlock, longValue(intent, EXTRA_LAST_BLOCK, lastScannedBlock));
            }
            persist();
        } else {
            // Sticky restart after Android reclaimed the process.
            restore();
            if (!isActive(this)) {
                stopSelf();
                return START_NOT_STICKY;
            }
        }
        startForeground(NOTIFICATION_ID, buildNotification());
        startPoller();
        return START_STICKY;
    }

    private String value(Intent intent, String key, String fallback) {
        String value = intent.getStringExtra(key);
        return value == null || value.isEmpty() ? fallback : value;
    }

    private long longValue(Intent intent, String key, long fallback) {
        try { return Long.parseLong(intent.getStringExtra(key)); }
        catch (Exception ignored) { return fallback; }
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "SIGMA mining status", NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Persistent connection and confirmed mining reward status.");
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
            NotificationChannel alerts = new NotificationChannel(
                ALERT_CHANNEL_ID, "SIGMA alerts", NotificationManager.IMPORTANCE_DEFAULT
            );
            alerts.setDescription("Delivery verified, reward paid and task ended alerts.");
            getSystemService(NotificationManager.class).createNotificationChannel(alerts);
        }
    }

    private Notification buildNotification() {
        String amount = new BigDecimal(minedAtoms).movePointLeft(18).stripTrailingZeros().toPlainString();
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("SIGMA network miner")
            .setContentText(status + " · Mined: " + amount + " SIGMA")
            .setStyle(new NotificationCompat.BigTextStyle().bigText(
                "Connection/mining status: " + status + "\nConfirmed mined amount: " + amount + " SIGMA"
            ))
            .setOngoing(true)
            .setContentIntent(openApp())
            .addAction(0, "Stop", PendingIntent.getService(this, 1,
                new Intent(this, SigmaForegroundService.class).setAction(ACTION_STOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }

    private PendingIntent openApp() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        return PendingIntent.getActivity(this, 0, launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void alert(String title, String text) {
        Notification notification = new NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(openApp())
            .setAutoCancel(true)
            .build();
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(ALERT_ID, notification);
    }

    // Asks the SIGMA server about the open task and alerts once for each new state.
    private void pollTask() throws Exception {
        String id = taskId;
        if (id.isEmpty() || walletAddress.isEmpty() || !apiBaseUrl.startsWith("https://")) return;
        HttpURLConnection connection = (HttpURLConnection) new URL(apiBaseUrl.replaceAll("/+$", "")
            + "/api/network/tasks/status?wallet=" + walletAddress + "&taskId=" + id).openConnection();
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(15000);
        StringBuilder body = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) body.append(line);
        } finally {
            connection.disconnect();
        }
        JSONObject data = new JSONObject(body.toString());
        String task = data.optString("status");
        String proof = data.optString("proofStatus");
        String state;
        if ("confirmed".equals(proof)) state = "confirmed";
        else if ("expired".equals(task) || "rejected".equals(task)) state = task;
        else if ("expired".equals(proof)) state = "proof-expired";
        else if ("signed".equals(proof) || "submitted".equals(proof)) state = "ready";
        else return;
        if (!(id + ":" + state).equals(alerted)) {
            alerted = id + ":" + state;
            if ("ready".equals(state)) alert("SIGMA delivery verified", "Your reward is being paid automatically.");
            else if ("confirmed".equals(state)) alert("SIGMA reward confirmed", "Your network contribution was rewarded on-chain.");
            else alert("SIGMA task expired or rejected", "Open SIGMA to start or renew a network contribution.");
        }
        if ("confirmed".equals(state) || "expired".equals(state) || "rejected".equals(state)) taskId = "";
        persist();
    }

    private void startPoller() {
        if (poller != null || walletAddress.isEmpty()) return;
        poller = Executors.newSingleThreadScheduledExecutor();
        poller.scheduleWithFixedDelay(() -> {
            try {
                pollTask();
            } catch (Exception error) {
                android.util.Log.w("SigmaService", "Task check failed", error);
            }
            try {
                if (!tokenAddress.isEmpty() && !eventTopic.isEmpty()) pollConfirmedMiningEvents();
            } catch (Exception error) {
                status = "Network disconnected · retrying Kaia";
                refreshNotification();
            }
        }, 2, 30, TimeUnit.SECONDS);
    }

    private void pollConfirmedMiningEvents() throws Exception {
        JSONObject blockResult = rpc(new JSONObject()
            .put("jsonrpc", "2.0").put("id", 1).put("method", "eth_blockNumber").put("params", new JSONArray()));
        long latest = Long.parseLong(blockResult.getString("result").substring(2), 16);
        if (lastScannedBlock == 0) {
            lastScannedBlock = configuredStartBlock > 0 ? configuredStartBlock : Math.max(0, latest - 50000);
        }
        if (latest <= lastScannedBlock) return;
        long toBlock = Math.min(latest, lastScannedBlock + 1999);
        String walletTopic = "0x" + "0".repeat(24) + walletAddress.substring(2).toLowerCase();
        JSONObject filter = new JSONObject()
            .put("address", tokenAddress)
            .put("fromBlock", "0x" + Long.toHexString(lastScannedBlock + 1))
            .put("toBlock", "0x" + Long.toHexString(toBlock))
            .put("topics", new JSONArray().put(eventTopic).put(JSONObject.NULL).put(walletTopic));
        JSONObject response = rpc(new JSONObject()
            .put("jsonrpc", "2.0").put("id", 2).put("method", "eth_getLogs").put("params", new JSONArray().put(filter)));
        JSONArray logs = response.optJSONArray("result");
        if (logs != null) {
            for (int i = 0; i < logs.length(); i++) {
                String data = logs.getJSONObject(i).optString("data", "");
                if (data.length() >= 2 + 64 * 4) {
                    String rewardWord = data.substring(2 + 64 * 3, 2 + 64 * 4);
                    minedAtoms = minedAtoms.add(new BigInteger(rewardWord, 16));
                }
            }
        }
        lastScannedBlock = toBlock;
        persist();
        status = "Connected · monitoring Kaia";
        refreshNotification();
    }

    private JSONObject rpc(JSONObject payload) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(rpcUrl).openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(15000);
        connection.setDoOutput(true);
        connection.setRequestProperty("Content-Type", "application/json");
        byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
        try (OutputStream output = connection.getOutputStream()) { output.write(body); }
        int code = connection.getResponseCode();
        if (code < 200 || code >= 300) throw new IllegalStateException("Kaia RPC returned HTTP " + code);
        StringBuilder result = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) result.append(line);
        } finally {
            connection.disconnect();
        }
        JSONObject json = new JSONObject(result.toString());
        if (json.has("error")) throw new IllegalStateException(json.getJSONObject("error").optString("message", "RPC error"));
        return json;
    }

    private void persist() {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
            .putString("token", tokenAddress).putString("wallet", walletAddress)
            .putString("rpc", rpcUrl).putString("topic", eventTopic)
            .putString("mined", minedAtoms.toString()).putLong("lastBlock", lastScannedBlock)
            .putLong("startBlock", configuredStartBlock).putString("status", status)
            .putString("task", taskId).putString("api", apiBaseUrl).putString("alerted", alerted).apply();
    }

    private void restore() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        tokenAddress = prefs.getString("token", "");
        walletAddress = prefs.getString("wallet", "");
        rpcUrl = prefs.getString("rpc", rpcUrl);
        eventTopic = prefs.getString("topic", "");
        status = prefs.getString("status", "Restored · checking Kaia connection");
        lastScannedBlock = prefs.getLong("lastBlock", 0);
        configuredStartBlock = prefs.getLong("startBlock", 0);
        taskId = prefs.getString("task", "");
        apiBaseUrl = prefs.getString("api", "");
        alerted = prefs.getString("alerted", "");
        try { minedAtoms = new BigInteger(prefs.getString("mined", "0")); }
        catch (NumberFormatException ignored) { minedAtoms = BigInteger.ZERO; }
    }

    private void refreshNotification() {
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        manager.notify(NOTIFICATION_ID, buildNotification());
    }

    // Android 15+ limits dataSync foreground services; stopping here avoids a system-forced crash.
    @Override
    public void onTimeout(int startId, int fgsType) {
        persist();
        setActive(false);
        alert("SIGMA background monitoring paused", "Android's daily background limit was reached. Open SIGMA to resume.");
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf(startId);
    }

    @Override
    public void onDestroy() {
        if (poller != null) poller.shutdownNow();
        super.onDestroy();
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancel(NOTIFICATION_ID);
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
