package dk.uhre.shopping.wear;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import java.util.ArrayList;

/**
 * Egen talegenkendelse: lytter videre gennem pauser ved selv at genstarte Androids genkender,
 * og samler teksten her (ikke i web-laget), så der ikke kommer dobbelte ord.
 */
final class Voice implements RecognitionListener {
    interface Sink { void emit(String type, String text); }

    private final Context ctx;
    private final Sink sink;
    private final Handler main = new Handler(Looper.getMainLooper());
    private SpeechRecognizer sr;
    private final StringBuilder done = new StringBuilder();
    private String partial = "";
    private boolean active;

    Voice(Context c, Sink s) { ctx = c.getApplicationContext(); sink = s; }

    static boolean available(Context c) { return SpeechRecognizer.isRecognitionAvailable(c); }

    void start() {
        main.post(() -> {
            stopInternal();
            done.setLength(0); partial = ""; active = true;
            sr = SpeechRecognizer.createSpeechRecognizer(ctx);
            sr.setRecognitionListener(this);
            listen();
        });
    }

    void stop() {
        main.post(() -> {
            active = false;
            // Det sagte indtil nu sendes som endelig tekst
            if (!partial.isEmpty()) { append(partial); partial = ""; }
            sink.emit("end", full());
            stopInternal();
        });
    }

    private void stopInternal() {
        if (sr != null) { try { sr.cancel(); sr.destroy(); } catch (Exception ignored) {} sr = null; }
    }

    private void listen() {
        if (!active || sr == null) return;
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "da-DK");
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.getPackageName());
        // Bed genkenderen vente længere på pauser, før den stopper
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500);
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2000);
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 4000);
        try { sr.startListening(i); } catch (Exception e) { sink.emit("error", "start"); }
    }

    private void append(String t) {
        t = t.trim();
        if (t.isEmpty()) return;
        String d = done.toString().toLowerCase();
        // Gentager det nye stykke det forrige? Så erstat i stedet for at tilføje
        int lastComma = done.lastIndexOf(", ");
        String last = lastComma >= 0 ? done.substring(lastComma + 2) : done.toString();
        if (!last.isEmpty() && (t.equalsIgnoreCase(last) || t.toLowerCase().startsWith(last.toLowerCase() + " "))) {
            done.setLength(lastComma >= 0 ? lastComma : 0);
        } else if (d.endsWith(" " + t.toLowerCase())) return; // hele ord: "æg" efter "pålæg" er en ny vare
        if (done.length() > 0) done.append(", ");
        done.append(t);
    }
    private String full() {
        String p = partial.trim();
        return done.length() == 0 ? p : (p.isEmpty() ? done.toString() : done + ", " + p);
    }
    private void restart(int ms) { main.postDelayed(this::listen, ms); }

    @Override public void onReadyForSpeech(Bundle b) { sink.emit("ready", full()); }
    @Override public void onBeginningOfSpeech() {}
    @Override public void onRmsChanged(float v) {}
    @Override public void onBufferReceived(byte[] b) {}
    @Override public void onEndOfSpeech() {}
    @Override public void onEvent(int t, Bundle b) {}

    @Override public void onPartialResults(Bundle b) {
        ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (r != null && !r.isEmpty() && !r.get(0).trim().isEmpty()) { partial = r.get(0); sink.emit("partial", full()); }
    }
    @Override public void onResults(Bundle b) {
        ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        String t = r != null && !r.isEmpty() ? r.get(0) : partial;
        partial = "";
        append(t);
        sink.emit("partial", full());
        if (active) restart(80);
    }
    @Override public void onError(int e) {
        if (!active) return;
        if (e == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) { active = false; sink.emit("error", "perm"); return; }
        if (!partial.isEmpty()) { append(partial); partial = ""; }
        if (e == SpeechRecognizer.ERROR_RECOGNIZER_BUSY || e == SpeechRecognizer.ERROR_CLIENT || e == 10 || e == 11) { // 10: for mange forsøg, 11: genkenderen er stoppet
            main.postDelayed(() -> { stopInternal(); if (!active) return; sr = SpeechRecognizer.createSpeechRecognizer(ctx); sr.setRecognitionListener(this); listen(); }, e == 10 ? 1500 : 150);
            return;
        }
        if (e == 12 || e == 13) { active = false; sink.emit("error", "lang"); return; } // dansk findes ikke på enheden
        if (e == SpeechRecognizer.ERROR_NETWORK || e == SpeechRecognizer.ERROR_NETWORK_TIMEOUT || e == SpeechRecognizer.ERROR_SERVER) { sink.emit("error", "network"); restart(1500); return; }
        // ERROR_NO_MATCH / ERROR_SPEECH_TIMEOUT: bare lyt videre
        restart(80);
    }
}
