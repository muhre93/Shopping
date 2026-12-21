package dk.uhre.shopping;

import android.annotation.SuppressLint;
import android.content.Context;
import android.location.Location;
import androidx.annotation.NonNull;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.Tasks;
import org.json.JSONObject;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/**
 * Afgør om der skal sendes en butiksbesked.
 * Android melder kun "opholder sig" ÉN gang pr. besøg. Triller man stadig ind på p-pladsen i det øjeblik,
 * skal der tjekkes igen – ellers kommer beskeden aldrig. Det gør denne worker, indtil man er i butikken eller kører væk.
 */
public class StoreCheck extends Worker {
    enum Verdict { DONE, AGAIN }
    private static final Object LOCK = new Object();

    public StoreCheck(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    static void recheck(Context c, String storeId) {
        WorkManager.getInstance(c).enqueueUniqueWork("check-" + storeId, ExistingWorkPolicy.REPLACE,
            new OneTimeWorkRequest.Builder(StoreCheck.class).setInputData(new Data.Builder().putString("id", storeId).build()).build());
    }
    static void cancel(Context c, String storeId) { WorkManager.getInstance(c).cancelUniqueWork("check-" + storeId); }

    @SuppressLint("MissingPermission")
    @NonNull @Override
    public Result doWork() {
        Context c = getApplicationContext();
        JSONObject s = Prefs.store(c, getInputData().getString("id"));
        if (s == null) return Result.success();
        for (int i = 0; i < 9 && !isStopped(); i++) { // ca. 8 minutter (en worker må højst køre 10)
            try {
                Thread.sleep(30000);
                if (isStopped()) break;
                Location loc = Tasks.await(LocationServices.getFusedLocationProviderClient(c)
                    .getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, null), 20, TimeUnit.SECONDS);
                if (loc == null || isStopped()) continue;
                if (evaluate(c, s, loc) == Verdict.DONE) break;
            } catch (InterruptedException e) { break; }
            catch (Exception ignored) {} // ingen placering lige nu – prøv igen
        }
        return Result.success();
    }

    static Verdict evaluate(Context c, JSONObject s, Location loc) {
        String chain = s.optString("chain");
        // Kører man (over ca. 9 km/t), er man ikke i butikken
        if (loc != null && loc.hasSpeed() && loc.getSpeed() > 2.5f) {
            Prefs.log(c, String.format(Locale.ROOT, "  ↳ venter: kører (%.0f km/t)", loc.getSpeed() * 3.6f));
            return Verdict.AGAIN;
        }
        if (loc != null) {
            float[] d = new float[1];
            Location.distanceBetween(loc.getLatitude(), loc.getLongitude(), s.optDouble("lat"), s.optDouble("lon"), d);
            // GPS inde i en butik er ofte 30-80 m ved siden af – giv lidt luft efter hvor præcis placeringen er
            float limit = Prefs.radius(c) + Math.min(loc.getAccuracy(), 100f);
            if (d[0] > limit) {
                Prefs.log(c, String.format(Locale.ROOT, "  ↳ venter: %.0f m fra %s (grænse %.0f m)", d[0], Prefs.chainName(chain), limit));
                return Verdict.AGAIN;
            }
        }
        if (Prefs.snoozed(c, chain)) { Prefs.log(c, "  ↳ ingen besked: sat på pause i dag"); return Verdict.DONE; }
        synchronized (LOCK) {
            if (chain.equals(Prefs.p(c).getString("lastChain", "")) && System.currentTimeMillis() - Prefs.p(c).getLong("lastAt", 0) < 45 * 60 * 1000L) {
                Prefs.log(c, "  ↳ ingen besked: allerede sendt for under 45 min siden");
                return Verdict.DONE;
            }
            boolean fresh = Fresh.fetch(c); // frisk liste (falder tilbage til den gemte, hvis der ikke er net)
            JSONObject counts = Prefs.counts(c);
            int n = counts.optInt(chain, 0), any = counts.optInt("any", 0);
            if (n + any == 0) {
                Prefs.log(c, "  ↳ ingen besked: intet på listen til " + Prefs.chainName(chain) + (fresh ? "" : " (gemt liste – ingen net)"));
                return Verdict.DONE;
            }
            Prefs.p(c).edit().putString("lastChain", chain).putLong("lastAt", System.currentTimeMillis())
                .putString("lastStoreId", s.optString("id")).putBoolean("asked", false).apply();
            boolean shown = Notifier.arrive(c, chain, s.optString("name"), n, any);
            Prefs.log(c, shown ? "  ↳ besked sendt: " + n + " varer" + (any > 0 ? " + " + any + " hvor som helst" : "")
                : "  ↳ besked kunne ikke vises: notifikationer er slået fra");
        }
        return Verdict.DONE;
    }
}
