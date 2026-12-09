package dk.uhre.shopping.wear;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import com.google.android.gms.wearable.MessageEvent;
import com.google.android.gms.wearable.WearableListenerService;
import org.json.JSONArray;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;

/** Telefonen sender "du er i Netto" hertil; uret viser sin egen notifikation, der åbner listen på uret. */
public class ArriveService extends WearableListenerService {
    static final int ID = 201;

    @Override
    public void onMessageReceived(MessageEvent e) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if ("/shopping/clear".equals(e.getPath())) { nm.cancel(ID); return; }
        if (!"/shopping/arrive".equals(e.getPath())) return;
        try {
            JSONObject d = new JSONObject(new String(e.getData(), StandardCharsets.UTF_8));
            String store = d.optString("store"), name = d.optString("storeName", store);
            JSONArray items = d.optJSONArray("items");
            int count = d.optInt("count", items != null ? items.length() : 0);
            NotificationChannel ch = new NotificationChannel("store", "Ved butikken", NotificationManager.IMPORTANCE_HIGH);
            nm.createNotificationChannel(ch);
            Intent open = new Intent(this, MainActivity.class).putExtra("store", store).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.InboxStyle style = new Notification.InboxStyle();
            for (int i = 0; items != null && i < items.length() && i < 8; i++) style.addLine("• " + items.optString(i));
            Notification n = new Notification.Builder(this, "store")
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle("Du er i " + name)
                .setContentText(count + (count == 1 ? " vare" : " varer") + " på listen")
                .setStyle(style)
                .setContentIntent(pi)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_REMINDER)
                .build();
            nm.notify(ID, n);
        } catch (Exception ignored) {}
    }
}
