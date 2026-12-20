package com.familyguard.child

import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import java.io.File
import kotlin.concurrent.thread

/**
 * Takes the photo or records the video the parent asked for, in full view: a live preview, plain words about who asked, a Stop button,
 * and Android's own camera indicator. There is no hidden path. Video has no sound (the microphone is never opened). The file is sent
 * to the parent over HTTPS, checked against its checksum on the server, and deleted from this phone as soon as it has been sent.
 */
class CaptureActivity : ComponentActivity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var req: CaptureRequest
    private lateinit var id: String
    private lateinit var status: TextView
    private lateinit var preview: PreviewView
    private var provider: ProcessCameraProvider? = null
    private var recording: Recording? = null
    private var outFile: File? = null
    private var finished = false
    private var startedAt = 0L

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        id = intent.getStringExtra("id") ?: run { finish(); return }
        val mine = RemoteCamera.launched(id)
        if (mine == null) { finish(); return } // not a request this phone is carrying out
        req = mine
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        preview = PreviewView(this)
        status = TextView(this).apply { setTextColor(Color.WHITE); textSize = 18f; setPadding(32, 24, 32, 24); setBackgroundColor(Color.argb(190, 0, 0, 0)) }
        val stop = Button(this).apply { text = "Stop"; setOnClickListener { end(false, "STOPPED_BY_CHILD") } }
        val bar = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; addView(status); addView(stop) }
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(preview, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            addView(bar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP))
        }
        setContentView(root)
        Ui.applyInsets(bar)
        say("FamilyGuard is using the camera.\n${req.by} asked for ${if (req.kind == CaptureKind.PHOTO) "a photo" else "a ${req.seconds}-second video (no sound)"}. It will be sent to your family. Press Stop to cancel.")

        if (!RemoteCamera.consent(this) || !RemoteCamera.hasPermission(this)) { end(false, if (!RemoteCamera.consent(this)) "CONSENT_OFF" else "CAMERA_PERMISSION_MISSING"); return }
        // Whatever happens, this screen does not stay open for ever.
        main.postDelayed({ end(false, "CAMERA_TIMEOUT") }, (if (req.kind == CaptureKind.VIDEO) req.seconds * 1000L else 0L) + 40_000L)
        ProcessCameraProvider.getInstance(this).also { f ->
            f.addListener({
                try { provider = f.get(); bind() } catch (e: Exception) { end(false, "CAPTURE_FAILED") }
            }, ContextCompat.getMainExecutor(this))
        }
    }

    private fun say(t: String) { status.text = t }

    private fun bind() {
        val p = provider ?: return
        val selector = if (req.facing == Facing.FRONT) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
        val pv = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
        p.unbindAll()
        try {
            if (req.kind == CaptureKind.PHOTO) {
                val ic = ImageCapture.Builder().setJpegQuality(85)
                    .setResolutionSelector(ResolutionSelector.Builder().setResolutionStrategy(ResolutionStrategy(android.util.Size(1600, 1200), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)).build()).build()
                p.bindToLifecycle(this, selector, pv, ic)
                main.postDelayed({ takePhoto(ic) }, 1500) // a moment for focus and exposure, and for the child to see what is happening
            } else {
                val rec = Recorder.Builder().setQualitySelector(QualitySelector.from(Quality.SD, FallbackStrategy.lowerQualityOrHigherThan(Quality.SD))).build()
                val vc = VideoCapture.withOutput(rec)
                p.bindToLifecycle(this, selector, pv, vc)
                main.postDelayed({ record(vc) }, 800)
            }
        } catch (e: Exception) {
            end(false, if (e.message?.contains("in use", true) == true) "CAMERA_IN_USE" else "CAPTURE_FAILED")
        }
    }

    private fun takePhoto(ic: ImageCapture) {
        if (finished) return
        val f = File(cacheDir, "cap_$id.jpg").also { outFile = it }
        say("Taking the photo…")
        ic.takePicture(ImageCapture.OutputFileOptions.Builder(f).build(), ContextCompat.getMainExecutor(this), object : ImageCapture.OnImageSavedCallback {
            override fun onImageSaved(r: ImageCapture.OutputFileResults) { send(0) }
            override fun onError(e: ImageCaptureException) { end(false, "CAPTURE_FAILED") }
        })
    }

    private fun record(vc: VideoCapture<Recorder>) {
        if (finished) return
        val f = File(cacheDir, "cap_$id.mp4").also { outFile = it }
        startedAt = System.currentTimeMillis()
        try {
            recording = vc.output.prepareRecording(this, FileOutputOptions.Builder(f).build()) // no withAudioEnabled(): the microphone is never used
                .start(ContextCompat.getMainExecutor(this)) { ev ->
                    if (ev is VideoRecordEvent.Finalize) {
                        if (ev.hasError() && ev.error != VideoRecordEvent.Finalize.ERROR_NONE && ev.error != VideoRecordEvent.Finalize.ERROR_DURATION_LIMIT_REACHED) end(false, "CAPTURE_FAILED")
                        else send(System.currentTimeMillis() - startedAt)
                    }
                }
        } catch (e: Exception) { end(false, "CAPTURE_FAILED"); return }
        tick()
        main.postDelayed({ recording?.stop() }, req.seconds * 1000L)
    }

    private fun tick() {
        if (finished || recording == null) return
        val left = req.seconds - (System.currentTimeMillis() - startedAt) / 1000
        if (left >= 0) say("Recording… $left s left (no sound).\n${req.by} asked for this video. Press Stop to cancel.")
        main.postDelayed({ tick() }, 500)
    }

    /** Hands the file to the upload and closes the camera, so the indicator goes off as soon as the capture itself is done. */
    private fun send(durationMs: Long) {
        if (finished) return
        val f = outFile
        if (f == null || !f.exists() || f.length() == 0L) { end(false, "CAPTURE_FAILED"); return }
        finished = true
        main.removeCallbacksAndMessages(null)
        provider?.unbindAll()
        say("Sending to your family…")
        val app = applicationContext
        thread {
            var ok = false; var code = "UPLOAD_FAILED"
            try {
                val bytes = f.readBytes()
                val sum = Hex.sha256(bytes)
                val path = "/device/remote-media/$id?sha256=$sum" + if (req.kind == CaptureKind.VIDEO) "&durationMs=$durationMs" else ""
                var tries = 0
                while (!ok && tries < 3) {
                    tries++
                    try { Api.uploadFile(app, path, "media", if (req.kind == CaptureKind.PHOTO) "photo.jpg" else "video.mp4", bytes); ok = true }
                    catch (e: ApiException) { if (e.status in 400..499 && e.status != 401 && e.status != 429) break; Thread.sleep(2000) } // refused for good: do not retry
                    catch (e: java.io.IOException) { Thread.sleep(2000) }
                }
            } catch (e: Exception) { code = "UPLOAD_FAILED" } finally { f.delete() } // never kept on the phone
            if (ok) RemoteCamera.succeeded(app, id, req) else RemoteCamera.fail(app, id, req, code)
            main.post { say(if (ok) "Sent." else "Could not be sent."); main.postDelayed({ finish() }, 1200) }
        }
    }

    private fun end(ok: Boolean, code: String) {
        if (finished) return
        finished = true
        main.removeCallbacksAndMessages(null)
        runCatching { recording?.stop() }
        runCatching { provider?.unbindAll() }
        outFile?.delete()
        RemoteCamera.fail(applicationContext, id, req, code)
        finish()
    }

    @Deprecated("Back means Stop")
    override fun onBackPressed() { end(false, "STOPPED_BY_CHILD") }

    override fun onStop() {
        super.onStop()
        // Leaving the screen while it is still working cancels it; once it is sending, the upload carries on without the screen.
        if (!finished && ::req.isInitialized) end(false, "STOPPED_BY_CHILD")
    }
}
