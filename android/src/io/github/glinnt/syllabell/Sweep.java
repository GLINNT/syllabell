package io.github.glinnt.syllabell;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/**
 * The background check, only when the switch is on. About every six hours; the phone picks the
 * exact moment. It uses the sign-in the school already gave this app. If that has run out, it
 * says so once and waits for you.
 */
public class Sweep extends JobService {
    private static final int ID = 6;
    private static final long SIX_HOURS = 6 * 3600_000L;
    private WebView school, sums;
    private boolean going;

    static void schedule(Context c, boolean on) {
        JobScheduler jobs = c.getSystemService(JobScheduler.class);
        if (!on) jobs.cancel(ID);
        else if (jobs.getPendingJob(ID) == null) jobs.schedule(new JobInfo.Builder(ID, new ComponentName(c, Sweep.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).setPeriodic(SIX_HOURS).build());
    }

    /** The last dozen checks as [[seconds, how it went]], for Settings. */
    private void note(String how) {
        SharedPreferences saved = getSharedPreferences("syllabell", MODE_PRIVATE);
        try {
            JSONArray old = new JSONArray(saved.getString("history", "[]")), all = new JSONArray().put(new JSONArray().put(System.currentTimeMillis() / 1000).put(how));
            for (int i = 0; i < Math.min(11, old.length()); i++) all.put(old.get(i));
            saved.edit().putString("history", all.toString()).apply();
        } catch (JSONException e) { saved.edit().remove("history").apply(); }
    }

    @Override public boolean onStartJob(JobParameters p) {
        SharedPreferences saved = getSharedPreferences("syllabell", MODE_PRIVATE);
        String before = saved.getString("state", "{}"), root;
        try { root = new JSONObject(before).optString("root"); } catch (JSONException e) { return false; }
        if (MainActivity.open || !Reader.sameSite(root, root)) return false;
        going = true;
        school = new WebView(this);
        school.getSettings().setJavaScriptEnabled(true);
        school.getSettings().setDomStorageEnabled(true);
        school.getSettings().setAllowFileAccess(false);
        school.getSettings().setAllowContentAccess(false);
        school.setWebViewClient(new WebViewClient() {
            private boolean started, badPage;
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap i) { badPage = false; }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) { badPage = true; tryLater(p); } }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse a) { if (r.isForMainFrame()) { badPage = true; tryLater(p); } }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !"https".equals(r.getUrl().getScheme()); }
            @Override public void onPageFinished(WebView v, String url) {
                if (!going || started || badPage || !Reader.sameSite(url, root)) return;
                started = true;
                Reader.read(v, root, () -> going, answer -> {
                    if (answer == null) { note("slow"); finish(p); }
                    else if (answer.equals(Reader.SIGNED_OUT)) signedOut(p, saved);
                    else compare(p, saved, before, answer);
                });
            }
        });
        school.loadUrl(root + "/my/");
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (!going) return;
            // Still on another site after all this time means the school wants a sign-in.
            String at = school.getUrl();
            if (at != null && at.startsWith("https") && !Reader.sameSite(at, root)) signedOut(p, saved); else { note("slow"); finish(p); }
        }, Reader.GIVE_UP + 15_000);
        return true;
    }

    /** Compares old and new with the same code the app's own page uses, away from the school's page. */
    private void compare(JobParameters p, SharedPreferences saved, String before, String answer) {
        sums = new WebView(this);
        sums.getSettings().setJavaScriptEnabled(true);
        sums.evaluateJavascript(Reader.asset(this, "core.js") + "\n" + Reader.asset(this, "sweep.js") + "\nsweep(" + JSONObject.quote(before) + "," + answer + "," + System.currentTimeMillis() / 1000 + ")", out -> {
            String how = "slow";
            try {
                JSONObject r = new JSONObject((String) new JSONTokener(out).nextValue());
                // If the app was opened or changed meanwhile, its own result wins.
                if (going && !r.isNull("state") && !MainActivity.open && before.equals(saved.getString("state", "{}"))) {
                    String state = r.getJSONObject("state").toString();
                    saved.edit().putString("state", state).remove("askedSignIn").apply();
                    Reminders.plan(this, state);
                    Dates.sync(this, state);
                    JSONObject note = r.optJSONObject("note");
                    how = note != null ? "news" : state.contains("\"problem\":\"\"") ? "ok" : "part";
                    if (note != null) Reminders.show(this, Reminders.NEWS, note.getString("title"), note.getString("text"));
                }
            } catch (JSONException | ClassCastException e) { /* keep what was saved */ }
            if (going) note(how);
            finish(p);
        });
    }

    private void signedOut(JobParameters p, SharedPreferences saved) {
        if (!going) return;
        note("out");
        if (!saved.getBoolean("askedSignIn", false)) {
            saved.edit().putBoolean("askedSignIn", true).apply();
            Reminders.show(this, Reminders.SIGN_IN, "Sign in to keep checking", "Your school signed you out. Reminders you already have still work.");
        }
        finish(p);
    }

    /** No internet or a broken site isn't a sign-out. The phone tries again after a while. */
    private void tryLater(JobParameters p) {
        if (!going) return;
        note("net");
        stop();
        jobFinished(p, true);
    }

    private void finish(JobParameters p) {
        if (!going) return;
        stop();
        jobFinished(p, false);
    }

    private void stop() {
        going = false;
        CookieManager.getInstance().flush();
        WebView a = school, b = sums;
        school = sums = null;
        new Handler(Looper.getMainLooper()).post(() -> { if (a != null) a.destroy(); if (b != null) b.destroy(); });
    }

    @Override public boolean onStopJob(JobParameters p) { if (going) note("cut"); stop(); return false; }
}
