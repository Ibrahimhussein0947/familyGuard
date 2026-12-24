package com.familyguard.child

import android.os.Bundle
import android.widget.SeekBar
import android.widget.TextView

/** Predict first, then run the experiment and compare. */
class LabActivity : LearnScreen() {
    private var open = false

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        list()
    }

    private fun list() {
        open = false
        page("Science Laboratory")
        var group = ""
        for (e in LabRules.ALL) {
            if (e.group != group) { group = e.group; col.addView(Ui.heading(this, group)) }
            col.addView(Ui.button(this, e.name, Ui.Kind.QUIET) { run(e) })
        }
        col.addView(Ui.button(this, "Back") { finish() })
    }

    private fun run(e: LabRules.Experiment) {
        open = true
        page(e.name)
        note(e.about)
        col.addView(Ui.body(this, "First guess: ${e.question}", Ui.NAVY))
        val values = e.inputs.map { it.third }.toMutableList()
        val answer = TextView(this).apply { textSize = 20f; setTextColor(Ui.NAVY); setPadding(0, 24, 0, 8) }
        for ((i, input) in e.inputs.withIndex()) {
            val (label, range, start) = input
            val shown = TextView(this).apply { textSize = 16f; setTextColor(Ui.NAVY); text = "$label: $start" }
            col.addView(shown)
            col.addView(SeekBar(this).apply {
                max = range.last - range.first
                progress = start - range.first
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(s: SeekBar?, p: Int, user: Boolean) {
                        values[i] = range.first + p
                        shown.text = "$label: ${values[i]}"
                        answer.text = "" // change something, then guess again
                    }
                    override fun onStartTrackingTouch(s: SeekBar?) {}
                    override fun onStopTrackingTouch(s: SeekBar?) {}
                })
            })
        }
        col.addView(Ui.button(this, "Run the experiment") { answer.text = e.result(values) + "\n" + e.why })
        col.addView(answer)
        col.addView(Ui.button(this, "Other experiments", Ui.Kind.QUIET) { list() })
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (open) list() else @Suppress("DEPRECATION") super.onBackPressed()
    }
}
