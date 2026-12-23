package com.emonoverruns.eportal;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/** 3.1: shows an ERP System alert with its title and text; a tap opens the ERP System page of the notification.
 *  3.3: a chat message from a person shows as a conversation with a chat bubble (Bubbles). */
public class PushService extends FirebaseMessagingService {
    @Override
    public void onNewToken(String token) {
        Push.saveToken(this, token);
    }

    @Override
    public void onMessageReceived(RemoteMessage m) {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        String link = m.getData() != null ? m.getData().get("link") : null;
        String title = m.getData() != null ? m.getData().get("title") : null, text = m.getData() != null ? m.getData().get("body") : null;
        if (title == null || title.trim().isEmpty()) title = "EMON OVERRUNS ERP SYSTEM";
        if (text == null || text.trim().isEmpty()) text = "You have a new notification or message. Tap to open.";
        String url = "https://www.emonoverruns.online/#" + (link == null || link.isEmpty() ? "dashboard" : link.replaceFirst("^#", ""));
        Intent open = new Intent(this, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse(url))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, (int) System.currentTimeMillis(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        // 3.3: a message from a person (link chat/<person>) is a chat alert with their circle (a chat bubble on Android 11+)
        if (link != null && link.startsWith("chat/") && Bubbles.show(this, link.substring(5), title, text, url, tap)) return;
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, Push.CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_notify)
                .setColor(Color.parseColor("#113E93"))
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setSubText("ERP System")
                .setShowWhen(true)
                .setAutoCancel(true)
                .setContentIntent(tap)
                .setDefaults(Notification.DEFAULT_ALL)
                .setPriority(Notification.PRIORITY_HIGH);
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.notify((int) (System.currentTimeMillis() & 0x7fffffff), b.build()); // each alert stays (a new one does not replace it)
    }
}
