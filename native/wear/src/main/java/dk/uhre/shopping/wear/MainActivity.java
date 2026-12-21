package dk.uhre.shopping.wear;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.app.RemoteInput;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.RecognizerIntent;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;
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

/**
 * Ur-app: indkøbslisten for én butik ad gangen, tryk for at krydse af, "Alt købt" og mikrofon.
 * Med "Lyt ved start" begynder den at lytte, så snart den åbnes (fx fra hurtigknappen).
 */
public class MainActivity extends Activity {
    static final String DEFAULT_WORKER = "https://markedsdag-ai.muhre93.workers.dev";
    static final int REQ_SPEECH = 1, REQ_REMOTE = 2;
    static final int CORAL = 0xFFFF6B4A, VIOLET = 0xFF7C5CFA, MUTED = 0xFF8C849E, TEXT = 0xFFF4F0FA;

    private SharedPreferences prefs;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private LinearLayout list;
    private TextView title, subtitle, status, buyAll, autoBtn, mic;
    // Lytning inde i appen (uden Androids tale-vindue der lukker og åbner)
    private Voice voice;
    private boolean inAppListening;
    private long lastHeard;
    static final int REQ_MIC = 12;
    private ScrollView scroll;
    private JSONArray items = new JSONArray(), stores = new JSONArray();
    private String store;
    private boolean busy, armedBuyAll, wantVoice;
    // Diktat i flere bidder: uret åbner mikrofonen igen efter hver sætning, indtil du er stille
    private final ArrayList<String> spoken = new ArrayList<>();
    private boolean dictating, permsPending, loaded;
    private int emptyRounds;
    // "færdig" (eller "slut" / "det var det") afslutter; ordet tilføjes ikke som vare
    private static final java.util.regex.Pattern DONE = java.util.regex.Pattern.compile(
        "(^|[\\s,.]+)(færdig|faerdig|slut|det var det)[\\s.!]*$", java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE);

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("watch", MODE_PRIVATE);
        buildUi();
        handleIntent(getIntent(), b == null);
        // Spørg om begge tilladelser på én gang (Android afviser to spørgsmål samtidig)
        ArrayList<String> ask = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) ask.add(Manifest.permission.POST_NOTIFICATIONS);
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) ask.add(Manifest.permission.RECORD_AUDIO);
        if (b == null && !ask.isEmpty()) { permsPending = true; requestPermissions(ask.toArray(new String[0]), 9); }
        loadPairing();
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        handleIntent(i, true);
        // Dobbeltklik/hurtigknap mens appen kører: start mikrofonen (men stop den ikke, hvis den allerede lytter)
        if (wantVoice && paired()) { wantVoice = false; if (!inAppListening && !dictating) listen(); }
        else refresh();
    }

    @Override
    protected void onResume() { super.onResume(); refresh(); }

    private void handleIntent(Intent i, boolean fresh) {
        if (i == null) return;
        String s = i.getStringExtra("store");
        if (s != null) { store = s; i.removeExtra("store"); getSystemService(NotificationManager.class).cancel(ArriveService.ID); }
        // "Lyt ved start": hurtigknappen åbner appen og den begynder at lytte med det samme (ikke fra notifikationer)
        else if (fresh && prefs.getBoolean("autoListen", true)) wantVoice = true;
    }

    // ---------- UI ----------
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private TextView text(int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private void buildUi() {
        scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.BLACK);
        scroll.setFocusable(true);
        scroll.setFocusableInTouchMode(true);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(dp(18), dp(26), dp(18), dp(40));

        title = text(20, CORAL, true);
        title.setOnClickListener(v -> toOverview());
        col.addView(title);
        subtitle = text(12, MUTED, false);
        subtitle.setOnClickListener(v -> toOverview());
        col.addView(subtitle);

        list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(8);
        col.addView(list, lp);

        buyAll = text(14, Color.WHITE, true);
        buyAll.setBackgroundResource(R.drawable.pill_coral);
        buyAll.setPadding(dp(12), dp(10), dp(12), dp(10));
        buyAll.setOnClickListener(v -> buyAll());
        LinearLayout.LayoutParams bl = new LinearLayout.LayoutParams(-1, -2);
        bl.topMargin = dp(10);
        col.addView(buyAll, bl);

        mic = text(26, Color.WHITE, false);
        mic.setText("🎤");
        mic.setBackgroundResource(R.drawable.pill_violet);
        mic.setContentDescription("Indtal varer");
        mic.setOnClickListener(v -> listen());
        LinearLayout.LayoutParams ml = new LinearLayout.LayoutParams(dp(64), dp(64));
        ml.topMargin = dp(12);
        col.addView(mic, ml);

        status = text(12, MUTED, false);
        LinearLayout.LayoutParams sl = new LinearLayout.LayoutParams(-1, -2);
        sl.topMargin = dp(8);
        col.addView(status, sl);

        autoBtn = text(11, MUTED, false);
        autoBtn.setPadding(dp(8), dp(10), dp(8), dp(4));
        autoBtn.setOnClickListener(v -> {
            boolean on = !prefs.getBoolean("autoListen", true);
            prefs.edit().putBoolean("autoListen", on).apply();
            showAuto();
        });
        col.addView(autoBtn, new LinearLayout.LayoutParams(-1, -2));
        showAuto();

        scroll.addView(col);
        setContentView(scroll);
        scroll.requestFocus(); // drejekrans/rotary scroller listen
        title.setText("Indkøb");
        subtitle.setText("Henter listen…");
        buyAll.setVisibility(View.GONE);
    }

    private void showAuto() {
        autoBtn.setText("Lyt ved start: " + (prefs.getBoolean("autoListen", true) ? "til" : "fra"));
    }

    private void render() {
        renderInner();
        if (inAppListening) showListening(true);
    }
    /** Mens der lyttes, skjules listen, så teksten er lige foran én (ikke nederst under en lang liste). */
    private void showListening(boolean on) {
        list.setVisibility(on ? View.GONE : View.VISIBLE);
        if (on) buyAll.setVisibility(View.GONE);
        autoBtn.setVisibility(on ? View.GONE : View.VISIBLE);
        scroll.scrollTo(0, 0);
    }

    private void renderInner() {
        list.removeAllViews();
        armedBuyAll = false;
        if (stores.length() == 0) {
            title.setText("Listen er tom");
            subtitle.setText("Tryk på mikrofonen for at tilføje");
            buyAll.setVisibility(View.GONE);
            return;
        }
        if (store != null && indexOfStore(store) < 0) store = null;
        if (store == null && stores.length() == 1) store = stores.optJSONObject(0).optString("key");
        if (store == null) renderOverview(); else renderStore();
    }

    /** Overblik: alle butikker med antal varer. Tryk for at åbne. */
    private void renderOverview() {
        int total = 0;
        for (int i = 0; i < stores.length(); i++) total += stores.optJSONObject(i).optInt("count");
        title.setText("Indkøb");
        subtitle.setText(total + (total == 1 ? " vare" : " varer") + " i alt");
        buyAll.setVisibility(View.GONE);
        for (int i = 0; i < stores.length(); i++) {
            JSONObject st = stores.optJSONObject(i);
            LinearLayout r = new LinearLayout(this);
            r.setOrientation(LinearLayout.HORIZONTAL);
            r.setGravity(Gravity.CENTER_VERTICAL);
            r.setBackgroundResource(R.drawable.row_bg);
            r.setPadding(dp(14), dp(12), dp(14), dp(12));
            TextView name = text(16, TEXT, true);
            name.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            name.setText(st.optString("name"));
            r.addView(name, new LinearLayout.LayoutParams(0, -2, 1f));
            TextView n = text(15, "any".equals(st.optString("key")) ? VIOLET : CORAL, true);
            n.setText(String.valueOf(st.optInt("count")));
            r.addView(n);
            String key = st.optString("key");
            r.setOnClickListener(v -> { store = key; render(); scroll.scrollTo(0, 0); });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
            lp.topMargin = dp(6);
            list.addView(r, lp);
        }
    }

    private void renderStore() {
        prefs.edit().putString("lastStore", store).apply();
        JSONObject st = stores.optJSONObject(indexOfStore(store));
        title.setText(st.optString("name"));
        int left = st.optInt("count");
        subtitle.setText(left + " tilbage" + (stores.length() > 1 ? " · ‹ alle butikker" : ""));
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (!store.equals(it.optString("store"))) continue;
            list.addView(row(it));
        }
        // Varer fra "Hvilken som helst butik" vises også under en rigtig butik
        if (!"any".equals(store)) {
            boolean header = false;
            for (int i = 0; i < items.length(); i++) {
                JSONObject it = items.optJSONObject(i);
                if (!"any".equals(it.optString("store"))) continue;
                if (!header) { TextView h = text(11, VIOLET, true); h.setText("+ hvor som helst"); h.setPadding(0, dp(8), 0, dp(2)); list.addView(h); header = true; }
                list.addView(row(it));
            }
        }
        buyAll.setText("Alt købt i " + st.optString("name"));
        buyAll.setVisibility(View.VISIBLE);
    }

    private void toOverview() {
        if (store == null || stores.length() < 2) return;
        store = null; render(); scroll.scrollTo(0, 0);
    }

    @Override
    public void onBackPressed() {
        if (store != null && stores.length() > 1) { toOverview(); return; }
        super.onBackPressed();
    }

    private View row(JSONObject it) {
        boolean done = it.optBoolean("checked");
        LinearLayout r = new LinearLayout(this);
        r.setOrientation(LinearLayout.HORIZONTAL);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setBackgroundResource(R.drawable.row_bg);
        r.setPadding(dp(12), dp(8), dp(4), dp(8));
        TextView box = text(18, done ? CORAL : MUTED, true);
        box.setText(done ? "✓" : "○");
        box.setMinWidth(dp(26));
        r.addView(box);
        TextView name = text(15, done ? MUTED : TEXT, true);
        name.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        String q = qty(it);
        name.setText((q.isEmpty() ? "" : q + " ") + it.optString("name"));
        if (done) name.setPaintFlags(name.getPaintFlags() | Paint.STRIKE_THRU_TEXT_FLAG);
        LinearLayout.LayoutParams nl = new LinearLayout.LayoutParams(0, -2, 1f);
        nl.leftMargin = dp(8);
        r.addView(name, nl);
        // Lille kryds: første tryk "Slet?", andet tryk sletter
        TextView del = text(14, MUTED, true);
        del.setText("✕");
        del.setGravity(Gravity.CENTER);
        del.setContentDescription("Slet " + it.optString("name"));
        del.setOnClickListener(v -> {
            if (!"Slet?".contentEquals(del.getText())) { del.setText("Slet?"); del.setTextColor(CORAL); ui.postDelayed(() -> { del.setText("✕"); del.setTextColor(MUTED); }, 3000); return; }
            delete(it);
        });
        r.addView(del, new LinearLayout.LayoutParams(dp(52), dp(40)));
        r.setOnClickListener(v -> toggle(it));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(6);
        r.setLayoutParams(lp);
        return r;
    }

    private void delete(JSONObject it) {
        JSONArray keep = new JSONArray();
        for (int i = 0; i < items.length(); i++) if (items.optJSONObject(i) != it) keep.put(items.optJSONObject(i));
        JSONArray before = items;
        items = keep;
        buzz(20); recount(); render();
        JSONObject b = new JSONObject();
        try { b.put("id", it.optString("id")); } catch (Exception ignored) {}
        call("/watch/delete", b, (code, r) -> {
            if (code == 200) status.setText("Slettet: " + it.optString("name"));
            else { items = before; recount(); render(); status.setText("Kunne ikke slette – prøv igen"); }
        });
    }

    private String qty(JSONObject it) {
        if (it.isNull("qty")) return it.isNull("unit") ? "" : it.optString("unit");
        double q = it.optDouble("qty");
        String n = q == Math.floor(q) ? String.valueOf((long) q) : String.valueOf(q).replace('.', ',');
        return n + (it.isNull("unit") ? (q > 1 ? "×" : "") : " " + it.optString("unit"));
    }

    private int indexOfStore(String key) {
        for (int i = 0; i < stores.length(); i++) if (stores.optJSONObject(i).optString("key").equals(key)) return i;
        return -1;
    }
    // ---------- Parring med telefonen ----------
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
            afterPairing();
        }).addOnFailureListener(e -> afterPairing());
    }
    private void afterPairing() {
        if (!paired()) {
            title.setText("Ikke forbundet");
            subtitle.setText("Telefon: Indkøb → Indstillinger → Ur → Forbind ur");
            return;
        }
        if (wantVoice && !permsPending) { wantVoice = false; listen(); }
        if (!inAppListening) flush();
        refresh();
    }
    private boolean paired() { return !prefs.getString("token", "").isEmpty() && !prefs.getString("hid", "").isEmpty(); }

    // ---------- Netværk ----------
    interface Done { void run(int code, JSONObject r); }
    private void call(String path, JSONObject extra, Done done) {
        new Thread(() -> {
            int code = 0; JSONObject r = new JSONObject();
            try {
                String worker = prefs.getString("worker", "");
                if (worker.isEmpty()) worker = DEFAULT_WORKER;
                HttpURLConnection con = (HttpURLConnection) new URL(worker + path).openConnection();
                con.setRequestMethod("POST"); con.setDoOutput(true);
                con.setConnectTimeout(15000); con.setReadTimeout(20000);
                con.setRequestProperty("Content-Type", "application/json");
                JSONObject body = extra != null ? extra : new JSONObject();
                body.put("hid", prefs.getString("hid", "")); body.put("token", prefs.getString("token", ""));
                body.put("name", prefs.getString("name", ""));
                try (OutputStream os = con.getOutputStream()) { os.write(body.toString().getBytes("UTF-8")); }
                code = con.getResponseCode();
                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(new InputStreamReader(code < 400 ? con.getInputStream() : con.getErrorStream(), "UTF-8"))) {
                    String l; while ((l = br.readLine()) != null) sb.append(l);
                }
                r = new JSONObject(sb.toString());
            } catch (Exception e) { code = 0; }
            final int c = code; final JSONObject res = r;
            ui.post(() -> done.run(c, res));
        }).start();
    }

    private void refresh() {
        if (!paired()) return;
        call("/watch/list", null, (code, r) -> {
            if (code == 200) {
                loaded = true;
                items = r.optJSONArray("items") != null ? r.optJSONArray("items") : new JSONArray();
                stores = r.optJSONArray("stores") != null ? r.optJSONArray("stores") : new JSONArray();
                // Ryd kun gamle fejl – kvitteringen "✓ Mælk → Netto" og det, man er ved at sige, skal blive stående
                if (status.getText().toString().startsWith("Ingen forbindelse")) status.setText("");
                render();
            } else if (code == 503) {
                title.setText("Indkøb");
                subtitle.setText("Tal for at tilføje varer");
                status.setText("Listen på uret er ikke slået til endnu");
            } else if (code == 403) {
                title.setText("Ikke forbundet");
                subtitle.setText("Forbind uret igen fra telefonen");
            } else status.setText("Ingen forbindelse");
        });
    }

    private void toggle(JSONObject it) {
        boolean now = !it.optBoolean("checked");
        try { it.put("checked", now); } catch (Exception ignored) {}
        buzz(20);
        recount();
        render();
        JSONObject b = new JSONObject();
        try { b.put("id", it.optString("id")); b.put("checked", now); } catch (Exception ignored) {}
        call("/watch/toggle", b, (code, r) -> {
            if (code != 200) {
                try { it.put("checked", !now); } catch (Exception ignored) {}
                recount(); render();
                status.setText("Kunne ikke gemme – prøv igen");
            }
        });
    }
    private void recount() {
        for (int s = 0; s < stores.length(); s++) {
            JSONObject st = stores.optJSONObject(s);
            int n = 0;
            for (int i = 0; i < items.length(); i++) {
                JSONObject it = items.optJSONObject(i);
                if (st.optString("key").equals(it.optString("store")) && !it.optBoolean("checked")) n++;
            }
            try { st.put("count", n); } catch (Exception ignored) {}
        }
    }

    private void buyAll() {
        if (!armedBuyAll) { armedBuyAll = true; buyAll.setText("Tryk igen for at bekræfte"); return; }
        armedBuyAll = false;
        buyAll.setText("Gemmer…");
        JSONObject b = new JSONObject();
        try { b.put("store", store); } catch (Exception ignored) {}
        call("/watch/buyall", b, (code, r) -> {
            if (code == 200) { buzz(60); status.setText("✓ Alt købt"); store = null; refresh(); }
            else { status.setText("Kunne ikke gemme – prøv igen"); render(); }
        });
    }

    // ---------- Tale ----------
    private void listen() {
        if (busy) return;
        if (!paired()) { loadPairing(); return; }
        if (inAppListening) { stopInApp(); return; } // tryk igen = færdig
        if (Voice.available(this)) {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{ Manifest.permission.RECORD_AUDIO }, REQ_MIC);
                return;
            }
            startInApp();
            return;
        }
        if (dictating && !spoken.isEmpty()) { finishDictation(); return; } // tryk igen = færdig
        spoken.clear();
        dictating = true;
        emptyRounds = 0;
        listenOnce();
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        super.onRequestPermissionsResult(req, perms, res);
        if (req == 9) {
            permsPending = false;
            if (wantVoice && paired()) { wantVoice = false; listen(); }
            return;
        }
        if (req == REQ_MIC) {
            if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) startInApp();
            else { spoken.clear(); dictating = true; emptyRounds = 0; listenOnce(); } // reserve: Androids tale-vindue
        }
    }

    private void startInApp() {
        if (voice == null) voice = new Voice(this, (type, text) -> ui.post(() -> onVoice(type, text)));
        inAppListening = true;
        lastHeard = System.currentTimeMillis();
        mic.setText("✓");
        mic.setBackgroundResource(R.drawable.pill_coral);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); // skærmen må ikke slukke midt i
        status.setText("Gør klar…");
        showListening(true);
        buzz(15);
        voice.start();
        ui.postDelayed(watchdog, 5000);
    }

    // Stopper af sig selv, hvis der ikke er sagt noget i 40 sekunder
    private final Runnable watchdog = new Runnable() {
        @Override public void run() {
            if (!inAppListening) return;
            if (System.currentTimeMillis() - lastHeard > 40000) stopInApp();
            else ui.postDelayed(this, 5000);
        }
    };

    private void onVoice(String type, String text) {
        if (!inAppListening) return;
        switch (type) {
            case "ready":
                status.setText(text.isEmpty() ? "Lytter… sig \"færdig\" til sidst" : "„" + text + "“");
                break;
            case "partial":
                lastHeard = System.currentTimeMillis();
                status.setText("„" + text + "“");
                if (DONE.matcher(text.trim()).find()) stopInApp();
                break;
            case "end":
                inAppListening = false;
                resetMic();
                String all = DONE.matcher(text.trim()).replaceAll("").trim();
                if (all.isEmpty()) status.setText(""); else send(all);
                break;
            case "error":
                if ("perm".equals(text)) { inAppListening = false; resetMic(); status.setText("Giv uret lov til mikrofonen"); }
                else if ("lang".equals(text)) { // reserve: Androids eget tale-vindue
                    inAppListening = false; resetMic(); spoken.clear(); dictating = true; emptyRounds = 0; listenOnce();
                }
                else if ("network".equals(text)) status.setText("Talegenkendelsen mangler net…");
                break;
        }
    }

    private void stopInApp() {
        if (voice != null) voice.stop(); // sender "end" med al teksten
        else { inAppListening = false; resetMic(); }
    }

    private void resetMic() {
        getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        mic.setText("🎤");
        mic.setBackgroundResource(R.drawable.pill_violet);
        showListening(false);
        if (loaded) render();
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (inAppListening) stopInApp();
    }

    private void listenOnce() {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "da-DK");
        i.putExtra(RecognizerIntent.EXTRA_PROMPT, spoken.isEmpty() ? "Hvad mangler I? Sig \"færdig\" til sidst" : "Mere? Sig \"færdig\" for at slutte");
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500);
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2000);
        try { startActivityForResult(i, REQ_SPEECH); }
        catch (ActivityNotFoundException e) { remoteInput(); }
    }
    private void remoteInput() {
        RemoteInput ri = new RemoteInput.Builder("text").setLabel("Hvad mangler I?").build();
        Intent i = RemoteInputIntentHelper.createActionRemoteInputIntent();
        RemoteInputIntentHelper.putRemoteInputsExtra(i, new ArrayList<>(Collections.singletonList(ri)));
        startActivityForResult(i, REQ_REMOTE);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (res != RESULT_OK || data == null) {
            // Ingen tale: lyt videre (højst 4 tomme runder i træk), indtil man siger "færdig"
            if (dictating) {
                if (++emptyRounds >= 4) finishDictation();
                else { status.setText(spoken.isEmpty() ? "Lytter… sig \"færdig\" når du er klar" : "„" + String.join(", ", spoken) + "“\nSig mere – eller \"færdig\""); ui.postDelayed(this::listenOnce, 250); }
            }
            return;
        }
        String text = null;
        if (req == REQ_SPEECH) {
            ArrayList<String> r = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (r != null && !r.isEmpty()) text = r.get(0);
        } else if (req == REQ_REMOTE) {
            Bundle b = RemoteInput.getResultsFromIntent(data);
            if (b != null && b.getCharSequence("text") != null) text = b.getCharSequence("text").toString();
        }
        if (text == null || text.trim().isEmpty()) {
            if (dictating) { if (++emptyRounds >= 4) finishDictation(); else ui.postDelayed(this::listenOnce, 250); }
            return;
        }
        if (req == REQ_REMOTE) { dictating = false; send(DONE.matcher(text.trim()).replaceAll("").trim()); return; } // tastatur: send med det samme
        emptyRounds = 0;
        java.util.regex.Matcher m = DONE.matcher(text.trim());
        if (m.find()) {
            String rest = text.trim().substring(0, m.start()).trim();
            if (!rest.isEmpty()) spoken.add(rest);
            finishDictation();
            return;
        }
        spoken.add(text.trim());
        status.setText("„" + String.join(", ", spoken) + "“\nSig mere – eller \"færdig\"");
        // Åbn mikrofonen igen, så man kan sige flere ting
        ui.postDelayed(this::listenOnce, 250);
    }

    private void finishDictation() {
        dictating = false;
        if (spoken.isEmpty()) { status.setText(""); return; }
        String all = String.join(", ", spoken);
        spoken.clear();
        send(all);
    }

    // Kø: det sagte gemmes på uret, til det er sendt – også hvis der ikke er net lige nu
    private JSONArray queue() { try { return new JSONArray(prefs.getString("queue", "[]")); } catch (Exception e) { return new JSONArray(); } }

    private void send(String text) {
        JSONArray q = queue();
        try { q.put(new JSONObject().put("text", text).put("rid", java.util.UUID.randomUUID().toString())); } catch (Exception ignored) {}
        prefs.edit().putString("queue", q.toString()).apply();
        flush();
    }

    private void flush() {
        JSONObject first = queue().optJSONObject(0);
        if (busy || first == null) return;
        busy = true;
        String text = first.optString("text");
        status.setText("„" + text + "“ – sender…");
        JSONObject b = new JSONObject();
        try { b.put("text", text); b.put("rid", first.optString("rid")); } catch (Exception ignored) {}
        call("/watch/add", b, (code, r) -> {
            busy = false;
            if (code != 200) {
                status.setText(code == 403 ? "Forbind uret igen fra telefonen" : "Ikke sendt endnu: „" + text + "“. Prøver igen, når du åbner appen");
                return;
            }
            JSONArray q = queue();
            q.remove(0);
            prefs.edit().putString("queue", q.toString()).apply();
            JSONArray added = r.optJSONArray("added");
            if (r.has("message")) status.setText(r.optString("message"));
            else if (added == null || added.length() == 0) status.setText("Fandt ingen varer i „" + text + "“");
            else {
                StringBuilder s = new StringBuilder("✓ ");
                for (int i = 0; i < added.length() && i < 4; i++) {
                    JSONObject a = added.optJSONObject(i);
                    if (i > 0) s.append(", ");
                    s.append(a.optString("name")).append(" → ").append(a.optString("storeName"));
                }
                if (added.length() > 4) s.append(" +").append(added.length() - 4);
                status.setText(s.toString());
                store = added.optJSONObject(0).optString("store");
            }
            buzz(60);
            if (q.length() > 0) flush(); else refresh();
        });
    }

    private void buzz(int ms) {
        try {
            Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (v != null) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
        } catch (Exception ignored) {}
    }
}
