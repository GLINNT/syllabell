package io.github.glinnt.syllabell;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Runs our reader in the school's page. The page leaves its answer in a variable and we pick it up. */
final class Reader {
    static final long GIVE_UP = 45_000;
    static final String SIGNED_OUT = "\"signedOut\"";
    private static final Handler ui = new Handler(Looper.getMainLooper());

    /** done gets the answer as a quoted script string, or null if the site took too long. */
    static void read(WebView page, String root, BooleanSupplier wanted, Consumer<String> done) {
        String want = "{}";
        try {
            org.json.JSONObject w = new org.json.JSONObject(page.getContext().getSharedPreferences("syllabell", Context.MODE_PRIVATE).getString("state", "{}")).optJSONObject("want");
            if (w != null) want = w.toString();
        } catch (org.json.JSONException e) { /* nothing chosen yet */ }
        page.evaluateJavascript("globalThis.syllabellWant = " + want + ";\n" + asset(page.getContext(), "core.js") + "\n" + asset(page.getContext(), "collect.js"), null);
        poll(page, root, wanted, done, System.currentTimeMillis() + GIVE_UP);
    }

    private static void poll(WebView page, String root, BooleanSupplier wanted, Consumer<String> done, long until) {
        ui.postDelayed(() -> {
            if (!wanted.getAsBoolean() || !sameSite(page.getUrl(), root)) return; // stopped, or moved to a sign-in page
            page.evaluateJavascript("globalThis.syllabellResult || null", answer -> {
                if (!wanted.getAsBoolean()) return;
                if (answer != null && answer.startsWith("\"")) done.accept(answer);
                else if (System.currentTimeMillis() < until) poll(page, root, wanted, done, until);
                else done.accept(null);
            });
        }, 600);
    }

    static boolean sameSite(String a, String b) {
        if (a == null || b == null) return false;
        Uri x = Uri.parse(a), y = Uri.parse(b);
        return "https".equals(x.getScheme()) && "https".equals(y.getScheme()) && x.getHost() != null
            && x.getHost().equalsIgnoreCase(y.getHost()) && x.getPort() == y.getPort();
    }

    static String asset(Context c, String name) {
        try (InputStream in = c.getAssets().open(name); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } catch (IOException e) { throw new IllegalStateException(e); }
    }
}
