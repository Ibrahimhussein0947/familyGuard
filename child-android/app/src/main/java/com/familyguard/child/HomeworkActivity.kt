package com.familyguard.child

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.widget.ImageView
import android.widget.Toast
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.concurrent.thread

/** Homework photos and the child's own documents ("docs" extra). Both need the parent's permission. */
class HomeworkActivity : LearnScreen() {
    private var photo: ByteArray? = null
    private var up: (() -> Unit)? = null
    private val subjects by lazy { allSubjects.filter { it.first in subjectCodes() } }
    private val allSubjects = listOf("math" to "Math", "english" to "English", "science" to "General Science", "physics" to "Physics", "chemistry" to "Chemistry", "biology" to "Biology")

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        if (intent.getBooleanExtra("docs", false)) documents() else homework()
    }

    private fun upload(path: String, fields: Map<String, String>, name: String, bytes: ByteArray, done: (JSONObject) -> Unit) {
        if (busy) return
        busy = true
        Toast.makeText(this, "Sending…", Toast.LENGTH_SHORT).show()
        thread {
            val result = runCatching { JSONObject(Api.uploadFile(this, path, "file", name, bytes, fields)) }
            runOnUiThread {
                busy = false
                if (isFinishing || isDestroyed) return@runOnUiThread
                result.onSuccess(done).onFailure { e ->
                    val said = (e as? ApiException)?.let { runCatching { JSONObject(it.body).getString("message") }.getOrNull() }
                    Toast.makeText(this, said ?: "No connection. Try again.", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    // ---- homework photos

    private fun homework() {
        up = null
        page("Homework Assistant")
        note("Take a photo of one question. Keep people and names out of the photo. It is sent to an AI service and is not saved by FamilyGuard. The AI can be wrong.")
        val subject = picker(subjects.map { it.second })
        col.addView(Ui.button(this, "Take a photo") {
            val file = File(cacheDir, "homework.jpg")
            val out = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.files", file)
            val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, out).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            // the camera permission is declared for remote camera, so Android wants it granted before this intent too
            if (checkSelfPermission(android.Manifest.permission.CAMERA) != android.content.pm.PackageManager.PERMISSION_GRANTED) requestPermissions(arrayOf(android.Manifest.permission.CAMERA), 1)
            else runCatching { startActivityForResult(intent, TAKE) }.onFailure { Toast.makeText(this, "No camera app found.", Toast.LENGTH_LONG).show() }
        })
        col.addView(Ui.button(this, "Choose a picture", Ui.Kind.QUIET) {
            startActivityForResult(Intent(Intent.ACTION_GET_CONTENT).setType("image/*"), PICK_IMAGE)
        })
        val bytes = photo ?: return backButton(null)
        col.addView(ImageView(this).apply { setImageBitmap(android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)); adjustViewBounds = true; maxHeight = 700 })
        fun send(mode: String): Unit = upload("/device/learn/homework", mapOf("subject" to subjects[subject.selectedItemPosition].first, "language" to language, "mode" to mode), "homework.jpg", bytes) {
            page(if (mode == "HINT") "A hint" else "Step by step")
            answerView(it.getString("answer"))
            note("${it.getInt("asksLeft")} questions left today.")
            if (mode == "HINT") col.addView(Ui.button(this, "I tried. Show me the steps") { send("STEPS") })
            backButton { homework() }
        }
        col.addView(Ui.button(this, "Give me a hint") { send("HINT") })
        col.addView(Ui.button(this, "Explain step by step", Ui.Kind.QUIET) { send("STEPS") })
        backButton(null)
    }

    /** Scaled down and saved again as JPEG: smaller to send, and the camera's location tags are dropped. */
    private fun shrink(uri: Uri): ByteArray? = runCatching {
        val bitmap = if (android.os.Build.VERSION.SDK_INT >= 28) {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(contentResolver, uri)) { d, info, _ ->
                d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val long = maxOf(info.size.width, info.size.height)
                if (long > 1600) d.setTargetSize(info.size.width * 1600 / long, info.size.height * 1600 / long)
            }
        } else {
            val bytes = contentResolver.openInputStream(uri)!!.use { it.readBytes() }
            android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, android.graphics.BitmapFactory.Options().apply { inSampleSize = 3 })
        }
        ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    }.getOrNull()

    // ---- my documents

    private fun documents() {
        up = null
        page("My Textbooks and Notes")
        call("GET", "/device/learn/documents", null) { showDocuments(it) }
        backButton(null)
    }

    private fun showDocuments(data: JSONObject) {
        up = null
        page("My Textbooks and Notes")
        note("Add a chapter as a PDF or text file (up to ${data.getInt("max")}). Only its text is kept, and you can delete it. Scanned pages cannot be read.")
        val docs = data.getJSONArray("documents")
        for (i in 0 until docs.length()) {
            val d = docs.getJSONObject(i)
            col.addView(Ui.button(this, "${d.getString("title")} (${d.getInt("pages")} pages)", Ui.Kind.QUIET) { document(d) })
        }
        col.addView(Ui.button(this, "Add a document") {
            startActivityForResult(Intent(Intent.ACTION_GET_CONTENT).setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("application/pdf", "text/plain")), PICK_DOC)
        })
        backButton(null)
    }

    private fun document(d: JSONObject) {
        page(d.getString("title"))
        note("Choose pages (leave empty to search the whole document for your question).")
        val from = field("From page", 1, 3).apply { inputType = android.text.InputType.TYPE_CLASS_NUMBER }
        val to = field("To page", 1, 3).apply { inputType = android.text.InputType.TYPE_CLASS_NUMBER }
        val question = field("Ask a question about it", 2, 500)
        speakButton(question)
        fun ask(mode: String, title: String) {
            val body = JSONObject().put("mode", mode).put("language", language)
            from.text.toString().toIntOrNull()?.takeIf { it in 1..200 }?.let { body.put("from", it) }
            to.text.toString().toIntOrNull()?.takeIf { it in 1..200 }?.let { body.put("to", it) }
            if (mode == "ASK") body.put("question", question.text.toString().trim())
            call("POST", "/device/learn/documents/${d.getString("id")}/ask", body) {
                page(title)
                answerView(it.getString("answer"))
                val pages = it.getJSONArray("pages")
                note("From page " + (0 until pages.length()).joinToString(", ") { i -> pages.getInt(i).toString() })
                if (it.getBoolean("cut")) note("That was too long to read at once. Choose fewer pages.")
                backButton { document(d) }
            }
        }
        col.addView(Ui.button(this, "Make a video lesson from a chapter") { chapters(d) })
        col.addView(Ui.button(this, "Answer my question") { ask("ASK", "Answer") })
        for ((mode, name) in listOf("SUMMARY" to "Summarise", "EXPLAIN" to "Explain", "CONCEPTS" to "Key ideas", "NOTES" to "Revision notes", "VOCABULARY" to "Hard words", "QUESTIONS" to "Practice questions")) {
            col.addView(Ui.button(this, name, Ui.Kind.QUIET) { ask(mode, name) })
        }
        col.addView(Ui.button(this, "Delete this document", Ui.Kind.DANGER) {
            android.app.AlertDialog.Builder(this).setTitle("Delete ${d.getString("title")}?")
                .setPositiveButton("Delete") { _, _ -> call("DELETE", "/device/learn/documents/${d.getString("id")}", null) { showDocuments(it) } }
                .setNegativeButton("Keep", null).show()
        })
        backButton { documents() }
    }

    // ---- lessons from a chapter

    private val levels = listOf("BEGINNER" to "I am a complete beginner", "BASIC" to "I know a little", "INTERMEDIATE" to "I know the basics", "ADVANCED" to "Challenge me")

    private fun chapters(d: JSONObject) {
        val id = d.getString("id")
        call("GET", "/device/learn/documents/$id/chapters", null) { data ->
            page("Video lessons")
            val lessons = data.getJSONArray("lessons")
            for (i in 0 until lessons.length()) {
                val l = lessons.getJSONObject(i)
                val state = when (l.getString("status")) { "READY" -> "Watch"; "MAKING" -> "Still being made"; else -> "Did not work" }
                col.addView(Ui.button(this, "$state: ${l.getString("title")}", Ui.Kind.QUIET) { openLesson(d, l.getString("id")) })
            }
            note("Make a new one. Choose how much you know, then a chapter. It takes a few minutes.")
            val level = picker(levels.map { it.second })
            level.setSelection(1)
            val chapters = data.getJSONArray("chapters")
            for (i in 0 until chapters.length()) {
                val c = chapters.getJSONObject(i)
                col.addView(Ui.button(this, c.getString("title")) {
                    val body = JSONObject().put("from", c.getInt("from")).put("to", c.getInt("to")).put("level", levels[level.selectedItemPosition].first)
                    call("POST", "/device/learn/documents/$id/lessons", body) {
                        Toast.makeText(this, "Your lesson is being made.", Toast.LENGTH_LONG).show()
                        chapters(d)
                    }
                })
            }
            col.addView(Ui.button(this, "Check again", Ui.Kind.QUIET) { chapters(d) })
            backButton { document(d) }
        }
    }

    private fun openLesson(d: JSONObject, id: String) {
        call("GET", "/device/learn/scripts/$id", null) {
            when (it.getString("status")) {
                "READY" -> {
                    watch(it, "Back to my lessons") { chapters(d) }
                    if (it.getBoolean("cut")) Toast.makeText(this, "This chapter is long, so the lesson covers its first part.", Toast.LENGTH_LONG).show()
                }
                "MAKING" -> Toast.makeText(this, "Not ready yet. Try again in a minute.", Toast.LENGTH_LONG).show()
                else -> Toast.makeText(this, "That lesson did not work. Make it again.", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun backButton(go: (() -> Unit)?) {
        up = go
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { voice.stop(); if (go == null) finish() else go() })
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val go = up
        voice.stop()
        if (go != null) go() else @Suppress("DEPRECATION") super.onBackPressed()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK) return
        when (requestCode) {
            TAKE -> {
                val file = File(cacheDir, "homework.jpg")
                photo = shrink(Uri.fromFile(file))
                file.delete()
                homework()
            }
            PICK_IMAGE -> data?.data?.let { photo = shrink(it); homework() }
            PICK_DOC -> data?.data?.let { addDocument(it) }
        }
    }

    private fun addDocument(uri: Uri) {
        val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "Document"
        val bytes = runCatching { contentResolver.openInputStream(uri)!!.use { it.readNBytesCompat(MAX_BYTES + 1) } }.getOrNull()
        if (bytes == null || bytes.size > MAX_BYTES) {
            Toast.makeText(this, "That file is too big. 10 MB at most.", Toast.LENGTH_LONG).show()
            return
        }
        upload("/device/learn/documents", mapOf("title" to name.substringBeforeLast('.').take(120).ifBlank { "Document" }), "document", bytes) { showDocuments(it) }
    }

    private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        while (out.size() < limit) {
            val n = read(buffer)
            if (n < 0) break
            out.write(buffer, 0, n)
        }
        return out.toByteArray()
    }

    private companion object {
        const val TAKE = 1
        const val PICK_IMAGE = 2
        const val PICK_DOC = 3
        const val MAX_BYTES = 10 * 1024 * 1024
    }
}
