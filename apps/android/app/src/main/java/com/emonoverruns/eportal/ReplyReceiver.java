package com.emonoverruns.eportal;

import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * 3.4: REPLY FROM THE MESSAGE ALERT. The person types in the alert and sends; the app sends the message with the
 * sign-in it already has (Session) and this phone's device ID, so only a signed-in, approved phone can reply. With no
 * sign-in (or a refused one) the alert says to open the app and sign in.
 */
public class ReplyReceiver extends BroadcastReceiver {
    static final String KEY = "reply_text";

    @Override
    public void onReceive(Context c, Intent i) {
        Bundle in = RemoteInput.getResultsFromIntent(i);
        CharSequence typed = in != null ? in.getCharSequence(KEY) : null;
        String sender = i.getStringExtra("sender"), name = i.getStringExtra("name"), url = i.getStringExtra("url");
        if (typed == null || sender == null) return;
        String text = typed.toString().trim();
        if (text.isEmpty()) return;
        PendingResult done = goAsync();
        new Thread(() -> {
            String err;
            try { err = send(c, sender, text); } catch (Exception e) { err = "not sent"; }
            Bubbles.replied(c, sender, name, url, text, err);
            done.finish();
        }).start();
    }

    /** null when sent, else why not */
    private static String send(Context c, String to, String text) throws Exception {
        String base = Session.apiUrl(c), key = Session.apiKey(c), dev = Session.device(c);
        String[] s = Session.current(c);
        if (base.isEmpty() || key.isEmpty() || s == null) return "sign in";
        JSONObject ses = new JSONObject(s[1]);
        long exp = ses.optLong("expires_at", 0);
        if (exp * 1000 - System.currentTimeMillis() < 60000) { // the sign-in is renewed first, and kept for the portal
            JSONObject r = call(base + "/auth/v1/token?grant_type=refresh_token", key, null, dev, new JSONObject().put("refresh_token", ses.optString("refresh_token")).toString());
            if (r == null || !r.has("access_token")) return "sign in";
            if (!r.has("expires_at")) r.put("expires_at", System.currentTimeMillis() / 1000 + r.optLong("expires_in", 3600));
            Session.set(c, s[0], r.toString());
            ses = r;
        }
        JSONObject body = new JSONObject().put("recipient_id", to).put("body", text);
        JSONObject r = call(base + "/rest/v1/messages", key, ses.optString("access_token"), dev, body.toString());
        return r != null ? null : "not sent";
    }

    private static JSONObject call(String url, String key, String token, String dev, String json) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        try {
            h.setRequestMethod("POST");
            h.setConnectTimeout(15000);
            h.setReadTimeout(20000);
            h.setDoOutput(true);
            h.setRequestProperty("Content-Type", "application/json");
            h.setRequestProperty("apikey", key);
            h.setRequestProperty("Authorization", "Bearer " + (token != null ? token : key));
            h.setRequestProperty("x-client-info", "eo-android-reply/3.4 eo-device/" + dev);
            h.setRequestProperty("Prefer", "return=minimal");
            try (OutputStream o = h.getOutputStream()) { o.write(json.getBytes(StandardCharsets.UTF_8)); }
            int code = h.getResponseCode();
            if (code < 200 || code >= 300) return null;
            try (InputStream in = h.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] b = new byte[4096];
                for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
                String t = out.toString("UTF-8").trim();
                return t.startsWith("{") ? new JSONObject(t) : new JSONObject();
            }
        } finally {
            h.disconnect();
        }
    }
}
