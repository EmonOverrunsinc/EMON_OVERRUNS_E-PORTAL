package com.emonoverruns.eportal;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * 3.3: THE APP UPDATES ITSELF. Each time the app opens (and when it comes back after half an hour) it reads
 * android-update.json from the release android-latest (written by the Android app workflow for every new version).
 * When that version is newer, a window says so: Update Now downloads the new app with a progress bar, checks it
 * (size and SHA-256), and opens Android's installer. Later closes the window; it comes again the next time the app
 * opens, until the phone has the new version. The first time, Android asks to allow installing apps from the portal.
 */
final class Updater {
    private static final String INFO = "https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/download/android-latest/android-update.json";
    private static final String ALLOWED = "https://github.com/EmonOverrunsinc/";
    private static final long AGAIN_MS = 30 * 60 * 1000L;

    private final Activity a;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private long lastCheck;
    private boolean busy;
    private AlertDialog shown;
    private File ready; // downloaded and checked, waiting for "allow installing" in the settings
    private JSONObject waiting;

    Updater(Activity a) { this.a = a; }

    /** at the app's start and when it comes back to the front */
    void check(boolean force) {
        if (a.isFinishing() || a.isDestroyed()) return;
        // back from the "allow" setting; 3.19: the window that asks stays one window, not one more at each return
        if (ready != null) { if (shown == null || !shown.isShowing() || (Build.VERSION.SDK_INT >= 26 && a.getPackageManager().canRequestPackageInstalls())) { closeShown(); install(ready); } return; }
        long now = System.currentTimeMillis();
        if (busy || (shown != null && shown.isShowing()) || (!force && now - lastCheck < AGAIN_MS)) return;
        lastCheck = now;
        busy = true;
        new Thread(() -> {
            JSONObject o = null;
            try {
                String s = read(INFO + "?t=" + now);
                if (s != null) o = new JSONObject(s);
            } catch (Exception ignored) {}
            JSONObject info = o;
            ui.post(() -> {
                busy = false;
                if (info == null || a.isFinishing() || a.isDestroyed()) return;
                long code = info.optLong("code", 0);
                String url = info.optString("url", "");
                if (code > myCode() && url.startsWith(ALLOWED)) offer(info);
            });
        }).start();
    }

    private void closeShown() { if (shown != null && shown.isShowing()) shown.dismiss(); shown = null; }

