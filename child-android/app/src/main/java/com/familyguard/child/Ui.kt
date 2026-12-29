package com.familyguard.child

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** Tiny view helpers so the screens stay readable without pulling in a UI toolkit. */
object Ui {
    val NAVY = Color.parseColor("#1C1848")
    val MUTED = Color.parseColor("#62608A")
    val BLUE = Color.parseColor("#5146E5")
    val RED = Color.parseColor("#D13B52")
    val BG = Color.parseColor("#F4F3FE")
    val BORDER = Color.parseColor("#DEDBF5")
    private val VIOLET = Color.parseColor("#8B3FE0")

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
        setPadding(dp(c, 20), dp(c, 28), dp(c, 20), dp(c, 28)); clipToPadding = false; clipChildren = false
    }

    /** A rounded fill that runs from one colour to another, corner to corner. */
    fun gradient(c: Context, from: Int, to: Int, radius: Int = 24) =
        GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(from, to)).apply { cornerRadius = dp(c, radius).toFloat() }

    /** The same colour mixed with white, for the light end of a gradient. */
    fun lighter(colour: Int, amount: Float = 0.25f): Int {
        fun mix(v: Int) = (v + (255 - v) * amount).toInt()
        return Color.rgb(mix(Color.red(colour)), mix(Color.green(colour)), mix(Color.blue(colour)))
    }

    /** Ripples when touched. */
    fun press(background: Drawable): Drawable = RippleDrawable(ColorStateList.valueOf(Color.parseColor("#33808080")), background, null)

    /** A white rounded box, lifted a little off the page, that groups related lines. */
    fun card(c: Context) = LinearLayout(c).apply {
        orientation = LinearLayout.VERTICAL
        background = rounded(c, Color.WHITE)
        elevation = dp(c, 2).toFloat()
        setPadding(dp(c, 18), dp(c, 16), dp(c, 18), dp(c, 16)); clipToPadding = false; clipChildren = false
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    }

    fun title(c: Context, t: String) = TextView(c).apply {
        text = t; textSize = 30f; setTextColor(NAVY); setTypeface(typeface, Typeface.BOLD)
        setPadding(0, 0, 0, dp(c, 4))
    }

    fun heading(c: Context, t: String) = TextView(c).apply {
        text = t; textSize = 13f; setTextColor(BLUE); setTypeface(typeface, Typeface.BOLD)
        isAllCaps = true; letterSpacing = 0.08f
        setPadding(0, dp(c, 26), 0, dp(c, 6))
    }

    fun body(c: Context, t: String, color: Int = Color.DKGRAY) = TextView(c).apply {
        text = t; textSize = 14f; setTextColor(color)
    }

    private fun rounded(c: Context, fill: Int, stroke: Int? = null) = GradientDrawable().apply {
        cornerRadius = dp(c, 20).toFloat(); setColor(fill)
        if (stroke != null) setStroke(dp(c, 1), stroke)
    }

    /** A full-width rounded button. Only for use inside a vertical LinearLayout. */
    fun button(c: Context, t: String, kind: Kind = Kind.PRIMARY, onClick: () -> Unit) = Button(c).apply {
        text = t; isAllCaps = false; textSize = 16f; setTypeface(typeface, Typeface.BOLD)
        stateListAnimator = null; elevation = 0f
        minHeight = dp(c, 52); minimumHeight = dp(c, 52)
        setPadding(dp(c, 18), dp(c, 12), dp(c, 18), dp(c, 12))
        when (kind) {
            Kind.PRIMARY -> { background = press(gradient(c, BLUE, VIOLET, 26)); setTextColor(Color.WHITE); elevation = dp(c, 3).toFloat() }
            Kind.DANGER -> { background = press(gradient(c, RED, lighter(RED), 26)); setTextColor(Color.WHITE); elevation = dp(c, 3).toFloat() }
            Kind.QUIET -> { background = press(rounded(c, Color.WHITE, BORDER)); setTextColor(NAVY) }
        }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(c, 10) }
        setOnClickListener { onClick() }
    }

    fun fmtMs(ms: Long): String {
        val m = ms / 60_000
        return if (m >= 60) "${m / 60}h ${m % 60}m" else if (m > 0) "${m}m" else "<1m"
    }
}
