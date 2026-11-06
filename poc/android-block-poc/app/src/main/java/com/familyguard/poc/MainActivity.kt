package com.familyguard.poc

import android.app.Activity
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.Calendar

class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var usage: TextView
    private lateinit var log: TextView
    private lateinit var pkgField: EditText

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 1)
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(32, 48, 32, 32) }
        fun tv() = TextView(this).also { col.addView(it) }
        fun btn(t: String, f: () -> Unit) =
            col.addView(Button(this).apply { text = t; setOnClickListener { f(); refresh() } })

        tv().apply { text = "FamilyGuard - blocking PoC"; textSize = 20f }
        status = tv()
        btn("Grant Usage access") { startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)) }
        btn("Grant Display over other apps") {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        }
        pkgField = EditText(this).apply { hint = "package, e.g. com.android.chrome"; setSingleLine() }
        col.addView(pkgField)
        btn("BLOCK") { run("BLOCK_APPLICATION") }
        btn("UNBLOCK") { run("UNBLOCK_APPLICATION") }
        btn("Stop guard service") { GuardService.stop(this) }
        tv().apply { text = "Today's usage (top 8):"; textSize = 16f; setPadding(0, 24, 0, 0) }
        usage = tv()
        tv().apply { text = "Command log:"; textSize = 16f; setPadding(0, 24, 0, 0) }
        log = tv()
        setContentView(ScrollView(this).apply { addView(col) })
    }

    private fun run(type: String) {
        val pkg = pkgField.text.toString().trim()
        if (pkg.isEmpty()) return
        val id = "ui-" + System.currentTimeMillis() % 100000
        Store.log(this, "[$id] RECEIVED $type $pkg")
        val r = if (type == "BLOCK_APPLICATION") Enforcement.block(this, pkg) else Enforcement.unblock(this, pkg)
        Store.log(this, "[$id] " + (if (r.ok) "EXECUTED" else "FAILED") + " tier=" + r.tier + " " + r.detail)
    }

    override fun onResume() { super.onResume(); refresh() }

    private fun refresh() {
        val owner = Enforcement.isDeviceOwner(this)
        status.text = "Device Owner (Tier B, real suspension): $owner\n" +
            "Usage access: ${Enforcement.hasUsageAccess(this)}\n" +
            "Overlay permission (Tier A): ${Enforcement.hasOverlay(this)}\n" +
            "Guard service running: ${GuardService.running}\n" +
            "Active tier: " + (if (owner) "B - strong enforcement" else "A - soft enforcement (bypassable)") + "\n" +
            "Locally blocked list: ${Store.blocked(this)}"
        usage.text = if (Enforcement.hasUsageAccess(this)) topUsage() else "(grant usage access)"
        log.text = Store.logText(this)
    }

    private fun topUsage(): String {
        val usm = getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val start = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
        }.timeInMillis
        val m = usm.queryAndAggregateUsageStats(start, System.currentTimeMillis())
        return m.values.filter { it.totalTimeInForeground > 0 }
            .sortedByDescending { it.totalTimeInForeground }.take(8)
            .joinToString("\n") { "${it.packageName}  ${it.totalTimeInForeground / 60000} min" }
            .ifEmpty { "(no data yet)" }
    }
}
