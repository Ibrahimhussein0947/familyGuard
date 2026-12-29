package com.familyguard.child

import android.os.Bundle
import android.text.InputFilter
import android.widget.ArrayAdapter
import android.widget.Button
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject

/** The Learn button: a dashboard leading to the tutor, practice and progress. The server holds the answers until the child has tried. */
class LearnActivity : LearnScreen() {
    private val SUBJECT_ORDER = listOf("math", "english", "science", "physics", "chemistry", "biology")
    private var home: JSONObject? = null
    private var level = "INTERMEDIATE"
    private val history = ArrayList<Pair<String, String>>() // this lesson only; never saved

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        level = getSharedPreferences("learn", MODE_PRIVATE).getString("level", "INTERMEDIATE") ?: "INTERMEDIATE"
        load()
    }

    // the learning path opens this screen straight into practice on one topic
    private fun load() = call("GET", "/device/learn", null) {
        home = it
        remember(it)
        val topic = intent.getStringExtra("topic")
        intent.removeExtra("topic") // once only: "Back" then leads to the Learn home as usual
        if (topic == null || it.isNull("grade")) showHome() else practise(intent.getStringExtra("subject")!!, topic)
    }

    private fun remember(h: JSONObject) {
        val topics = h.optJSONObject("topics") ?: return
        val codes = SUBJECT_ORDER.filter { (topics.optJSONArray(it)?.length() ?: 0) > 0 }
        if (codes.isNotEmpty()) getSharedPreferences("learn", MODE_PRIVATE).edit().putString("subjects", codes.joinToString(",")).apply()
    }

    private fun showClasses() {
        page("Which class are you in?")
        val grades = home?.optJSONArray("grades")
        for (i in 0 until (grades?.length() ?: 0)) {
            val g = grades!!.getInt(i)
            col.addView(Ui.button(this, "Grade $g") {
                call("PUT", "/device/learn/grade", JSONObject().put("grade", g)) { home = it; remember(it); showHome() }
            })
        }
    }

    private fun subjects(): List<JSONObject> {
        val list = home?.optJSONArray("subjects") ?: return emptyList()
        return (0 until list.length()).map { list.getJSONObject(it) }
    }

    private fun topics(subject: String): List<String> {
        val list: JSONArray = home?.optJSONObject("topics")?.optJSONArray(subject) ?: return emptyList()
        return (0 until list.length()).map { list.getString(it) }
    }

    private fun open(screen: Class<*>) = startActivity(android.content.Intent(this, screen))

    private fun showHome() {
        val h = home ?: return
        if (h.isNull("grade")) { showClasses(); return }
        col.removeAllViews()
        col.addView(LearnTiles.header(this, h.getInt("grade"), h.getInt("streak"), h.getInt("rewardsLeft"),
            "Get ${h.getInt("passMark")} of 5 right to earn ${h.getInt("minutes")} minutes.") { showClasses() })
        h.optJSONObject("weakest")?.let { w ->
            val subject = w.getString("subject")
            val topic = w.getString("topic")
            val name = subjects().firstOrNull { it.getString("subject") == subject }?.getString("name") ?: subject
            col.addView(Ui.heading(this, "Try this next"))
            if (topic in topics(subject)) col.addView(Ui.button(this, "$name: $topic") { practise(subject, topic) }) else note("$name: $topic")
        }
        h.optString("cheer").takeIf { !h.isNull("cheer") && it.isNotEmpty() }?.let {
            col.addView(Ui.heading(this, "From your parent"))
            col.addView(Ui.body(this, it, Ui.NAVY))
        }
        goals(h)
        val uploads = h.optBoolean("uploads")
        fun homework(docs: Boolean) {
            if (uploads) startActivity(android.content.Intent(this, HomeworkActivity::class.java).putExtra("docs", docs)) else load()
        }
        listOf(
            LearnTiles.Group("My lessons", "#2F6BFF", listOf(
                LearnTiles.Tile("📚", "My Subjects", "Practise and earn time") { showSubjects() },
                LearnTiles.Tile("🃏", "Flashcards", "Remember it longer") { open(CardsActivity::class.java) },
                LearnTiles.Tile("🧭", "Learning Path", "What to learn next") { open(PathActivity::class.java) },
                LearnTiles.Tile("🎬", "Class Library", "Videos and reading") { open(LibraryActivity::class.java) },
                LearnTiles.Tile("🔬", "Science Lab", "Try experiments") { open(LabActivity::class.java) },
            )),
            LearnTiles.Group("AI helpers", "#7B3FE4", listOf(
                LearnTiles.Tile("🤖", "AI Tutor", "Ask about a lesson") { showTutorSubjects() },
                LearnTiles.Tile("📷", "Homework", if (uploads) "Get a hint from a photo" else "🔒 Ask your parent") { homework(false) },
                LearnTiles.Tile("📖", "Textbook", if (uploads) "Ask about a chapter" else "🔒 Ask your parent") { homework(true) },
                LearnTiles.Tile("🔎", "Research", "Questions and notes") { area("research") },
            )),
            LearnTiles.Group("Exams and progress", "#E8710A", listOf(
                LearnTiles.Tile("📝", "Examinations", "Timed exams") { open(ExamActivity::class.java) },
                LearnTiles.Tile("📅", "Study Plan", "Today and this week") { open(PlanActivity::class.java) },
                LearnTiles.Tile("📈", "My Progress", "The last 30 days") { showProgress() },
                LearnTiles.Tile("🏆", "Achievements", "What you reached") { showAchievements() },
            )),
            LearnTiles.Group("Grow and explore", "#0F9D6E", listOf(
                LearnTiles.Tile("⭐", "My Wish", "Follow your goal") { open(WishActivity::class.java) },
                LearnTiles.Tile("🎯", "My Goal", "Learn it by a date") { open(TargetActivity::class.java) },
                LearnTiles.Tile("💬", "Languages", "English, አማርኛ, Oromoo") { area("language") },
                LearnTiles.Tile("💻", "Future Skills", "Coding, AI and life") { area("skills") },
                LearnTiles.Tile("🚀", "Careers", "What you could become") { area("career") },
            )),
        ).forEach { LearnTiles.add(col, it) }
        // only a parent can invite; the child can ask them to
        if (h.optBoolean("canAskInvite")) col.addView(Ui.button(this, "Ask my parent to invite a family", Ui.Kind.QUIET) {
            call("POST", "/device/learn/ask-invite", JSONObject()) {
                android.widget.Toast.makeText(this, "Your parent has been asked.", android.widget.Toast.LENGTH_LONG).show()
            }
        })
        col.addView(Ui.button(this, "Close", Ui.Kind.QUIET) { finish() })
    }

    private fun goals(h: JSONObject) {
        val list = h.optJSONArray("goals") ?: return
        if (list.length() == 0) return
        col.addView(Ui.heading(this, "My goals this week"))
        for (i in 0 until list.length()) {
            val g = list.getJSONObject(i)
            val done = g.getInt("done")
            val target = g.getInt("target")
            col.addView(Ui.body(this, "${g.getString("name")}: $done of $target practice sets" + if (done >= target) ". Reached, well done!" else ".", Ui.NAVY))
            if (!g.getBoolean("agreed")) col.addView(Ui.button(this, "I agree to this goal", Ui.Kind.QUIET) {
                call("POST", "/device/learn/goals/agree", JSONObject().put("subject", g.getString("subject"))) { home = it; remember(it); showHome() }
            })
        }
    }

    private fun icon(subject: String) = when (subject) { "math" -> "🔢"; "english" -> "🔤"; "science" -> "🔬"; "physics" -> "🧲"; "chemistry" -> "⚗️"; "biology" -> "🧬"; else -> "📘" }
    private fun tint(subject: String) = when (subject) { "math" -> "#2F6BFF"; "english" -> "#E8710A"; "science" -> "#0F9D6E"; else -> "#7B3FE4" }

    private fun showSubjects() {
        page("My Subjects")
        for (s in subjects()) {
            val subject = s.getString("subject")
            val name = s.getString("name")
            val of = s.optInt("of")
            val percent = if (of == 0) 0 else s.optInt("right") * 100 / of
            val about = if (of == 0) "Start your first set" else "$percent% right so far"
            if (topics(subject).isNotEmpty()) col.addView(LearnStyle.card(this, icon(subject), name, about, tint(subject), percent) { showSubject(subject, name) })
        }
        col.addView(Ui.button(this, "Back") { showHome() })
    }

    private fun showSubject(subject: String, name: String) {
        page(name)
        if (home?.optBoolean("aiReady") == true) languagePicker()
        col.addView(Ui.heading(this, "Practise a topic"))
        val levels = home?.optJSONArray("levels")
        val reached = (0 until (levels?.length() ?: 0)).map { levels!!.getJSONObject(it) }.filter { it.getString("subject") == subject }.associateBy { it.getString("topic") }
        for (t in topics(subject)) {
            val level = reached[t]
            val (mark, word) = when (level?.getString("level")) {
                "STRONG" -> "🏆" to "You are strong here"
                "GETTING_THERE" -> "🚀" to "Getting there"
                "NEEDS_PRACTICE" -> "💪" to "Practise more"
                null -> "✨" to "New for you"
                else -> "🌱" to "Just started"
            }
            col.addView(LearnStyle.card(this, mark, t, word, tint(subject), level?.getInt("percent")) { practise(subject, t) })
        }
        col.addView(Ui.button(this, "Ask the tutor about $name") { history.clear(); showTutor(subject, name) })
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { showSubjects() })
    }

    private fun area(name: String) = startActivity(android.content.Intent(this, SkillsActivity::class.java).putExtra("area", name))

    private fun showAchievements() = call("GET", "/device/learn/badges", null) {
        page("My Achievements")
        val list = it.getJSONArray("badges")
        if (list.length() == 0) col.addView(LearnStyle.panel(this, "🌱 Your first badge is waiting", listOf("Finish a practice set to earn it."), "#E3F4E8"))
        for (i in 0 until list.length()) col.addView(LearnStyle.panel(this, "🏅 " + badgeName(list.getString(i)), emptyList(), "#FFF1CC"))
        col.addView(Ui.button(this, "Back") { showHome() })
    }

    private fun showProgress() {
        page("My Learning Progress")
        for (s in subjects()) {
            col.addView(Ui.heading(this, s.getString("name")))
            val of = s.getInt("of")
            note(if (of == 0) "No practice yet." else "${s.getInt("right") * 100 / of}% right, from ${s.getInt("sets")} practice set(s).")
            val levels = home?.optJSONArray("levels")
            for (i in 0 until (levels?.length() ?: 0)) {
                val t = levels!!.getJSONObject(i)
                if (t.getString("subject") != s.getString("subject")) continue
                val word = when (t.getString("level")) { "STRONG" -> "strong"; "GETTING_THERE" -> "getting there"; "NEEDS_PRACTICE" -> "practise more"; else -> "just started" }
                col.addView(Ui.body(this, "${t.getString("topic")}: ${t.getInt("percent")}% ($word)", Ui.NAVY))
            }
        }
        col.addView(Ui.heading(this, "Study"))
        note("Days in a row: ${home?.optInt("streak")}. Questions to the tutor: ${home?.optInt("questionsAsked")}.")
        col.addView(Ui.button(this, "Back") { showHome() })
    }

    private fun picker(labels: List<String>, codes: List<String>, chosen: String, picked: (String) -> Unit) = col.addView(Spinner(this).apply {
        adapter = ArrayAdapter(context, android.R.layout.simple_spinner_dropdown_item, labels)
        setSelection(codes.indexOf(chosen).coerceAtLeast(0))
        onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onItemSelected(p: android.widget.AdapterView<*>?, v: View?, i: Int, id: Long) = picked(codes[i])
            override fun onNothingSelected(p: android.widget.AdapterView<*>?) {}
        }
    })

    private fun languagePicker() {
        note("Language")
        picker(listOf("English", "አማርኛ", "Afaan Oromoo"), listOf("en", "am", "om"), language) {
            language = it
        }
    }

    private fun showTutorSubjects() {
        page("My AI Tutor")
        if (home?.optBoolean("aiReady") != true) note("The tutor is not set up yet. Practice still works, in My Subjects.")
        else for (s in subjects().filter { topics(it.getString("subject")).isNotEmpty() }) col.addView(Ui.button(this, s.getString("name"), Ui.Kind.QUIET) { history.clear(); showTutor(s.getString("subject"), s.getString("name")) })
        col.addView(Ui.button(this, "Back") { showHome() })
    }

    private fun showTutor(subject: String, name: String) {
        if (home?.optBoolean("aiReady") != true) { showTutorSubjects(); return }
        page("$name tutor")
        note("The tutor is a computer (AI), not a person, and it can be wrong. Do not write names or phone numbers.")
        languagePicker()
        note("How to explain")
        picker(listOf("Very simple", "Beginner", "Normal for my class", "Advanced"), listOf("VERY_SIMPLE", "BEGINNER", "INTERMEDIATE", "ADVANCED"), level) {
            level = it
            getSharedPreferences("learn", MODE_PRIVATE).edit().putString("level", it).apply()
        }
        val talk = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(talk)
        val status = Ui.body(this, "", Ui.MUTED)
        val input = EditText(this).apply { hint = "Ask, or answer the tutor's question"; filters = arrayOf(InputFilter.LengthFilter(500)); minLines = 3 }
        val follow = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = View.GONE }
        var wrong: Button? = null
        var mode: String? = null // set by a ready-made button, and kept while the child replies

        fun send(question: String, style: String? = null, at: String = level) {
            if (question.isEmpty() || busy) return
            status.text = "Thinking..."
            val body = JSONObject().put("subject", subject).put("question", question).put("language", language).put("level", at)
            if (style != null) body.put("style", style)
            mode?.let { body.put("mode", it) }
            // "Help me think" runs over many short replies, so the child's own question (the first turn) is always sent with the latest three
            val turns = if (mode == "THINK" && history.size > 4) listOf(history.first()) + history.takeLast(3) else history.takeLast(4)
            body.put("history", JSONArray(turns.map { JSONObject().put("question", it.first).put("answer", it.second) }))
            call("POST", "/device/learn/ask", body, { status.text = "" }) {
                val answer = it.getString("answer")
                val sources = it.optJSONArray("sources")
                val from = (0 until (sources?.length() ?: 0)).joinToString("; ") { i -> sources!!.getString(i) }
                history.add(question to answer.take(4000))
                talk.addView(LearnStyle.bubble(this, question, true))
                talk.addView(LearnStyle.bubble(this, "🤖 $answer", false))
                talk.addView(Ui.button(this, "Read aloud", Ui.Kind.QUIET) { voice.say(answer, language) })
                talk.addView(Ui.body(this, if (from.isEmpty()) "This is not from your lesson library. Check it with your teacher." else "From: $from", Ui.MUTED))
                status.text = "Questions left today: ${it.getInt("asksLeft")}"
                input.setText("")
                follow.visibility = View.VISIBLE
                wrong?.visibility = View.VISIBLE
            }
        }

        col.addView(Ui.heading(this, "Quick start"))
        val list = topics(subject)
        val topic = if (list.isEmpty()) null else picker(list)
        // a button begins a new conversation
        fun start(with: String, question: String) {
            if (busy) return
            history.clear()
            mode = with
            send(question)
        }
        fun chosen() = topic?.selectedItem as String? ?: name
        col.addView(Ui.button(this, "Help me think", Ui.Kind.QUIET) {
            val question = input.text.toString().trim()
            if (question.isEmpty()) Toast.makeText(this, "First write your question in the box below.", Toast.LENGTH_LONG).show()
            else start("THINK", question)
        })
        col.addView(Ui.button(this, "Teach me from the start", Ui.Kind.QUIET) { start("TEACH", "Teach me ${chosen()} from the start.") })
        col.addView(Ui.button(this, "Test me", Ui.Kind.QUIET) { start("TEST", "Test me on ${chosen()}.") })
        col.addView(Ui.button(this, "Compare these", Ui.Kind.QUIET) {
            val things = input.text.toString().trim()
            if (things.isEmpty()) Toast.makeText(this, "First write the two things to compare in the box below.", Toast.LENGTH_LONG).show()
            else start("COMPARE", "Compare these: $things".take(500))
        })
        col.addView(Ui.button(this, "Help with my mistakes", Ui.Kind.QUIET) { start("MISTAKES", "Help me with my mistakes.") })
        col.addView(Ui.heading(this, "Or ask your own question"))

        col.addView(input)
        col.addView(Ui.button(this, "Send") {
            if (history.isEmpty()) mode = null // a button that got no answer does not colour the child's own question
            send(input.text.toString().trim())
        })
        speakButton(input)
        col.addView(status)
        follow.addView(Ui.button(this, "Explain more simply", Ui.Kind.QUIET) { send("Explain that again more simply.", at = "VERY_SIMPLE") })
        follow.addView(Ui.button(this, "Give me an example", Ui.Kind.QUIET) { send("Give me another example.", "EXAMPLE") })
        follow.addView(Ui.button(this, "Show a diagram", Ui.Kind.QUIET) { send("Show me that as a diagram.", "DIAGRAM") })
        follow.addView(Ui.button(this, "A real-life example", Ui.Kind.QUIET) { send("Where do we see this in real life?", "REAL_LIFE") })
        col.addView(follow)
        // only shown once there is an answer; pressing it sends the latest question and answer to FamilyGuard staff
        wrong = Ui.button(this, "This answer looks wrong", Ui.Kind.QUIET) {
            val last = history.lastOrNull() ?: return@button
            call("POST", "/device/learn/report", JSONObject().put("subject", subject).put("question", last.first).put("answer", last.second)) {
                wrong?.visibility = View.GONE
                Toast.makeText(this, "Sent to FamilyGuard staff to check. Ask your teacher too.", Toast.LENGTH_LONG).show()
            }
        }.apply { visibility = View.GONE }
        col.addView(wrong)
        col.addView(Ui.button(this, "Start a new question", Ui.Kind.QUIET) { history.clear(); showTutor(subject, name) })
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { load() })
    }

    private fun practise(subject: String, topic: String) {
        if (busy) return
        Toast.makeText(this, "Getting your questions...", Toast.LENGTH_SHORT).show()
        call("POST", "/device/learn/practice", JSONObject().put("subject", subject).put("topic", topic).put("language", language)) { showQuestions(it, topic) }
    }

    private fun showQuestions(set: JSONObject, topic: String) {
        val questions = set.getJSONArray("questions")
        showQuestion(set, topic, IntArray(questions.length()) { -1 }, 0)
    }

    private fun showQuestion(set: JSONObject, topic: String, picked: IntArray, at: Int) {
        val questions = set.getJSONArray("questions")
        val q = questions.getJSONObject(at)
        page(set.optString("topic", topic))
        col.addView(LearnStyle.progress(this, picked.map { it >= 0 }, at))
        col.addView(Ui.heading(this, "Question ${at + 1} of ${questions.length()}"))
        if (at == 0 && !set.isNull("stepBack")) note("The first questions go back a step, to ${set.getString("stepBack")}. It will help you with this topic.")
        col.addView(LearnStyle.question(this, q.getString("text")))
        val options = q.getJSONArray("options")
        val choices = ArrayList<LinearLayout>()
        val last = at == questions.length() - 1
        val next = Ui.button(this, if (last) "Check my answers ✅" else "Next question ➡️") {
            val missing = picked.indexOfFirst { it < 0 }
            when {
                !last -> showQuestion(set, topic, picked, at + 1)
                missing >= 0 -> showQuestion(set, topic, picked, missing)
                else -> {
                    val answers = JSONArray()
                    picked.forEach { answers.put(it) }
                    call("POST", "/device/learn/practice/${set.getString("id")}/answers", JSONObject().put("answers", answers)) { showResult(it, questions) }
                }
            }
        }
        fun ready() { next.isEnabled = picked[at] >= 0; next.alpha = if (next.isEnabled) 1f else 0.4f }
        for (j in 0 until options.length()) {
            val choice = LearnStyle.choice(this, 'A' + j, options.getString(j)) {
                picked[at] = j
                choices.forEachIndexed { i, v -> LearnStyle.paint(v, i == j) }
                ready()
            }
            LearnStyle.paint(choice, picked[at] == j)
            choices.add(choice)
            col.addView(choice)
        }
        ready()
        col.addView(next)
        if (at > 0) col.addView(Ui.button(this, "Question before", Ui.Kind.QUIET) { showQuestion(set, topic, picked, at - 1) })
        col.addView(Ui.button(this, "Leave this practice", Ui.Kind.QUIET) { load() })
    }

    private fun showResult(r: JSONObject, questions: JSONArray) {
        val right = r.getInt("right")
        val of = r.getInt("of")
        page(when { right == of -> "Amazing! 🎉"; right * 2 >= of -> "Good work! 👏"; else -> "Keep going! 💪" })
        col.addView(LearnStyle.big(this, "⭐".repeat(right) + "☆".repeat((of - right).coerceAtLeast(0))))
        val minutes = r.getInt("minutes")
        col.addView(LearnStyle.panel(this, "$right of $of right",
            listOf(if (minutes > 0) "You earned $minutes minutes ⏱️" else "Read why below, then try another set."), if (minutes > 0) "#E3F4E8" else "#E3ECFF"))
        val badges = r.optJSONArray("newBadges")
        for (i in 0 until (badges?.length() ?: 0)) col.addView(LearnStyle.panel(this, "🏅 New achievement", listOf(badgeName(badges!!.getString(i))), "#FFF1CC"))
        val review = r.getJSONArray("review")
        for (i in 0 until review.length()) {
            val v = review.getJSONObject(i)
            val q = questions.getJSONObject(i)
            val good = v.getBoolean("correct")
            col.addView(LearnStyle.panel(this, "${if (good) "✅" else "🔁"} Question ${i + 1}: ${if (good) "right" else "not yet"}",
                listOf(q.getString("text"), "Answer: ${q.getJSONArray("options").getString(v.getInt("answer"))}", v.getString("why")), if (good) "#E3F4E8" else "#FFEBD9"))
        }
        col.addView(Ui.button(this, "Continue") { load() })
    }
}
