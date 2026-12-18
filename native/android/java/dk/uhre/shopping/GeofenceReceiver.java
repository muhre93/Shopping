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
            // Kort ventetid (under 45 sek.): besked allerede når man går ind. Ellers når man har været der så længe.
            boolean quick = Prefs.dwellMs(c) < 45000;
            if ((quick && tr == Geofence.GEOFENCE_TRANSITION_ENTER) || (!quick && tr == Geofence.GEOFENCE_TRANSITION_DWELL)) onDwell(c, s, chain, loc);
            else if (tr == Geofence.GEOFENCE_TRANSITION_EXIT) onExit(c, s, chain);
        }
    }

    private void onDwell(Context c, JSONObject s, String chain, Location loc) {
        if (loc != null) {
            float[] d = new float[1];
            Location.distanceBetween(loc.getLatitude(), loc.getLongitude(), s.optDouble("lat"), s.optDouble("lon"), d);
            // GPS inde i en butik er ofte 30-80 m ved siden af – giv lidt luft efter hvor præcis placeringen er
            float slack = Math.min(loc.getAccuracy(), 100f);
            if (d[0] > Prefs.radius(c) + slack) { Prefs.log(c, String.format(java.util.Locale.ROOT, "  ↳ ingen besked: %.0f m fra butikken (grænse %.0f m)", d[0], Prefs.radius(c) + slack)); return; }
        }
        if (Prefs.snoozed(c, chain)) { Prefs.log(c, "  ↳ ingen besked: sat på pause i dag"); return; }
        long now0 = System.currentTimeMillis();
        if (chain.equals(Prefs.p(c).getString("lastChain", "")) && now0 - Prefs.p(c).getLong("lastAt", 0) < 45 * 60 * 1000L) { Prefs.log(c, "  ↳ ingen besked: allerede sendt for under 45 min siden"); return; }
        boolean fresh = Fresh.fetch(c); // frisk liste (falder tilbage til den gemte, hvis der ikke er net)
        JSONObject counts = Prefs.counts(c);
        int n = counts.optInt(chain, 0), any = counts.optInt("any", 0);
        if (n + any == 0) { Prefs.log(c, "  ↳ ingen besked: intet på listen til " + Prefs.chainName(chain) + (fresh ? "" : " (gemt liste – ingen net)")); return; }
        long now = System.currentTimeMillis();
        String last = Prefs.p(c).getString("lastChain", "");
        long lastAt = Prefs.p(c).getLong("lastAt", 0);
        if (chain.equals(last) && now - lastAt < 45 * 60 * 1000L) return; // ikke flere gange på samme tur
        Prefs.p(c).edit().putString("lastChain", chain).putLong("lastAt", now).putString("lastStoreId", s.optString("id")).putBoolean("asked", false).apply();
        Notifier.arrive(c, chain, s.optString("name"), n, any);
        Prefs.log(c, "  ↳ besked sendt: " + n + " varer" + (any > 0 ? " + " + any + " hvor som helst" : ""));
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
