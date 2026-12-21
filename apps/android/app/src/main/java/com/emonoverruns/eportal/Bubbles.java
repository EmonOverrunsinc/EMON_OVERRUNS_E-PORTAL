package com.emonoverruns.eportal;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 3.3: CHAT BUBBLES, like Messenger's chat heads. A new E-Portal message comes as a conversation alert with the
 * sender's circle; on Android 11 and newer the circle can float over other apps, and a tap opens that chat in a small
 * window (BubbleActivity). Android decides when a circle shows: the person allows it once in the app's settings
 * ("All conversations can bubble"), which the E-Portal's Messenger offers with a button (EOAndroid.openBubbles()).
 * Before Android 11 the message is a normal alert.
 */
final class Bubbles {
    static final String CHANNEL = "chat";
    private static final int KEEP = 6; // the last messages of each person shown in the alert

    private Bubbles() {}

    static boolean supported() { return Build.VERSION.SDK_INT >= 30; }

    /** the chat channel: high, and its alerts may bubble */
    static void channel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "E-Portal chat messages", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("New messages from people in the E-Portal Messenger (can show as chat bubbles)");
        if (Build.VERSION.SDK_INT >= 29) ch.setAllowBubbles(true);
        nm.createNotificationChannel(ch);
    }

    /** "on" when every chat may float as a circle, "off" when the person has to allow it, "old" before Android 11 */
    static String state(Context c) {
        if (!supported()) return "old";
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return "off";
        if (Build.VERSION.SDK_INT >= 31) return nm.areBubblesEnabled() && nm.getBubblePreference() == NotificationManager.BUBBLE_PREFERENCE_ALL ? "on" : "off";
        @SuppressWarnings("deprecation") boolean ok = nm.areBubblesAllowed();
        return ok ? "on" : "off";
    }

    /** opens the app's bubble setting, where "All conversations can bubble" is chosen */
    static void openSettings(Context c) {
        Intent i = Build.VERSION.SDK_INT >= 29
                ? new Intent(Settings.ACTION_APP_NOTIFICATION_BUBBLE_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.getPackageName())
                : new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.getPackageName());
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { c.startActivity(i); }
        catch (Exception e) {
            try { c.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + c.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
            catch (Exception ignored) {}
        }
    }

    /**
     * Shows a chat message from one person as a conversation alert that can bubble. sender = the person's id (from
     * the link chat/<id>), title = "New message from NAME" or "3 new messages from NAME". False before Android 11.
     */
    static boolean show(Context c, String sender, String title, String text, String url, PendingIntent tap) {
        if (!supported() || sender == null || sender.isEmpty()) return false;
        try {
            channel(c);
            String name = title.replaceFirst("(?i)^.*?\\bfrom\\s+", "").trim();
            if (name.isEmpty() || name.equals(title)) name = "E-Portal";
            String id = "chat-" + sender;
            Icon face = Icon.createWithAdaptiveBitmap(avatar(name));
            Person who = new Person.Builder().setName(name).setKey(sender).setIcon(face).setImportant(true).build();

            // the conversation's long-lived shortcut (Android shows a chat only with one)
            Intent open = new Intent(c, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse(url));
            ShortcutInfo sc = new ShortcutInfo.Builder(c, id).setShortLabel(name).setLongLabel(name).setIcon(face)
                    .setPerson(who).setLongLived(true).setIntent(open).build();
            ShortcutManager sm = c.getSystemService(ShortcutManager.class);
            if (sm != null) sm.pushDynamicShortcut(sc);

            // the small window of the circle: the chat with that person
            Intent bubble = new Intent(c, BubbleActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse(url));
            PendingIntent pb = PendingIntent.getActivity(c, id.hashCode(), bubble, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
            Notification.BubbleMetadata meta = new Notification.BubbleMetadata.Builder(pb, face)
                    .setDesiredHeight(640).build();

            Person me = new Person.Builder().setName("You").build();
            Notification.MessagingStyle style = new Notification.MessagingStyle(me);
            JSONArray last = remember(c, sender, text);
            for (int i = 0; i < last.length(); i++) {
                JSONObject m = last.getJSONObject(i);
                style.addMessage(m.optString("t"), m.optLong("at"), who);
            }

            Notification n = new Notification.Builder(c, CHANNEL)
                    .setSmallIcon(R.drawable.ic_notify)
                    .setColor(Color.parseColor("#113E93"))
                    .setContentTitle(name)
                    .setContentText(text)
                    .setStyle(style)
                    .setShortcutId(id)
                    .addPerson(who)
                    .setBubbleMetadata(meta)
                    .setCategory(Notification.CATEGORY_MESSAGE)
                    .setShowWhen(true)
                    .setAutoCancel(true)
                    .setContentIntent(tap)
                    .build();
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            if (nm == null) return false;
            nm.notify(id, 1, n); // one alert (and one circle) per person; a new message updates it
            return true;
        } catch (Exception e) {
            return false; // then the normal alert shows
        }
    }

    /** keeps the last few messages of each person (for the alert), for a day */
    private static JSONArray remember(Context c, String sender, String text) {
        SharedPreferences p = c.getSharedPreferences("chat", Context.MODE_PRIVATE);
        JSONArray old, out = new JSONArray();
        try { old = new JSONArray(p.getString(sender, "[]")); } catch (Exception e) { old = new JSONArray(); }
        long now = System.currentTimeMillis();
        try {
            for (int i = Math.max(0, old.length() - (KEEP - 1)); i < old.length(); i++) {
                JSONObject m = old.getJSONObject(i);
                if (now - m.optLong("at") < 86400000L && !m.optString("t").equals(text)) out.put(m);
            }
            out.put(new JSONObject().put("t", text).put("at", now));
        } catch (Exception ignored) {}
        p.edit().putString(sender, out.toString()).apply();
        return out;
    }

    /** the person's circle: their initials in white on the portal's blue */
    private static Bitmap avatar(String name) {
        int size = 216; // adaptive icon: the middle 2/3 is what shows in the circle
        Bitmap b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(b);
        cv.drawColor(Color.parseColor("#1D4FB0"));
        StringBuilder ini = new StringBuilder();
        for (String w : name.trim().split("\\s+")) {
            if (!w.isEmpty() && Character.isLetterOrDigit(w.charAt(0))) ini.append(Character.toUpperCase(w.charAt(0)));
            if (ini.length() == 2) break;
        }
        if (ini.length() == 0) ini.append("E");
        Paint t = new Paint(Paint.ANTI_ALIAS_FLAG);
        t.setColor(Color.WHITE);
        t.setTextAlign(Paint.Align.CENTER);
        t.setFakeBoldText(true);
        t.setTextSize(ini.length() == 1 ? 64 : 54);
        float y = size / 2f - (t.descent() + t.ascent()) / 2f;
        cv.drawText(ini.toString(), size / 2f, y, t);
        return b;
    }

    /**
     * a chat was read in the portal: the alert starts fresh next time; in the main window its alert also goes (not
     * from inside the circle itself, so the open chat window does not close while it is read)
     */
    static void read(Context c, String sender, boolean removeAlert) {
        if (sender == null || sender.isEmpty()) return;
        c.getSharedPreferences("chat", Context.MODE_PRIVATE).edit().remove(sender).apply();
        if (!removeAlert) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.cancel("chat-" + sender, 1);
    }
}
