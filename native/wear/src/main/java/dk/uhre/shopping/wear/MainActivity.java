package dk.uhre.shopping.wear;

import android.app.Activity;
import android.app.RemoteInput;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.RecognizerIntent;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.wear.input.RemoteInputIntentHelper;
import com.google.android.gms.wearable.DataItem;
import com.google.android.gms.wearable.DataMap;
import com.google.android.gms.wearable.DataMapItem;
import com.google.android.gms.wearable.Wearable;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;

/** Ur-app: tryk, tal, og varerne lander på husstandens indkøbsliste. */
public class MainActivity extends Activity {
    static final String DEFAULT_WORKER = "https://markedsdag-ai.muhre93.workers.dev";
    static final int REQ_SPEECH = 1, REQ_REMOTE = 2;
    private TextView status, result;
    private SharedPreferences prefs;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean busy;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("watch", MODE_PRIVATE);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER);
        int pad = dp(22);
        col.setPadding(pad, pad, pad, pad);

        status = text(13, 0xFFBDB6CC, false);
        status.setText("Shopping");
        col.addView(status);

        TextView mic = new TextView(this);
        mic.setText("🎤");
        mic.setTextSize(TypedValue.COMPLEX_UNIT_SP, 34);
        mic.setGravity(Gravity.CENTER);
        mic.setBackgroundResource(R.drawable.mic_bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(84), dp(84));
        lp.topMargin = dp(8); lp.bottomMargin = dp(8);
        mic.setLayoutParams(lp);
        mic.setContentDescription("Indtal varer");
        mic.setOnClickListener(v -> listen());
        col.addView(mic);

        result = text(14, Color.WHITE, true);
        result.setText("Tryk og sig fx\n\"mælk og rugbrød til Netto\"");
        col.addView(result);

        root.addView(col, new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));
        setContentView(root);
        loadPairing();
    }

    private TextView text(int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    /** Henter husstand + nøgle, som telefonen har sendt via Wear Data Layer. */
    private void loadPairing() {
        Wearable.getDataClient(this).getDataItems(Uri.parse("wear://*/shopping/pair")).addOnSuccessListener(buf -> {
            long best = -1;
            for (DataItem item : buf) {
                DataMap m = DataMapItem.fromDataItem(item).getDataMap();
                if (m.getLong("ts", 0) > best && !m.getString("token", "").isEmpty()) {
                    best = m.getLong("ts", 0);
                    prefs.edit().putString("hid", m.getString("hid", "")).putString("token", m.getString("token", ""))
                        .putString("name", m.getString("name", "")).putString("worker", m.getString("worker", "")).apply();
                }
            }
            buf.release();
            showStatus();
        }).addOnFailureListener(e -> showStatus());
    }

    private boolean paired() { return !prefs.getString("token", "").isEmpty() && !prefs.getString("hid", "").isEmpty(); }
    private void showStatus() {
        status.setText(paired() ? "Shopping" : "Ikke forbundet");
        if (!paired()) result.setText("Åbn Shopping på telefonen →\nIndstillinger → Ur → Forbind");
    }

    private void listen() {
        if (busy) return;
        if (!paired()) { loadPairing(); showStatus(); return; }
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "da-DK");
        i.putExtra(RecognizerIntent.EXTRA_PROMPT, "Hvad mangler I?");
        try { startActivityForResult(i, REQ_SPEECH); }
        catch (ActivityNotFoundException e) { remoteInput(); }
    }

    /** Reserve: urets eget input (tale/tastatur), hvis der ikke er en talegenkender. */
    private void remoteInput() {
        RemoteInput ri = new RemoteInput.Builder("text").setLabel("Hvad mangler I?").build();
        Intent i = RemoteInputIntentHelper.createActionRemoteInputIntent();
        ArrayList<RemoteInput> list = new ArrayList<>(Collections.singletonList(ri));
        RemoteInputIntentHelper.putRemoteInputsExtra(i, list);
        startActivityForResult(i, REQ_REMOTE);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (res != RESULT_OK || data == null) return;
        String text = null;
        if (req == REQ_SPEECH) {
            ArrayList<String> r = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (r != null && !r.isEmpty()) text = r.get(0);
        } else if (req == REQ_REMOTE) {
            Bundle b = RemoteInput.getResultsFromIntent(data);
            if (b != null && b.getCharSequence("text") != null) text = b.getCharSequence("text").toString();
        }
        if (text != null && !text.trim().isEmpty()) send(text.trim());
    }

    private void send(String text) {
        busy = true;
        result.setText("„" + text + "“\nSender…");
        new Thread(() -> {
            String msg;
            try {
                String worker = prefs.getString("worker", "");
                if (worker.isEmpty()) worker = DEFAULT_WORKER;
                HttpURLConnection con = (HttpURLConnection) new URL(worker + "/watch/add").openConnection();
                con.setRequestMethod("POST"); con.setDoOutput(true);
                con.setConnectTimeout(15000); con.setReadTimeout(20000);
                con.setRequestProperty("Content-Type", "application/json");
                JSONObject body = new JSONObject();
                body.put("hid", prefs.getString("hid", "")); body.put("token", prefs.getString("token", ""));
                body.put("name", prefs.getString("name", "")); body.put("text", text);
                try (OutputStream os = con.getOutputStream()) { os.write(body.toString().getBytes("UTF-8")); }
                int code = con.getResponseCode();
                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(new InputStreamReader(code < 400 ? con.getInputStream() : con.getErrorStream(), "UTF-8"))) {
                    String l; while ((l = br.readLine()) != null) sb.append(l);
                }
                JSONObject r = new JSONObject(sb.toString());
                if (code >= 400) msg = code == 403 ? "Uret skal forbindes igen fra telefonen" : "Fejl: " + r.optString("error", "" + code);
                else {
                    JSONArray added = r.optJSONArray("added");
                    if (added == null || added.length() == 0) msg = "Fandt ingen varer i\n„" + text + "“";
                    else {
                        StringBuilder s = new StringBuilder("✓ ");
                        for (int i = 0; i < added.length() && i < 5; i++) {
                            JSONObject a = added.getJSONObject(i);
                            if (i > 0) s.append("\n");
                            s.append(a.optString("name")).append(" → ").append(a.optString("storeName"));
                        }
                        if (added.length() > 5) s.append("\n+").append(added.length() - 5).append(" mere");
                        msg = s.toString();
                    }
                }
            } catch (Exception e) {
                msg = "Ingen forbindelse.\nPrøv igen.";
            }
            final String m = msg;
            ui.post(() -> {
                busy = false;
                result.setText(m);
                if (m.startsWith("✓")) buzz();
            });
        }).start();
    }

    private void buzz() {
        try {
            Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (v != null) v.vibrate(VibrationEffect.createOneShot(60, VibrationEffect.DEFAULT_AMPLITUDE));
        } catch (Exception ignored) {}
    }
}