    private long myCode() {
        try {
            PackageInfo p = a.getPackageManager().getPackageInfo(a.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
        } catch (Exception e) { return Long.MAX_VALUE; }
    }

    private String myName() {
        try { return a.getPackageManager().getPackageInfo(a.getPackageName(), 0).versionName; } catch (Exception e) { return ""; }
    }

    private void offer(JSONObject info) {
        String notes = info.optString("notes", "").trim();
        String msg = "A new version of the EMON OVERRUNS ONE app is ready: " + info.optString("version") + " (this phone has " + myName() + ")."
                + (notes.isEmpty() ? "" : "\n\nWhat's new:\n" + notes)
                + "\n\nUpdate now? It takes about a minute.";
        shown = new AlertDialog.Builder(a)
                .setTitle("Update available")
                .setMessage(msg)
                .setCancelable(false)
                .setPositiveButton("Update Now", (d, w) -> download(info))
                .setNegativeButton("Later", (d, w) -> d.dismiss())
                .show();
    }

    private void download(JSONObject info) {
        LinearLayout box = new LinearLayout(a);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(22 * a.getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad / 2, pad, 0);
        ProgressBar bar = new ProgressBar(a, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        bar.setIndeterminate(true);
        TextView pct = new TextView(a);
        pct.setGravity(Gravity.END);
        pct.setText("Starting…");
        box.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        box.addView(pct, new LinearLayout.LayoutParams(-1, -2));
        AlertDialog dlg = new AlertDialog.Builder(a)
                .setTitle("Downloading EMON OVERRUNS ONE " + info.optString("version"))
                .setView(box)
                .setCancelable(false)
                .show();
        shown = dlg;
        String url = info.optString("url"), sha = info.optString("sha256", "").toLowerCase();
        long size = info.optLong("size", 0);
        new Thread(() -> {
            File dir = new File(a.getCacheDir(), "updates");
            File out = new File(dir, "E-Portal-update.apk");
            String err = null;
            HttpURLConnection h = null;
            try {
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("no room on the phone");
                h = (HttpURLConnection) new URL(url).openConnection();
                h.setInstanceFollowRedirects(true);
                h.setConnectTimeout(15000);
                h.setReadTimeout(30000);
                if (h.getResponseCode() != 200) throw new Exception("the server answered " + h.getResponseCode());
                long total = h.getContentLengthLong() > 0 ? h.getContentLengthLong() : size;
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                long got = 0;
                int lastPct = -1;
                try (InputStream in = h.getInputStream(); OutputStream os = new FileOutputStream(out)) {
                    byte[] b = new byte[32768];
                    for (int n; (n = in.read(b)) > 0; ) {
                        os.write(b, 0, n);
                        md.update(b, 0, n);
                        got += n;
                        int p = total > 0 ? (int) (got * 100 / total) : -1;
                        if (p != lastPct) {
                            lastPct = p;
                            long g = got, t = total;
                            ui.post(() -> {
                                if (p >= 0) { bar.setIndeterminate(false); bar.setProgress(p); pct.setText(p + "%  ·  " + mb(g) + " of " + mb(t)); }
                                else pct.setText(mb(g));
                            });
                        }
                    }
                }
                if (size > 0 && got != size) throw new Exception("the download was not complete");
                if (!sha.isEmpty() && !sha.equals(hex(md.digest()))) throw new Exception("the download is damaged");
            } catch (Exception e) {
                err = e.getMessage() == null ? "no internet?" : e.getMessage();
                out.delete();
            } finally {
                if (h != null) h.disconnect();
            }
            String why = err;
            ui.post(() -> {
                if (a.isDestroyed()) return; // the window was closed meanwhile
                dlg.dismiss();
                if (why != null) {
                    new AlertDialog.Builder(a).setTitle("Update not finished")
                            .setMessage("The new version could not be downloaded (" + why + "). Try again?")
                            .setPositiveButton("Try Again", (d, w) -> download(info))
                            .setNegativeButton("Later", null).show();
                    return;
                }
                waiting = info;
                install(out);
            });
        }).start();
    }

    private void install(File apk) {
        if (Build.VERSION.SDK_INT >= 26 && !a.getPackageManager().canRequestPackageInstalls()) {
            ready = apk;
            shown = new AlertDialog.Builder(a).setTitle("Allow the update")
                    .setMessage("Android asks once: turn on \u201cAllow from this source\u201d for EMON OVERRUNS ONE, then come back. The update then installs.")
                    .setPositiveButton("Open Settings", (d, w) -> {
                        try { a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.getPackageName()))); }
                        catch (Exception e) { Toast.makeText(a, "Open Settings › Apps › EMON OVERRUNS ONE › Install unknown apps.", Toast.LENGTH_LONG).show(); }
                    })
                    .setNegativeButton("Later", (d, w) -> ready = null).show();
            return;
        }
        ready = null;
        try {
            Uri u = FileProvider.getUriForFile(a, a.getString(R.string.providerAuthority), apk);
            Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(u, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            a.startActivity(i);
        } catch (Exception e) {
            Toast.makeText(a, "The installer did not open: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private static String mb(long b) { return String.format(java.util.Locale.US, "%.1f MB", b / 1048576.0); }

    private static String hex(byte[] d) {
        StringBuilder s = new StringBuilder();
        for (byte x : d) s.append(String.format("%02x", x));
        return s.toString();
    }

    private static String read(String url) {
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(url).openConnection();
            h.setInstanceFollowRedirects(true);
            h.setConnectTimeout(10000);
            h.setReadTimeout(10000);
            h.setUseCaches(false);
            if (h.getResponseCode() != 200) return null;
            try (InputStream in = h.getInputStream(); ByteArrayOutputStream o = new ByteArrayOutputStream()) {
                byte[] b = new byte[4096];
                for (int n; (n = in.read(b)) > 0 && o.size() < 65536; ) o.write(b, 0, n);
                return o.toString("UTF-8");
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (h != null) h.disconnect();
        }
    }
}
