package com.familyguard.child

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.BatteryManager
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.time.Instant

/** Battery level and charging state from the sticky system broadcast. Unknown stays null; it is never guessed. */
object Battery {
    data class Reading(val percent: Int?, val charging: Boolean?)

    fun read(c: Context): Reading {
        val i = c.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return Reading(null, null)
        val pct = FindRules.percent(i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), i.getIntExtra(BatteryManager.EXTRA_SCALE, -1))
        val st = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val charging = if (st < 0) null else st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL
        return Reading(pct, charging)
    }
}

/**
 * Lost mode as the child's phone knows it. It is always visible (banner in the app and a permanent notification) and
 * ends on its own at the end time, with or without a connection. The server's signed state restores it after a restart.
 */
object LostMode {
    const val NOTIF_ID = 4202
    const val CHANNEL = "lost_mode"

    fun active(c: Context, now: Long = System.currentTimeMillis()) = FindRules.lostActive(Store.lostUntil(c), now)

    fun enable(c: Context, message: String?, contact: String?, untilMs: Long) {
        Store.setLost(c, untilMs, message, contact)
        show(c, message, contact)
    }

    fun disable(c: Context) {
        Store.clearLost(c)
        c.getSystemService(NotificationManager::class.java)?.cancel(NOTIF_ID)
    }

    /** Called every sync pass: lets an expired lost mode end by itself, and brings the notification back if it was dismissed. */
    fun tick(c: Context, now: Long = System.currentTimeMillis()) {
        if (Store.lostUntil(c) <= 0) return
        if (active(c, now)) show(c, Store.lostMessage(c), Store.lostContact(c)) else disable(c)
    }

    /** Apply the server's signed state (already verified by the caller). */
    fun applyServer(c: Context, state: JSONObject) {
        if (!state.optBoolean("active", false)) { disable(c); return }
        val until = runCatching { Instant.parse(state.getString("until")).toEpochMilli() }.getOrNull() ?: return
        // org.json turns a JSON null into the text "null" with optString, so check for null first.
        fun text(k: String) = if (state.isNull(k)) null else state.optString(k).ifBlank { null }
        enable(c, text("message"), text("contactPhone"), until)
    }

    private fun show(c: Context, message: String?, contact: String?) {
        val nm = c.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Lost mode", NotificationManager.IMPORTANCE_HIGH))
        val open = PendingIntent.getActivity(c, 0, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val text = buildString {
            append(message ?: "Your family turned on lost mode for this phone.")
            if (contact != null) append(" Call $contact.")
        }
        nm.notify(NOTIF_ID, Notification.Builder(c, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_alert).setContentTitle("Lost mode is on")
            .setContentText(text).setStyle(Notification.BigTextStyle().bigText(text + " This phone is also sharing its location with your family until lost mode ends."))
            .setOngoing(true).setContentIntent(open).build())
    }
}

/**
 * "Last words" when the phone is switched off. Android announces a shutdown a moment before it happens, so this is best
 * effort: the position is saved first (so it still gets sent at the next start if the network is already gone), then a
 * send is attempted for about 2.5 seconds. It uses the last known position, never starts GPS, and only exists while location
 * sharing or lost mode is on, the same rule as every other location.
 */
object ShutdownFix {
    /** Called from the shutdown broadcast. Never throws. */
    fun capture(c: Context) {
        runCatching {
            if (!Store.isPaired(c) || !LocationReporter.hasFineLocation(c)) return
            val sharing = Store.policy(c)?.optBoolean("locationSharingEnabled", false) == true
            val reason = FindRules.shutdownReason(sharing, LostMode.active(c)) ?: return
            val fix = LocationReporter.fetchOne(c, 60 * 60_000L) ?: return
            val entry = JSONObject().put("latitude", fix.latitude).put("longitude", fix.longitude)
                .put("capturedAt", Instant.ofEpochMilli(System.currentTimeMillis()).toString()).put("reason", reason)
            fix.accuracyM?.let { entry.put("accuracyM", it.toDouble()) }
            Battery.read(c).percent?.let { entry.put("batteryPercent", it) }
            Store.setPendingShutdown(c, entry.toString()) // survives the shutdown even if the send below does not
            val t = Thread { runCatching { Sync.flushShutdownFix(c) } }
            t.start()
            t.join(2500)
        }
    }
}

class ShutdownReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) { ShutdownFix.capture(c.applicationContext) }
}

/** Rings the phone loudly even when it is on silent, with a visible notice and a Stop button. Always bounded in time. */
object Ringer {
    const val NOTIF_ID = 4203
    private const val CHANNEL = "ring"
    private val main = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private var savedVolume = -1
    private var stopAt: Runnable? = null

    /** @return true only when the sound really started. */
    @Synchronized fun start(c: Context, seconds: Int): Boolean {
        stop(c)
        val app = c.applicationContext
        return try {
            val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            savedVolume = am.getStreamVolume(AudioManager.STREAM_ALARM)
            am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            val p = MediaPlayer().apply {
                setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                setDataSource(app, uri)
                isLooping = true
                prepare()
                start()
            }
            player = p
            notice(app)
            val end = Runnable { stop(app) }
            stopAt = end
            main.postDelayed(end, seconds * 1000L)
            true
        } catch (e: Exception) {
            stop(app)
            false
        }
    }

    @Synchronized fun stop(c: Context) {
        stopAt?.let { main.removeCallbacks(it) }; stopAt = null
        runCatching { player?.stop() }; runCatching { player?.release() }; player = null
        if (savedVolume >= 0) {
            runCatching { (c.getSystemService(Context.AUDIO_SERVICE) as AudioManager).setStreamVolume(AudioManager.STREAM_ALARM, savedVolume, 0) }
            savedVolume = -1
        }
        c.getSystemService(NotificationManager::class.java)?.cancel(NOTIF_ID)
    }

    private fun notice(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Find my phone", NotificationManager.IMPORTANCE_HIGH))
        val stop = PendingIntent.getBroadcast(c, 1, Intent(c, StopRingReceiver::class.java), PendingIntent.FLAG_IMMUTABLE)
        nm.notify(NOTIF_ID, Notification.Builder(c, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle("FamilyGuard is ringing this phone")
            .setContentText("Your family asked this phone to ring so it can be found.")
            .addAction(Notification.Action.Builder(android.R.drawable.ic_media_pause, "Stop", stop).build()).setOngoing(true).build())
    }
}

class StopRingReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) { Ringer.stop(c) }
}
