package com.familyguard.child

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context

/** Messages from FamilyGuard's administrator, which arrive with the rules. Each is shown once. */
object Announcements {
    fun check(c: Context) {
        val list = Store.policy(c)?.optJSONArray("announcements") ?: return
        val prefs = c.getSharedPreferences("announcements", Context.MODE_PRIVATE)
        val seen = prefs.getStringSet("seen", emptySet()).orEmpty()
        val current = (0 until list.length()).map { list.getJSONObject(it) }
        val fresh = current.filter { it.getString("id") !in seen }
        if (fresh.isEmpty()) return
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("news", "Messages from FamilyGuard", NotificationManager.IMPORTANCE_HIGH))
        for (a in fresh) {
            nm.notify(a.getString("id").hashCode(), Notification.Builder(c, "news")
                .setContentTitle(a.getString("title"))
                .setContentText(a.getString("body"))
                .setStyle(Notification.BigTextStyle().bigText(a.getString("body")))
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setAutoCancel(true)
                .build())
        }
        // only the ones still sent are remembered, so the list does not grow
        prefs.edit().putStringSet("seen", current.map { it.getString("id") }.toSet()).apply()
    }
}
