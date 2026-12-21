package com.familyguard.child

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Toast
import kotlin.concurrent.thread

/**
 * The uninstall guard. The child switches it on after reading what it does (a parent's phone cannot). While this phone is
 * paired it closes the screens where FamilyGuard could be uninstalled, force-stopped, cleared or switched off, and tells
 * the parent. It reads no other app, stores nothing from the screen and sends nothing from it. Unpairing turns it off.
 */
class UninstallGuard : AccessibilityService() {
    private var connectedAt = 0L
    private var words: List<String> = emptyList()
    private var useGuard: String? = null
    private var window = ""

    override fun onServiceConnected() {
        instance = this
        connectedAt = SystemClock.elapsedRealtime()
        words = listOfNotNull(
            phrase("com.android.settings", "uninstall_text"), phrase("com.android.settings", "force_stop"),
            phrase("com.android.settings", "clear_user_data_text"), phrase("com.android.settings", "remove_device_admin"),
            phrase("com.android.settings", "uninstall_device_admin"),
        ).filter { it.length >= 4 }
        useGuard = phrase("com.android.settings", "accessibility_service_primary_switch_title")?.replace("%1\$s", UninstallGuardRules.GUARD)
        report(this)
    }

    /** The phone's own wording, in its own language, where the Settings app uses the usual names. */
    private fun phrase(pkg: String, name: String): String? = try {
        val r = packageManager.getResourcesForApplication(pkg)
        r.getIdentifier(name, "string", pkg).takeIf { it != 0 }?.let { r.getString(it) }
    } catch (_: Exception) { null }

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        val pkg = event.packageName?.toString() ?: return
        // content changes carry a view's class, so the window on top is remembered from the last window change
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) event.className?.toString()?.let { if (!it.startsWith("android.widget.")) window = it }
        if (!UninstallGuardRules.watched(pkg) || !Store.isPaired(this)) return
        // just after it is switched on the child is still on its settings page: do not throw them out of their own setup
        if (SystemClock.elapsedRealtime() - connectedAt < GRACE_MS) return
        val texts = ArrayList<String>()
        collect(rootInActiveWindow ?: return, texts, intArrayOf(0))
        if (!UninstallGuardRules.removalScreen(pkg, texts, words, useGuard, window, RemovalProtection.isAdminActive(this))) return
        performGlobalAction(GLOBAL_ACTION_HOME)
        Toast.makeText(this, "Ask your parent to remove FamilyGuard in the parent app.", Toast.LENGTH_LONG).show()
        tellParent(this)
    }

    private fun collect(n: AccessibilityNodeInfo, out: MutableList<String>, seen: IntArray) {
        if (seen[0]++ > 400) return
        n.text?.let { out.add(it.toString()) }
        n.contentDescription?.let { out.add(it.toString()) }
        for (i in 0 until n.childCount) n.getChild(i)?.let { collect(it, out, seen) }
    }

    override fun onInterrupt() {}

    override fun onUnbind(intent: Intent?): Boolean {
        instance = null
        report(this) // switched off: tell the family now, not at the next sync
        return false
    }

    companion object {
        private const val GRACE_MS = 20_000L
        private const val ALERT_EVERY_MS = 5 * 60_000L
        @Volatile private var instance: UninstallGuard? = null
        @Volatile private var lastAlert = -ALERT_EVERY_MS

        /** Whether the phone's Accessibility settings list the guard as switched on. */
        fun isOn(c: Context): Boolean {
            val me = ComponentName(c, UninstallGuard::class.java)
            return Settings.Secure.getString(c.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
                ?.split(':')?.any { ComponentName.unflattenFromString(it) == me } == true
        }

        /** The phone was released: switch the guard off so the app can be removed. */
        fun stop() { instance?.disableSelf(); instance = null }

        private fun report(c: Context) {
            val app = c.applicationContext
            thread { try { Sync.reportGuard(app) } catch (_: Exception) { } } // the next heartbeat says it again
        }

        private fun tellParent(c: Context) {
            val now = SystemClock.elapsedRealtime()
            if (now - lastAlert < ALERT_EVERY_MS) return
            lastAlert = now
            val app = c.applicationContext
            thread { try { Api.call(app, "POST", "/device/removal-attempts", org.json.JSONObject()) } catch (_: Exception) { lastAlert = -ALERT_EVERY_MS; Store.log(app, "could not tell your parent about a removal attempt") } }
        }
    }
}
