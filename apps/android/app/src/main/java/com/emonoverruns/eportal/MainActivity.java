package com.emonoverruns.eportal;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcel;
import android.os.SystemClock;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.Display;
import android.view.View;
import android.view.WindowManager;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * EMON OVERRUNS for Android 3.0: the live portal in the app's own browser (Android WebView), not in Chrome.
 * No address bar, a loading circle while a page opens, PRINT opens the Android print window at once, DOWNLOAD saves the
 * file in Downloads at once, and uploads, the camera, the microphone and the location work inside the app.
 */
public class MainActivity extends Activity {
    private static final String SITE = "https://www.emonoverruns.online";
    private static final String HOME = SITE + "/#dashboard";
    private static final int BG = Color.parseColor("#F5F5F7");
    private static final int BG_DARK = Color.parseColor("#0D1420"); // the page in dark mode
    private FrameLayout root;
    private static final int BLUE = Color.parseColor("#113E93");
    private static final int REQ_FILES = 11, REQ_CAMERA = 12, REQ_MEDIA = 13, REQ_LOCATION = 14, REQ_STORAGE = 15, REQ_NOTIFY = 16;

    private WebView web;
    private View loader, offline;
    private boolean firstLoad = true;
    private boolean gone; // 3.19: the page's own process was ended by Android
    private static long lastGone;
    private volatile String origin = "";
    private String filesOrigin = "";
    private final Handler ui = new Handler(Looper.getMainLooper());

