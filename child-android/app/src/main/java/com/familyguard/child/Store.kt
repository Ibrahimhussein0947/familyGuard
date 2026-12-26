package com.familyguard.child

import android.content.Context
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Non-secret local state: pairing identity, last policy snapshot, enforced block list, finished commands, log. */
object Store {
    private fun p(c: Context) = c.getSharedPreferences("fg_state", Context.MODE_PRIVATE)

    fun isPaired(c: Context) = p(c).getString("deviceId", null) != null && SecretStore.get(c, "refresh") != null
    fun deviceId(c: Context): String? = p(c).getString("deviceId", null)
    fun childName(c: Context): String = p(c).getString("childName", "") ?: ""
    fun serverKey(c: Context): String? = p(c).getString("serverKey", null)

    fun savePairing(c: Context, deviceId: String, childId: String, childName: String, serverKey: String, access: String, refresh: String) {
        p(c).edit().putString("deviceId", deviceId).putString("childId", childId).putString("childName", childName)
            .putString("serverKey", serverKey).commit()
        SecretStore.put(c, "access", access)
        SecretStore.put(c, "refresh", refresh)
    }

    /** Remove every trace of pairing. Callers must lift enforcement first (see Sync.handleUnpaired). */
    fun clearPairing(c: Context) {
        p(c).edit().clear().commit()
        SecretStore.clear(c)
    }

    /** Wrong removal-password tries so far and the end of any lock-out. Kept across restarts so closing the app does not reset it. */
    fun removalPinAttempts(c: Context) = RemovalPin.Attempts(p(c).getInt("pinFailures", 0), p(c).getLong("pinLockedUntil", 0L))
    fun setRemovalPinAttempts(c: Context, a: RemovalPin.Attempts) { p(c).edit().putInt("pinFailures", a.failures).putLong("pinLockedUntil", a.lockedUntil).commit() }

    // Packages this device currently enforces a block on (offline enforcement for Tier A).
    fun blocked(c: Context): Set<String> = p(c).getStringSet("blocked", emptySet()) ?: emptySet()
    fun setBlocked(c: Context, s: Set<String>) { p(c).edit().putStringSet("blocked", s.toSet()).commit() }

    /** Apps present when "new apps need my OK" was turned on, with their first-install time. Null while it is off. */
    fun installBaseline(c: Context): Map<String, Long>? = p(c).getString("installBaseline", null)?.let { raw ->
        runCatching { val o = JSONObject(raw); o.keys().asSequence().associateWith { o.getLong(it) } }.getOrNull()
    }
    fun setInstallBaseline(c: Context, m: Map<String, Long>?) {
        p(c).edit().apply { if (m == null) remove("installBaseline") else putString("installBaseline", JSONObject(m).toString()) }.commit()
    }

    /** Today's use per app, kept here so reinstalling an app does not reset its daily limit. */
    fun usedToday(c: Context, date: String): Map<String, InstallRules.Used> = runCatching {
        val o = JSONObject(p(c).getString("usedToday", null)!!)
        if (o.getString("date") != date) return emptyMap()
        val apps = o.getJSONObject("apps")
        apps.keys().asSequence().associateWith { val a = apps.getJSONArray(it); InstallRules.Used(a.getLong(0), a.getLong(1)) }
    }.getOrDefault(emptyMap())
    fun setUsedToday(c: Context, date: String, used: Map<String, InstallRules.Used>) {
        val apps = JSONObject()
        used.forEach { (pkg, u) -> apps.put(pkg, org.json.JSONArray().put(u.carried).put(u.seen)) }
        p(c).edit().putString("usedToday", JSONObject().put("date", date).put("apps", apps).toString()).commit()
    }

