package dk.uhre.shopping;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String chain = i.getStringExtra("store");
        if ("snooze".equals(i.getStringExtra("action")) && chain != null) Prefs.snooze(c, chain);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.cancel(Notifier.ID_ARRIVE);
        nm.cancel(Notifier.ID_LEAVE);
        final PendingResult pr = goAsync();
        new Thread(() -> { try { Notifier.sendToWatch(c, "/shopping/clear", chain == null ? "" : chain, "", new java.util.ArrayList<>(), 0); } finally { pr.finish(); } }).start();
    }
}
