package dk.uhre.shopping;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Henter den aktuelle liste (via Workeren) lige før en butiksbesked, så Marias nye varer også kommer med. */
final class Fresh {
    static boolean fetch(Context c) {
        String hid = Prefs.p(c).getString("hid", ""), token = Prefs.p(c).getString("token", ""), worker = Prefs.p(c).getString("worker", "");
        if (hid.isEmpty() || token.isEmpty() || worker.isEmpty()) return false;
        try {
            HttpURLConnection con = (HttpURLConnection) new URL(worker + "/watch/list").openConnection();
            con.setRequestMethod("POST"); con.setDoOutput(true);
            con.setConnectTimeout(5000); con.setReadTimeout(6000);
            con.setRequestProperty("Content-Type", "application/json");
            JSONObject b = new JSONObject(); b.put("hid", hid); b.put("token", token);
            try (OutputStream os = con.getOutputStream()) { os.write(b.toString().getBytes("UTF-8")); }
            if (con.getResponseCode() != 200) return false;
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(con.getInputStream(), "UTF-8"))) { String l; while ((l = br.readLine()) != null) sb.append(l); }
            JSONArray items = new JSONObject(sb.toString()).optJSONArray("items");
            JSONObject counts = new JSONObject(), lists = new JSONObject();
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject it = items.getJSONObject(i);
                if (it.optBoolean("checked")) continue;
                String st = it.optString("store", "any");
                counts.put(st, counts.optInt(st, 0) + 1);
                JSONArray l = lists.optJSONArray(st);
                if (l == null) { l = new JSONArray(); lists.put(st, l); }
                String q = it.isNull("qty") ? "" : (it.optDouble("qty") == Math.floor(it.optDouble("qty")) ? String.valueOf((long) it.optDouble("qty")) : String.valueOf(it.optDouble("qty")))
                    + (it.isNull("unit") ? "" : " " + it.optString("unit")) + " ";
                l.put((q.trim().isEmpty() ? "" : q) + it.optString("name"));
            }
            Prefs.p(c).edit().putString("counts", counts.toString()).putString("lists", lists.toString()).apply();
            return true;
        } catch (Exception e) { return false; }
    }
}
