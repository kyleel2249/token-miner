package io.sigma.miner;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

public class SigmaForegroundService extends Service {
    public static final String ACTION_START = "io.sigma.miner.action.START";
    public static final String ACTION_UPDATE = "io.sigma.miner.action.UPDATE";
    public static final String EXTRA_STATUS = "status";
    public static final String EXTRA_AMOUNT = "amountMined";
    private static final String CHANNEL_ID = "sigma_mining_status";
    private static final int NOTIFICATION_ID = 8217;
    private String status = "Waiting for network task";
    private String amount = "0";

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && intent.getAction() != null) {
            if ("io.sigma.miner.action.STOP".equals(intent.getAction())) {
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                return START_NOT_STICKY;
            }
            status = intent.getStringExtra(EXTRA_STATUS) == null ? status : intent.getStringExtra(EXTRA_STATUS);
            amount = intent.getStringExtra(EXTRA_AMOUNT) == null ? amount : intent.getStringExtra(EXTRA_AMOUNT);
        }
        startForeground(NOTIFICATION_ID, buildNotification());
        return START_STICKY;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "SIGMA mining status", NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Persistent connection and mining reward status.");
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    private Notification buildNotification() {
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("SIGMA network miner")
            .setContentText(status + " · Mined: " + amount + " SIGMA")
            .setStyle(new NotificationCompat.BigTextStyle().bigText(
                "Connection/mining status: " + status + "\nConfirmed mined amount: " + amount + " SIGMA"
            ))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancel(NOTIFICATION_ID);
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
