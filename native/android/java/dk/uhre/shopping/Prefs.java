package dk.uhre.shopping;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Det telefonen husker lokalt til baggrunds-geofencing. */
final class Prefs {
    static SharedPreferences p(Context c) { return c.getSharedPreferences("shopping_native", Context.MODE_PRIVATE); }

    static JSONArray stores(Context c) {
        try { return new JSONArray(p(c).getString("stores", "[]")); } catch (Exception e) { return new JSONArray(); }
    }
    static JSONObject store(Context c, String id) {
        JSONArray a = stores(c);
        for (int i = 0; i < a.length(); i++) { JSONObject o = a.optJSONObject(i); if (o != null && id.equals(o.optString("id"))) return o; }
        return null;
    }
    static JSONObject counts(Context c) {
        try { return new JSONObject(p(c).getString("counts", "{}")); } catch (Exception e) { return new JSONObject(); }
    }
    static JSONObject lists(Context c) {
        try { return new JSONObject(p(c).getString("lists", "{}")); } catch (Exception e) { return new JSONObject(); }
    }
    static float radius(Context c) { return p(c).getFloat("radius", 25f); }
    static int dwellMs(Context c) { return p(c).getInt("dwellMs", 120000); }
    static String today() { return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date()); }
    /** Fejlfindings-log: de sidste 40 hændelser (tid + tekst). */
    static synchronized void log(Context c, String msg) {
        try {
            JSONArray a = new JSONArray(p(c).getString("log", "[]"));
            JSONArray out = new JSONArray();
            JSONObject e = new JSONObject();
            e.put("t", System.currentTimeMillis()); e.put("m", msg);
            out.put(e);
            for (int i = 0; i < a.length() && out.length() < 40; i++) out.put(a.get(i));
            p(c).edit().putString("log", out.toString()).apply();
        } catch (Exception ignored) {}
    }
    static boolean snoozed(Context c, String chain) { return today().equals(p(c).getString("snooze_" + chain, "")); }
    static void snooze(Context c, String chain) { p(c).edit().putString("snooze_" + chain, today()).apply(); }

    static String chainName(String chain) {
        switch (chain) {
            case "netto": return "Netto"; case "rema": return "Rema 1000"; case "lidl": return "Lidl";
            case "fotex": return "Føtex"; case "bilka": return "Bilka"; case "meny": return "Meny";
            case "coop365": return "365discount"; case "superbrugsen": return "SuperBrugsen"; case "kvickly": return "Kvickly";
            case "dagli": return "Dagli'Brugsen"; case "spar": return "Spar"; case "lovbjerg": return "Løvbjerg";
            case "kobmand": return "Min Købmand"; default: return chain;
        }
    }

    /** Samme kædegenkendelse som js/catalog.js chainFromOsm. */
    static String chainFromOsm(JSONObject tags) {
        if (tags == null) return null;
        String t = (tags.optString("brand", "") + " " + tags.optString("name", "") + " " + tags.optString("operator", "")).toLowerCase(Locale.ROOT);
        String[][] tests = {
            {"superbrugsen", "super\\s?brugsen"}, {"dagli", "dagli.?brugsen"}, {"kvickly", "kvickly"},
            {"coop365", "365\\s?discount|coop\\s?365"}, {"netto", "\\bnetto\\b"}, {"rema", "rema\\s?1000"},
            {"lidl", "\\blidl\\b"}, {"fotex", "f(ø|o|oe)tex"}, {"bilka", "\\bbilka\\b"}, {"meny", "\\bmeny\\b"},
            {"spar", "\\bspar\\b"}, {"lovbjerg", "l(ø|o)vbjerg"}, {"kobmand", "min k(ø|o)bmand"}, {"dagli", "\\bbrugsen\\b"},
        };
        for (String[] k : tests) if (java.util.regex.Pattern.compile(k[1]).matcher(t).find()) return k[0];
        return null;
    }
}