    private ValueCallback<Uri[]> fileCallback;
    private WebChromeClient.FileChooserParams fileParams;
    private Uri cameraPhoto;
    private PermissionRequest mediaRequest;
    private String geoOrigin;
    private GeolocationPermissions.Callback geoCallback;
    private String pageScript = "";
    private Nfc nfc; // 3.8: NFC Scan
    private Updater updater; // 3.3: the app updates itself (not inside a chat bubble)

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // edge to edge: the page sits between the status bar and the navigation bar (and above the keyboard)
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(true);
        bars.setAppearanceLightNavigationBars(true);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        web = new WebView(this);
        web.setBackgroundColor(BG);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        loader = makeLoader();
        root.addView(loader, new FrameLayout.LayoutParams(-1, -1));
        offline = makeOffline();
        offline.setVisibility(View.GONE);
        root.addView(offline, new FrameLayout.LayoutParams(-1, -1));
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets i = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        setContentView(root);
        fastScreen();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setGeolocationEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        // Android makes letters under 8 px larger by itself: the small print of an ID card or a paper then lies on top of each other
        s.setMinimumFontSize(1);
        s.setMinimumLogicalFontSize(1);
        s.setUserAgentString(s.getUserAgentString() + " EOPortalAndroid/3.0");
        // passkeys (fingerprint, face, screen lock) work in the app
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            WebSettingsCompat.setWebAuthenticationSupport(s, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP);
        }
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        // 3.8: the answer of the chip goes only to the portal's own page
        nfc = new Nfc(this, (json) -> ui.post(() -> {
            if (SITE.equals(origin)) web.evaluateJavascript("window.__eoNfc && window.__eoNfc(" + json.replace("\u2028", " ").replace("\u2029", " ") + ")", null);
        }));
        web.addJavascriptInterface(new Bridge(), "EOAndroid");
        pageScript = readAsset("portal.js");
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(web, pageScript, Collections.singleton(SITE));
        }
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener((url, ua, disposition, mime, length) -> download(url, ua, disposition, mime));

        // 3.1: phone alerts: the newest Firebase details and this phone's alert address; the page connects it
        refreshPush();
        if (!(this instanceof BubbleActivity)) { updater = new Updater(this); updater.check(true); }
        registerBack();

        Uri link = getIntent() != null ? getIntent().getData() : null;
        if (saved == null) keepChip(getIntent());
        // 3.19: a page that Android did not keep opens again from the start, never an empty screen
        Bundle page = saved == null ? null : saved.getBundle("page");
        if (page != null && web.restoreState(page) != null) return;
        web.loadUrl(saved == null && link != null && SITE.equals(originOf(link.toString())) ? link.toString() : HOME);
    }

    // 3.16: the factory number of the card that opened the app or the Sign In page: the portal asks for it once
    private volatile String chip = "";
    private void keepChip(Intent intent) {
        if (intent == null || !NfcAdapter.ACTION_NDEF_DISCOVERED.equals(intent.getAction())) return;
        Tag tag = intent.getParcelableExtra(NfcAdapter.EXTRA_TAG);
        chip = Nfc.idOf(tag);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // 3.14: a card held on the phone: the open NFC window takes it
        boolean tag = NfcAdapter.ACTION_TAG_DISCOVERED.equals(intent.getAction());
        if ((tag || NfcAdapter.ACTION_NDEF_DISCOVERED.equals(intent.getAction())) && nfc.take(intent.getParcelableExtra(NfcAdapter.EXTRA_TAG))) return;
        if (tag) {
            Toast.makeText(this, "This NFC card is empty or is not an EMON OVERRUNS card.", Toast.LENGTH_LONG).show();
            return;
        }
        Uri link = intent.getData();
        if (link == null || !SITE.equals(originOf(link.toString()))) return;
        // 3.8: an ID card held on the phone while the app is open: only the Sign In page uses it, the open page stays
        if (NfcAdapter.ACTION_NDEF_DISCOVERED.equals(intent.getAction())) {
            keepChip(intent);
            if (SITE.equals(origin)) web.evaluateJavascript("window.__eoCard && window.__eoCard(" + jsString(link.toString()) + ")", null);
            return;
        }
        web.loadUrl(link.toString());
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (gone) return;
        // 3.19: Android stops an app that keeps too much (about 1 MB): a long history is left out, the app then opens the dashboard
        Bundle page = new Bundle();
        web.saveState(page);
        Parcel p = Parcel.obtain();
        try { p.writeBundle(page); if (p.dataSize() < 300000) out.putBundle("page", page); } finally { p.recycle(); }
    }

    @Override
    protected void onResume() { super.onResume(); fastScreen(); if (!gone) web.onResume(); nfc.hold(); nfc.resume(); if (updater != null) updater.check(false); }

    @Override
    protected void onPause() { nfc.pause(); nfc.letGo(); if (!gone) web.onPause(); CookieManager.getInstance().flush(); super.onPause(); }

    @Override
    protected void onDestroy() { ui.removeCallbacksAndMessages(null); if (!gone) web.destroy(); super.onDestroy(); }

    // 3.11: the highest refresh rate of the screen (90, 120 or 144 pictures a second) at the size it uses now. Many phones
    // keep an app at 60 when it does not ask. The phone's own setting and its battery saver still decide.
    private void fastScreen() {
        try {
            Display screen = Build.VERSION.SDK_INT >= 30 ? getDisplay() : getWindowManager().getDefaultDisplay();
            if (screen == null) return;
            Display.Mode now = screen.getMode(), best = now;
            for (Display.Mode m : screen.getSupportedModes()) {
                if (m.getPhysicalWidth() == now.getPhysicalWidth() && m.getPhysicalHeight() == now.getPhysicalHeight() && m.getRefreshRate() > best.getRefreshRate() + 0.5f) best = m;
            }
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            if (lp.preferredDisplayModeId != best.getModeId()) {
                lp.preferredDisplayModeId = best.getModeId();
                getWindow().setAttributes(lp);
            }
            if (Build.VERSION.SDK_INT >= 35) web.setRequestedFrameRate(View.REQUESTED_FRAME_RATE_CATEGORY_HIGH);
        } catch (RuntimeException e) { /* the screen stays at the rate the phone gives */ }
    }

    // ---------- the phone's own Back button ----------
    // 3.6: Android 16 no longer calls onBackPressed() for apps built for it (targetSdk 36), so Back closed the app.
    // On Android 13 and newer Back now comes through an OnBackInvokedCallback; older phones still use onBackPressed().
    // One press first closes what is open on the page (a window, a preview, the chat, the menu), then goes back one
    // page; with no page to go back to it opens the Dashboard; only on the Dashboard does it leave the app.
    private static final String CLOSE_TOP = "(function(){var d=document,q=function(s){return d.querySelector(s)},n=function(){return d.querySelectorAll('.modal,.preview,.chat-panel.open').length};"
        + "var before=n();if(before){d.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));if(n()<before)return true}"
        + "if(d.body&&d.body.classList.contains('drawer-open')){var x=q('#drawerX');if(x){x.click();return true}}return false})()";
    private boolean backBusy;

    private void registerBack() {
        if (Build.VERSION.SDK_INT < 33) return;
        OnBackInvokedCallback cb = this::handleBack;
        getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb);
    }

    private void handleBack() {
        if (offline.getVisibility() == View.VISIBLE || web.getUrl() == null) { leave(); return; }
        if (backBusy) return;
        backBusy = true;
        web.evaluateJavascript(CLOSE_TOP, (closed) -> {
            backBusy = false;
            if ("true".equals(closed)) return;
            if (web.canGoBack()) { web.goBack(); return; }
            String u = web.getUrl(), hash = u == null || u.indexOf('#') < 0 ? "" : u.substring(u.indexOf('#') + 1);
            boolean home = hash.isEmpty() || hash.equals("dashboard") || hash.equals("login");
            if (!home && !(this instanceof BubbleActivity) && SITE.equals(originOf(u))) web.evaluateJavascript("location.hash='#dashboard'", null);
            else leave();
        });
    }

    /** Leaves the app but keeps it running, so its sign-in stays (a chat bubble folds back into its circle). */
    private void leave() { if (!moveTaskToBack(true)) finish(); }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() { handleBack(); }

    // 3.21: white or dark mode: the edges of the screen around the page
    private void showDark(boolean on) {
        int c = on ? BG_DARK : BG;
        root.setBackgroundColor(c);
        web.setBackgroundColor(c);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(!on);
        bars.setAppearanceLightNavigationBars(!on);
    }

    // ---------- the loading circle and the no-internet page ----------
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private View makeLoader() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(BG);
        box.setClickable(true);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.splash);
        box.addView(logo, new LinearLayout.LayoutParams(dp(148), dp(148)));
        ProgressBar circle = new ProgressBar(this);
        circle.setIndeterminate(true);
        circle.setIndeterminateTintList(ColorStateList.valueOf(BLUE));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(40), dp(40));
        lp.topMargin = dp(26);
        box.addView(circle, lp);
        return box;
    }

    private View makeOffline() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(BG);
        box.setPadding(dp(32), dp(32), dp(32), dp(32));
        box.setClickable(true);
        TextView t = new TextView(this);
        t.setText("No internet connection");
        t.setTextSize(19);
        t.setTextColor(Color.parseColor("#1D2B4A"));
        t.setGravity(Gravity.CENTER);
        box.addView(t);
        TextView d = new TextView(this);
        d.setText("Check the Wi-Fi or mobile data. EMON OVERRUNS ONE opens again by itself.");
        d.setTextSize(14);
        d.setTextColor(Color.parseColor("#5B667D"));
        d.setGravity(Gravity.CENTER);
        d.setPadding(0, dp(8), 0, dp(20));
        box.addView(d);
        Button again = new Button(this);
        again.setText("Try Again");
        again.setOnClickListener(v -> retry());
        box.addView(again, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return box;
    }

    private final Runnable autoRetry = () -> { if (offline.getVisibility() == View.VISIBLE) retry(); };

    private void retry() {
        offline.setVisibility(View.GONE);
        showLoader(true);
        String u = web.getUrl();
        if (u == null || u.startsWith("about:") || u.startsWith("data:")) web.loadUrl(HOME); else web.reload();
    }

    private void showLoader(boolean on) {
        loader.animate().cancel();
        if (on) { loader.setAlpha(1f); loader.setVisibility(View.VISIBLE); return; }
        if (loader.getVisibility() != View.VISIBLE) return;
        loader.animate().alpha(0f).setDuration(250).withEndAction(() -> loader.setVisibility(View.GONE)).start();
    }

    // ---------- pages: the portal and its files stay in the app; other sites open outside ----------
    private static String originOf(String u) {
        try { Uri x = Uri.parse(u); return x.getScheme() + "://" + x.getHost() + (x.getPort() > 0 ? ":" + x.getPort() : ""); }
        catch (Exception e) { return ""; }
    }

    /** the portal itself (or its first page, before the window has said which page it shows) */
    private boolean siteOrStart() { return SITE.equals(origin) || origin.isEmpty(); }

    private boolean inApp(String u) {
        String o = originOf(u);
        return SITE.equals(o) || (!filesOrigin.isEmpty() && filesOrigin.equals(o));
    }

    private void openOutside(String u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
        catch (ActivityNotFoundException e) { Toast.makeText(this, "No app can open this link.", Toast.LENGTH_SHORT).show(); }
    }

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            String u = r.getUrl().toString();
            if (u.startsWith("blob:") || u.startsWith("data:") || u.startsWith("about:") || u.startsWith("javascript:")) return false;
            if (inApp(u)) return false;
            openOutside(u);
            return true;
        }

        @Override
        public void onPageStarted(WebView v, String url, Bitmap icon) {
            origin = originOf(url);
            if (firstLoad) showLoader(true);
        }

        // 3.19: the portal is on the screen: the loading circle goes at once, not after the last picture
        @Override
        public void onPageCommitVisible(WebView v, String url) {
            if (SITE.equals(originOf(url)) && offline.getVisibility() != View.VISIBLE) showLoader(false);
        }

        // 3.19: Android ended the page to save memory (the whole app closed): the app opens again by itself, still signed in
        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
            if (gone) return true;
            gone = true;
            ui.removeCallbacksAndMessages(null);
            if (v.getParent() instanceof ViewGroup) ((ViewGroup) v.getParent()).removeView(v);
            v.destroy();
            long now = SystemClock.elapsedRealtime();
            boolean again = lastGone > 0 && now - lastGone < 15000; // twice in 15 seconds: it does not go on for ever
            lastGone = now;
            if (again) finish(); else recreate();
            return true;
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            origin = originOf(url);
            if (SITE.equals(origin)) {
                if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) v.evaluateJavascript(pageScript, null);
                // the files server of the portal (uploads open from its signed links)
                v.evaluateJavascript("(window.EMON_CONFIG && window.EMON_CONFIG.supabaseUrl) || ''", (res) -> {
                    String o = originOf(res == null ? "" : res.replace("\"", ""));
                    if (o.matches("https://[a-z0-9]{10,40}\\.supabase\\.co")) filesOrigin = o;
                });
            }
            if (offline.getVisibility() != View.VISIBLE) { firstLoad = false; ui.postDelayed(() -> showLoader(false), 150); }
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (!r.isForMainFrame()) return;
            offline.setVisibility(View.VISIBLE);
            showLoader(false);
            ui.removeCallbacks(autoRetry);
            ui.postDelayed(autoRetry, 8000);
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        public void onProgressChanged(WebView v, int p) {
            if (p >= 90 && !firstLoad) showLoader(false);
        }

        // uploads: files, photos and PDFs; the camera when the page asks for a photo
        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = cb;
            fileParams = params;
            if (wantsCamera(params) && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
                return true;
            }
            openChooser();
            return true;
        }

        // the camera (scanning codes) and the microphone (voice notes), for the portal only
        @Override
        public void onPermissionRequest(PermissionRequest r) {
            if (!SITE.equals(originOf(r.getOrigin().toString()))) { r.deny(); return; }
            List<String> need = new ArrayList<>();
            for (String res : r.getResources()) {
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.CAMERA);
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.RECORD_AUDIO);
            }
            if (need.isEmpty()) { r.grant(r.getResources()); return; }
            mediaRequest = r;
            requestPermissions(need.toArray(new String[0]), REQ_MEDIA);
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String o, GeolocationPermissions.Callback cb) {
            if (!SITE.equals(originOf(o))) { cb.invoke(o, false, false); return; }
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) { cb.invoke(o, true, false); return; }
            geoOrigin = o;
            geoCallback = cb;
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOCATION);
        }
    }

    private static boolean wantsCamera(WebChromeClient.FileChooserParams p) {
        if (p == null) return false;
        for (String t : p.getAcceptTypes()) if (t != null && (t.isEmpty() || t.startsWith("image/") || t.equals("*/*"))) return p.isCaptureEnabled();
        return false;
    }

    private void openChooser() {
        WebChromeClient.FileChooserParams p = fileParams;
        Intent pick;
        try { pick = p.createIntent(); } catch (Exception e) { pick = new Intent(Intent.ACTION_GET_CONTENT).setType("*/*"); }
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        if (p.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        String[] types = p.getAcceptTypes();
        List<String> mimes = new ArrayList<>();
        for (String t : types) if (t != null && t.contains("/")) mimes.add(t.trim());
        if (mimes.size() > 1) { pick.setType("*/*"); pick.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0])); }
        cameraPhoto = null;
        Intent chooser = Intent.createChooser(pick, "Choose a file");
        boolean imagesOk = mimes.isEmpty();
        for (String m : mimes) if (m.startsWith("image/") || m.equals("*/*")) imagesOk = true;
        if (imagesOk && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            try {
                File dir = new File(getCacheDir(), "camera");
                dir.mkdirs();
                File photo = File.createTempFile("photo-", ".jpg", dir);
                cameraPhoto = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", photo);
                Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, cameraPhoto)
                        .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                if (p.isCaptureEnabled()) chooser = cam;
                else chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{cam});
            } catch (Exception ignored) { cameraPhoto = null; }
        }
        try { startActivityForResult(chooser, REQ_FILES); }
        catch (ActivityNotFoundException e) { fileCallback.onReceiveValue(null); fileCallback = null; }
    }

    @Override
    protected void onActivityResult(int req, int code, Intent data) {
        super.onActivityResult(req, code, data);
        if (req != REQ_FILES || fileCallback == null) return;
        Uri[] out = null;
        if (code == RESULT_OK) {
            if (data != null && data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                out = new Uri[n];
                for (int i = 0; i < n; i++) out[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) {
                out = new Uri[]{data.getData()};
            } else if (cameraPhoto != null) {
                out = new Uri[]{cameraPhoto};
            }
        }
        fileCallback.onReceiveValue(out);
        fileCallback = null;
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        super.onRequestPermissionsResult(req, perms, results);
        boolean all = results.length > 0;
        for (int r : results) if (r != PackageManager.PERMISSION_GRANTED) all = false;
        if (req == REQ_CAMERA && fileCallback != null) openChooser();
        else if (req == REQ_MEDIA && mediaRequest != null) {
            List<String> ok = new ArrayList<>();
            for (String res : mediaRequest.getResources()) {
                String perm = PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) ? Manifest.permission.CAMERA
                        : PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) ? Manifest.permission.RECORD_AUDIO : null;
                if (perm != null && checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED) ok.add(res);
            }
            if (ok.isEmpty()) mediaRequest.deny(); else mediaRequest.grant(ok.toArray(new String[0]));
            mediaRequest = null;
        } else if (req == REQ_LOCATION && geoCallback != null) {
            boolean granted = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            geoCallback.invoke(geoOrigin, granted, false);
            geoCallback = null;
        } else if (req == REQ_NOTIFY) {
            refreshPush(); // 3.2: ask Firebase again for the alert address once alerts are allowed
            web.evaluateJavascript("window.__eoPush && window.__eoPush(" + jsString(pushState()) + ")", null);
        } else if (req == REQ_STORAGE && !all) {
            Toast.makeText(this, "Allow storage to save downloads in the Downloads folder.", Toast.LENGTH_LONG).show();
        }
    }

    // ---------- downloads ----------
    private void download(String url, String ua, String disposition, String mime) {
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            String name = URLUtil.guessFileName(url, disposition, mime);
            web.evaluateJavascript("window.__eoSave && window.__eoSave(" + jsString(url) + "," + jsString(name) + ")", null);
            return;
        }
        if (!url.startsWith("https://")) return;
        try {
            String name = URLUtil.guessFileName(url, disposition, mime);
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            r.setMimeType(mime);
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) r.addRequestHeader("Cookie", cookie);
            r.addRequestHeader("User-Agent", ua);
            r.setTitle(name);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "EMON OVERRUNS/" + name);
            ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
            Toast.makeText(this, "Downloading: " + name, Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "Could not download the file.", Toast.LENGTH_SHORT).show();
        }
    }

    private static String jsString(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ").replace("\r", " ") + "\"";
    }

    private static String safeName(String name) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]+", "-").trim();
        n = n.replaceAll("\\.{2,}", ".").replaceAll("^\\.+", "").trim(); // 3.2.1: no ".." and no leading dots
        if (n.length() > 120) n = n.substring(n.length() - 120);
        return n.isEmpty() ? "Download" : n;
    }

    /** Saves a file in Downloads/EMON OVERRUNS. Gives back the name it was saved with, or null. */
    private String saveDownload(byte[] bytes, String name, String mime) {
        // 3.2.1: only the last part of the name, and never "..", so a file can't land outside Downloads/EMON OVERRUNS
        name = new File(safeName(name)).getName();
        if (name.isEmpty() || name.contains("..")) return null;
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Downloads.DISPLAY_NAME, name);
                cv.put(MediaStore.Downloads.MIME_TYPE, mime);
                cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/EMON OVERRUNS");
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) return null;
                try (OutputStream os = getContentResolver().openOutputStream(uri)) { if (os == null) return null; os.write(bytes); }
                return name;
            }
            File dir;
            if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) {
                dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "EMON OVERRUNS");
            } else {
                ui.post(() -> requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE));
                dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            }
            if (dir == null) return null;
            dir.mkdirs();
            File f = new File(dir, name);
            String base = name.contains(".") ? name.substring(0, name.lastIndexOf('.')) : name;
            String ext = name.contains(".") ? name.substring(name.lastIndexOf('.')) : "";
            for (int i = 1; f.exists(); i++) f = new File(dir, base + " (" + i + ")" + ext);
            try (FileOutputStream os = new FileOutputStream(f)) { os.write(bytes); }
            return f.getName();
        } catch (Exception e) {
            return null;
        }
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] b = new byte[8192];
            for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
            return out.toString("UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    /** 3.1: the newest Firebase details and this phone's alert address; the page connects it */
    private void refreshPush() {
        Push.refresh(this, () -> ui.post(() -> web.evaluateJavascript("window.__eoPushToken && window.__eoPushToken()", null)));
    }

    /** off: alerts not set up yet; granted / denied / default: like Notification.permission of a browser */
    private String pushState() {
        if (!Push.ready(this)) return "off";
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return "granted";
            boolean asked = Push.prefs(this).getBoolean("asked", false);
            return asked && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) ? "denied" : "default";
        }
        android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        return nm == null || nm.areNotificationsEnabled() ? "granted" : "denied";
    }

    // ---------- what the portal page can ask the app (only from the portal itself) ----------
    private class Bridge {
        @JavascriptInterface
        public void print(String title) {
            if (!SITE.equals(origin)) return;
            ui.post(() -> {
                String job = safeName(title == null || title.trim().isEmpty() ? "EMON OVERRUNS ONE" : title.trim());
                PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                PrintAttributes a = new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                        .setMinMargins(PrintAttributes.Margins.NO_MARGINS).build();
                pm.print(job, web.createPrintDocumentAdapter(job), a);
            });
        }

        @JavascriptInterface
        public String saveFile(String base64, String name, String mime) {
            if (!SITE.equals(origin) || base64 == null) return null;
            try { return saveDownload(Base64.decode(base64, Base64.DEFAULT), name, mime == null || mime.isEmpty() ? "application/octet-stream" : mime); }
            catch (Exception e) { return null; }
        }

        @JavascriptInterface
        public String version() { return "3.23"; }

        // 3.21: the page tells its mode (theme.js): the strips behind the clock and the phone's own buttons get the same colour
        @JavascriptInterface
        public void darkMode(boolean on) { if (siteOrStart()) ui.post(() -> showDark(on)); }

        // 3.8: NFC Scan: "none", "off" or "on"; nfcStart("") reads a chip, nfcStart(link) writes the card's link in it
        @JavascriptInterface
        public String nfcState() { return nfc.state(); }

        @JavascriptInterface
        public String nfcChip() {
            if (!SITE.equals(origin)) return "";
            String c = chip;
            chip = "";
            return c;
        }

        @JavascriptInterface
        public void nfcStart(String link) {
            if (!SITE.equals(origin) || !(link == null || link.isEmpty() || link.startsWith(SITE + "/#card/"))) return;
            ui.post(() -> nfc.start(link));
        }

        @JavascriptInterface
        public void nfcStop() { if (SITE.equals(origin)) ui.post(() -> nfc.stop()); }

        // 3.4: one sign-in for the whole app (main window, chat bubble, Reply in the alert): see Session
        @JavascriptInterface
        public String authGet(String key) { return siteOrStart() ? Session.get(MainActivity.this, key) : null; }

        @JavascriptInterface
        public void authSet(String key, String value) { if (siteOrStart()) Session.set(MainActivity.this, key, value); }

        @JavascriptInterface
        public void authRemove(String key) { if (siteOrStart()) Session.remove(MainActivity.this, key); }

        @JavascriptInterface
        public void api(String url, String key, String device) {
            if (SITE.equals(origin) && url != null && url.startsWith("https://")) Session.api(MainActivity.this, url, key, device);
        }

        // 3.4: inside the chat bubble only Messages shows: anything else opens in the main window
        @JavascriptInterface
        public void openMain(String hash) {
            if (!SITE.equals(origin)) return;
            String h = hash == null ? "dashboard" : hash.replaceFirst("^#", "");
            ui.post(() -> {
                try { startActivity(new Intent(MainActivity.this, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse(SITE + "/#" + h)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
                catch (Exception ignored) {}
            });
        }

        // 3.3: chat bubbles (the floating circles): "on", "off" (to be allowed in the settings) or "old" (before Android 11)
        @JavascriptInterface
        public String bubbles() { return SITE.equals(origin) ? Bubbles.state(MainActivity.this) : "old"; }

        @JavascriptInterface
        public void openBubbles() { if (SITE.equals(origin)) ui.post(() -> Bubbles.openSettings(MainActivity.this)); }

        @JavascriptInterface
        public boolean inBubble() { return MainActivity.this instanceof BubbleActivity; }

        // 3.15: the chat people's photos ({person: address}) for the chat circles
        @JavascriptInterface
        public void faces(String json) { if (SITE.equals(origin) && json != null && json.length() < 300_000) Faces.save(MainActivity.this, json); }

        // the chat with this person was read in the portal
        @JavascriptInterface
        public void chatRead(String person) {
            if (SITE.equals(origin) && person != null && person.matches("[0-9a-fA-F-]{36}")) Bubbles.read(MainActivity.this, person, !(MainActivity.this instanceof BubbleActivity));
        }

        // 3.1: phone alerts
        @JavascriptInterface
        public String pushState() { return SITE.equals(origin) ? MainActivity.this.pushState() : "off"; }

        @JavascriptInterface
        public String pushToken() { return SITE.equals(origin) ? Push.token(MainActivity.this) : ""; }

        // 3.2: why there is no alert address yet, and ask Firebase again
        @JavascriptInterface
        public String pushError() { return SITE.equals(origin) ? Push.error(MainActivity.this) : ""; }

        @JavascriptInterface
        public void pushRetry() { if (SITE.equals(origin)) ui.post(MainActivity.this::refreshPush); }

        @JavascriptInterface
        public void askPush() {
            if (!SITE.equals(origin)) return;
            ui.post(() -> {
                String st = MainActivity.this.pushState();
                if (Build.VERSION.SDK_INT >= 33 && "default".equals(st)) {
                    Push.prefs(MainActivity.this).edit().putBoolean("asked", true).apply();
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
                } else {
                    web.evaluateJavascript("window.__eoPush && window.__eoPush(" + jsString(st) + ")", null);
                }
            });
        }

        // 3.1: can this phone's browser make passkeys? "on|off <Android System WebView version>"
        @JavascriptInterface
        public String passkeyInfo() {
            String v = "";
            try { android.content.pm.PackageInfo p = WebViewCompat.getCurrentWebViewPackage(MainActivity.this); if (p != null) v = p.versionName; } catch (Exception ignored) {}
            return (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION) ? "on " : "off ") + v;
        }
    }
}
