package com.familyguard.child

import android.app.usage.NetworkStats
import android.app.usage.NetworkStatsManager
import android.content.Context
import android.net.ConnectivityManager
import org.json.JSONArray
import org.json.JSONObject

/**
 * How much mobile data each app used on a local day, from Android's own counters (needs only usage access).
 * Amounts only: not which sites or what was sent. Wi-Fi is not counted. Android keeps these in blocks of a few
 * hours, so a day's figure is close rather than exact.
 */
object DataUsage {
    const val HOTSPOT = "system.hotspot"
    const val OTHER = "system.other"
    private const val SMALLEST = 100_000L // below about 0.1 MB is noise

    /** Bytes per package, largest first. */
    @Suppress("DEPRECATION") // TYPE_MOBILE is still what NetworkStatsManager asks for
    fun forDay(c: Context, daysAgo: Int): List<Pair<String, Long>> {
        if (!Enforcement.hasUsageAccess(c)) return emptyList()
        val start = Device.dayStart(daysAgo)
        val end = if (daysAgo == 0) System.currentTimeMillis() else Device.dayStart(daysAgo - 1)
        val byUid = HashMap<Int, Long>()
        try {
            val stats = c.getSystemService(NetworkStatsManager::class.java)
                .querySummary(ConnectivityManager.TYPE_MOBILE, null, start, end) ?: return emptyList()
            stats.use {
                val b = NetworkStats.Bucket()
                while (it.hasNextBucket()) {
                    it.getNextBucket(b)
                    byUid.merge(b.uid, b.rxBytes + b.txBytes, Long::plus)
                }
            }
        } catch (e: Exception) { return emptyList() } // some phones refuse; show nothing rather than a wrong number
        val pm = c.packageManager
        val byPkg = HashMap<String, Long>()
        for ((uid, bytes) in byUid) {
            val names = pm.getPackagesForUid(uid)
            val pkg = if (uid == NetworkStats.Bucket.UID_TETHERING) HOTSPOT
                else names?.firstOrNull { pm.getLaunchIntentForPackage(it) != null } ?: OTHER // background services count together
            byPkg.merge(pkg, bytes, Long::plus)
        }
        return byPkg.filter { it.value >= SMALLEST }.toList().sortedByDescending { it.second }
    }

    /** Upload-format entries for one local day. */
    fun entries(c: Context, daysAgo: Int): JSONArray {
        val date = Device.dateString(Device.dayStart(daysAgo))
        val arr = JSONArray()
        for ((pkg, bytes) in forDay(c, daysAgo).take(400)) arr.put(JSONObject().put("date", date).put("packageName", pkg).put("bytes", bytes))
        return arr
    }

    fun mb(bytes: Long): String = if (bytes >= 1_000_000_000L) "%.1f GB".format(bytes / 1e9) else "%.1f MB".format(bytes / 1e6)
}
