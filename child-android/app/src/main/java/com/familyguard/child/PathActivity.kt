package com.familyguard.child

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.AdapterView
import android.widget.LinearLayout
import org.json.JSONObject

/**
 * The order to learn a subject in: the topics past examinations asked most come first. Each has its lesson from the
 * class books, practice and a short test. The server works out the order and where the child is.
 */
class PathActivity : LearnScreen() {
    private val subjects = listOf("math", "english", "science")
    private var subject = 0

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        load()
    }

    // coming back from practice or a test, the path has moved on
    override fun onRestart() {
        super.onRestart()
        load()
    }

    private fun load() = call("GET", "/device/learn/path?subject=${subjects[subject]}&language=$language", null) { show(it) }

    private fun show(data: JSONObject) {
        page("My Learning Path")
        val choose = picker(subjects.map { subjectName(it) })
        choose.setSelection(subject)
        choose.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(p: AdapterView<*>?, v: View?, i: Int, id: Long) {
                if (i != subject) { subject = i; load() }
            }
            override fun onNothingSelected(p: AdapterView<*>?) {}
        }
        if (data.getInt("papers") > 0) note("Topics asked most in ${data.getInt("papers")} past paper(s) come first. ${data.getString("note")}")
        val topics = data.getJSONArray("topics")
        if (topics.length() == 0) note("There is nothing for this subject yet.")
        for (i in 0 until topics.length()) add(topics.getJSONObject(i), i + 1)
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
    }

    private fun add(t: JSONObject, number: Int) {
        val topic = t.getString("topic")
        val status = t.getString("status")
        col.addView(Ui.heading(this, "$number. $topic" + when (status) { "DONE" -> " ✓"; "NOW" -> "  ← you are here"; else -> "" }))
        if (t.getInt("asked") > 0) col.addView(Ui.body(this, "Asked ${t.getInt("asked")} time(s) in past papers", Ui.MUTED))
        if (status == "WAITING") { note("Your teacher has not added this yet."); return }
        // only the current step is opened up; the others open on a tap
        val steps = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        if (status != "NOW") {
            steps.visibility = View.GONE
            col.addView(Ui.button(this, "Open", Ui.Kind.QUIET) { steps.visibility = if (steps.visibility == View.GONE) View.VISIBLE else View.GONE })
        }
        col.addView(steps)
        val name = subjects[subject]
        if (t.getBoolean("lesson")) steps.addView(Ui.button(this, "1. Read the lesson", Ui.Kind.QUIET) { lesson(topic) })
        if (t.getBoolean("practice")) {
            steps.addView(Ui.button(this, "2. Practise", Ui.Kind.QUIET) {
                startActivity(Intent(this, LearnActivity::class.java).putExtra("subject", name).putExtra("topic", topic))
            })
            steps.addView(Ui.button(this, "3. Test me", Ui.Kind.QUIET) {
                startActivity(Intent(this, ExamActivity::class.java).putExtra("subject", name).putExtra("topic", topic))
            })
        }
    }

    private fun lesson(topic: String): Unit =
        call("GET", "/device/learn/path/lesson?subject=${subjects[subject]}&topic=${android.net.Uri.encode(topic)}", null) {
            page(topic)
            val best = it.optString("best")
            val pictures = it.optJSONArray("pictures")
            val videos = (pictures?.length() ?: 0) > 0
            // every way stays on offer; the one that has gone best for this child is only suggested
            when {
                best == "VIDEO" && videos -> note("Videos have helped you most. Watch one first.")
                best == "LESSON" -> note("Reading the lesson has helped you most.")
                best == "PRACTICE" -> note("Trying questions has helped you most. Go back and tap Practise when you are ready.")
            }
            if (!videos) studied(topic, "LESSON")
            for (i in 0 until (pictures?.length() ?: 0)) {
                val p = pictures!!.getJSONObject(i)
                col.addView(Ui.button(this, "Watch: ${p.getString("title")}") { studied(topic, "VIDEO"); watch(p, "Back to the lesson") { lesson(topic) } })
            }
            val passages = it.getJSONArray("passages")
            // with a video on offer, reading is counted only when the child goes on from the text
            for (i in 0 until passages.length()) {
                val p = passages.getJSONObject(i)
                answerView(p.getString("text"))
                col.addView(Ui.body(this, "From ${p.getString("source")}" + if (p.isNull("page")) "" else ", page ${p.getString("page")}", Ui.MUTED))
            }
            col.addView(Ui.button(this, "Back to my path") { voice.stop(); if (videos) studied(topic, "LESSON"); load() })
        }

    /** Told to the server so it can see which way of studying goes best. Nothing is shown if it fails. */
    private fun studied(topic: String, method: String) {
        val body = JSONObject().put("subject", subjects[subject]).put("topic", topic).put("method", method)
        kotlin.concurrent.thread { runCatching { Api.obj(this, "POST", "/device/learn/path/studied", body) } }
    }
}
