package com.emonoverruns.eportal;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.nfc.FormatException;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.TagLostException;
import android.nfc.tech.IsoDep;
import android.nfc.tech.MifareClassic;
import android.nfc.tech.Ndef;
import android.nfc.tech.NdefFormatable;
import android.nfc.tech.NfcA;
import android.nfc.tech.NfcV;
import android.os.Build;
import android.os.Bundle;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;

/**
 * 3.8: NFC SCAN: reads the chip of an employee ID card, or writes the card's own link in it. It runs only while the
 * portal's NFC window is open (start ... stop); the answer goes to the page as {text}, {written}, {error}, {off} or {on} (now listening).
 */
class Nfc {
    interface Answer { void give(String json); }

    private static final int FLAGS = NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B | NfcAdapter.FLAG_READER_NFC_F | NfcAdapter.FLAG_READER_NFC_V;

    private final Activity activity;
    private final NfcAdapter adapter;
    private final Answer answer;
    private boolean on, listening, handed; // handed: this phone gave the card by an intent, not to the reader
    private volatile String write = "";

    Nfc(Activity a, Answer answer) {
        activity = a;
        this.answer = answer;
        adapter = NfcAdapter.getDefaultAdapter(a);
    }

    /** "none" (no NFC in this phone), "off" (off in the settings) or "on" */
    String state() { return adapter == null ? "none" : adapter.isEnabled() ? "on" : "off"; }

    /** link: empty = read a chip; else write this link in it */
    void start(String link) {
        write = link == null ? "" : link;
        on = true;
        handed = false;
        resume();
    }

    void stop() { on = false; pause(); }

    /**
     * 3.14: while the app is open, a card that Android does not give to the reader above comes to the app as an intent
     * (MainActivity.onNewIntent). A Samsung phone showed its own page "New tag collected" while the NFC window was open.
     */
    void hold() {
        if (adapter == null || activity instanceof BubbleActivity) return;
        try {
            IntentFilter ours = new IntentFilter(NfcAdapter.ACTION_NDEF_DISCOVERED);
            ours.addDataScheme("https");
            ours.addDataAuthority("www.emonoverruns.online", null);
            PendingIntent here = PendingIntent.getActivity(activity, 314, new Intent(activity, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0)); // Android puts the card in it
            adapter.enableForegroundDispatch(activity, here, new IntentFilter[] { ours, new IntentFilter(NfcAdapter.ACTION_TAG_DISCOVERED) }, null);
        } catch (RuntimeException e) { /* a phone that refuses it: as before */ }
    }

    /** a card that came as an intent: true = the open NFC window reads or writes it */
    boolean take(Tag tag) {
        if (!on || tag == null) return false;
        handed = true; // the reader stays off until the next window: switching it on again would drop the card
        new Thread(() -> found(tag)).start();
        return true;
    }

    void letGo() {
        if (adapter == null || activity instanceof BubbleActivity) return;
        try { adapter.disableForegroundDispatch(activity); } catch (RuntimeException e) { /* it was not on */ }
    }

