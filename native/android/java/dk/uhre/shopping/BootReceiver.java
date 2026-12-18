package dk.uhre.shopping;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Geofences slettes ved genstart og app-opdatering – sæt dem op igen. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String a = i.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) {
            Prefs.log(c, Intent.ACTION_BOOT_COMPLETED.equals(a) ? "Telefonen er genstartet – sætter butiks-zoner op igen" : "Appen er opdateret – sætter butiks-zoner op igen");
            GeofenceManager.register(c);
            RefreshWorker.schedulePeriodic(c);
            RefreshWorker.enqueue(c); // hent butikker der hvor telefonen er nu
        }
    }
}