    fun policy(c: Context): JSONObject? = p(c).getString("policy", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun setPolicy(c: Context, policy: JSONObject) { p(c).edit().putString("policy", policy.toString()).commit() }

    fun pushToken(c: Context): String? = p(c).getString("pushToken", null)
    fun setPushToken(c: Context, t: String) { p(c).edit().putString("pushToken", t).commit() }

    fun policyRaw(c: Context): String? = p(c).getString("policy", null)

    /** Server time minus device time, measured at the last heartbeat. Lets schedules ignore a changed device clock. */
    fun clockSkewMs(c: Context): Long = p(c).getLong("skew", 0L)
    fun setClockSkewMs(c: Context, v: Long) { p(c).edit().putLong("skew", v).commit() }

    // Per-day hash of the last usage upload that the server accepted: only changed days are re-sent, so an
    // offline stretch is caught up automatically and a quiet phone causes no traffic.
    fun dayHash(c: Context, date: String): Int? = if (p(c).contains("dh_$date")) p(c).getInt("dh_$date", 0) else null
    fun setDayHash(c: Context, date: String, h: Int) { p(c).edit().putInt("dh_$date", h).commit() }
    fun lastBackfill(c: Context): Long = p(c).getLong("backfill", 0L)
    fun setLastBackfill(c: Context, t: Long) { p(c).edit().putLong("backfill", t).commit() }

    // Result of every finished command, kept so a lost acknowledgement can be re-sent instead of re-executing.
    fun finished(c: Context, id: String): JSONObject? = p(c).getString("done_$id", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun setFinished(c: Context, id: String, status: String, result: JSONObject) {
        p(c).edit().putString("done_$id", JSONObject().put("status", status).put("result", result).toString()).commit()
    }

    // Lost mode: the phone enforces the end time itself, so it ends even without a connection.
    fun lostUntil(c: Context): Long = p(c).getLong("lostUntil", 0L)
    fun lostMessage(c: Context): String? = p(c).getString("lostMessage", null)
    fun lostContact(c: Context): String? = p(c).getString("lostContact", null)
    fun setLost(c: Context, until: Long, message: String?, contact: String?) {
        p(c).edit().putLong("lostUntil", until).putString("lostMessage", message).putString("lostContact", contact).commit()
    }
    fun clearLost(c: Context) { p(c).edit().remove("lostUntil").remove("lostMessage").remove("lostContact").remove("lostFixTried").commit() }
    // The last position taken as the phone shut down, kept until it can be sent (the network may already be gone then).
    fun pendingShutdown(c: Context): String? = p(c).getString("pendingShutdown", null)
    fun setPendingShutdown(c: Context, s: String?) { p(c).edit().putString("pendingShutdown", s).commit() }
    fun lostFixTried(c: Context): Long = p(c).getLong("lostFixTried", 0L)
    fun setLostFixTried(c: Context, t: Long) { p(c).edit().putLong("lostFixTried", t).commit() }
    fun finalFixAt(c: Context): Long = p(c).getLong("finalFixAt", 0L)
    fun setFinalFixAt(c: Context, t: Long) { p(c).edit().putLong("finalFixAt", t).commit() }

    // Browsing counts (domain and lookups per day, nothing else) so a restart does not lose today's totals.
    fun webCounts(c: Context): String? = p(c).getString("webCounts", null)
    fun setWebCounts(c: Context, s: String?) { p(c).edit().putString("webCounts", s).commit() }
    fun webHash(c: Context): Int = p(c).getInt("webHash", 0)
    fun setWebHash(c: Context, h: Int) { p(c).edit().putInt("webHash", h).commit() }

    fun lastSync(c: Context): Long = p(c).getLong("lastSync", 0L)
    fun setLastSync(c: Context, t: Long, error: String?) { p(c).edit().putLong("lastSync", t).putString("lastError", error).commit() }
    fun lastError(c: Context): String? = p(c).getString("lastError", null)

    fun appsHash(c: Context): Int = p(c).getInt("appsHash", 0)
    fun setAppsHash(c: Context, h: Int) { p(c).edit().putInt("appsHash", h).commit() }

    fun log(c: Context, line: String) {
        val ts = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        synchronized(this) {
            val old = p(c).getString("log", "") ?: ""
            val lines = (listOf("$ts $line") + old.lines().filter { it.isNotBlank() }).take(40)
            p(c).edit().putString("log", lines.joinToString("\n")).commit()
        }
    }
    fun logText(c: Context): String = p(c).getString("log", "") ?: ""
}
