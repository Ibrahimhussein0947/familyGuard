package com.familyguard.child

import android.graphics.BitmapFactory
import android.net.Uri
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.MediaController
import android.widget.VideoView
import android.os.Bundle
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/** The class library: videos, pictures, recordings and reading that the school material team published for this class. */
class LibraryActivity : LearnScreen() {
    private var open = false

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        load()
    }

    private fun load() {
        page("My Class Library")
        call("GET", "/device/learn/library", null) { show(it) }
    }

    private fun show(data: JSONObject) {
        open = false
        page("Grade ${data.getInt("grade")} library")
        val folders = data.getJSONArray("folders")
        if (folders.length() == 0) note("There is nothing for your class yet.")
        for (i in 0 until folders.length()) {
            val folder = folders.getJSONObject(i)
            col.addView(Ui.heading(this, folder.getString("name")))
            if (!folder.isNull("about")) note(folder.getString("about"))
            val items = folder.getJSONArray("items")
            for (j in 0 until items.length()) {
                val item = items.getJSONObject(j)
                val kind = when (item.getString("category")) { "VIDEO" -> "Video"; "AUDIO" -> "Listen"; "PICTURE" -> "Picture"; else -> "Read" }
                val done = if (item.getBoolean("studied")) "✓ " else ""
                col.addView(Ui.button(this, "$done$kind: ${item.getString("title")}", Ui.Kind.QUIET) { lesson(item.getString("id")) })
            }
        }
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
    }

    // asking for the lesson also renews the sign-in, which the player then uses
    private fun lesson(id: String) = call("GET", "/device/learn/library/$id", null) { showLesson(it) }

    private fun showLesson(item: JSONObject) {
        open = true
        val id = item.getString("id")
        page(item.getString("title"))
        val media = "/device/learn/library/$id/media"
        if (item.getBoolean("media")) {
            if (item.getString("category") == "PICTURE") picture(media) else player(media, item.getString("category") == "VIDEO")
        }
        val text = item.getString("text")
        if (text.isNotBlank()) {
            answerView(text)
            if (item.getBoolean("cut")) note("This is the first part of a long text.")
        }
        if (!item.isNull("source")) note("From: ${item.getString("source")}")
        col.addView(Ui.button(this, "I have studied this") {
            call("POST", "/device/learn/library/$id/studied", JSONObject()) { load() }
        })
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { voice.stop(); load() })
    }

    private fun player(path: String, video: Boolean) {
        val view = VideoView(this)
        val height = if (video) (resources.displayMetrics.widthPixels * 9 / 16) else (80 * resources.displayMetrics.density).toInt()
        col.addView(view, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, height))
        val controls = MediaController(this)
        controls.setAnchorView(view)
        view.setMediaController(controls)
        view.setVideoURI(Uri.parse(BuildConfig.API_BASE + path), mapOf("Authorization" to "Bearer ${SecretStore.get(this, "access")}"))
        view.setOnPreparedListener { view.seekTo(1); controls.show() }
        view.setOnErrorListener { _, _, _ -> note("This could not be played. Go back and try again."); true }
    }

    /** Fetched to a temporary file, then shrunk to the screen so a large poster does not run out of memory. */
    private fun picture(path: String) {
        val view = ImageView(this).apply { adjustViewBounds = true }
        col.addView(view)
        val token = SecretStore.get(this, "access")
        val width = resources.displayMetrics.widthPixels
        thread {
            val bitmap = runCatching {
                val file = File(cacheDir, "lesson-picture")
                val conn = URL(BuildConfig.API_BASE + path).openConnection() as HttpURLConnection
                try {
                    conn.setRequestProperty("Authorization", "Bearer $token")
                    conn.inputStream.use { input -> file.outputStream().use { input.copyTo(it) } }
                } finally {
                    conn.disconnect()
                }
                val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(file.path, size)
                var sample = 1
                while (size.outWidth / (sample * 2) >= width) sample *= 2
                BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }).also { file.delete() }
            }.getOrNull()
            runOnUiThread { if (bitmap != null) view.setImageBitmap(bitmap) else note("The picture could not be loaded.") }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (open) { voice.stop(); load() } else @Suppress("DEPRECATION") super.onBackPressed()
    }
}
