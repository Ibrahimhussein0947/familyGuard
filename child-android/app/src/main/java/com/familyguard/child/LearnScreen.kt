package com.familyguard.child

import android.app.Activity
import android.content.Intent
import android.text.InputFilter
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.Spinner
import org.json.JSONArray
import android.os.Bundle
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Toast
import org.json.JSONObject
import kotlin.concurrent.thread

/** What the learning screens share: a scrolling column, one server call at a time, and achievement names. */
abstract class LearnScreen : Activity() {
    protected lateinit var col: LinearLayout
    protected var busy = false
    protected val voice by lazy { Voice(this) }
    private var dictation: EditText? = null

    protected var language: String
        get() = getSharedPreferences("learn", MODE_PRIVATE).getString("language", "en") ?: "en"
        set(value) = getSharedPreferences("learn", MODE_PRIVATE).edit().putString("language", value).apply()

    override fun onDestroy() {
        voice.close()
        super.onDestroy()
    }

    protected fun picker(labels: List<String>): Spinner = Spinner(this).apply {
        adapter = ArrayAdapter(context, android.R.layout.simple_spinner_dropdown_item, labels)
    }.also { col.addView(it) }

    protected fun field(hint: String, lines: Int = 3, max: Int = 500) = EditText(this).apply {
        this.hint = hint
        minLines = lines
        filters = arrayOf(InputFilter.LengthFilter(max))
    }.also { col.addView(it) }

