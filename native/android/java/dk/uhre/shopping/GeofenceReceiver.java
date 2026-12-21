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
        if (ev == null) return;
        if (ev.hasError()) {
            int code = ev.getErrorCode();
            Prefs.log(c, "Fejl fra Android: " + code + (code == 1000 ? " (slå Google-placeringsnøjagtighed til)" : ""));
            if (code == 1000) Prefs.p(c).edit().putString("geoError", "Google-placeringsnøjagtighed er slået fra").putInt("registered", 0).apply();
            return;
        }
        if (ev.getTriggeringGeofences() == null) return;
        int tr = ev.getGeofenceTransition();
        Location loc = ev.getTriggeringLocation();
        for (Geofence g : ev.getTriggeringGeofences()) {
            String id = g.getRequestId();
            if (GeofenceManager.AREA_ID.equals(id)) {
                if (tr == Geofence.GEOFENCE_TRANSITION_EXIT) { Prefs.log(c, "Uden for området – henter nye butikker"); RefreshWorker.enqueue(c); }
                continue;
            }
            JSONObject s = Prefs.store(c, id);
            if (s == null) continue;
            String chain = s.optString("chain");
            String what = tr == Geofence.GEOFENCE_TRANSITION_ENTER ? "Ind i" : tr == Geofence.GEOFENCE_TRANSITION_DWELL ? "Opholder sig i" : "Ud af";
            Prefs.log(c, what + " " + Prefs.chainName(chain) + " (" + s.optString("name") + ")"
                + (loc != null ? String.format(java.util.Locale.ROOT, " · GPS ±%.0f m", loc.getAccuracy()) : ""));
            // "Med det samme": besked ved indgang. Ellers først når man har været der i ventetiden (DWELL).
            boolean instant = Prefs.dwellMs(c) <= 1000;
            if ((instant && tr == Geofence.GEOFENCE_TRANSITION_ENTER) || (!instant && tr == Geofence.GEOFENCE_TRANSITION_DWELL)) {
                if (StoreCheck.evaluate(c, s, loc) == StoreCheck.Verdict.AGAIN) StoreCheck.recheck(c, id);
            } else if (tr == Geofence.GEOFENCE_TRANSITION_EXIT) { StoreCheck.cancel(c, id); onExit(c, s, chain); }
        }
    }

    private void onExit(Context c, JSONObject s, String chain) {
        String lastId = Prefs.p(c).getString("lastStoreId", "");
        long lastAt = Prefs.p(c).getLong("lastAt", 0);
        if (!s.optString("id").equals(lastId) || Prefs.p(c).getBoolean("asked", false)) return;
        long since = System.currentTimeMillis() - lastAt;
        if (since > 3 * 3600 * 1000L) return;
        if (since < 3 * 60 * 1000L) { Prefs.log(c, "  ↳ ingen \"Fik du det hele?\": var der under 3 min"); return; }
        Fresh.fetch(c); // varer krydset af på uret eller hos den anden skal tælle med
        if (Prefs.counts(c).optInt(chain, 0) == 0) return; // alt er taget
        Prefs.p(c).edit().putBoolean("asked", true).apply();
        Notifier.leave(c, chain);
    }
}
