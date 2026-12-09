package dk.uhre.shopping;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

final class Notifier {
    static final String CH = "store";
    static final int ID_ARRIVE = 101, ID_LEAVE = 102;

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CH, "Ved butikken", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Besked når du er i en butik med varer på listen");
            c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
    }

    static PendingIntent open(Context c, String chain, String action, int code) {
        Intent i = new Intent(c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        i.putExtra("store", chain);
        i.putExtra("action", action);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static PendingIntent act(Context c, String chain, String action, int code) {
        Intent i = new Intent(c, ActionReceiver.class);
        i.putExtra("store", chain);
        i.putExtra("action", action);
        return PendingIntent.getBroadcast(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Notification.Builder builder(Context c) {
        channel(c);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CH) : new Notification.Builder(c);
        return b.setSmallIcon(R.drawable.ic_stat_cart).setColor(0xFFFF6B4A).setAutoCancel(true).setCategory(Notification.CATEGORY_REMINDER);
    }

    static void arrive(Context c, String chain, String storeName, int n, int any) {
        String name = Prefs.chainName(chain);
        String text = n + (n == 1 ? " vare" : " varer") + " på listen" + (any > 0 ? " + " + any + " hvor som helst" : "");
        Notification no = builder(c)
            .setContentTitle("Du er i " + name)
            .setContentText(text)
            .setContentIntent(open(c, chain, "open", 1))
            .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon) null, "Åbn listen", open(c, chain, "open", 2)).build())
            .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon) null, "Ikke nu i dag", act(c, chain, "snooze", 3)).build())
            .build();
        post(c, ID_ARRIVE, no);
    }

    static void leave(Context c, String chain) {
        String name = Prefs.chainName(chain);
        Notification no = builder(c)
            .setContentTitle("Fik du det hele i " + name + "?")
            .setContentText("Tryk for at se listen")
            .setContentIntent(open(c, chain, "open", 4))
            .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon) null, "Ja, alt købt", open(c, chain, "buyAll", 5)).build())
            .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon) null, "Nej", act(c, chain, "dismiss", 6)).build())
            .build();
        post(c, ID_LEAVE, no);
    }

    static void post(Context c, int id, Notification n) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled()) return;
        nm.cancel(id == ID_ARRIVE ? ID_LEAVE : ID_ARRIVE);
        nm.notify(id, n);
    }
}
