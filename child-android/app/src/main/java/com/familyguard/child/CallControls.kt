package com.familyguard.child

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.CallLog
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Call controls on the phone. Blocking and quiet hours are applied by the call-screening service from the signed policy. This object holds the
 * child's own switch for sharing the call log, reports what the phone can do, uploads new calls (who, when, how long: never audio, never texts),
 * and shows a "call me" request as a notification the child taps. Nothing is ever dialled for the child.
 */
object CallControls {
    private const val CHANNEL = "call_me"
    private const val NOTIF_ID = 4331
    private fun p(c: Context) = c.getSharedPreferences("fg_calls", Context.MODE_PRIVATE)

    // ── the child's switch ──
    fun consent(c: Context) = p(c).getBoolean("consent", false)
    fun setConsent(c: Context, on: Boolean) {
        val e = p(c).edit().putBoolean("consent", on)
        if (on) e.putLong("since", System.currentTimeMillis()).putLong("last", System.currentTimeMillis()) // only calls from now on are shared, never the past
        e.commit()
        thread { runCatching { Sync.reportCalls(c) } } // tell the server now, so the parent is told when it goes off
    }
    fun hasPermission(c: Context) = c.checkSelfPermission(Manifest.permission.READ_CALL_LOG) == PackageManager.PERMISSION_GRANTED
    fun policy(c: Context) = CallPolicy.fromPolicy(Store.policy(c))
    fun sharedCount(c: Context) = p(c).getInt("shared", 0)
    fun lastShared(c: Context) = p(c).getLong("sharedAt", 0L)

    /** Added to every heartbeat. This is how the parent app knows what is possible without guessing. */
    fun heartbeat(c: Context, hb: JSONObject) {
        hb.put("callLogConsent", consent(c)).put("callLogPermission", hasPermission(c)).put("callScreeningHeld", CallScreening.held(c))
    }

    fun clear(c: Context) { p(c).edit().clear().commit(); (c.getSystemService(NotificationManager::class.java))?.cancel(NOTIF_ID) }

    /** Uploads calls newer than the last upload, if the parent turned the log on, the child allowed it, and Android's permission is granted. */
    @Synchronized fun sync(c: Context) {
        if (!Store.isPaired(c) || !policy(c).logEnabled || !consent(c) || !hasPermission(c)) return
        val after = p(c).getLong("last", p(c).getLong("since", System.currentTimeMillis()))
        val now = System.currentTimeMillis()
        val entries = JSONArray()
        var newest = after
        c.contentResolver.query(
            CallLog.Calls.CONTENT_URI, arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.CACHED_NAME, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION),
            "${CallLog.Calls.DATE} > ?", arrayOf(after.toString()), "${CallLog.Calls.DATE} ASC",
        )?.use { cur ->
            while (cur.moveToNext() && entries.length() < 200) {
                val date = cur.getLong(3)
                newest = maxOf(newest, date)
                CallRules.entry(cur.getString(0), cur.getString(1), cur.getInt(2), date, cur.getLong(4), now)?.let { entries.put(it) }
            }
        }
        if (entries.length() == 0) { if (newest > after) p(c).edit().putLong("last", newest).apply(); return }
        Api.call(c, "POST", "/device/calls", JSONObject().put("entries", entries))
        p(c).edit().putLong("last", newest).putInt("shared", sharedCount(c) + entries.length()).putLong("sharedAt", now).commit()
    }

    // ── "call me" ──
    /** Shows the request and finishes the command. @return the result to report. */
    fun onCallMe(c: Context, payload: JSONObject?): Result {
        val phone = payload?.optString("phone").orEmpty()
        val name = payload?.optString("name").orEmpty().ifBlank { "your parent" }
        val by = payload?.optString("requestedBy").orEmpty().ifBlank { "A parent" }
        val note = payload?.optString("note").orEmpty()
        if (!Regex("^\\+[1-9]\\d{6,14}$").matches(phone)) return Result(false, Enforcement.tier(c), "BAD_PAYLOAD")
        val nm = c.getSystemService(NotificationManager::class.java) ?: return Result(false, Enforcement.tier(c), "NO_NOTIFICATIONS")
        if (!nm.areNotificationsEnabled()) return Result(false, Enforcement.tier(c), "NOTIFICATIONS_OFF")
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Call me requests", NotificationManager.IMPORTANCE_HIGH))
        // ACTION_DIAL only opens the dialer with the number filled in: the child still has to press call.
        val dial = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$phone")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val pi = PendingIntent.getActivity(c, 9, dial, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        nm.notify(NOTIF_ID, Notification.Builder(c, CHANNEL).setSmallIcon(android.R.drawable.sym_action_call)
            .setContentTitle("$by asked you to call $name")
            .setContentText(if (note.isNotBlank()) note else "Tap to open the phone with the number ready.")
            .setStyle(Notification.BigTextStyle().bigText((if (note.isNotBlank()) "$note\n" else "") + "Tap to open the phone with the number ready. You decide whether to call."))
            .setContentIntent(pi).addAction(Notification.Action.Builder(null, "Call $name", pi).build()).setAutoCancel(true).build())
        remember(c, "$by asked you to call $name")
        return Result(true, Enforcement.tier(c), "CALL_ME_SHOWN")
    }

    private fun remember(c: Context, line: String) {
        val old = (p(c).getString("asks", null) ?: "").split("\n").filter { it.isNotBlank() }
        p(c).edit().putString("asks", (listOf("${System.currentTimeMillis()}|$line") + old).take(5).joinToString("\n")).commit()
    }
    fun asks(c: Context): List<Pair<Long, String>> = (p(c).getString("asks", null) ?: "").split("\n").mapNotNull { l ->
        val i = l.indexOf('|'); if (i < 1) null else (l.substring(0, i).toLongOrNull() ?: return@mapNotNull null) to l.substring(i + 1)
    }
}
