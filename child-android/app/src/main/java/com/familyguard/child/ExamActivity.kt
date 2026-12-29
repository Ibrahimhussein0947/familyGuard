package com.familyguard.child

import android.os.Bundle
import android.os.CountDownTimer
import android.text.InputFilter
import android.view.View
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject

/** Timed exams. The server keeps the answers and marks the paper; when the time is up it is handed in as it stands. */
class ExamActivity : LearnScreen() {
    private var timer: CountDownTimer? = null
    private var taking = false

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val topic = intent.getStringExtra("topic")
        if (topic == null) load()
        // from the learning path: a short test on that one topic
        else call("POST", "/device/learn/exams", JSONObject().put("subject", intent.getStringExtra("subject")).put("topic", topic).put("length", 5).put("language", language), { load() }) { showPaper(it) }
    }

    override fun onDestroy() {
        timer?.cancel()
        super.onDestroy()
    }

    private fun load() {
        page("Exams")
        // a refusal (no class chosen yet) or no connection must not leave a blank page
        call("GET", "/device/learn/exams", null, {
            note("Exams could not open. If you have not chosen your class yet, choose it in Learn first.")
            col.addView(Ui.button(this, "Open Learn") { startActivity(android.content.Intent(this, LearnActivity::class.java)); finish() })
            col.addView(Ui.button(this, "Try again", Ui.Kind.QUIET) { load() })
        }) { showStart(it) }
    }

    private fun showStart(data: JSONObject) {
        page("Exams")
        val topics = data.optJSONObject("topics") ?: JSONObject()
        val subjects = subjectCodes().filter { (topics.optJSONArray(it)?.length() ?: 0) > 0 }
        note("Subject")
        val subject = picker(subjects.map { subjectName(it) })
        note("Chapter or topic")
        var list = listOf<String>()
        val topic = picker(listOf("The whole subject"))
        subject.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onItemSelected(p: android.widget.AdapterView<*>?, v: View?, i: Int, id: Long) {
                val names = topics.getJSONArray(subjects[i])
                list = (0 until names.length()).map { names.getString(it) }
                topic.adapter = ArrayAdapter(this@ExamActivity, android.R.layout.simple_spinner_dropdown_item, listOf("The whole subject") + list)
            }
            override fun onNothingSelected(p: android.widget.AdapterView<*>?) {}
        }
        note("Difficulty")
        val levels = listOf(null, "EASY", "MEDIUM", "HARD")
        val difficulty = picker(listOf("Any", "Easy", "Medium", "Hard"))
        note("Number of questions (about one and a half minutes each)")
        val length = picker(listOf("5", "10", "20"))
        col.addView(Ui.button(this, "Start the exam") {
            if (subjects.isEmpty()) return@button
            val body = JSONObject().put("subject", subjects[subject.selectedItemPosition]).put("length", listOf(5, 10, 20)[length.selectedItemPosition])
                .put("language", getSharedPreferences("learn", MODE_PRIVATE).getString("language", "en"))
            if (topic.selectedItemPosition > 0) body.put("topic", list[topic.selectedItemPosition - 1])
            levels[difficulty.selectedItemPosition]?.let { body.put("difficulty", it) }
            call("POST", "/device/learn/exams", body) { showPaper(it) }
        })
        col.addView(Ui.heading(this, "Exam like last year's"))
        note("New questions in the same mix of topics as the latest past paper, with a time limit.")
        for (s in subjects) {
            col.addView(Ui.button(this, "${subjectName(s)} like last year", Ui.Kind.QUIET) {
                val language = getSharedPreferences("learn", MODE_PRIVATE).getString("language", "en")
                call("POST", "/device/learn/exams/like-past", JSONObject().put("subject", s).put("language", language)) { showPaper(it) }
            })
        }
        val checks = data.optJSONArray("checkSubjects")
        if (checks != null && checks.length() > 0) {
            col.addView(Ui.heading(this, "Check what I know"))
            note("A short test with no time limit, so your practice starts in the right place. Leave a question empty if you do not know it.")
            for (i in 0 until checks.length()) {
                val name = checks.getString(i)
                col.addView(Ui.button(this, "Check my ${subjectName(name)}", Ui.Kind.QUIET) {
                    val language = getSharedPreferences("learn", MODE_PRIVATE).getString("language", "en")
                    call("POST", "/device/learn/check", JSONObject().put("subject", name).put("language", language)) { showPaper(it) }
                })
            }
        }
        val history = data.optJSONArray("history")
        if (history != null && history.length() > 0) {
            col.addView(Ui.heading(this, "My exams"))
            for (i in 0 until history.length()) {
                val e = history.getJSONObject(i)
                val about = if (e.optString("mode") == "CHECK") ", skill check" else if (e.isNull("topic")) "" else ", ${e.getString("topic")}"
                note("${e.getString("day")}: ${e.getString("name")}$about: ${e.getInt("score")} of ${e.getInt("outOf")}" + if (e.getBoolean("late")) " (after time)" else "")
            }
        }
        col.addView(Ui.button(this, "Past papers") { call("GET", "/device/learn/papers", null) { showPapers(it) } })
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
    }

    /** Published examination papers for this class: practise without a clock, or sit a timed mock. */
    private fun showPapers(data: JSONObject) {
        page("Past papers")
        val papers = data.getJSONArray("papers")
        if (papers.length() == 0) note("There are no papers for your class yet.")
        val all = (0 until papers.length()).map { papers.getJSONObject(it) }
        // choose the examination, the year and the subject; "All" leaves that one open
        fun choose(label: String, key: String): Pair<android.widget.Spinner, List<String>> {
            val values = all.filter { !it.isNull(key) }.map { it.getString(key) }.distinct()
            note(label)
            return picker(listOf("All") + values) to values
        }
        val kind = choose("Examination", "examType")
        val year = choose("Year", "examYear")
        val subject = choose("Subject", "name")
        val shown = android.widget.LinearLayout(this).apply { orientation = android.widget.LinearLayout.VERTICAL }
        col.addView(shown)
        fun matches(p: JSONObject, choice: Pair<android.widget.Spinner, List<String>>, key: String) =
            choice.first.selectedItemPosition <= 0 || p.optString(key) == choice.second[choice.first.selectedItemPosition - 1]
        fun list() {
            shown.removeAllViews()
            for (p in all.filter { matches(it, kind, "examType") && matches(it, year, "examYear") && matches(it, subject, "name") }) {
                shown.addView(Ui.heading(this, p.getString("title")))
                shown.addView(Ui.body(this, "${p.getString("name")}, ${p.getInt("questions")} questions", Ui.MUTED))
                val attempts = p.getJSONArray("attempts")
                if (attempts.length() > 0) shown.addView(Ui.body(this, "My tries: " + (0 until attempts.length()).joinToString(", ") {
                    val a = attempts.getJSONObject(it)
                    "${a.getInt("score")} of ${a.getInt("outOf")} (${a.getString("day")})"
                }, Ui.NAVY))
                for ((mode, title) in listOf("PRACTICE" to "Practise", "MOCK" to "Timed mock exam")) {
                    shown.addView(Ui.button(this, title, Ui.Kind.QUIET) {
                        call("POST", "/device/learn/papers/${p.getString("id")}/start", JSONObject().put("mode", mode)) { showPaper(it) }
                    })
                }
            }
        }
        val changed = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onItemSelected(a: android.widget.AdapterView<*>?, v: View?, i: Int, id: Long) = list()
            override fun onNothingSelected(a: android.widget.AdapterView<*>?) {}
        }
        for (s in listOf(kind.first, year.first, subject.first)) s.onItemSelectedListener = changed
        list()
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { load() })
    }

    private fun line(text: String) = TextView(this).apply { this.text = text; textSize = 17f; setTextColor(Ui.NAVY) }

    private fun showPaper(exam: JSONObject) {
        page("Exam")
        taking = true
        val clock = Ui.heading(this, "")
        col.addView(clock)
        val questions = exam.getJSONArray("questions")
        val readers = ArrayList<() -> JSONObject>() // one per question: what the child has answered so far
        for (i in 0 until questions.length()) {
            val q = questions.getJSONObject(i)
            val type = q.getString("type")
            val options = q.getJSONArray("options")
            col.addView(Ui.heading(this, "Question ${i + 1}"))
            if (q.has("from")) col.addView(Ui.body(this, q.getString("from"), Ui.MUTED))
            col.addView(line(q.getString("text")))
            when (type) {
                "MULTIPLE_CHOICE", "TRUE_FALSE" -> {
                    val group = RadioGroup(this)
                    for (j in 0 until options.length()) group.addView(RadioButton(this).apply { text = options.getString(j); id = j + 1 })
                    col.addView(group)
                    readers.add { JSONObject().apply { if (group.checkedRadioButtonId > 0) put("choice", group.checkedRadioButtonId - 1) } }
                }
                "MATCHING" -> {
                    val choices = listOf("Choose...") + (0 until options.length()).map { options.getString(it) }
                    val left = q.getJSONArray("left")
                    val picks = (0 until left.length()).map { j -> note(left.getString(j)); picker(choices) }
                    readers.add { JSONObject().put("pairs", JSONArray(picks.map { if (it.selectedItemPosition > 0) choices[it.selectedItemPosition] else "" })) }
                }
                else -> {
                    val input = EditText(this).apply {
                        hint = if (type == "ESSAY") "Write your answer" else "Your answer"
                        filters = arrayOf(InputFilter.LengthFilter(if (type == "ESSAY") 3000 else 200))
                        if (type == "ESSAY") minLines = 5
                    }
                    col.addView(input)
                    readers.add { JSONObject().put("text", input.text.toString()) }
                }
            }
        }
        fun handIn() {
            val body = JSONObject().put("answers", JSONArray(readers.map { it() }))
            // the clock stops only once the server has the paper, so a failed send can be tried again
            call("POST", "/device/learn/exams/${exam.getString("id")}/submit", body) {
                timer?.cancel()
                taking = false
                showResult(it)
            }
        }
        col.addView(Ui.button(this, "Hand in") { handIn() })
        timer?.cancel()
        if (exam.isNull("seconds")) {
            clock.text = "No time limit: take your time"
            return
        }
        timer = object : CountDownTimer(exam.getInt("seconds") * 1000L, 1000L) {
            override fun onTick(left: Long) { clock.text = "Time left: %d:%02d".format(left / 60_000, left / 1000 % 60) }
            override fun onFinish() {
                clock.text = "Time is up"
                Toast.makeText(this@ExamActivity, "Time is up. Handing in your exam.", Toast.LENGTH_LONG).show()
                handIn()
            }
        }.start()
    }

    private fun showResult(r: JSONObject) {
        page("${r.getInt("score")} of ${r.getInt("outOf")} right")
        if (r.getBoolean("late")) note("This was handed in after the time.")
        val badges = r.getJSONArray("newBadges")
        for (i in 0 until badges.length()) col.addView(Ui.body(this, "New achievement: ${badgeName(badges.getString(i))}", Ui.NAVY))
        val revise = r.getJSONArray("revise")
        if (revise.length() > 0) note("To revise: " + (0 until revise.length()).joinToString(", ") { revise.getString(it) })
        r.optJSONObject("report")?.let { showReport(it) }
        val review = r.getJSONArray("review")
        for (i in 0 until review.length()) {
            val v = review.getJSONObject(i)
            val essay = v.getString("type") == "ESSAY"
            val verified = v.optBoolean("verified", true)
            col.addView(Ui.heading(this, "Question ${i + 1}: " + if (!verified) "not marked" else if (essay) "check it yourself" else if (v.getBoolean("correct")) "right" else "not yet"))
            col.addView(line(v.getString("text")))
            val label = if (!verified) "" else if (essay) "A good answer has: " else "Answer: "
            col.addView(Ui.body(this, label + v.getString("answer") + ". " + v.getString("why"), Ui.NAVY))
        }
        val advice = r.optJSONArray("recommendations")
        for (i in 0 until (advice?.length() ?: 0)) {
            val a = advice!!.getJSONObject(i)
            col.addView(Ui.heading(this, "Next for ${a.getString("topic")}"))
            val steps = a.getJSONArray("steps")
            val ready = (0 until steps.length()).map { steps.getJSONObject(it) }.filter { it.getBoolean("ready") }
            ready.forEachIndexed { n, s -> note("${n + 1}. ${s.getString("text")}") }
            if (ready.isEmpty()) note("Ask your teacher for more on this topic.")
        }
        col.addView(Ui.button(this, "Done") { load() })
    }

    /** How it went by topic, where the skills stand, and the one thing to practise next. */
    private fun showReport(report: JSONObject) {
        fun list(key: String) = report.getJSONArray(key).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
        val topics = list("topics")
        if (topics.isNotEmpty()) col.addView(Ui.heading(this, "By topic"))
        for (t in topics) note("${t.getString("topic")}: ${t.getInt("correct")} of ${t.getInt("of")}")
        val skills = list("skills")
        if (skills.isNotEmpty()) col.addView(Ui.heading(this, "My skills"))
        for (s in skills) note("${s.getString("name")}: " + when (s.optString("level")) {
            "SECURE" -> "you understand this well"
            "LEARNED" -> "learned; we will check it again in a few days"
            "LEARNING" -> "still learning"
            else -> "answer more questions to find out"
        })
        val mistakes = report.getJSONArray("mistakes")
        if (mistakes.length() > 0) col.addView(Ui.heading(this, "Watch out for"))
        for (i in 0 until mistakes.length()) note(mistakes.getString(i))
        report.optJSONObject("next")?.let {
            col.addView(Ui.heading(this, "Practise next"))
            col.addView(Ui.body(this, "${it.getString("skill")} (${it.getString("topic")})", Ui.NAVY))
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (taking) Toast.makeText(this, "Hand in your exam first.", Toast.LENGTH_SHORT).show()
        else @Suppress("DEPRECATION") super.onBackPressed()
    }
}
