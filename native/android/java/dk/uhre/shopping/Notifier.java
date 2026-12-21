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

    /** Kaldes fra en baggrundstråd. Viser varerne og sender samme besked til uret. */
    static boolean arrive(Context c, String chain, String storeName, int n, int any) {
        String name = Prefs.chainName(chain);
        java.util.List<String> names = new java.util.ArrayList<>();
        org.json.JSONObject lists = Prefs.lists(c);
        for (String k : new String[]{ chain, "any" }) {
            org.json.JSONArray a = lists.optJSONArray(k);
            for (int i = 0; a != null && i < a.length(); i++) names.add(a.optString(i));
        }
        String text = n == 0 ? any + (any == 1 ? " vare" : " varer") + ", der kan købes hvor som helst"
            : n + (n == 1 ? " vare" : " varer") + " på listen" + (any > 0 ? " + " + any + " hvor som helst" : "");
        boolean watch = sendToWatch(c, "/shopping/arrive", chain, name, names, n + any);
        Notification.InboxStyle style = new Notification.InboxStyle().setSummaryText(text);
        for (int i = 0; i < names.size() && i < 7; i++) style.addLine("• " + names.get(i));
        if (names.size() > 7) style.addLine("+ " + (names.size() - 7) + " mere");
        Notification.Builder b = builder(c)
            .setContentTitle("Du er i " + name)
            .setContentText(names.isEmpty() ? text : String.join(", ", names))
            .setStyle(style)
            .setContentIntent(open(c, chain, "open", 1))
            .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon) null, "Åbn listen", open(c, chain, "open", 2)).build())
            .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon) null, "Ikke nu i dag", act(c, chain, "snooze", 3)).build());
        // Har uret Shopping-appen, viser uret sin egen notifikation (der åbner listen på uret) – så ingen dublet
        if (watch) b.setLocalOnly(true);
        return post(c, ID_ARRIVE, b.build());
    }

    /** Sender til ure med Shopping-appen. Returnerer true hvis mindst ét ur fik beskeden. */
    static boolean sendToWatch(Context c, String path, String chain, String name, java.util.List<String> names, int count) {
        try {
            org.json.JSONObject d = new org.json.JSONObject();
            d.put("store", chain); d.put("storeName", name); d.put("count", count);
            d.put("items", new org.json.JSONArray(names));
            byte[] data = d.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
            com.google.android.gms.wearable.CapabilityInfo info = com.google.android.gms.tasks.Tasks.await(
                com.google.android.gms.wearable.Wearable.getCapabilityClient(c)
                    .getCapability("shopping_watch", com.google.android.gms.wearable.CapabilityClient.FILTER_REACHABLE),
                5, java.util.concurrent.TimeUnit.SECONDS);
            boolean sent = false;
            for (com.google.android.gms.wearable.Node node : info.getNodes()) {
                com.google.android.gms.tasks.Tasks.await(com.google.android.gms.wearable.Wearable.getMessageClient(c)
                    .sendMessage(node.getId(), path, data), 5, java.util.concurrent.TimeUnit.SECONDS);
                sent = true;
            }
            return sent;
        } catch (Exception e) { return false; }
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

    static boolean post(Context c, int id, Notification n) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled()) return false;
        nm.cancel(id == ID_ARRIVE ? ID_LEAVE : ID_ARRIVE);
        nm.notify(id, n);
        return true;
    }
}