    void resume() {
        if (!on || listening || handed || adapter == null) return;
        if (!adapter.isEnabled()) { tell("off", true); return; }
        Bundle opts = new Bundle();
        opts.putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 500);
        adapter.enableReaderMode(activity, this::found, FLAGS, opts);
        listening = true;
        tell("on", true);
    }

    void pause() {
        if (!listening) return;
        listening = false;
        adapter.disableReaderMode(activity);
    }

    private synchronized void found(Tag tag) {
        if (write.isEmpty()) tell("text", read(tag), idOf(tag));
        else {
            String why = put(tag, new NdefMessage(NdefRecord.createUri(write)));
            if (why.isEmpty()) tell("written", true); else tell("error", why);
        }
    }

    /** the first link or text in the chip; "" = an empty chip or another kind of card */
    private static String read(Tag tag) {
        Ndef ndef = Ndef.get(tag);
        NdefMessage m = ndef == null ? null : ndef.getCachedNdefMessage();
        if (m == null) return "";
        for (NdefRecord r : m.getRecords()) {
            Uri u = r.toUri();
            if (u != null) return u.toString();
            byte[] p = r.getPayload();
            if (r.getTnf() == NdefRecord.TNF_WELL_KNOWN && r.getType().length == 1 && r.getType()[0] == 'T' && p.length > 1) {
                int lang = p[0] & 0x3f;
                if (p.length > lang + 1) return new String(p, lang + 1, p.length - lang - 1, StandardCharsets.UTF_8);
            }
        }
        return "";
    }

    private static final String STILL = "Hold the card still for 2 seconds and try again.", BUY = " Use an NTAG213, NTAG215 or NTAG216 card.";

    /** "" = written; else the reason, with the kind of chip */
    private static String put(Tag tag, NdefMessage m) {
        String why = null;
        Ndef ndef = Ndef.get(tag);
        NdefFormatable blank = ndef == null ? NdefFormatable.get(tag) : null;
        if (ndef != null) {
            try (Ndef n = ndef) {
                n.connect();
                if (!n.isWritable()) return "This chip is locked: it cannot be changed. Use a new card." + kind(tag);
                if (n.getMaxSize() < m.toByteArray().length) return "This chip is too small." + BUY + kind(tag);
                n.writeNdefMessage(m);
                return "";
            } catch (TagLostException e) { return STILL; }
            catch (IOException | FormatException | SecurityException e) { why = STILL; }
        } else if (blank != null) {
            try (NdefFormatable b = blank) {
                b.connect();
                b.format(m);
                return "";
            } catch (TagLostException e) { return STILL; }
            catch (IOException | FormatException | SecurityException e) { why = "This card is not empty or is protected." + BUY; }
        }
        // 3.14: many blank NTAG cards are not known to Android as a card it can format: written page by page
        try {
            String raw = putNtag(tag, m.toByteArray());
            if (raw != null) return raw.isEmpty() ? "" : raw + kind(tag);
        } catch (IOException | SecurityException e) { return STILL + kind(tag); }
        return (why != null ? why : "This kind of card cannot hold the code." + BUY) + kind(tag);
    }

    /** An NTAG213, 215 or 216, written with its own commands. null = another chip, "" = written, else the reason */
    private static String putNtag(Tag tag, byte[] m) throws IOException {
        NfcA a = NfcA.get(tag);
        if (a == null || a.getSak() != 0) return null;
        try (NfcA n = a) {
            n.connect();
            byte[] v;
            try { v = n.transceive(new byte[] { 0x60 }); } // GET_VERSION
            catch (TagLostException e) { throw e; }
            catch (IOException e) { return null; }
            if (v == null || v.length < 8 || v[2] != 0x04) return null;
            int size = v[6] == 0x0F ? 0x12 : v[6] == 0x11 ? 0x3E : v[6] == 0x13 ? 0x6D : 0; // the size in 8 bytes
            if (size == 0) return null;
            byte[] cc = n.transceive(new byte[] { 0x30, 3 });
            if (cc == null || cc.length < 16) throw new IOException("no answer");
            if (cc[0] == 0 && cc[1] == 0 && cc[2] == 0 && cc[3] == 0) page(n, 3, new byte[] { (byte) 0xE1, 0x10, (byte) size, 0 }, 0);
            else if (cc[0] != (byte) 0xE1) return "This card was made for another use." + BUY;
            else if ((cc[3] & 0x0F) != 0) return "This chip is locked: it cannot be changed. Use a new card.";
            if (m.length > 254) return "The code is too long.";
            byte[] d = new byte[(m.length + 3 + 3) / 4 * 4]; // 03, length, the message, FE, filled up to whole pages
            d[0] = 3; d[1] = (byte) m.length; d[m.length + 2] = (byte) 0xFE;
            System.arraycopy(m, 0, d, 2, m.length);
            page(n, 4, new byte[] { 3, 0, (byte) 0xFE, 0 }, 0); // empty until everything is in: a card taken away too early is not half right
            for (int i = 4; i < d.length; i += 4) page(n, 4 + i / 4, d, i);
            page(n, 4, d, 0);
            for (int i = 0; i < d.length; i += 16) { // read back
                byte[] r = n.transceive(new byte[] { 0x30, (byte) (4 + i / 4) });
                for (int k = 0; k < 16 && i + k < d.length; k++) if (r == null || r.length < 16 || r[k] != d[i + k]) return "The chip did not keep the code. It may be locked or broken. Use a new card.";
            }
            return "";
        }
    }

    private static void page(NfcA n, int page, byte[] d, int at) throws IOException {
        byte[] r = n.transceive(new byte[] { (byte) 0xA2, (byte) page, d[at], d[at + 1], d[at + 2], d[at + 3] });
        if (r != null && r.length > 0 && (r[0] & 0x0F) != 0x0A) throw new IOException("not written");
    }

    /** the kind of chip, shown after the reason: it tells which cards were bought */
    private static String kind(Tag tag) {
        List<String> t = Arrays.asList(tag.getTechList());
        NfcA a = NfcA.get(tag);
        int sak = a == null ? -1 : a.getSak();
        String k = t.contains(MifareClassic.class.getName()) || sak == 0x08 || sak == 0x18 || sak == 0x09 ? "MIFARE Classic"
            : t.contains(IsoDep.class.getName()) ? "bank, transport or other smart card"
            : sak == 0 ? "NTAG or MIFARE Ultralight" : t.contains(NfcV.class.getName()) ? "ISO 15693" : "other";
        Ndef n = Ndef.get(tag);
        return " (Chip: " + k + (n == null ? "" : ", " + n.getMaxSize() + " bytes") + ")";
    }

    /** 3.16: the factory number of the chip: a copy of the card in another chip or in a phone has another number */
    static String idOf(Tag tag) {
        StringBuilder s = new StringBuilder();
        if (tag != null && tag.getId() != null) for (byte b : tag.getId()) s.append(String.format("%02X", b));
        return s.toString();
    }

    private void tell(String key, Object value) { tell(key, value, ""); }

    private void tell(String key, Object value, String id) {
        try { answer.give(new JSONObject().put(key, value).put("id", id).toString()); } catch (JSONException ignored) {}
    }
}
