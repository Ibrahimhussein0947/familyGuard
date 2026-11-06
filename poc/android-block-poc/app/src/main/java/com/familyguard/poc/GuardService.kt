package com.familyguard.poc

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Tier A enforcement: visible foreground service watching the foreground app via UsageEvents
 * and covering blocked apps with an overlay. Bypassable (force-stop, revoke permission);
 * the UI reports this honestly.
 */
class GuardService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var overlay: View? = null
    private var fg: String? = null
    private var lastQuery = 0L

    private val tick = object : Runnable {
        override fun run() {
            try { poll() } catch (e: Exception) { Store.log(this@GuardService, "GUARD error " + e.javaClass.simpleName) }
            handler.postDelayed(this, 500)
        }
    }

    override fun onBind(i: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("guard", "Parental controls", NotificationManager.IMPORTANCE_LOW))
        val n = Notification.Builder(this, "guard")
            .setContentTitle("FamilyGuard is active")
            .setContentText("Parental restrictions are being enforced on this device")
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)
            .build()
        startForeground(1, n)
        lastQuery = System.currentTimeMillis() - 5000
        handler.post(tick)
    }

    private fun poll() {
        val usm = getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val now = System.currentTimeMillis()
        val ev = usm.queryEvents(lastQuery, now)
        val e = UsageEvents.Event()
        while (ev.hasNextEvent()) {
            ev.getNextEvent(e)
            if (e.eventType == UsageEvents.Event.ACTIVITY_RESUMED) fg = e.packageName
        }
        lastQuery = now
        val blocked = Store.blocked(this)
        val cur = fg
        if (cur != null && cur in blocked) show(cur) else hide()
    }

    private fun show(pkg: String) {
        if (overlay != null || !Enforcement.hasOverlay(this)) return
        val wm = getSystemService(WindowManager::class.java)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0B1F3A"))
            setPadding(48, 48, 48, 48)
            addView(TextView(context).apply {
                text = "This app is blocked by your parent"; textSize = 22f
                setTextColor(Color.WHITE); gravity = Gravity.CENTER
            })
            addView(TextView(context).apply {
                text = pkg; textSize = 13f; setTextColor(Color.LTGRAY)
                gravity = Gravity.CENTER; setPadding(0, 16, 0, 32)
            })
            addView(Button(context).apply {
                text = "Go to home screen"
                setOnClickListener {
                    startActivity(
                        Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                    fg = null
                    hide()
                }
            })
        }
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.OPAQUE
        )
        wm.addView(root, lp)
        overlay = root
        Store.log(this, "GUARD overlay shown for $pkg")
    }

    private fun hide() {
        overlay?.let { getSystemService(WindowManager::class.java).removeView(it) }
        overlay = null
    }

    override fun onDestroy() {
        handler.removeCallbacks(tick)
        hide()
        running = false
        super.onDestroy()
    }

    companion object {
        @Volatile var running = false
        fun start(c: Context) { c.startForegroundService(Intent(c, GuardService::class.java)) }
        fun stop(c: Context) { c.stopService(Intent(c, GuardService::class.java)) }
    }
}
