package com.familyguard.child

import android.os.Bundle
import org.json.JSONObject

/** "My Wish": the child says what they want, gets a path of topics towards it, and sees how much is fulfilled. */
class WishActivity : LearnScreen() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        load()
    }

    private fun load() {
        page("My Wish")
        call("GET", "/device/learn/wish", null) { show(it) }
    }

    private fun show(data: JSONObject) {
        if (data.isNull("wish")) {
            ask(if (data.has("message")) data.getString("message") else null)
            return
        }
        val w = data.getJSONObject("wish")
        page("My Wish")
        col.addView(Ui.body(this, w.getString("wish"), Ui.NAVY))
        note("Fulfilled: ${w.getInt("fulfilled")} of ${w.getInt("total")} steps (${w.getInt("percent")}%). A step is fulfilled when your practice shows you know it well.")
        if (w.isNull("next")) col.addView(Ui.heading(this, "You have fulfilled every step. Well done!"))
        val steps = w.getJSONArray("steps")
        for (i in 0 until steps.length()) {
            val s = steps.getJSONObject(i)
            val state = when (s.getString("state")) {
                "FULFILLED" -> "✓ Fulfilled"
                "IN_PROGRESS" -> "In progress, ${s.getInt("percent")}%"
                else -> "Not started"
            }
            col.addView(Ui.heading(this, "${i + 1}. ${subjectName(s.getString("subject"))}: ${s.getString("topic")}"))
            note(state)
            if (s.getString("why").isNotEmpty()) note(s.getString("why"))
        }
        note("Practise these in My Subjects. Your progress here updates by itself.")
        col.addView(Ui.button(this, "Change my wish", Ui.Kind.QUIET) { ask(null) })
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
    }

    private fun ask(message: String?) {
        page("What do you wish for?")
        if (message != null) col.addView(Ui.body(this, message, Ui.NAVY))
        note("For example: \"I want to be good at fractions\" or \"I want to become a doctor\". Your parent can read your wish.")
        val input = field("I wish...", 2, 200)
        speakButton(input)
        col.addView(Ui.button(this, "Make my path") {
            val wish = input.text.toString().trim()
            if (wish.length >= 3) call("PUT", "/device/learn/wish", JSONObject().put("wish", wish)) { show(it) }
        })
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
    }
}
