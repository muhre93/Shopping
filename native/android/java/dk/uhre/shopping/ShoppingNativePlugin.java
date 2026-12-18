package dk.uhre.shopping;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.content.res.Configuration;
import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.wearable.PutDataMapRequest;
import com.google.android.gms.wearable.PutDataRequest;
import com.google.android.gms.wearable.Wearable;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "ShoppingNative",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "background", strings = { Manifest.permission.ACCESS_BACKGROUND_LOCATION }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class ShoppingNativePlugin extends Plugin {
    private JSObject pendingLaunch;
    private Voice voice;

    // ---------- Tale ----------
    @PluginMethod
    public void voiceStart(PluginCall call) {
        if (!granted(Manifest.permission.RECORD_AUDIO)) { requestPermissionForAlias("microphone", call, "micCallback"); return; }
        if (!Voice.available(getContext())) { call.reject("Talegenkendelse findes ikke på telefonen"); return; }
        if (voice == null) voice = new Voice(getContext(), (type, text) -> {
            JSObject d = new JSObject(); d.put("type", type); d.put("text", text);
            notifyListeners("voice", d);
        });
        voice.start();
        call.resolve();
    }
    @PermissionCallback
    private void micCallback(PluginCall call) {
        if (granted(Manifest.permission.RECORD_AUDIO)) voiceStart(call);
        else call.reject("perm");
    }
    @PluginMethod
    public void voiceStop(PluginCall call) { if (voice != null) voice.stop(); call.resolve(); }

    @Override
    public void load() {
        RefreshWorker.schedulePeriodic(getContext());
        Intent i = getActivity().getIntent();
        if (i != null && i.hasExtra("store")) pendingLaunch = launchData(i);
        getActivity().runOnUiThread(() -> {
            // Appen tegnes under statuslinjen (Android 15). Mørke ikoner i lys tilstand, lyse i mørk.
            boolean dark = (getContext().getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
            WindowCompat.setDecorFitsSystemWindows(getActivity().getWindow(), false);
            WindowCompat.getInsetsController(getActivity().getWindow(), getActivity().getWindow().getDecorView()).setAppearanceLightStatusBars(!dark);
            WindowCompat.getInsetsController(getActivity().getWindow(), getActivity().getWindow().getDecorView()).setAppearanceLightNavigationBars(!dark);
        });
    }

    /** Højden på statuslinjen og navigationslinjen i CSS-pixels, så web-appen kan holde sig fri af dem. */
    @PluginMethod
    public void getInsets(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject r = new JSObject();
            float d = getContext().getResources().getDisplayMetrics().density;
            WindowInsetsCompat w = ViewCompat.getRootWindowInsets(getActivity().getWindow().getDecorView());
            int top = 0, bottom = 0;
            if (w != null) {
                androidx.core.graphics.Insets in = w.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                top = in.top; bottom = in.bottom;
            }
            r.put("top", Math.round(top / d)); r.put("bottom", Math.round(bottom / d));
            call.resolve(r);
        });
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent != null && intent.hasExtra("store")) {
            JSObject d = launchData(intent);
            intent.removeExtra("store");
            notifyListeners("launch", d, true);
        }
    }

    private JSObject launchData(Intent i) {
        JSObject d = new JSObject();
        d.put("store", i.getStringExtra("store"));
        d.put("action", i.getStringExtra("action"));
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        nm.cancel(Notifier.ID_ARRIVE); nm.cancel(Notifier.ID_LEAVE);
        return d;
    }

    @PluginMethod
    public void getLaunch(PluginCall call) {
        JSObject r = pendingLaunch != null ? pendingLaunch : new JSObject();
        pendingLaunch = null;
        call.resolve(r);
    }

    private boolean granted(String perm) {
        return ContextCompat.checkSelfPermission(getContext(), perm) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        r.put("location", granted(Manifest.permission.ACCESS_FINE_LOCATION));
        r.put("background", Build.VERSION.SDK_INT < 29 || granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION));
        r.put("notifications", Build.VERSION.SDK_INT < 33 ? ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).areNotificationsEnabled() : granted(Manifest.permission.POST_NOTIFICATIONS));
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        r.put("battery", pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        r.put("geofences", Prefs.p(c).getInt("registered", 0));
        r.put("stores", Prefs.stores(c).length());
        r.put("geoError", Prefs.p(c).getString("geoError", ""));
        r.put("manufacturer", Build.MANUFACTURER);
        call.resolve(r);
    }

    @PluginMethod
    public void requestLocation(PluginCall call) {
        if (granted(Manifest.permission.ACCESS_FINE_LOCATION)) { status(call); return; }
        requestPermissionForAlias("location", call, "permCallback");
    }

    @PluginMethod
    public void requestBackground(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29 || granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) { status(call); return; }
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) { requestPermissionForAlias("location", call, "permCallback"); return; }
        requestPermissionForAlias("background", call, "permCallback");
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33) { openAppSettings(); status(call); return; }
        requestPermissionForAlias("notifications", call, "permCallback");
    }

    @PermissionCallback
    private void permCallback(PluginCall call) {
        GeofenceManager.register(getContext());
        status(call);
    }

    @PluginMethod
    public void openBattery(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(i);
        } catch (Exception e) { openAppSettings(); }
        call.resolve();
    }

    @PluginMethod
    public void openSettings(PluginCall call) { openAppSettings(); call.resolve(); }

    private void openAppSettings() {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
    }

    /** stores: [{id, chain, name, lat, lon}], radius (m), dwellMs, centerLat, centerLon */
    @PluginMethod
    public void setup(PluginCall call) {
        try {
            JSArray stores = call.getArray("stores", new JSArray());
            JSONArray clean = new JSONArray();
            for (int i = 0; i < stores.length() && i < 90; i++) {
                JSONObject s = stores.getJSONObject(i);
                JSONObject o = new JSONObject();
                o.put("id", s.getString("id")); o.put("chain", s.getString("chain")); o.put("name", s.optString("name", ""));
                o.put("lat", s.getDouble("lat")); o.put("lon", s.getDouble("lon"));
                clean.put(o);
            }
            float radius = call.getFloat("radius", 25f);
            int dwellMs = call.getInt("dwellMs", 120000);
            String sig = clean.toString() + "|" + radius + "|" + dwellMs;
            if (sig.equals(Prefs.p(getContext()).getString("setupSig", "")) && Prefs.p(getContext()).getInt("registered", 0) > 0) {
                // Intet ændret: rør ikke zonerne (en ny opsætning nulstiller Androids "står i butikken"-ur)
                JSObject r = new JSObject(); r.put("count", Prefs.p(getContext()).getInt("registered", 0)); r.put("unchanged", true); call.resolve(r); return;
            }
            Prefs.p(getContext()).edit()
                .putString("setupSig", sig)
                .putLong("storesAt", System.currentTimeMillis())
                .putString("stores", clean.toString())
                .putFloat("radius", call.getFloat("radius", 25f))
                .putInt("dwellMs", call.getInt("dwellMs", 120000))
                .putFloat("centerLat", call.getFloat("centerLat", 0f))
                .putFloat("centerLon", call.getFloat("centerLon", 0f))
                .apply();
            int n = GeofenceManager.register(getContext());
            JSObject r = new JSObject(); r.put("count", n); call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** Antal åbne varer pr. butikskæde, så notifikationen kun kommer når der er noget at købe. */
    @PluginMethod
    public void updateCounts(PluginCall call) {
        JSObject counts = call.getObject("counts", new JSObject());
        JSObject lists = call.getObject("lists", new JSObject());
        Prefs.p(getContext()).edit().putString("counts", counts.toString()).putString("lists", lists.toString()).apply();
        call.resolve();
    }

    @PluginMethod
    public void snooze(PluginCall call) {
        String chain = call.getString("chain");
        if (chain != null) Prefs.snooze(getContext(), chain);
        call.resolve();
    }

    /** Sender husstand + nøgle til uret via Wear Data Layer (kræver samme app-signatur). */
    /** Fejlfinding: log + de nærmeste butikker telefonen kender. */
    @PluginMethod
    public void diagnostics(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        try {
            r.put("log", new JSArray(Prefs.p(c).getString("log", "[]")));
            r.put("stores", new JSArray(Prefs.stores(c).toString()));
        } catch (Exception e) { r.put("log", new JSArray()); r.put("stores", new JSArray()); }
        r.put("centerLat", Prefs.p(c).getFloat("centerLat", 0f));
        r.put("centerLon", Prefs.p(c).getFloat("centerLon", 0f));
        r.put("registered", Prefs.p(c).getInt("registered", 0));
        r.put("geoError", Prefs.p(c).getString("geoError", ""));
        r.put("counts", Prefs.counts(c).toString());
        r.put("radius", Prefs.radius(c));
        r.put("dwellMs", Prefs.dwellMs(c));
        r.put("hasAccount", !Prefs.p(c).getString("token", "").isEmpty());
        call.resolve(r);
    }

    /** Viser en rigtig butiksbesked på telefon og ur – med jeres egen liste, eller en eksempel-liste. */
    @PluginMethod
    public void testNotification(PluginCall call) {
        Context c = getContext();
        new Thread(() -> {
            Fresh.fetch(c);
            JSONObject counts = Prefs.counts(c);
            String chain = null; int best = 0;
            java.util.Iterator<String> it = counts.keys();
            while (it.hasNext()) { String k = it.next(); if (!"any".equals(k) && counts.optInt(k) > best) { best = counts.optInt(k); chain = k; } }
            if (chain == null) {
                chain = "netto";
                try { JSONObject l = Prefs.lists(c); l.put("netto", new JSONArray().put("Mælk").put("Rugbrød").put("Æg (eksempel)")); Prefs.p(c).edit().putString("lists", l.toString()).apply(); } catch (Exception ignored) {}
                best = 3;
            }
            Notifier.arrive(c, chain, "", best, counts.optInt("any", 0));
            JSObject r = new JSObject(); r.put("store", chain); call.resolve(r);
        }).start();
    }

    @PluginMethod
    public void pairWatch(PluginCall call) {
        // Gem husstand + nøgle på telefonen, så butiksbeskeden kan hente den friske liste
        Prefs.p(getContext()).edit().putString("hid", call.getString("hid", "")).putString("token", call.getString("token", ""))
            .putString("worker", call.getString("worker", "")).apply();
        PutDataMapRequest req = PutDataMapRequest.create("/shopping/pair");
        req.getDataMap().putString("hid", call.getString("hid", ""));
        req.getDataMap().putString("token", call.getString("token", ""));
        req.getDataMap().putString("name", call.getString("name", ""));
        req.getDataMap().putString("worker", call.getString("worker", ""));
        req.getDataMap().putLong("ts", System.currentTimeMillis());
        PutDataRequest put = req.asPutDataRequest().setUrgent();
        Wearable.getDataClient(getContext()).putDataItem(put)
            .addOnSuccessListener(i -> {
                Wearable.getNodeClient(getContext()).getConnectedNodes().addOnCompleteListener(t -> {
                    JSObject r = new JSObject();
                    r.put("watches", t.isSuccessful() && t.getResult() != null ? t.getResult().size() : 0);
                    call.resolve(r);
                });
            })
            .addOnFailureListener(e -> call.reject("Uret kunne ikke nås: " + e.getMessage()));
    }
}
