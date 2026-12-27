package io.github.glinnt.syllabell;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract.Calendars;
import android.provider.CalendarContract.Events;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Puts due dates in the one calendar you picked, only while that switch is on. It adds events and
 * moves the ones it added. It never deletes anything and never changes an event it didn't make.
 */
final class Dates {
    static final String[] ASK = {Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR};
    private static final String MARK = "Added by Syllabell";

    static boolean allowed(Context c) {
        for (String p : ASK) if (c.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return false;
        return true;
    }

    /** Calendars you can add to, as [{id, name, account}]. */
    static String list(Context c) {
        JSONArray out = new JSONArray();
        if (!allowed(c)) return out.toString();
        try (Cursor q = c.getContentResolver().query(Calendars.CONTENT_URI,
                new String[]{Calendars._ID, Calendars.CALENDAR_DISPLAY_NAME, Calendars.ACCOUNT_NAME},
                Calendars.CALENDAR_ACCESS_LEVEL + ">=" + Calendars.CAL_ACCESS_CONTRIBUTOR + " AND " + Calendars.VISIBLE + "=1", null, null)) {
            while (q != null && q.moveToNext())
                out.put(new JSONObject().put("id", q.getLong(0)).put("name", q.getString(1)).put("account", q.getString(2)));
        } catch (JSONException | RuntimeException e) { /* show none */ }
        return out.toString();
    }

    static synchronized void sync(Context c, String state) {
        SharedPreferences saved = c.getSharedPreferences("syllabell", Context.MODE_PRIVATE);
        long calendar = saved.getLong("calendar", -1);
        if (calendar < 0 || !allowed(c)) return;
        try {
            JSONArray due = new JSONObject(state).optJSONArray("due");
            JSONObject made = new JSONObject(saved.getString("made", "{}"));
            long now = System.currentTimeMillis();
            for (int n = 0; due != null && n < due.length(); n++) {
                JSONObject d = due.getJSONObject(n);
                long when = d.getLong("when") * 1000;
                if (when <= now) continue;
                String course = d.optString("course"), key = calendar + ":" + d.optString("id");
                ContentValues v = new ContentValues();
                v.put(Events.TITLE, "Due: " + d.optString("title") + (course.isEmpty() ? "" : " (" + course + ")"));
                v.put(Events.DTSTART, when - 30 * 60_000L); // ends at the deadline, so 11:59 PM stays on the right day
                v.put(Events.DTEND, when);
                v.put(Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());
                JSONObject old = made.optJSONObject(key);
                if (old != null) {
                    if (old.getLong("when") == when) continue; // if you deleted it, it stays deleted
                    Uri event = ContentUris.withAppendedId(Events.CONTENT_URI, old.getLong("event"));
                    if (ours(c.getContentResolver(), event)) c.getContentResolver().update(event, v, null, null);
                    made.put(key, old.put("when", when));
                    continue;
                }
                long event = find(c.getContentResolver(), calendar, v.getAsString(Events.TITLE), when);
                if (event < 0) {
                    v.put(Events.CALENDAR_ID, calendar);
                    v.put(Events.DESCRIPTION, MARK + " from your school's site.\n" + d.optString("url"));
                    Uri at = c.getContentResolver().insert(Events.CONTENT_URI, v);
                    if (at == null) continue;
                    event = ContentUris.parseId(at);
                }
                made.put(key, new JSONObject().put("event", event).put("when", when));
            }
            saved.edit().putString("made", made.toString()).apply();
        } catch (JSONException | RuntimeException e) { // the calendar is an extra: never break a check over it
            android.util.Log.w("Syllabell", "calendar", e);
        }
    }

    /** Still there, and made by us. Android wants this asked separately from the change itself. */
    private static boolean ours(ContentResolver r, Uri event) {
        try (Cursor q = r.query(event, new String[]{Events.DESCRIPTION, Events.DELETED}, null, null, null)) {
            return q != null && q.moveToFirst() && q.getInt(1) == 0 && q.getString(0) != null && q.getString(0).startsWith(MARK);
        }
    }

    /** One we made earlier, say before "forget everything". */
    private static long find(ContentResolver r, long calendar, String title, long when) {
        try (Cursor q = r.query(Events.CONTENT_URI, new String[]{Events._ID},
                Events.CALENDAR_ID + "=? AND " + Events.TITLE + "=? AND " + Events.DTEND + "=? AND " + Events.DELETED + "=0 AND " + Events.DESCRIPTION + " LIKE ?",
                new String[]{"" + calendar, title, "" + when, MARK + "%"}, null)) {
            return q != null && q.moveToFirst() ? q.getLong(0) : -1;
        }
    }
}
