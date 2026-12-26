package com.familyguard.child

import java.security.MessageDigest
import java.io.ByteArrayOutputStream
import android.util.Base64
import android.graphics.Canvas
import android.graphics.Bitmap
import android.content.pm.PackageManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/** Reads this phone's usage and app list. Only package names, labels and durations; never content. */
object Device {
    private val PKG = Regex("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+$")

    fun dayStart(daysAgo: Int): Long = Calendar.getInstance().apply {
        add(Calendar.DAY_OF_YEAR, -daysAgo)
        set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }.timeInMillis

    fun dateString(ms: Long): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(ms))

    /** Per-app usage for one local day (0 = today, 1 = yesterday). */
    fun usageForDay(c: Context, daysAgo: Int): List<AppUsage> {
        if (!Enforcement.hasUsageAccess(c)) return emptyList()
        val start = dayStart(daysAgo)
        val end = if (daysAgo == 0) System.currentTimeMillis() else dayStart(daysAgo - 1)
        val usm = c.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        // Look back a little so an app already open at midnight has its RESUMED event.
        val q = usm.queryEvents(start - 3_600_000L, end)
        val evs = ArrayList<UsageEv>()
        val e = UsageEvents.Event()
        while (q.hasNextEvent()) {
            q.getNextEvent(e)
            if (e.eventType == UsageEvents.Event.ACTIVITY_RESUMED) evs.add(UsageEv(e.packageName, true, e.timeStamp))
            else if (e.eventType == UsageEvents.Event.ACTIVITY_PAUSED) evs.add(UsageEv(e.packageName, false, e.timeStamp))
        }
        val android = UsageAggregator.aggregate(evs, start, end)
            .filter { it.pkg != c.packageName && PKG.matches(it.pkg) }
        return if (daysAgo == 0) keepToday(c, dateString(start), android) else android
    }

    @Synchronized
    private fun keepToday(c: Context, date: String, android: List<AppUsage>): List<AppUsage> {
        val used = InstallRules.keepUsage(Store.usedToday(c, date), android.associate { it.pkg to it.foregroundMs })
        Store.setUsedToday(c, date, used)
        val listed = android.associateBy { it.pkg }
        return used.map { (pkg, u) -> listed[pkg]?.copy(foregroundMs = u.total) ?: AppUsage(pkg, u.total, 0) }
            .filter { it.foregroundMs > 0 || it.launches > 0 }.sortedByDescending { it.foregroundMs }
    }

    private fun isSystem(c: Context, pkg: String) =
        runCatching { c.packageManager.getApplicationInfo(pkg, 0).flags and ApplicationInfo.FLAG_SYSTEM != 0 }.getOrDefault(true)

    private fun installedAt(c: Context, pkg: String): Long? =
        runCatching { c.packageManager.getPackageInfo(pkg, 0).firstInstallTime }.getOrNull()

    /** True while this app was installed (or reinstalled) after approval was turned on and no parent has allowed it. */
    fun isHeld(c: Context, pkg: String, approved: Set<String>): Boolean {
        val baseline = Store.installBaseline(c) ?: return false
        val at = installedAt(c, pkg) ?: return false
        return !isSystem(c, pkg) && InstallRules.held(pkg, at, baseline, approved)
    }

    fun approvedApps(policy: org.json.JSONObject?): Set<String> =
        policy?.optJSONArray("approvedApps")?.let { a -> (0 until a.length()).map { a.getString(it) }.toSet() } ?: emptySet()

    /** Follow the parent's switch: remember what is on the phone when it goes on, forget it when it goes off. */
    fun syncInstallApproval(c: Context, policy: org.json.JSONObject) {
        if (!policy.optBoolean("approveNewApps", false)) { Store.setInstallBaseline(c, null); return }
        if (Store.installBaseline(c) != null) return
        Store.setInstallBaseline(c, c.packageManager.getInstalledPackages(0).associate { it.packageName to it.firstInstallTime })
    }

    /** Upload-format entries for one local day. */
    fun usageEntries(c: Context, daysAgo: Int): JSONArray {
        val date = dateString(dayStart(daysAgo))
        val arr = JSONArray()
        // Home screen, dialer and system UI are not "screen time" a parent can act on (Digital Wellbeing skips them too).
        val essentials = essentialPackages(c)
        for (u in usageForDay(c, daysAgo).filter { it.pkg !in essentials }) {
            arr.put(JSONObject().put("date", date).put("packageName", u.pkg)
                .put("foregroundMs", u.foregroundMs).put("launchCount", u.launches.coerceAtMost(100_000)))
        }
        return arr
    }

    private val categoryCache = HashMap<String, String?>()

    /** Entertainment category from the app's own Android category; null when the app does not declare one. */
    fun categoryOf(c: Context, pkg: String): String? = synchronized(categoryCache) {
        categoryCache.getOrPut(pkg) {
            try {
                when (c.packageManager.getApplicationInfo(pkg, 0).category) {
                    ApplicationInfo.CATEGORY_GAME -> "games"
                    ApplicationInfo.CATEGORY_SOCIAL -> "social"
                    ApplicationInfo.CATEGORY_VIDEO -> "video"
                    else -> null
                }
            } catch (e: Exception) { null }
        }
    }

    /** Apps that are never blocked or counted: this app, the home screen, the dialer and core system UI (emergency calls must work). */
    fun essentialPackages(c: Context): Set<String> {
        val s = HashSet(setOf(c.packageName, "android", "com.android.systemui", "com.android.phone", "com.android.emergency",
            "com.android.server.telecom", "com.google.android.dialer", "com.android.dialer"))
        val pm = c.packageManager
        pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0)
            .forEach { s.add(it.activityInfo.packageName) }
        try {
            (c.getSystemService(Context.TELECOM_SERVICE) as android.telecom.TelecomManager).defaultDialerPackage?.let { s.add(it) }
        } catch (e: Exception) { /* no telecom on this device */ }
        return s
    }

    private const val ICON_PX = 72

    class Icon(val hash: String, val base64: String)

    /** Kept while the app is running, so an icon is drawn once per version of an app and not on every sync pass. */
    private val iconCache = HashMap<String, Icon>()

    /** The app's home-screen picture as a small PNG, or null when it cannot be drawn. */
    private fun icon(pm: PackageManager, ri: android.content.pm.ResolveInfo): Icon? = try {
        val pkg = ri.activityInfo.packageName
        val key = pkg + ":" + pm.getPackageInfo(pkg, 0).lastUpdateTime
        iconCache[key] ?: run {
            val bmp = Bitmap.createBitmap(ICON_PX, ICON_PX, Bitmap.Config.ARGB_8888)
            val draw = ri.loadIcon(pm)
            draw.setBounds(0, 0, ICON_PX, ICON_PX)
            draw.draw(Canvas(bmp))
            val png = ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
            bmp.recycle()
            val hash = MessageDigest.getInstance("SHA-256").digest(png).joinToString("") { "%02x".format(it) }
            Icon(hash, Base64.encodeToString(png, Base64.NO_WRAP)).takeIf { it.base64.length <= 28_000 }?.also { iconCache[key] = it }
        }
    } catch (e: Exception) { null }

    /** @param icons filled with each icon by its hash, so the ones the server asks for can be sent */
    fun appsBatch(c: Context, icons: MutableMap<String, String> = HashMap()): JSONArray {
        val pm = c.packageManager
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val seen = HashSet<String>()
        val approved = approvedApps(Store.policy(c))
        val arr = JSONArray()
        for (ri in pm.queryIntentActivities(launcher, 0)) {
            val info = ri.activityInfo.applicationInfo
            val pkg = info.packageName
            if (pkg == c.packageName || !PKG.matches(pkg) || !seen.add(pkg) || arr.length() >= 1000) continue
            val o = JSONObject().put("packageName", pkg)
                .put("label", ri.loadLabel(pm).toString().ifBlank { pkg }.take(120))
                .put("isSystem", info.flags and ApplicationInfo.FLAG_SYSTEM != 0)
            // only sent while the parent's switch is on, which only a server that knows the field can turn on
            if (isHeld(c, pkg, approved)) o.put("held", true)
            icon(pm, ri)?.let { o.put("iconHash", it.hash); icons[it.hash] = it.base64 }
            when (info.category) {
                ApplicationInfo.CATEGORY_GAME -> o.put("categoryKey", "games")
                ApplicationInfo.CATEGORY_SOCIAL -> o.put("categoryKey", "social")
                ApplicationInfo.CATEGORY_VIDEO -> o.put("categoryKey", "video")
            }
            arr.put(o)
        }
        return arr
    }
}
