package io.github.glinnt.syllabell;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** One reminder a day before and one three hours before, from the due dates seen at the last check. */
public class Reminders extends BroadcastReceiver {
    static final int NEWS = 1000, SIGN_IN = 1001;
    private static final int MOST = 100;
    private static final long[] BEFORE = {24 * 3600, 3 * 3600};

    @Override public void onReceive(Context c, Intent i) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(i.getAction())) {
            plan(c, c.getSharedPreferences("syllabell", Context.MODE_PRIVATE).getString("state", "{}"));
            return;
        }
        show(c, i.getIntExtra("slot", 0), i.getStringExtra("title"), i.getStringExtra("text"));
    }

    static void show(Context c, int id, String title, String text) {
        boolean due = id < NEWS;
        String channel = due ? "due" : "news";
        NotificationManager m = c.getSystemService(NotificationManager.class);
        m.createNotificationChannel(new NotificationChannel(channel, due ? "Due dates" : "What's new", due ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        m.notify(id, new Notification.Builder(c, channel).setSmallIcon(R.drawable.ring).setColor(0xFF0B5A3A)
            .setContentTitle(title).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
            .setContentIntent(open).setAutoCancel(true).build());
    }

    static void plan(Context c, String state) {
        AlarmManager alarms = c.getSystemService(AlarmManager.class);
        for (int s = 0; s < MOST; s++) {
            PendingIntent old = PendingIntent.getBroadcast(c, s, new Intent(c, Reminders.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_NO_CREATE);
            if (old != null) { alarms.cancel(old); old.cancel(); }
        }
        try {
            JSONArray due = new JSONObject(state).optJSONArray("due");
            long now = System.currentTimeMillis() / 1000;
            int slot = 0;
            for (int n = 0; due != null && n < due.length(); n++) {
                JSONObject d = due.getJSONObject(n);
                for (long before : BEFORE) {
                    long at = d.getLong("when") - before;
                    if (at <= now || slot >= MOST) continue;
                    Intent i = new Intent(c, Reminders.class).putExtra("slot", slot)
                        .putExtra("title", d.optString("title")).putExtra("text", (before > 10800 ? "Due in 24 hours" : "Due in 3 hours") + ", " + d.optString("course"));
                    alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at * 1000,
                        PendingIntent.getBroadcast(c, slot++, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
                }
            }
        } catch (JSONException e) { /* nothing saved yet */ }
    }
}
