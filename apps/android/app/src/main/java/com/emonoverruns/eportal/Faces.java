package com.emonoverruns.eportal;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.Looper;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Iterator;

/**
 * 3.15: the chat circle shows the PERSON'S PHOTO (like inside the chat), not only their initials. The portal tells the
 * app each chat person's profile photo address (EOAndroid.faces) when Messages loads; the photos are in the portal's
 * public "avatars" folder, so nothing secret is kept. The app keeps a small copy of each, so a message that comes while
 * the app is closed still shows the photo. Someone with no photo keeps their initials.
 */
final class Faces {
    private static final int SIZE = 216; // adaptive icon: Android shows the middle 2/3 (144 px) in the circle

    private Faces() {}

    private static SharedPreferences p(Context c) { return c.getApplicationContext().getSharedPreferences("faces", Context.MODE_PRIVATE); }

    private static File file(Context c, String person) { return new File(new File(c.getFilesDir(), "faces"), person + ".png"); }

    private static boolean okPerson(String id) { return id != null && id.matches("[0-9a-fA-F-]{36}"); }

    /** only photos from the portal's own server, in its public avatars folder */
    private static boolean okUrl(Context c, String url) {
        String api = Session.apiUrl(c);
        return url != null && !api.isEmpty() && api.startsWith("https://") && url.startsWith(api + "/storage/v1/object/public/avatars/")
                && !url.contains("..") && url.length() < 600;
    }

    /** {person: photo address} from the portal: keeps the new addresses and fetches the photos it does not have yet */
    static void save(Context c, String json) {
        final Context app = c.getApplicationContext();
        try {
            JSONObject m = new JSONObject(json);
            SharedPreferences.Editor ed = p(app).edit();
            Iterator<String> it = m.keys();
            int n = 0;
            while (it.hasNext() && n++ < 500) {
                String id = it.next(), url = m.optString(id, "");
                if (!okPerson(id) || !okUrl(app, url)) continue;
                if (!url.equals(p(app).getString(id, ""))) { ed.putString(id, url); file(app, id).delete(); }
            }
            ed.apply();
        } catch (Exception ignored) { return; }
        new Thread(() -> {
            for (String id : p(app).getAll().keySet()) if (!file(app, id).exists()) fetch(app, id);
        }, "faces").start();
    }

    /** the person's photo for the circle, or null (then their initials show). Fetches it now if allowed off the main thread. */
    static Bitmap get(Context c, String person) {
        if (!okPerson(person)) return null;
        File f = file(c, person);
        if (!f.exists() && Looper.myLooper() != Looper.getMainLooper()) fetch(c, person);
        if (!f.exists()) return null;
        try { return BitmapFactory.decodeFile(f.getPath()); } catch (Exception e) { return null; }
    }

    private static void fetch(Context c, String person) {
        String url = p(c).getString(person, "");
        if (!okUrl(c, url)) return;
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(url).openConnection();
            h.setConnectTimeout(8000);
            h.setReadTimeout(8000);
            h.setInstanceFollowRedirects(false);
            if (h.getResponseCode() != 200) return;
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            try (InputStream in = h.getInputStream()) {
                byte[] b = new byte[16384];
                for (int r; (r = in.read(b)) > 0; ) { buf.write(b, 0, r); if (buf.size() > 4_000_000) return; }
            }
            byte[] data = buf.toByteArray();
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, o);
            if (o.outWidth <= 0 || o.outHeight <= 0) return;
            int s = 1;
            while (Math.min(o.outWidth, o.outHeight) / (s * 2) >= 288) s *= 2;
            o = new BitmapFactory.Options();
            o.inSampleSize = s;
            Bitmap src = BitmapFactory.decodeByteArray(data, 0, data.length, o);
            if (src == null) return;
            // the middle square of the photo, in the visible middle of the circle, on the portal's blue
            int side = Math.min(src.getWidth(), src.getHeight());
            Rect from = new Rect((src.getWidth() - side) / 2, (src.getHeight() - side) / 2, (src.getWidth() + side) / 2, (src.getHeight() + side) / 2);
            Bitmap out = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
            Canvas cv = new Canvas(out);
            cv.drawColor(Color.parseColor("#1D4FB0"));
            int pad = SIZE / 6;
            cv.drawBitmap(src, from, new Rect(pad, pad, SIZE - pad, SIZE - pad), new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG));
            File f = file(c, person);
            File dir = f.getParentFile();
            if (dir != null && !dir.exists() && !dir.mkdirs()) return;
            File tmp = new File(f.getPath() + ".tmp");
            try (FileOutputStream fo = new FileOutputStream(tmp)) { out.compress(Bitmap.CompressFormat.PNG, 100, fo); }
            if (!tmp.renameTo(f)) tmp.delete();
        } catch (Exception ignored) {
        } finally { if (h != null) h.disconnect(); }
    }
}
