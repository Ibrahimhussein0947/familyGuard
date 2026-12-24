package com.familyguard.child

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.SystemClock

/**
 * The daily mobile data limit. When today's use reaches it, the VPN takes all traffic and drops it, except FamilyGuard's own,
 * so the parent can still raise the limit and SOS still sends. Calls and text messages are not internet and keep working.
 * The count comes from Android and can run a few minutes behind, so a little more than the limit may be used.
 */
object DataLimit {
    private const val NOTICE = 41
    private var used = 0L
    private var usedAt = 0L

    private fun onMobile(c: Context): Boolean {
        val cm = c.getSystemService(ConnectivityManager::class.java)
        val caps = cm.getNetworkCapabilities(cm.activeNetwork ?: return false) ?: return false
        return caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) && !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
    }

    /** Called often by the guard; the usage count is re-read every 30 seconds, the network and limit every time. */
    @Synchronized
    fun check(c: Context) {
        val limit = DataLimitRules.limitBytes(Store.policy(c))
        if (limit == null) { set(c, false); return }
        val now = SystemClock.elapsedRealtime()
        if (usedAt == 0L || now - usedAt > 30_000) {
            used = DataUsage.forDay(c, 0).sumOf { it.second }
            usedAt = now
        }
        set(c, DataLimitRules.shouldCut(limit, used, onMobile(c)))
    }

    private fun set(c: Context, cut: Boolean) {
        if (cut == DnsFilterService.cutting) return
        // Without the VPN permission nothing can be cut; MainActivity asks the child for it.
        if (cut && DnsFilterService.permissionIntent(c) != null) return
        DnsFilterService.setCut(c, cut)
        Store.log(c, if (cut) "mobile data limit reached: mobile internet stopped" else "mobile data limit: internet back")
        val nm = c.getSystemService(NotificationManager::class.java)
        if (!cut) { nm.cancel(NOTICE); return }
        nm.createNotificationChannel(NotificationChannel("data", "Mobile data limit", NotificationManager.IMPORTANCE_DEFAULT))
        nm.notify(NOTICE, Notification.Builder(c, "data")
            .setContentTitle("Today's mobile data is used up")
            .setContentText("Wi-Fi, calls and text messages still work. Ask your parent if you need more.")
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .build())
    }
}
