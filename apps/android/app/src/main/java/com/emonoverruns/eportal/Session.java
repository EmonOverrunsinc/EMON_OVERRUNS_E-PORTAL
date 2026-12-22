package com.emonoverruns.eportal;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/**
 * 3.4: ONE SIGN-IN FOR THE WHOLE APP. The portal keeps its sign-in here (EOAndroid.authGet/authSet/authRemove)
 * instead of each window's own browser storage, so the main window, the chat bubble's window and the Reply button of
 * a message alert all use the same sign-in: no second sign-in in the bubble. It is kept only in the app's memory, like
 * before (portal 3.89): when the app is closed (swiped away) or the phone stops it, the sign-in is gone and the next
 * start asks to sign in again. The server still gives data only to an approved device (its ID goes with every request).
 */
final class Session {
    private static final Map<String, String> MEM = new HashMap<>();

    private Session() {}

    private static SharedPreferences p(Context c) { return c.getApplicationContext().getSharedPreferences("api", Context.MODE_PRIVATE); }

    static synchronized String get(Context c, String key) { return key == null ? null : MEM.get(key); }

    static synchronized void set(Context c, String key, String value) {
        if (key == null) return;
        if (value == null) MEM.remove(key); else MEM.put(key, value);
    }

    static synchronized void remove(Context c, String key) { if (key != null) MEM.remove(key); }

    /** the server address, its public key and this phone's device ID (from the portal; not secret), for Reply */
    static void api(Context c, String url, String key, String device) {
        p(c).edit().putString("url", url).putString("key", key).putString("device", device).apply();
    }

    static String apiUrl(Context c) { return p(c).getString("url", ""); }
    static String apiKey(Context c) { return p(c).getString("key", ""); }
    static String device(Context c) { return p(c).getString("device", ""); }

    /** the sign-in (the value with an access_token), with its storage key */
    static synchronized String[] current(Context c) {
        for (Map.Entry<String, String> e : MEM.entrySet()) {
            try { if (new JSONObject(e.getValue()).has("access_token")) return new String[]{e.getKey(), e.getValue()}; } catch (Exception ignored) {}
        }
        return null;
    }
}
