package com.familyguard.child

import android.os.Bundle
import org.json.JSONObject

/** The skills academy, language practice, the research helper and career discovery: chosen by the "area" extra. */
class SkillsActivity : LearnScreen() {
    private var up: (() -> Unit)? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        when (intent.getStringExtra("area")) {
            "language" -> languages()
            "research" -> research()
            "career" -> careers()
            else -> academy()
        }
    }

    private fun backButton(go: (() -> Unit)?) {
        up = go
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { if (go == null) finish() else go() })
    }

    private fun academy() {
        page("Future Skills")
        call("GET", "/device/learn/skills", null) { showTracks(it) }
        backButton(null)
    }

    private fun showTracks(data: JSONObject) {
        page("Future Skills")
        val tracks = data.getJSONArray("tracks")
        var group = ""
        for (i in 0 until tracks.length()) {
            val t = tracks.getJSONObject(i)
            if (t.getString("group") != group) { group = t.getString("group"); col.addView(Ui.heading(this, group)) }
            val done = t.getJSONArray("done").length()
            col.addView(Ui.button(this, "${t.getString("name")} ($done of ${t.getJSONArray("steps").length()})", Ui.Kind.QUIET) { showTrack(data, t) })
        }
        backButton(null)
    }

    private fun showTrack(data: JSONObject, t: JSONObject) {
        page(t.getString("name"))
        val steps = t.getJSONArray("steps")
        val done = t.getJSONArray("done").let { d -> (0 until d.length()).map { d.getInt(it) }.toSet() }
        val ai = data.getBoolean("aiReady")
        if (!ai) note("The AI is not set up on this server, so lessons cannot be taught yet. The path and project are below.")
        for (i in 0 until steps.length()) {
            val name = steps.getString(i)
            col.addView(Ui.heading(this, (if (i in done) "✓ " else "${i + 1}. ") + name))
            if (ai) col.addView(Ui.button(this, "Learn this", Ui.Kind.QUIET) {
                chat(name, "The AI tutor teaches this step. It can be wrong.", "Teach me this", { JSONObject().put("mode", "SKILL").put("track", t.getString("id")).put("step", i) }) { showTrack(data, t) }
            })
            if (i !in done) col.addView(Ui.button(this, "I have done this", Ui.Kind.QUIET) {
                call("POST", "/device/learn/skills/${t.getString("id")}/steps/$i", null) { fresh ->
                    val all = fresh.getJSONArray("tracks")
                    for (j in 0 until all.length()) if (all.getJSONObject(j).getString("id") == t.getString("id")) showTrack(fresh, all.getJSONObject(j))
                }
            })
        }
        col.addView(Ui.heading(this, "Project"))
        col.addView(Ui.body(this, t.getString("project"), Ui.NAVY))
        backButton { showTracks(data) }
    }

    private val targets = listOf("en" to "English", "am" to "Amharic", "om" to "Afaan Oromo")

    private fun languages() {
        page("Language Learning")
        note("Which language do you want to practise?")
        val target = picker(targets.map { it.second })
        for ((mode, name) in listOf("CONVERSATION" to "Conversation", "VOCABULARY" to "Words", "GRAMMAR" to "Grammar", "READING" to "Reading", "WRITING" to "Check my writing", "TRANSLATE" to "Translate", "ASSESS" to "Check my level")) {
            col.addView(Ui.button(this, name, Ui.Kind.QUIET) {
                val code = targets[target.selectedItemPosition].first
                chat(name, "Practising ${targets[target.selectedItemPosition].second}. The AI can be wrong.", if (mode in listOf("WRITING", "TRANSLATE")) null else "Start",
                    { JSONObject().put("mode", mode).put("target", code) }) { languages() }
            })
        }
        col.addView(Ui.button(this, "Pronunciation", Ui.Kind.QUIET) { pronunciation() })
        backButton(null)
    }

    private fun pronunciation() {
        page("Pronunciation")
        note("Listen, then say it. The phone shows what it heard. This works best in English.")
        val word = field("A word or sentence to practise", 1, 200)
        col.addView(Ui.button(this, "Listen", Ui.Kind.QUIET) { voice.say(word.text.toString(), "en") })
        val heard = field("What the phone heard appears here", 1, 500)
        speakButton(heard, "en")
        col.addView(Ui.button(this, "Compare") {
            fun clean(s: String) = s.lowercase().replace(Regex("[^\\p{L}\\p{N} ]"), "").trim()
            val same = clean(word.text.toString()).isNotEmpty() && clean(word.text.toString()) == clean(heard.text.toString())
            android.widget.Toast.makeText(this, if (same) "Well said!" else "Not quite the same. Listen and try again.", android.widget.Toast.LENGTH_LONG).show()
        })
        backButton { languages() }
    }

    private fun research() {
        page("Research Helper")
        note("It helps you think and organise. It cannot search books or the internet, so check facts with a book or a teacher.")
        for ((mode, name) in listOf("CONCEPT" to "Understand an idea", "RESEARCH_QUESTIONS" to "Make research questions", "STRUCTURE" to "Plan an assignment", "CITATIONS" to "Learn how to cite")) {
            col.addView(Ui.button(this, name, Ui.Kind.QUIET) { chat(name, "The AI can be wrong.", null, { JSONObject().put("mode", mode) }) { research() } })
        }
        col.addView(Ui.heading(this, "My research notes"))
        note("Kept only on this phone.")
        val prefs = getSharedPreferences("learn", MODE_PRIVATE)
        val notes = field("Write your notes and where each fact came from", 6, 8000)
        notes.setText(prefs.getString("notes", ""))
        col.addView(Ui.button(this, "Save notes") {
            prefs.edit().putString("notes", notes.text.toString()).apply()
            android.widget.Toast.makeText(this, "Saved", android.widget.Toast.LENGTH_SHORT).show()
        })
        backButton(null)
    }

    private fun careers() {
        page("Career Discovery")
        note("Ideas to explore, not a test. You can become many things, and your mind can change.")
        for (interest in LabRules.INTERESTS) col.addView(Ui.button(this, interest, Ui.Kind.QUIET) { careersFor(interest) })
        backButton(null)
    }

    private fun careersFor(interest: String) {
        page(interest)
        for (c in LabRules.CAREERS.filter { it.interest == interest }) {
            col.addView(Ui.heading(this, c.name))
            col.addView(Ui.body(this, "School subjects: ${c.subjects}\nStudy: ${c.study}\nSkills: ${c.skills}\nTry this: ${c.project}", Ui.NAVY))
            col.addView(Ui.button(this, "Ask about ${c.name.lowercase()}", Ui.Kind.QUIET) {
                chat(c.name, "The AI can be wrong. Ask a teacher too.", "What should I study for this?", { JSONObject().put("mode", "CAREER") }) { careersFor(interest) }
            })
        }
        backButton { careers() }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val go = up
        if (go != null) go() else @Suppress("DEPRECATION") super.onBackPressed()
    }
}
