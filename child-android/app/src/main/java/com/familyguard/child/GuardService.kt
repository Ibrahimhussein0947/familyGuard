package com.familyguard.child

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.time.ZoneId
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/**
 * Always-visible foreground service while the device is paired. It (1) polls the backend for commands and
 * (2) watches the foreground app and covers it with a block screen when the signed policy says it must be
 * blocked: a blocked app (Tier A), a daily limit, bedtime, school or study time. The notification is permanent:
 * there is no hidden mode.
 */
class GuardService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var bgThread: HandlerThread
    private lateinit var bg: Handler
    private var net: ScheduledExecutorService? = null

    // Only touched on the main thread:
    private var overlay: View? = null
    private var overlayKey: String? = null

    // Only touched on the background thread:
    private var fg: String? = null
    private var lastQuery = 0L
    private var engine: PolicyEngine? = null
    private var engineSrc: String? = null
    private var usage: Map<String, Long> = emptyMap()
    private var usageAt = 0L
    private var essentials: Set<String> = emptySet()
    private var essentialsAt = 0L

    private val tick = object : Runnable {
        override fun run() {
            try { poll() } catch (e: Exception) { Store.log(this@GuardService, "guard error " + e.javaClass.simpleName) }
            try { Announcements.check(this@GuardService) } catch (e: Exception) { Store.log(this@GuardService, "message error " + e.javaClass.simpleName) }
            try { DataLimit.check(this@GuardService) } catch (e: Exception) { Store.log(this@GuardService, "data limit error " + e.javaClass.simpleName) }
            bg.postDelayed(this, 500)
        }
    }

    override fun onBind(i: Intent?): IBinder? = null

    private val shutdownReceiver = ShutdownReceiver()
    private val dangerReceiver = DangerSms.Receiver()

    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("guard", "Parental controls", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, "guard")
            .setContentTitle("FamilyGuard is active")
            .setContentText("Your parent can see app usage and set restrictions. Tap to see what is shared.")
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        startForeground(1, n)
        running = true
        // Not declared in the manifest: Android only delivers the shutdown broadcast to a receiver that is registered while the app runs.
        runCatching { registerReceiver(shutdownReceiver, IntentFilter(Intent.ACTION_SHUTDOWN).apply { addAction("android.intent.action.QUICKBOOT_POWEROFF") }) }
        runCatching { registerReceiver(dangerReceiver, IntentFilter(Intent.ACTION_SCREEN_ON).apply { addAction(Intent.ACTION_SCREEN_OFF) }) }
        Push.refreshToken(this)
        bgThread = HandlerThread("fg-guard").also { it.start() }
        bg = Handler(bgThread.looper)
        lastQuery = System.currentTimeMillis() - 5000
        bg.post(tick)
        net = Executors.newSingleThreadScheduledExecutor().also {
            it.scheduleWithFixedDelay({
                try { Sync.runOnce(this) } catch (e: Exception) { Store.log(this, "sync crashed: ${e.javaClass.simpleName}") }
                if (!Store.isPaired(this)) main.post { stopSelf() }
            }, 1, 15, TimeUnit.SECONDS)
        }
    }

    private fun poll() {
        if (!Enforcement.hasUsageAccess(this)) { render(null, null); return }
        val now = System.currentTimeMillis()

        // 1. Which app is in front?
        val usm = getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val ev = usm.queryEvents(lastQuery, now)
        val e = UsageEvents.Event()
        while (ev.hasNextEvent()) {
            ev.getNextEvent(e)
            if (e.eventType == UsageEvents.Event.ACTIVITY_RESUMED) fg = e.packageName
        }
        lastQuery = now
        val cur = fg ?: run { render(null, null); return }

        // 2. Rebuild the rule engine only when the stored policy changed.
        val src = Store.policyRaw(this)
        if (src != engineSrc) {
            engineSrc = src
            engine = src?.let { runCatching { PolicyEngine(org.json.JSONObject(it), ZoneId.systemDefault()) }.getOrNull() }
        }
        if (now - essentialsAt > 60_000) { essentials = Device.essentialPackages(this); essentialsAt = now }

        // 3. Explicit app block (Tier A; on Device Owner phones the OS already suspended it).
        // Settings counts as essential only because it declares a fallback home screen; a parent's block still applies.
        if (!Enforcement.isDeviceOwner(this) && cur in Store.blocked(this) && (cur == SETTINGS_PKG || cur !in essentials)) {
            if (cur == SETTINGS_PKG) { fg = null; sendHome(cur); return }
            render(Block("APP_BLOCKED", "This app is blocked by your parent", cur), cur); return
        }

        // A newly installed or reinstalled app waits for the parent, on every kind of phone.
        if (cur !in essentials && Device.isHeld(this, cur, Device.approvedApps(Store.policy(this)))) {
            render(Block("APP_BLOCKED", "Your parent has to allow this app first", cur), cur); return
        }

        // 4. Limits and schedules. Usage is re-read every 20 s; time since then is added to the foreground app.
        val eng = engine
        if (eng == null || !eng.hasRules) { render(null, null); return }
        if (now - usageAt > 20_000) {
            usage = Device.usageForDay(this, 0).associate { it.pkg to it.foregroundMs }
            usageAt = now
        }
        val live = if (cur in essentials) usage else usage + (cur to ((usage[cur] ?: 0L) + (now - usageAt)))
        val trusted = now + Store.clockSkewMs(this) // server-corrected time so changing the device clock does not skip bedtime
        val block = eng.check(cur, trusted, live, { Device.categoryOf(this, it) }, { it in essentials })
        render(block, cur)
    }

    /** Called on the background thread; all view work is posted to the main thread. */
    private fun render(block: Block?, pkg: String?) {
        main.post {
            val key = if (block == null) null else block.code + ":" + pkg
            if (key == overlayKey) return@post
            hide()
            if (block != null && pkg != null) show(block, pkg)
        }
    }

    /**
     * Android hides our block screen over Settings (it refuses overlays there), so a blocked Settings is left
     * instead. Starting the home screen from the background is allowed because we hold the overlay permission.
     */
    private fun sendHome(pkg: String) {
        main.post {
            if (!Enforcement.hasOverlay(this)) return@post
            hide()
            startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            Toast.makeText(this, "This app is blocked by your parent", Toast.LENGTH_LONG).show()
            Store.log(this, "sent to home screen from blocked $pkg")
        }
    }

    private fun show(block: Block, pkg: String) {
        if (!Enforcement.hasOverlay(this)) return
        val wm = getSystemService(WindowManager::class.java)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0B1F3A"))
            setPadding(48, 48, 48, 48)
            addView(TextView(context).apply {
                text = block.title; textSize = 22f
                setTextColor(Color.WHITE); gravity = Gravity.CENTER
            })
            addView(TextView(context).apply {
                text = if (block.code == "APP_BLOCKED") pkg else block.detail
                textSize = 14f; setTextColor(Color.LTGRAY)
                gravity = Gravity.CENTER; setPadding(0, 16, 0, 32)
            })
            addView(Button(context).apply {
                text = "Go to home screen"
                setOnClickListener {
                    startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    bg.post { fg = null }
                    hide()
                }
            })
            if (block.code != "APP_BLOCKED") addView(Button(context).apply {
                text = "Ask for more time"
                setOnClickListener {
                    startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    hide()
                }
            })
            if (block.code.endsWith("LIMIT") && Store.policy(context)?.optBoolean("learnEnabled", false) == true) addView(Button(context).apply {
                text = "Learn to earn time"
                setOnClickListener {
                    startActivity(Intent(context, LearnActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    hide()
                }
            })
            // Extra minutes only lift daily limits, so the questions are not offered at bedtime or school time.
            if (block.code.endsWith("LIMIT") && ExtrasRules.quizEnabled(Store.policy(context))) addView(Button(context).apply {
                text = "Answer 5 questions for 10 minutes"
                setOnClickListener {
                    startActivity(Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_QUIZ, true)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                    hide()
                }
            })
            // For when no parent can be reached: staff can pause schedules and limits for a short while.
            if (block.code != "APP_BLOCKED") addView(Button(context).apply {
                text = "Ask support for a break"
                setOnClickListener {
                    startActivity(Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_ASK_SUPPORT, true)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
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
        overlayKey = block.code + ":" + pkg
        Store.log(this, "block screen (${block.code}) shown over $pkg")
    }

    private fun hide() {
        overlay?.let { runCatching { getSystemService(WindowManager::class.java).removeView(it) } }
        overlay = null
        overlayKey = null
    }

    override fun onDestroy() {
        runCatching { unregisterReceiver(shutdownReceiver) }
        runCatching { unregisterReceiver(dangerReceiver) }
        bg.removeCallbacksAndMessages(null)
        bgThread.quitSafely()
        net?.shutdownNow()
        hide()
        running = false
        super.onDestroy()
    }

    companion object {
        private const val SETTINGS_PKG = "com.android.settings"
        @Volatile var running = false
        fun start(c: Context) { c.startForegroundService(Intent(c, GuardService::class.java)) }
        /** Background starts can be refused by the OS; never crash the caller. */
        fun startSafely(c: Context) { runCatching { start(c) } }
        fun stop(c: Context) { c.stopService(Intent(c, GuardService::class.java)) }
    }
}
