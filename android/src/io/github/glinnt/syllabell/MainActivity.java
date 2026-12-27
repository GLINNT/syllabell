package io.github.glinnt.syllabell;

import android.app.Activity;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Two web views. "home" shows our own page and can talk to the app. "school" is a plain
 * browser for the school's site: you sign in there, on the school's own page. The app has no
 * way in for that site, never reads the password box, and does not hide what it is.
 */
public class MainActivity extends Activity {
    static boolean open; // the background check stays out of the way while this is true
    private final Handler ui = new Handler(Looper.getMainLooper());
    private WebView home, school;
    private LinearLayout panel;
    private TextView address;
    private SharedPreferences saved;
    private String root = "";
    private boolean wantCheck, browsing, sentToSignIn, badPage;
    private int round; // a new number makes older timers stop
    private Runnable whenThere; // waiting for the school's page before getting a file
    private int page, finished; // which page is loading, and the last one that finished

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        saved = getSharedPreferences("syllabell", MODE_PRIVATE);
        boolean debug = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debug);

        home = new WebView(this);
        home.getSettings().setJavaScriptEnabled(true);
        home.addJavascriptInterface(new Bridge(), "phone");
        home.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
        });

        school = new WebView(this);
        school.getSettings().setJavaScriptEnabled(true);
        school.getSettings().setDomStorageEnabled(true);
        school.getSettings().setAllowFileAccess(false);
        school.getSettings().setAllowContentAccess(false);
        school.getSettings().setBuiltInZoomControls(true);
        school.getSettings().setDisplayZoomControls(false);
        school.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !"https".equals(r.getUrl().getScheme());
            }
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap i) {
                badPage = false; showAddress(url);
                int mine = round, here = ++page; // some pages never finish loading, so don't wait forever
                ui.postDelayed(() -> { if (mine == round && here == page && finished != here) ready(school.getUrl()); }, 8000);
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) { badPage = true; stopWith("Couldn't reach your school's site. Check your internet and try again."); }
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse a) {
                if (!r.isForMainFrame()) return;
                badPage = true; // an error page isn't a sign-out. If you're looking at it, it stays up.
                if (wantCheck && !browsing) stopWith("Your school's site has a problem right now (error " + a.getStatusCode() + "). Try again later.");
            }
            @Override public void onPageFinished(WebView v, String url) {
                showAddress(url);
                finished = page;
                if (whenThere != null && !badPage && Reader.sameSite(url, root)) { Runnable go = whenThere; whenThere = null; go.run(); }
                ready(url);
            }
        });

        Button back = new Button(this);
        back.setText("Done");
        back.setAllCaps(false);
        back.setTextColor(Color.WHITE);
        back.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        back.setBackgroundColor(Color.TRANSPARENT);
        back.setOnClickListener(v -> closeSchool());
        address = new TextView(this);
        address.setSingleLine(true);
        address.setTextColor(Color.rgb(207, 230, 217));
        address.setPadding(24, 0, 24, 0);
        LinearLayout bar = new LinearLayout(this);
        bar.setBackgroundColor(Color.rgb(10, 82, 54));
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.addView(back);
        bar.addView(address, new LinearLayout.LayoutParams(0, -2, 1));
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackgroundColor(Color.WHITE);
        panel.addView(bar);
        panel.addView(school, new LinearLayout.LayoutParams(-1, 0, 1));
        panel.setVisibility(View.INVISIBLE);

        FrameLayout all = new FrameLayout(this);
        all.setBackgroundColor(Color.rgb(10, 82, 54)); // behind the clock and the bottom bar
        all.addView(home, new FrameLayout.LayoutParams(-1, -1));
        all.addView(panel, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 30) all.setOnApplyWindowInsetsListener((v, in) -> {
            android.graphics.Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(all);
        home.loadUrl("file:///android_asset/home.html");
    }

    @Override protected void onStart() {
        super.onStart();
        open = true;
        home.evaluateJavascript("if (globalThis.reload) reload()", null); // a background check may have saved news
    }

    @Override protected void onStop() { super.onStop(); open = false; }

    private void showAddress(String url) {
        String host = Uri.parse(url).getHost();
        address.setText(host == null ? "" : host);
    }

    private void ready(String url) {
        if (!wantCheck || badPage || !Reader.sameSite(url, root)) return;
        address.setText("Reading your courses");
        read(round);
    }

    private void closeSchool() {
        browsing = false;
        panel.setVisibility(View.INVISIBLE);
        if (wantCheck) tell("problem", "Sign in to finish.");
        wantCheck = false;
        round++;
    }

    @Override public void onBackPressed() {
        if (panel.getVisibility() != View.VISIBLE) super.onBackPressed();
        else if (school.canGoBack()) school.goBack();
        else closeSchool();
    }

    private void tell(String kind, String text) {
        home.evaluateJavascript("fromPhone(" + org.json.JSONObject.quote(kind) + "," + org.json.JSONObject.quote(text) + ")", null);
    }

    private void read(int mine) {
        Reader.read(school, root, () -> mine == round && wantCheck, answer -> {
            if (Reader.SIGNED_OUT.equals(answer)) {
                if (!browsing) needSignIn();
                else if (!sentToSignIn) { // some schools show a public front page first
                    sentToSignIn = true;
                    String at = Uri.parse(school.getUrl()).getPath();
                    if (at == null || !at.contains("/login/")) school.loadUrl(root + "/login/index.php");
                    else sayWhy();
                } else sayWhy();
                return;
            }
            wantCheck = false; round++;
            if (answer == null) { stopWith("The school's site took too long. Try again."); return; }
            if (browsing) { browsing = false; panel.setVisibility(View.INVISIBLE); }
            CookieManager.getInstance().flush();
            saved.edit().remove("askedSignIn").apply();
            home.evaluateJavascript("fromSchool(" + answer + ")", null);
        });
    }

    /** Never leave someone looking at their school's page without saying what we're waiting for. */
    private void sayWhy() {
        school.evaluateJavascript("globalThis.syllabellWhy || ''", why -> address.setText("Not signed in yet: " + why.replace("\"", "")));
    }

    /** A quiet check got no answer in time. Only a page on another site means the school wants a sign-in; a slow or dead connection doesn't. */
    private void gaveUp() {
        String at = school.getUrl();
        if (at != null && at.startsWith("https") && !Reader.sameSite(at, root)) needSignIn();
        else stopWith("Couldn't reach your school's site in time. Check your internet and try again.");
    }

    /** Something went wrong that isn't a sign-out: keep what's saved and say what happened. */
    private void stopWith(String why) {
        wantCheck = browsing = false; round++;
        panel.setVisibility(View.INVISIBLE);
        tell("problem", why);
    }

    private void sendCalendars() {
        String list = Dates.allowed(this) ? Dates.list(this) : "null";
        home.evaluateJavascript("gotCalendars(" + list + ")", null);
    }

    @Override public void onRequestPermissionsResult(int code, String[] asked, int[] answers) {
        super.onRequestPermissionsResult(code, asked, answers);
        if (code == 2) sendCalendars();
    }

    /** You tapped "What's in it?": get that one file through the school's page, then read it here. */
    private void readFile(String id, String url) {
        long until = System.currentTimeMillis() + 90_000;
        Runnable get = () -> {
            school.evaluateJavascript(Reader.asset(this, "fetch.js") + "\nsyllabellFetch(" + org.json.JSONObject.quote(url) + ")", null);
            waitForFile(id, until);
        };
        String at = school.getUrl();
        if (Reader.sameSite(at, root) && !at.contains("/login/")) { get.run(); return; }
        whenThere = get;
        ui.postDelayed(() -> { if (whenThere == get) { whenThere = null; fileError(id, "signedOut"); } }, 30_000);
        school.loadUrl(root + "/my/");
    }

    private void waitForFile(String id, long until) {
        ui.postDelayed(() -> school.evaluateJavascript("globalThis.syllabellFile || null", answer -> {
            if (answer == null || !answer.startsWith("\"")) {
                if (System.currentTimeMillis() < until) waitForFile(id, until); else fileError(id, "That took too long. Try again.");
                return;
            }
            school.evaluateJavascript("globalThis.syllabellFile = ''", null);
            new Thread(() -> {
                org.json.JSONObject out;
                try {
                    org.json.JSONObject got = new org.json.JSONObject((String) new org.json.JSONTokener(answer).nextValue());
                    out = got.has("error") ? got : Files.about(getApplicationContext(), got);
                } catch (org.json.JSONException | RuntimeException | OutOfMemoryError e) { ui.post(() -> fileError(id, "I couldn't read this one.")); return; }
                String text = out.toString();
                ui.post(() -> home.evaluateJavascript("fromFile(" + org.json.JSONObject.quote(id) + "," + text + ")", null));
            }).start();
        }), 500);
    }

    private void fileError(String id, String why) {
        home.evaluateJavascript("fromFile(" + org.json.JSONObject.quote(id) + ",{error:" + org.json.JSONObject.quote(why) + "})", null);
    }

    private void needSignIn() {
        wantCheck = false; round++;
        tell("signin", "");
    }

    /** Only our own page can call these. */
    private class Bridge {
        @JavascriptInterface public String load() { return saved.getString("state", "{}"); }

        @JavascriptInterface public void save(String state) {
            saved.edit().putString("state", state).apply();
            Reminders.plan(MainActivity.this, state);
            Dates.sync(MainActivity.this, state);
        }

        /** Asks Android for calendar access if needed, then tells our page which calendars there are. */
        @JavascriptInterface public void askCalendars() {
            ui.post(() -> { if (Dates.allowed(MainActivity.this)) sendCalendars(); else requestPermissions(Dates.ASK, 2); });
        }

        @JavascriptInterface public String calendar() { return saved.getLong("calendar", -1) < 0 ? "" : saved.getString("calendarName", ""); }

        /** id is text because our page can't hold every number a phone can. Empty means off. */
        @JavascriptInterface public void useCalendar(String id, String name) {
            saved.edit().putLong("calendar", id.isEmpty() ? -1 : Long.parseLong(id)).putString("calendarName", name).apply();
            Dates.sync(MainActivity.this, load());
        }

        @JavascriptInterface public boolean sweeping() { return saved.getBoolean("sweep", false); }

        @JavascriptInterface public String history() { return saved.getString("history", "[]"); }

        @JavascriptInterface public void sweep(boolean on) {
            saved.edit().putBoolean("sweep", on).apply();
            Sweep.schedule(MainActivity.this, on);
        }

        /** show = false checks quietly behind our page; if a sign-in is needed, it asks first. */
        @JavascriptInterface public void check(String site, boolean show) {
            ui.post(() -> {
                if (!Reader.sameSite(site, site)) return;
                root = site; wantCheck = true; browsing = show; sentToSignIn = false;
                int mine = ++round;
                panel.setVisibility(show ? View.VISIBLE : View.INVISIBLE);
                school.loadUrl(site + "/my/");
                if (!show) ui.postDelayed(() -> { if (mine == round && wantCheck) gaveUp(); }, Reader.GIVE_UP);
            });
        }

        @JavascriptInterface public void open(String url) {
            ui.post(() -> {
                if (!Reader.sameSite(url, root)) return;
                wantCheck = false; round++; browsing = true;
                panel.setVisibility(View.VISIBLE);
                school.loadUrl(url);
            });
        }

        @JavascriptInterface public void about(String id, String url) {
            ui.post(() -> { if (Reader.sameSite(url, root) && !wantCheck && !browsing) readFile(id, url); else fileError(id, "Wait for the check to finish, then try again."); });
        }

        @JavascriptInterface public void site(String site) { ui.post(() -> root = site); }

        @JavascriptInterface public void allowNotifications() {
            if (Build.VERSION.SDK_INT >= 33) ui.post(() -> requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1));
        }

        @JavascriptInterface public void forget() {
            ui.post(() -> {
                wantCheck = false; round++; root = "";
                saved.edit().clear().apply();
                Reminders.plan(MainActivity.this, "{}");
                Sweep.schedule(MainActivity.this, false);
                CookieManager.getInstance().removeAllCookies(null);
                WebStorage.getInstance().deleteAllData();
                school.clearCache(true);
                school.clearHistory();
                school.loadUrl("about:blank");
            });
        }
    }
}
