package com.familyguard.child

import android.app.DatePickerDialog
import android.os.Bundle
import android.widget.ArrayAdapter
import android.widget.Spinner
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

/** The week's study plan, worked out by the server from the child's own results. */
class PlanActivity : LearnScreen() {
    private var plan: JSONObject? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        page("My Study Plan")
    }

    override fun onResume() {
        super.onResume()
        call("GET", "/device/learn/plan", null) { plan = it; show() }
    }

    private fun why(code: String) = when (code) { "WEAK" -> "practise more"; "REVIEW" -> "review"; "EXAM" -> "for your exam"; else -> "new" }

    private fun examDates(): LinkedHashMap<String, String> {
        val out = LinkedHashMap<String, String>()
        val list = plan?.optJSONArray("exams") ?: return out
        for (i in 0 until list.length()) list.getJSONObject(i).let { out[it.getString("subject")] = it.getString("date") }
        return out
    }

    private fun save(minutes: Int, exams: Map<String, String>) {
        val list = JSONArray(exams.map { JSONObject().put("subject", it.key).put("date", it.value) })
        call("PUT", "/device/learn/plan", JSONObject().put("minutesPerDay", minutes).put("exams", list)) { plan = it; show() }
    }

    private fun show() {
        val p = plan ?: return
        val minutes = p.getInt("minutesPerDay")
        page("My Study Plan")
        note("About ${p.getInt("minutesPerTask")} minutes for each task. Take a 5 minute break between tasks.")
        val days = p.getJSONArray("days")
        for (i in 0 until days.length()) {
            val day = days.getJSONObject(i)
            col.addView(Ui.heading(this, if (i == 0) "Today" else if (i == 1) "Tomorrow" else day.getString("date")))
            val tasks = day.getJSONArray("tasks")
            if (tasks.length() == 0) note("Nothing planned. Rest well.")
            for (j in 0 until tasks.length()) {
                val t = tasks.getJSONObject(j)
                val done = t.optBoolean("done")
                col.addView(Ui.body(this, (if (done) "✓ " else "• ") + "${subjectName(t.getString("subject"))}: ${t.getString("topic")} (${why(t.getString("why"))})", Ui.NAVY))
            }
        }
        note("\nPractise these in My Subjects. A task is ticked when you finish a set.")

        col.addView(Ui.heading(this, "Time I have each day"))
        val choices = listOf(15, 30, 45, 60)
        for (m in choices) col.addView(Ui.button(this, "$m minutes", if (m == minutes) Ui.Kind.PRIMARY else Ui.Kind.QUIET) { save(m, examDates()) })

        col.addView(Ui.heading(this, "My exam dates"))
        val exams = examDates()
        val subjects = listOf("math", "english", "science")
        for ((subject, date) in exams) col.addView(Ui.button(this, "${subjectName(subject)}: $date (remove)", Ui.Kind.QUIET) { save(minutes, exams.filterKeys { it != subject }) })
        val pick = Spinner(this).apply { adapter = ArrayAdapter(context, android.R.layout.simple_spinner_dropdown_item, subjects.map { subjectName(it) }) }
        col.addView(pick)
        col.addView(Ui.button(this, "Add an exam date", Ui.Kind.QUIET) {
            val now = Calendar.getInstance()
            DatePickerDialog(this, { _, y, m, d ->
                exams[subjects[pick.selectedItemPosition]] = "%04d-%02d-%02d".format(java.util.Locale.US, y, m + 1, d)
                save(minutes, exams)
            }, now.get(Calendar.YEAR), now.get(Calendar.MONTH), now.get(Calendar.DAY_OF_MONTH)).apply { datePicker.minDate = now.timeInMillis - 1000 }.show()
        })
        col.addView(Ui.button(this, "Back") { finish() })
    }
}
