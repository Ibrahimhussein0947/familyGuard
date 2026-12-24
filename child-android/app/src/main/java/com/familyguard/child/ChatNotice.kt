package com.familyguard.child

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import org.json.JSONObject

/** Tells the child once about each new message from a parent. */
object ChatNotice {
    fun check(c: Context, policy: JSONObject) {
        val chat = policy.optJSONObject("chatLatest") ?: return
        val prefs = c.getSharedPreferences("chat", Context.MODE_PRIVATE)
        if (prefs.getString("seen", null) == chat.optString("id")) return
        prefs.edit().putString("seen", chat.optString("id")).apply()
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("chat", "Family Chat", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(c, 3, Intent(c, ChatActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        nm.notify(30, Notification.Builder(c, "chat").setContentTitle("New message from ${chat.optString("name")}")
            .setSmallIcon(android.R.drawable.ic_dialog_email).setContentIntent(open).setAutoCancel(true).build())
    }
}
