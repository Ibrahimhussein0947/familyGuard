package com.familyguard.child

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** Tiny view helpers so the screens stay readable without pulling in a UI toolkit. */
object Ui {
    val NAVY = Color.parseColor("#0B1F3A")
    val MUTED = Color.parseColor("#5B6B82")

    /** Android 15 draws edge to edge: keep content clear of the status and navigation bars. */
    fun applyInsets(v: android.view.View) {
        v.setOnApplyWindowInsetsListener { view, insets ->
            val bars = insets.getInsets(android.view.WindowInsets.Type.systemBars())
            view.setPadding(0, bars.top, 0, bars.bottom)
            insets
        }
    }

    fun dp(c: Context, v: Int) = (v * c.resources.displayMetrics.density).toInt()

    fun column(c: Context) = LinearLayout(c).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(c, 20), dp(c, 28), dp(c, 20), dp(c, 28))
    }

    fun title(c: Context, t: String) = TextView(c).apply {
        text = t; textSize = 24f; setTextColor(NAVY); setTypeface(typeface, Typeface.BOLD)
    }

    fun heading(c: Context, t: String) = TextView(c).apply {
        text = t; textSize = 16f; setTextColor(NAVY); setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(c, 20), 0, dp(c, 4))
    }

    fun body(c: Context, t: String, color: Int = Color.DKGRAY) = TextView(c).apply {
        text = t; textSize = 14f; setTextColor(color)
    }

    fun button(c: Context, t: String, onClick: () -> Unit) = Button(c).apply {
        text = t; isAllCaps = false; setOnClickListener { onClick() }
    }

    fun fmtMs(ms: Long): String {
        val m = ms / 60_000
        return if (m >= 60) "${m / 60}h ${m % 60}m" else if (m > 0) "${m}m" else "<1m"
    }
}
