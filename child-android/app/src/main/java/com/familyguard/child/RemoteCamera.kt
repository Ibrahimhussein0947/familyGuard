package com.familyguard.child

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Remote camera on the phone. The child's own switch (consent) is what allows it; the parent's setting alone never opens the camera.
 * A request is carried out on screen (CaptureActivity), so the child sees it and Android shows its camera indicator. It can never
 * run hidden, and the child can read every request below and switch the feature off at any time (the parent is then told).
 */
object RemoteCamera {
    private const val CHANNEL = "camera"
    private const val NOTIF_ID = 4311
    private fun p(c: Context) = c.getSharedPreferences("fg_camera", Context.MODE_PRIVATE)

    // ── the child's switch, and what the phone has ──
    fun consent(c: Context) = p(c).getBoolean("consent", false)
    fun setConsent(c: Context, on: Boolean) {
        p(c).edit().putBoolean("consent", on).commit()
        thread { runCatching { Sync.reportCamera(c) } } // tell the server now, so the parent sees it (and is told when it goes off)
    }
    fun hasPermission(c: Context) = c.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    private fun facings(c: Context): Set<Int> = runCatching {
        val m = c.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        m.cameraIdList.mapNotNull { m.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) }.toSet()
    }.getOrDefault(emptySet())
    fun hasFront(c: Context) = facings(c).contains(CameraCharacteristics.LENS_FACING_FRONT)
    fun hasBack(c: Context) = facings(c).contains(CameraCharacteristics.LENS_FACING_BACK)

    /** Added to every heartbeat. This is how the parent app knows what is possible without guessing. */
    fun heartbeat(c: Context, hb: JSONObject) {
        hb.put("cameraConsent", consent(c)).put("cameraPermission", hasPermission(c)).put("cameraFront", hasFront(c)).put("cameraBack", hasBack(c))
    }

    // ── history the child can read ──
    fun history(c: Context): List<HistoryEntry> = CaptureHistory.read(p(c).getString("history", null))
    private fun record(c: Context, req: CaptureRequest, outcome: String) {
        synchronized(this) {
            p(c).edit().putString("history", CaptureHistory.add(p(c).getString("history", null), HistoryEntry(System.currentTimeMillis(), req.kind, req.facing, req.by, outcome))).commit()
        }
    }
    fun clear(c: Context) { p(c).edit().clear().commit() }

    // ── one capture at a time ──
    class Session(val id: String, val req: CaptureRequest) {
        @Volatile var started = false
        @Volatile var done = false
    }
    @Volatile var session: Session? = null

    private fun startedAt(c: Context, id: String): Long? = if (p(c).contains("start_$id")) p(c).getLong("start_$id", 0L) else null

    /** Called from the sync pass for a CAPTURE_PHOTO or RECORD_VIDEO command whose signature was already verified. Never blocks the pass. */
    fun onCommand(c: Context, cmd: JSONObject) {
        val id = cmd.getString("id")
        val type = cmd.optString("type")
        val policy = Store.policy(c)
        val req = CaptureRequest.parse(type, cmd.optJSONObject("payload"), RemoteCameraPolicy.maxSeconds(policy))
        val now = System.currentTimeMillis()
        when (CaptureGuard.decide(startedAt(c, id), now, req?.seconds ?: CaptureRequest.DEFAULT_SECONDS)) {
            CaptureGuard.Verdict.IN_PROGRESS -> return // the same request comes back on every pass until it is finished
            CaptureGuard.Verdict.INTERRUPTED -> { fail(c, id, req, "INTERRUPTED"); return }
            CaptureGuard.Verdict.START -> Unit
        }
        if (!Sync.reportReceived(c, id)) return
        if (req == null) { fail(c, id, null, "BAD_PAYLOAD"); return }
        val refusal = CaptureGate.refusal(RemoteCameraPolicy.enabled(policy), consent(c), hasPermission(c), hasFront(c), hasBack(c), req.facing)
        if (refusal != null) { fail(c, id, req, refusal); return }
        val s = Session(id, req)
        synchronized(this) {
            if (session != null) { fail(c, id, req, "CAMERA_IN_USE"); return }
            session = s
            p(c).edit().putLong("start_$id", now).commit()
        }
        thread { launch(c.applicationContext, s) }
    }

    /** Opens the capture screen. If Android will not start it from the background, the child gets a notice to tap instead. */
    private fun launch(c: Context, s: Session) {
        val intent = Intent(c, CaptureActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
            .putExtra("id", s.id).putExtra("kind", s.req.kind.name).putExtra("facing", s.req.facing.name).putExtra("seconds", s.req.seconds).putExtra("by", s.req.by)
        runCatching { c.startActivity(intent) }
        if (waitStarted(s, 6_000)) return
        noticeToTap(c, s, intent)
        if (waitStarted(s, 30_000)) { c.getSystemService(NotificationManager::class.java)?.cancel(NOTIF_ID); return }
        c.getSystemService(NotificationManager::class.java)?.cancel(NOTIF_ID)
        if (!s.done) fail(c, s.id, s.req, "BLOCKED_BY_ANDROID")
    }

    private fun waitStarted(s: Session, ms: Long): Boolean {
        val end = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < end) {
            if (s.started || s.done) return true
            Thread.sleep(200)
        }
        return s.started || s.done
    }

    private fun noticeToTap(c: Context, s: Session, open: Intent) {
        val nm = c.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Camera requests", NotificationManager.IMPORTANCE_HIGH))
        val pi = PendingIntent.getActivity(c, 7, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val what = if (s.req.kind == CaptureKind.PHOTO) "a photo" else "a short video"
        nm.notify(NOTIF_ID, Notification.Builder(c, CHANNEL).setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle("${s.req.by} asked this phone for $what")
            .setContentText("Tap to open the camera. You will see everything it records.")
            .setContentIntent(pi).setFullScreenIntent(pi, true).setAutoCancel(true).setTimeoutAfter(40_000).build())
    }

    /** The capture screen is up. */
    fun launched(id: String): CaptureRequest? = session?.takeIf { it.id == id }?.also { it.started = true }?.req

    /** Ends a request with a failure: tells the parent why, and keeps a line for the child. Safe to call from any thread. */
    fun fail(c: Context, id: String, req: CaptureRequest?, code: String) {
        end(c, id, req, false, code)
    }

    fun succeeded(c: Context, id: String, req: CaptureRequest) {
        end(c, id, req, true, if (req.kind == CaptureKind.PHOTO) "PHOTO_TAKEN" else "VIDEO_RECORDED")
    }

    private fun end(c: Context, id: String, req: CaptureRequest?, ok: Boolean, code: String) {
        val app = c.applicationContext
        synchronized(this) {
            session?.takeIf { it.id == id }?.done = true
            if (session?.id == id) session = null
            p(app).edit().remove("start_$id").commit()
        }
        req?.let { record(app, it, if (ok) "SENT" else "FAILED:$code") }
        thread {
            runCatching {
                Sync.complete(app, id, ok, code)
            }
        }
    }

    /** Called when the child turns the policy on but has not decided yet: a quiet notice, not a request. */
    fun noticePolicyOn(c: Context) {
        if (consent(c)) return
        val nm = c.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel("camera_setting", "Remote camera", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(c, 8, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        nm.notify(NOTIF_ID + 1, Notification.Builder(c, "camera_setting").setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle("Your parent turned on the remote camera")
            .setContentText("Nothing happens until you allow it in FamilyGuard. Open the app to read what it does and decide.")
            .setContentIntent(open).setAutoCancel(true).build())
    }
}
