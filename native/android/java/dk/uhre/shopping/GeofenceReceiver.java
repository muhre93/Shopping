package dk.uhre.shopping;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingEvent;
import org.json.JSONObject;

public class GeofenceReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        final PendingResult pr = goAsync();
        new Thread(() -> { try { handle(c, intent); } catch (Exception ignored) {} finally { pr.finish(); } }).start();
    }

    private void handle(Context c, Intent intent) {
        GeofencingEvent ev = GeofencingEvent.fromIntent(intent);
        if (ev == null || ev.hasError() || ev.getTriggeringGeofences() == null) return;
        int tr = ev.getGeofenceTransition();
        Location loc = ev.getTriggeringLocation();
        for (Geofence g : ev.getTriggeringGeofences()) {
            String id = g.getRequestId();
            if (GeofenceManager.AREA_ID.equals(id)) {
                if (tr == Geofence.GEOFENCE_TRANSITION_EXIT) RefreshWorker.enqueue(c);
                continue;
            }
            JSONObject s = Prefs.store(c, id);
            if (s == null) continue;
            String chain = s.optString("chain");
            if (tr == Geofence.GEOFENCE_TRANSITION_DWELL) onDwell(c, s, chain, loc);
            else if (tr == Geofence.GEOFENCE_TRANSITION_EXIT) onExit(c, s, chain);
        }
    }

    private void onDwell(Context c, JSONObject s, String chain, Location loc) {
        if (loc != null) {
            float[] d = new float[1];
            Location.distanceBetween(loc.getLatitude(), loc.getLongitude(), s.optDouble("lat"), s.optDouble("lon"), d);
            float slack = Math.min(loc.getAccuracy(), 60f);
            if (d[0] > Prefs.radius(c) + slack) return; // ikke inden for den valgte cirkel
        }
        if (Prefs.snoozed(c, chain)) return;
        JSONObject counts = Prefs.counts(c);
        int n = counts.optInt(chain, 0), any = counts.optInt("any", 0);
        if (n + any == 0) return;
        long now = System.currentTimeMillis();
        String last = Prefs.p(c).getString("lastChain", "");
        long lastAt = Prefs.p(c).getLong("lastAt", 0);
        if (chain.equals(last) && now - lastAt < 45 * 60 * 1000L) return; // ikke flere gange på samme tur
        Prefs.p(c).edit().putString("lastChain", chain).putLong("lastAt", now).putString("lastStoreId", s.optString("id")).putBoolean("asked", false).apply();
        Notifier.arrive(c, chain, s.optString("name"), n, any);
    }

    private void onExit(Context c, JSONObject s, String chain) {
        String lastId = Prefs.p(c).getString("lastStoreId", "");
        long lastAt = Prefs.p(c).getLong("lastAt", 0);
        if (!s.optString("id").equals(lastId) || Prefs.p(c).getBoolean("asked", false)) return;
        if (System.currentTimeMillis() - lastAt > 3 * 3600 * 1000L) return;
        if (Prefs.counts(c).optInt(chain, 0) == 0) return; // listen er allerede tom
        Prefs.p(c).edit().putBoolean("asked", true).apply();
        Notifier.leave(c, chain);
    }
}