    /** A button that writes what the child says into the box. */
    protected fun speakButton(into: EditText, spoken: String = language) = col.addView(Ui.button(this, "Speak", Ui.Kind.QUIET) {
        dictation = into
        voice.listen(spoken, DICTATE)
    })

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == DICTATE && resultCode == RESULT_OK) voice.heard(data)?.let { dictation?.setText(it) }
    }

    /** An answer from the AI, with a button that reads it aloud. */
    protected fun answerView(text: String) {
        col.addView(Ui.body(this, text, Ui.NAVY))
        col.addView(Ui.button(this, "Read aloud", Ui.Kind.QUIET) { voice.say(text, language) })
    }

    /** A conversation with the coach. It is kept only while this page is open. */
    protected fun chat(title: String, about: String, first: String?, base: () -> JSONObject, back: () -> Unit) {
        val history = ArrayList<Pair<String, String>>()
        fun show(typed: String = "") {
            page(title)
            note(about)
            for ((asked, answered) in history) {
                col.addView(Ui.heading(this, asked))
                answerView(answered)
            }
            val input = field("Write here", 2, 1500)
            input.setText(typed)
            fun send(message: String) {
                if (message.isBlank()) return
                val body = base().put("message", message).put("language", language)
                    .put("history", JSONArray(history.takeLast(4).map { JSONObject().put("question", it.first.take(500)).put("answer", it.second) }))
                call("POST", "/device/learn/coach", body) {
                    history.add(message to it.getString("answer").take(4000))
                    show()
                }
            }
            col.addView(Ui.button(this, "Send") { send(input.text.toString().trim()) })
            speakButton(input)
            if (first != null && history.isEmpty()) col.addView(Ui.button(this, first, Ui.Kind.QUIET) { send(first) })
            col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { voice.stop(); back() })
        }
        show()
    }

    /**
     * A picture lesson, one step at a time: the drawing and its words. While playing, each step is read aloud and then the
     * next one comes. It is in English.
     */
    protected fun watch(picture: JSONObject, backLabel: String, at: Int = 0, playing: Boolean = false, back: () -> Unit) {
        voice.stop()
        val slides = picture.getJSONArray("slides")
        val slide = slides.getJSONObject(at)
        page(picture.getString("title"))
        note("Step ${at + 1} of ${slides.length()}" + when (picture.optString("origin")) {
            "AI" -> ". Drawn by a computer (AI) and checked by a teacher."
            "NOTES" -> ". Made by a computer (AI) from your notes. No teacher has checked it, so it can be wrong."
            else -> ""
        })
        col.addView(PictureView(this, slide.getJSONArray("shapes")))
        col.addView(Ui.body(this, slide.getString("say"), Ui.NAVY))
        val pages = slide.optJSONArray("pages")
        if (slide.optBoolean("extra")) note("Extra explanation from the computer, not from your notes.")
        else if (pages != null && pages.length() > 0) note("From page " + (0 until pages.length()).joinToString(", ") { pages.getInt(it).toString() })
        val last = at == slides.length() - 1
        fun go(step: Int, play: Boolean) = watch(picture, backLabel, step, play, back)
        col.addView(Ui.button(this, if (playing) "Stop" else "Play with voice") { go(at, !playing) })
        if (!last) col.addView(Ui.button(this, "Next step", Ui.Kind.QUIET) { go(at + 1, false) })
        if (at > 0) col.addView(Ui.button(this, "Step before", Ui.Kind.QUIET) { go(at - 1, false) })
        col.addView(Ui.button(this, backLabel, Ui.Kind.QUIET) { voice.stop(); back() })
        if (playing) voice.say(slide.getString("say"), "en") { go(if (last) at else at + 1, !last) }
    }

    companion object { const val DICTATE = 41 }

    /** The subjects this child's class has something in, as the Learn home last heard it. */
    protected fun subjectCodes(): List<String> =
        (getSharedPreferences("learn", MODE_PRIVATE).getString("subjects", null) ?: "math,english,science").split(",")

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        col = Ui.column(this)
        val scroll = ScrollView(this).apply { addView(col) }
        Ui.applyInsets(scroll)
        setContentView(scroll)
        // dark clock and battery icons: the screen behind them is light
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            val light = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
            window.insetsController?.setSystemBarsAppearance(light, light)
        }
    }

    /** Off the main thread; the server's own words are shown when it says no. */
    protected fun call(method: String, path: String, body: JSONObject?, failed: () -> Unit = {}, done: (JSONObject) -> Unit) {
        if (busy) return
        busy = true
        thread {
            val result = runCatching { Api.obj(this, method, path, body) }
            runOnUiThread {
                busy = false
                if (isFinishing || isDestroyed) return@runOnUiThread
                result.onSuccess(done).onFailure { e ->
                    failed()
                    // the family has no Learn membership: only a parent can pay, the child can only ask
                    if ((e as? ApiException)?.status == 402) { showMembership(); return@onFailure }
                    val said = (e as? ApiException)?.let { runCatching { JSONObject(it.body).getString("message") }.getOrNull() }
                    Toast.makeText(this, said ?: "No connection. Try again.", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    /** Membership and invitations. The child can look and ask; a parent pays and decides. */
    protected fun showMembership(back: () -> Unit = { finish() }): Unit = call("GET", "/device/learn/membership", null) { m ->
        page("Membership and invites")
        if (!m.optBoolean("offered")) {
            note("There is no membership to buy at the moment.")
            col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { back() })
            return@call
        }
        val price = "%.2f".format(m.getInt("priceCents") / 100.0)
        val member = !m.isNull("until")
        col.addView(LearnStyle.panel(this, if (member) "✅ Your family is a member" else "⭐ Learn membership", listOf(
            if (member) "Paid until ${m.getString("until").take(10)}." else "$price ETB a month for every child in your family.",
            "Tutor, practice, exams and a study plan.",
        ), if (member) "#E3F4E8" else "#FFF1CC"))
        fun ask(path: String) = call("POST", path, JSONObject()) {
            Toast.makeText(this, "Your parent has been asked.", Toast.LENGTH_LONG).show()
            showMembership(back)
        }
        if (!member) {
            note("Your parent pays in the FamilyGuard parent app, under Plan and payment.")
            if (m.optString("join") == "PENDING") note("You asked. Waiting for your parent.")
            else col.addView(Ui.button(this, "Ask my parent to pay") { ask("/device/learn/ask-parent") })
        }
        col.addView(Ui.heading(this, "Invite another family"))
        if (!m.isNull("invitation")) {
            val invitation = m.getString("invitation")
            note("Your parent said yes. Send this to a parent you know.")
            col.addView(Ui.body(this, invitation, Ui.NAVY).apply { setTextIsSelectable(true) })
            col.addView(Ui.button(this, "Send the invitation") {
                startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, invitation), "Send the invitation"))
            })
        } else if (m.optString("invite") == "PENDING") note("You asked. Waiting for your parent.")
        else col.addView(Ui.button(this, "Ask my parent for an invitation", Ui.Kind.QUIET) { ask("/device/learn/ask-invite") })
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { back() })
    }

    protected fun page(title: String) {
        col.removeAllViews()
        col.addView(LearnStyle.banner(this, title))
        // each new page slides in gently
        col.alpha = 0f
        col.translationY = Ui.dp(this, 16).toFloat()
        col.animate().alpha(1f).translationY(0f).setDuration(220).start()
    }

    protected fun note(text: String) = col.addView(Ui.body(this, text, Ui.MUTED))

    protected fun badgeName(code: String) = when (code) {
        "FIRST_PRACTICE" -> "First practice set"
        "TEN_SETS" -> "Ten practice sets"
        "STREAK_3" -> "Three days in a row"
        "STREAK_7" -> "A whole week in a row"
        "STRONG_TOPIC" -> "A strong topic"
        "IMPROVED" -> "Getting better"
        "FIRST_EXAM" -> "First exam"
        "EXAM_80" -> "80% in an exam"
        "GOAL_MET" -> "Weekly goal reached"
        else -> code
    }

    protected fun subjectName(s: String) = when (s) { "math" -> "Math"; "english" -> "English"; "science" -> "General Science"; else -> s.replaceFirstChar { it.uppercase() } }
}
