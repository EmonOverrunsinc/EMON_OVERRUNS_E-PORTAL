package com.emonoverruns.eportal;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 3.1: phone alerts through Firebase Cloud Messaging. The Firebase project details come from the ERP System itself
 * (https://www.emonoverruns.online/app-push.json), so the app needs no new version when they are set or changed.
 * The alert shows the title and text of the notification.
 */
final class Push {
    static final String CHANNEL = "alerts";
    private static final String CONFIG_URL = "https://www.emonoverruns.online/app-push.json";

    private Push() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("push", Context.MODE_PRIVATE); }

    static String token(Context c) { return prefs(c).getString("token", ""); }

    static void saveToken(Context c, String t) { prefs(c).edit().putString("token", t == null ? "" : t).apply(); }

    static boolean ready(Context c) { return !FirebaseApp.getApps(c).isEmpty(); }

    /** 3.2: why this phone has no alert address yet (empty when it has one): shown in the ERP System */
    static String error(Context c) { return prefs(c).getString("err", ""); }

    private static void fail(Context c, String why) { prefs(c).edit().putString("err", why == null ? "unknown error" : why).apply(); }

    /** At every start (also when an alert wakes the app): Firebase from the saved details, and the alert channel. */
    static void init(Context c) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            if (nm != null) { // 3.5: made at every start: a channel the phone already has only takes the new name (E-Portal is now ERP System)
                NotificationChannel ch = new NotificationChannel(CHANNEL, "ERP System alerts", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("New notifications and messages of the ERP System");
                nm.createNotificationChannel(ch);
            }
        }
        Bubbles.channel(c); // 3.3: the chat channel (its alerts can bubble)
        start(c, prefs(c).getString("config", ""));
    }

    private static boolean start(Context c, String json) {
        if (json == null || json.isEmpty() || ready(c)) return ready(c);
        try {
            JSONObject o = new JSONObject(json);
            FirebaseOptions opt = new FirebaseOptions.Builder()
                    .setApiKey(o.getString("apiKey"))
                    .setApplicationId(o.getString("appId"))
                    .setProjectId(o.getString("projectId"))
                    .setGcmSenderId(o.getString("senderId"))
                    .build();
            FirebaseApp.initializeApp(c.getApplicationContext(), opt);
            return true;
        } catch (Exception e) {
            fail(c, "Firebase did not start: " + e.getMessage());
            return false;
        }
    }

    /** Reads the newest Firebase details from the ERP System, then gets this phone's alert address (token). */
    static void refresh(Context c, Runnable onToken) {
        Context app = c.getApplicationContext();
        new Thread(() -> {
            String json = fetch();
            if (json != null && !json.equals(prefs(app).getString("config", ""))) {
                prefs(app).edit().putString("config", json).apply();
                start(app, json);
            }
            if (!ready(app)) { if (error(app).isEmpty()) fail(app, json == null ? "the Firebase details could not be read from the portal" : "Firebase did not start"); return; }
            try {
                FirebaseMessaging.getInstance().getToken().addOnSuccessListener((t) -> {
                    if (t != null && !t.equals(token(app))) saveToken(app, t);
                    if (t != null) prefs(app).edit().remove("err").apply();
                    if (t != null && onToken != null) onToken.run();
                }).addOnFailureListener((e) -> fail(app, "Firebase: " + e.getMessage())); // 3.2: the reason is kept
            } catch (Exception e) { fail(app, "Firebase: " + e.getMessage()); }
        }).start();
    }

    private static String fetch() {
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(CONFIG_URL + "?t=" + System.currentTimeMillis()).openConnection();
            h.setConnectTimeout(10000);
            h.setReadTimeout(10000);
            if (h.getResponseCode() != 200) return null;
            try (InputStream in = h.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] b = new byte[4096];
                for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
                String s = out.toString("UTF-8").trim();
                JSONObject o = new JSONObject(s);
                return o.optString("appId").isEmpty() ? null : o.toString();
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (h != null) h.disconnect();
        }
    }
}
