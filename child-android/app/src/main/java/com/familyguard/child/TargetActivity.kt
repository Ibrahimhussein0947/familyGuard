package com.familyguard.child

import android.app.DatePickerDialog
import android.os.Bundle
import android.widget.AdapterView
import android.widget.ArrayAdapter
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale

/** "My Goal": the child picks a topic and a date, and sees what to learn each week until then. */
class TargetActivity : LearnScreen() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        load()
    }

    private fun load() {
        page("My Goal")
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
        call("GET", "/device/learn/target", null) { show(it) }
    }

    private fun show(data: JSONObject) {
        if (data.isNull("target")) { choose(); return }
        val t = data.getJSONObject("target")
        val bySkill = t.getBoolean("bySkill")
        page("My Goal")
        col.addView(Ui.body(this, "${subjectName(t.getString("subject"))}: ${t.getString("topic")}, by ${t.getString("by")}", Ui.NAVY))
        if (bySkill) note("Learned: ${t.getInt("done")} of ${t.getInt("total")} skills.")
        when (t.getString("state")) {
            "REACHED" -> col.addView(Ui.heading(this, "You reached your goal. Well done!"))
            "PASSED" -> col.addView(Ui.heading(this, "The date has passed. Choose a new one and keep going."))
        }
        if (t.getBoolean("tight")) note("That is a lot to learn each week. A later date would make it easier.")
        val weeks = t.getJSONArray("weeks")
        for (i in 0 until weeks.length()) {
            val w = weeks.getJSONObject(i)
            val learn = w.getJSONArray("learn")
            col.addView(Ui.heading(this, "${if (i == 0) "This week" else "Week from ${w.getString("from")}"}, to ${w.getString("to")}"))
            if (learn.length() == 0) note("Revise what you have learned.")
            for (j in 0 until learn.length()) col.addView(Ui.body(this, "• ${if (bySkill) learn.getString(j) else "Practise ${learn.getString(j)}"}", Ui.NAVY))
        }
        note("Practise in My Subjects. This plan updates by itself from your answers.")
        col.addView(Ui.button(this, "Change my goal", Ui.Kind.QUIET) { choose() })
        col.addView(Ui.button(this, "Remove this goal", Ui.Kind.QUIET) { call("DELETE", "/device/learn/target", null) { show(it) } })
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
    }

    private fun choose() = call("GET", "/device/learn", null) { home ->
        page("Set a goal")
        note("Choose what you want to learn and the date to learn it by. Your parent can see your goal.")
        val all = home.optJSONObject("topics")
        val subjects = listOf("math", "english", "science").filter { (all?.optJSONArray(it)?.length() ?: 0) > 0 }
        if (subjects.isEmpty()) {
            note("There are no topics for your class yet.")
            col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
            return@call
        }
        fun topicsOf(subject: String) = all!!.getJSONArray(subject).let { list -> (0 until list.length()).map { list.getString(it) } }
        val subject = picker(subjects.map { subjectName(it) })
        val topic = picker(topicsOf(subjects[0]))
        subject.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            private var shown = subjects[0]
            override fun onItemSelected(p: AdapterView<*>?, v: android.view.View?, position: Int, id: Long) {
                if (subjects[position] == shown) return
                shown = subjects[position]
                topic.adapter = ArrayAdapter(this@TargetActivity, android.R.layout.simple_spinner_dropdown_item, topicsOf(shown))
            }
            override fun onNothingSelected(p: AdapterView<*>?) {}
        }
        // a month from now is offered; the server takes one week to one year
        val date = Calendar.getInstance().apply { add(Calendar.MONTH, 1) }
        fun written() = String.format(Locale.US, "%04d-%02d-%02d", date.get(Calendar.YEAR), date.get(Calendar.MONTH) + 1, date.get(Calendar.DAY_OF_MONTH))
        lateinit var pick: android.widget.Button
        pick = Ui.button(this, "By ${written()} (change)", Ui.Kind.QUIET) {
            DatePickerDialog(this, { _, y, m, d -> date.set(y, m, d); pick.text = "By ${written()} (change)" },
                date.get(Calendar.YEAR), date.get(Calendar.MONTH), date.get(Calendar.DAY_OF_MONTH)).show()
        }
        col.addView(pick)
        col.addView(Ui.button(this, "Set my goal") {
            call("PUT", "/device/learn/target", JSONObject().put("subject", subjects[subject.selectedItemPosition]).put("topic", topic.selectedItem as String).put("by", written())) { show(it) }
        })
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
    }
}
