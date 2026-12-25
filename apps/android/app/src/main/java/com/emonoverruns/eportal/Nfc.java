package com.emonoverruns.eportal;

import android.app.Activity;
import android.net.Uri;
import android.nfc.FormatException;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.Ndef;
import android.nfc.tech.NdefFormatable;
import android.os.Bundle;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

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
    private boolean on, listening;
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
        resume();
    }

    void stop() { on = false; pause(); }

    void resume() {
        if (!on || listening || adapter == null) return;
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

    private void found(Tag tag) {
        if (write.isEmpty()) tell("text", read(tag));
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

    /** "" = written; else the reason */
    private static String put(Tag tag, NdefMessage m) {
        Ndef ndef = Ndef.get(tag);
        if (ndef != null) {
            try (Ndef n = ndef) {
                n.connect();
                if (!n.isWritable()) return "This chip is locked.";
                if (n.getMaxSize() < m.toByteArray().length) return "This chip is too small. Use an NTAG213 chip or a bigger one.";
                n.writeNdefMessage(m);
                return "";
            } catch (IOException | FormatException | SecurityException e) { return "Hold the card still and try again."; }
        }
        NdefFormatable blank = NdefFormatable.get(tag);
        if (blank == null) return "This kind of card cannot hold the code. Use an NTAG213 chip.";
        try (NdefFormatable b = blank) {
            b.connect();
            b.format(m);
            return "";
        } catch (IOException | FormatException | SecurityException e) { return "Hold the card still and try again."; }
    }

    private void tell(String key, Object value) {
        try { answer.give(new JSONObject().put(key, value).toString()); } catch (JSONException ignored) {}
    }
}
