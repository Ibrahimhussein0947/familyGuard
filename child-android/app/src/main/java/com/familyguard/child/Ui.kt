package com.familyguard.child

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** Tiny view helpers so the screens stay readable without pulling in a UI toolkit. */
object Ui {
    val NAVY = Color.parseColor("#0B1F3A")
    val MUTED = Color.parseColor("#5B6B82")
    val BLUE = Color.parseColor("#2F6BFF")
    val RED = Color.parseColor("#C23B3B")
    val BG = Color.parseColor("#F4F6FA")
    val BORDER = Color.parseColor("#D5DCE8")

    enum class Kind { PRIMARY, DANGER, QUIET }

    /** Android 15 draws edge to edge: keep content clear of the status and navigation bars. */
    fun applyInsets(v: android.view.View) {
        v.setBackgroundColor(BG)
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

    /** A white rounded box with a thin border that groups related lines. */
    fun card(c: Context) = LinearLayout(c).apply {
        orientation = LinearLayout.VERTICAL
        background = rounded(c, Color.WHITE, BORDER)
        setPadding(dp(c, 16), dp(c, 14), dp(c, 16), dp(c, 14))
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    }

    fun title(c: Context, t: String) = TextView(c).apply {
        text = t; textSize = 30f; setTextColor(NAVY); setTypeface(typeface, Typeface.BOLD)
        setPadding(0, 0, 0, dp(c, 4))
    }

    fun heading(c: Context, t: String) = TextView(c).apply {
        text = t; textSize = 13f; setTextColor(MUTED); setTypeface(typeface, Typeface.BOLD)
        isAllCaps = true; letterSpacing = 0.08f
        setPadding(0, dp(c, 26), 0, dp(c, 6))
    }

    fun body(c: Context, t: String, color: Int = Color.DKGRAY) = TextView(c).apply {
        text = t; textSize = 14f; setTextColor(color)
    }

    private fun rounded(c: Context, fill: Int, stroke: Int? = null) = GradientDrawable().apply {
        cornerRadius = dp(c, 14).toFloat(); setColor(fill)
        if (stroke != null) setStroke(dp(c, 1), stroke)
    }

    /** A full-width rounded button. Only for use inside a vertical LinearLayout. */
    fun button(c: Context, t: String, kind: Kind = Kind.PRIMARY, onClick: () -> Unit) = Button(c).apply {
        text = t; isAllCaps = false; textSize = 16f; setTypeface(typeface, Typeface.BOLD)
        stateListAnimator = null; elevation = 0f
        minHeight = dp(c, 52); minimumHeight = dp(c, 52)
        setPadding(dp(c, 18), dp(c, 12), dp(c, 18), dp(c, 12))
        when (kind) {
            Kind.PRIMARY -> { background = rounded(c, BLUE); setTextColor(Color.WHITE) }
            Kind.DANGER -> { background = rounded(c, RED); setTextColor(Color.WHITE) }
            Kind.QUIET -> { background = rounded(c, Color.WHITE, BORDER); setTextColor(NAVY) }
        }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(c, 10) }
        setOnClickListener { onClick() }
    }

    fun fmtMs(ms: Long): String {
        val m = ms / 60_000
        return if (m >= 60) "${m / 60}h ${m % 60}m" else if (m > 0) "${m}m" else "<1m"
    }
}
