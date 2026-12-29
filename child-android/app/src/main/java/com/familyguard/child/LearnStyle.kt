package com.familyguard.child

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.LinearLayout
import android.widget.TextView

/** The colourful pieces of a lesson: the banner, cards, answer choices, progress and chat bubbles. */
object LearnStyle {
    private fun colour(hex: String) = Color.parseColor(hex)

    private fun box(c: Context, fill: Int, radius: Int = 18, stroke: Int? = null) = GradientDrawable().apply {
        cornerRadius = Ui.dp(c, radius).toFloat()
        setColor(fill)
        if (stroke != null) setStroke(Ui.dp(c, 2), stroke)
    }

    private fun press(background: GradientDrawable) = RippleDrawable(ColorStateList.valueOf(colour("#22000000")), background, null)

    private fun text(c: Context, t: String, size: Float, ink: Int, bold: Boolean = false) = TextView(c).apply {
        text = t
        textSize = size
        setTextColor(ink)
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    private fun spaced(c: Context, top: Int) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = Ui.dp(c, top) }

    private fun pad(v: View, all: Int) = Ui.dp(v.context, all).let { v.setPadding(it, it, it, it) }

    /** The top of every learning page. */
    fun banner(c: Context, title: String) = text(c, title, 24f, Color.WHITE, true).apply {
        background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(colour("#5146E5"), colour("#9B45E4")))
            .apply { cornerRadius = Ui.dp(c, 24).toFloat() }
        pad(this, 20)
        layoutParams = spaced(c, 0).apply { bottomMargin = Ui.dp(c, 10) }
    }

    /** A large tappable card with a round picture, a name, a line under it and, when there is one, a progress bar. */
    fun card(c: Context, icon: String, title: String, about: String, tint: String, percent: Int? = null, open: () -> Unit) =
        LinearLayout(c).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = press(box(c, Color.WHITE, 20))
            elevation = Ui.dp(c, 2).toFloat()
            pad(this, 14)
            layoutParams = spaced(c, 10)
            addView(text(c, icon, 26f, colour(tint)).apply {
                gravity = Gravity.CENTER
                background = box(c, (colour(tint) and 0x00FFFFFF) or 0x22000000, 30)
            }, LinearLayout.LayoutParams(Ui.dp(c, 56), Ui.dp(c, 56)))
            addView(LinearLayout(c).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(Ui.dp(c, 14), 0, Ui.dp(c, 6), 0)
                addView(text(c, title, 17f, Ui.NAVY, true))
                addView(text(c, about, 13f, Ui.MUTED))
                if (percent != null) addView(bar(c, percent, colour(tint)), spaced(c, 8))
            }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(text(c, "›", 28f, colour(tint), true))
            setOnClickListener { open() }
        }

    private fun bar(c: Context, percent: Int, fill: Int) = LinearLayout(c).apply {
        orientation = LinearLayout.HORIZONTAL
        background = box(c, colour("#E3EAF6"), 5)
        val done = percent.coerceIn(0, 100)
        addView(View(c).apply { background = box(c, fill, 5) }, LinearLayout.LayoutParams(0, Ui.dp(c, 8), done.toFloat()))
        addView(View(c), LinearLayout.LayoutParams(0, Ui.dp(c, 8), (100 - done).toFloat()))
    }

    /** One segment for each question: green when answered, blue for the one on screen. */
    fun progress(c: Context, answered: List<Boolean>, at: Int) = LinearLayout(c).apply {
        orientation = LinearLayout.HORIZONTAL
        layoutParams = spaced(c, 6)
        answered.forEachIndexed { i, done ->
            val fill = when { i == at -> "#5146E5"; done -> "#0F9D6E"; else -> "#D5DCE8" }
            addView(View(c).apply { background = box(c, colour(fill), 4) },
                LinearLayout.LayoutParams(0, Ui.dp(c, 8), 1f).apply { if (i > 0) marginStart = Ui.dp(c, 6) })
        }
    }

    fun question(c: Context, t: String) = text(c, t, 20f, Ui.NAVY, true).apply {
        background = box(c, Color.WHITE, 20)
        elevation = Ui.dp(c, 2).toFloat()
        pad(this, 18)
        layoutParams = spaced(c, 14)
    }

    /** One answer choice. [paint] shows whether it is the chosen one. */
    fun choice(c: Context, letter: Char, t: String, picked: () -> Unit) = LinearLayout(c).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        pad(this, 14)
        layoutParams = spaced(c, 10)
        addView(text(c, letter.toString(), 16f, Ui.NAVY, true).apply { gravity = Gravity.CENTER },
            LinearLayout.LayoutParams(Ui.dp(c, 34), Ui.dp(c, 34)))
        addView(text(c, t, 17f, Ui.NAVY).apply { setPadding(Ui.dp(c, 12), 0, 0, 0) }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        setOnClickListener { picked() }
        paint(this, false)
    }

    fun paint(choice: LinearLayout, chosen: Boolean) {
        val c = choice.context
        choice.background = press(box(c, if (chosen) colour("#E3ECFF") else Color.WHITE, 16, if (chosen) Ui.BLUE else Ui.BORDER))
        choice.isSelected = chosen
        (choice.getChildAt(0) as TextView).apply {
            background = box(c, if (chosen) Ui.BLUE else colour("#EEF1F7"), 17)
            setTextColor(if (chosen) Color.WHITE else Ui.NAVY)
        }
    }

    /** A rounded block of colour: results, goals and encouragement. */
    fun panel(c: Context, title: String, lines: List<String>, tint: String) = LinearLayout(c).apply {
        orientation = LinearLayout.VERTICAL
        background = box(c, colour(tint), 20)
        pad(this, 16)
        layoutParams = spaced(c, 12)
        addView(text(c, title, 18f, Ui.NAVY, true))
        for (l in lines) addView(text(c, l, 15f, Ui.NAVY).apply { setPadding(0, Ui.dp(c, 4), 0, 0) })
    }

    fun big(c: Context, t: String) = text(c, t, 48f, Ui.NAVY).apply {
        gravity = Gravity.CENTER
        layoutParams = spaced(c, 8)
    }

    /** A line of the tutor chat: the child's on the right, the tutor's on the left. */
    fun bubble(c: Context, t: String, mine: Boolean) = text(c, t, 16f, if (mine) Color.WHITE else Ui.NAVY).apply {
        background = box(c, if (mine) Ui.BLUE else Color.WHITE, 18, if (mine) null else Ui.BORDER)
        setTextIsSelectable(true)
        pad(this, 14)
        layoutParams = spaced(c, 10).apply { if (mine) marginStart = Ui.dp(c, 48) else marginEnd = Ui.dp(c, 24) }
    }
}
