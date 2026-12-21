package dk.uhre.shopping;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingClient;
import com.google.android.gms.location.GeofencingRequest;
import com.google.android.gms.location.LocationServices;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

/** Registrerer en geofence pr. butik + én stor "område"-zone, der henter nye butikker, når man flytter sig. */
final class GeofenceManager {
    static final String AREA_ID = "__area";
    static final float AREA_RADIUS = 8000f;
    // Android-geofences er upålidelige under ~100 m. Vi registrerer mindst 100 m og tjekker
    // selv den rigtige afstand (brugerens valgte cirkel) i GeofenceReceiver.
    static final float MIN_FENCE = 100f;

    static PendingIntent pendingIntent(Context c) {
        Intent i = new Intent(c, GeofenceReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        return PendingIntent.getBroadcast(c, 4711, i, flags);
    }

    @SuppressLint("MissingPermission")
    static int register(Context c) {
        JSONArray stores = Prefs.stores(c);
        float radius = Math.max(MIN_FENCE, Prefs.radius(c));
        int dwell = Prefs.dwellMs(c);
        List<Geofence> list = new ArrayList<>();
        for (int i = 0; i < stores.length() && list.size() < 98; i++) {
            JSONObject s = stores.optJSONObject(i);
            if (s == null) continue;
            list.add(new Geofence.Builder()
                .setRequestId(s.optString("id"))
                .setCircularRegion(s.optDouble("lat"), s.optDouble("lon"), radius)
                .setExpirationDuration(Geofence.NEVER_EXPIRE)
                .setLoiteringDelay(Math.max(dwell, 1000))
                .setNotificationResponsiveness(0) // så hurtigt som muligt
                .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER | Geofence.GEOFENCE_TRANSITION_DWELL | Geofence.GEOFENCE_TRANSITION_EXIT)
                .build());
        }
        double clat = Prefs.p(c).getFloat("centerLat", 0f), clon = Prefs.p(c).getFloat("centerLon", 0f);
        if (clat != 0 || clon != 0) {
            list.add(new Geofence.Builder().setRequestId(AREA_ID)
                .setCircularRegion(clat, clon, AREA_RADIUS)
                .setExpirationDuration(Geofence.NEVER_EXPIRE)
                .setNotificationResponsiveness(300000)
                .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_EXIT).build());
        }
        GeofencingClient client = LocationServices.getGeofencingClient(c);
        PendingIntent pi = pendingIntent(c);
        final int n = list.size();
        client.removeGeofences(pi).addOnCompleteListener(t -> {
            if (n == 0) return;
            try {
                GeofencingRequest req = new GeofencingRequest.Builder()
                    .setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_ENTER | GeofencingRequest.INITIAL_TRIGGER_DWELL)
                    .addGeofences(list).build();
                client.addGeofences(req, pi)
                    .addOnSuccessListener(v -> { Prefs.p(c).edit().putInt("registered", n).putLong("registeredAt", System.currentTimeMillis()).putString("geoError", "").apply(); Prefs.log(c, "Holder øje med " + Math.max(0, n - 1) + " butikker"); })
                    .addOnFailureListener(e -> {
                        Log.w("Shopping", "geofence", e);
                        String m = String.valueOf(e.getMessage());
                        if (m.contains("1000")) m = "Google-placeringsnøjagtighed er slået fra";
                        Prefs.p(c).edit().putInt("registered", 0).putString("geoError", m).apply();
                        Prefs.log(c, "Kunne ikke sætte butiks-zoner op: " + m);
                    });
            } catch (SecurityException e) {
                Prefs.p(c).edit().putInt("registered", 0).putString("geoError", "Mangler tilladelse").apply();
                Prefs.log(c, "Kunne ikke sætte butiks-zoner op: mangler tilladelse til placering (Tillad altid)");
            }
        });
        return n;
    }
}
