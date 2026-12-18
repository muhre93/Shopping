package dk.uhre.shopping;

import android.annotation.SuppressLint;
import android.content.Context;
import android.location.Location;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.Tasks;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

/** Henter butikker omkring den nye placering fra OpenStreetMap og registrerer nye geofences. */
public class RefreshWorker extends Worker {
    public RefreshWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    static void enqueue(Context c) {
        OneTimeWorkRequest r = new OneTimeWorkRequest.Builder(RefreshWorker.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build();
        WorkManager.getInstance(c).enqueueUniqueWork("shopping-refresh", ExistingWorkPolicy.REPLACE, r);
    }

    @SuppressLint("MissingPermission")
    @NonNull @Override
    public Result doWork() {
        Context c = getApplicationContext();
        try {
            Location loc = Tasks.await(LocationServices.getFusedLocationProviderClient(c)
                .getCurrentLocation(Priority.PRIORITY_BALANCED_POWER_ACCURACY, null), 40, TimeUnit.SECONDS);
            if (loc == null) { Prefs.log(c, "Butikshentning: ingen placering – prøver igen"); return Result.retry(); }
            String q = "[out:json][timeout:25];(nwr[\"shop\"~\"^(supermarket|convenience|discount|grocery|general)$\"](around:15000,"
                + loc.getLatitude() + "," + loc.getLongitude() + "););out center tags;";
            HttpURLConnection con = (HttpURLConnection) new URL("https://overpass-api.de/api/interpreter").openConnection();
            con.setRequestMethod("POST"); con.setDoOutput(true); con.setConnectTimeout(20000); con.setReadTimeout(40000);
            con.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            con.setRequestProperty("User-Agent", "Shopping-app/1.0 (dk.uhre.shopping)");
            try (OutputStream os = con.getOutputStream()) { os.write(("data=" + URLEncoder.encode(q, "UTF-8")).getBytes("UTF-8")); }
            if (con.getResponseCode() != 200) return Result.retry();
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(con.getInputStream(), "UTF-8"))) { String l; while ((l = br.readLine()) != null) sb.append(l); }
            JSONArray els = new JSONObject(sb.toString()).optJSONArray("elements");
            List<JSONObject> out = new ArrayList<>();
            for (int i = 0; els != null && i < els.length(); i++) {
                JSONObject e = els.getJSONObject(i);
                JSONObject tags = e.optJSONObject("tags");
                String chain = Prefs.chainFromOsm(tags);
                double lat = e.has("lat") ? e.optDouble("lat") : (e.optJSONObject("center") != null ? e.optJSONObject("center").optDouble("lat") : Double.NaN);
                double lon = e.has("lon") ? e.optDouble("lon") : (e.optJSONObject("center") != null ? e.optJSONObject("center").optDouble("lon") : Double.NaN);
                if (chain == null || Double.isNaN(lat)) continue;
                float[] d = new float[1];
                Location.distanceBetween(loc.getLatitude(), loc.getLongitude(), lat, lon, d);
                JSONObject s = new JSONObject();
                s.put("id", e.optString("type").substring(0, 1) + e.optLong("id"));
                s.put("chain", chain); s.put("name", tags != null ? tags.optString("name", "") : "");
                s.put("lat", lat); s.put("lon", lon); s.put("d", d[0]);
                out.add(s);
            }
            out.sort((a, b) -> Double.compare(a.optDouble("d"), b.optDouble("d")));
            JSONArray keep = new JSONArray();
            for (int i = 0; i < out.size() && i < 90; i++) keep.put(out.get(i));
            Prefs.p(c).edit().putString("stores", keep.toString())
                .putFloat("centerLat", (float) loc.getLatitude()).putFloat("centerLon", (float) loc.getLongitude())
                .putLong("storesAt", System.currentTimeMillis()).apply();
            Prefs.log(c, "Hentede " + keep.length() + " butikker omkring ny placering");
            GeofenceManager.register(c);
            return Result.success();
        } catch (Exception e) {
            Prefs.log(c, "Butikshentning fejlede: " + e.getClass().getSimpleName());
            return getRunAttemptCount() < 3 ? Result.retry() : Result.failure();
        }
    }
}
