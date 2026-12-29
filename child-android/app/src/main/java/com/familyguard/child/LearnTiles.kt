package com.familyguard.child

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.content.res.ColorStateList
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.LinearLayout
import android.widget.TextView

/** The look of the Learn home: a coloured header, then groups of tiles two to a row. */
object LearnTiles {
    class Tile(val icon: String, val title: String, val about: String, val open: () -> Unit)
    class Group(val title: String, val colour: String, val tiles: List<Tile>)

    private fun round(c: Context, fill: Int, radius: Int) = GradientDrawable().apply {
        cornerRadius = Ui.dp(c, radius).toFloat(); setColor(fill)
    }

    private fun text(c: Context, t: String, size: Float, colour: Int, bold: Boolean = false) = TextView(c).apply {
        text = t; textSize = size; setTextColor(colour)
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    private fun row(c: Context, top: Int) = LinearLayout(c).apply {
        orientation = LinearLayout.HORIZONTAL
        isBaselineAligned = false
        layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = Ui.dp(c, top) }
    }

    private fun press(c: Context, background: GradientDrawable) =
        RippleDrawable(ColorStateList.valueOf(Color.parseColor("#22000000")), background, null)

    /** The top card: who is learning, the class (with a way to change it) and today's numbers. */
    fun header(c: Context, grade: Int, streak: Int, rewardsLeft: Int, earn: String, changeClass: () -> Unit) = LinearLayout(c).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Color.parseColor("#5146E5"), Color.parseColor("#9B45E4")))
            .apply { cornerRadius = Ui.dp(c, 24).toFloat() }
        setPadding(Ui.dp(c, 20), Ui.dp(c, 20), Ui.dp(c, 20), Ui.dp(c, 20))
        val soft = Color.parseColor("#E6FFFFFF")
        addView(text(c, "My Learning Companion", 23f, Color.WHITE, true))
        addView(text(c, "Grade $grade  •  Change class ›", 14f, Color.WHITE, true).apply {
            background = press(c, round(c, Color.parseColor("#33FFFFFF"), 20))
            setPadding(Ui.dp(c, 14), Ui.dp(c, 8), Ui.dp(c, 14), Ui.dp(c, 8))
            layoutParams = LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = Ui.dp(c, 12) }
            setOnClickListener { changeClass() }
        })
        addView(row(c, 14).apply {
            for ((i, stat) in listOf("🔥 $streak" to "days in a row", "🎁 $rewardsLeft" to "rewards left today").withIndex()) {
                addView(LinearLayout(c).apply {
                    orientation = LinearLayout.VERTICAL
                    background = round(c, Color.parseColor("#26FFFFFF"), 16)
                    setPadding(Ui.dp(c, 14), Ui.dp(c, 10), Ui.dp(c, 14), Ui.dp(c, 10))
                    addView(text(c, stat.first, 22f, Color.WHITE, true))
                    addView(text(c, stat.second, 12f, soft))
                }, LinearLayout.LayoutParams(0, MATCH_PARENT, 1f).apply { if (i > 0) marginStart = Ui.dp(c, 10) })
            }
        })
        addView(text(c, earn, 13f, soft).apply { setPadding(0, Ui.dp(c, 14), 0, 0) })
    }

    fun add(col: LinearLayout, group: Group) {
        val c = col.context
        val colour = Color.parseColor(group.colour)
        col.addView(row(c, 26).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(android.view.View(c).apply { background = round(c, colour, 3) }, LinearLayout.LayoutParams(Ui.dp(c, 6), Ui.dp(c, 20)))
            addView(text(c, group.title, 18f, Ui.NAVY, true).apply { setPadding(Ui.dp(c, 10), 0, 0, 0) })
        })
        for (pair in group.tiles.chunked(2)) {
            col.addView(row(c, 10).apply {
                pair.forEachIndexed { i, tile ->
                    addView(view(c, tile, colour), LinearLayout.LayoutParams(0, MATCH_PARENT, 1f).apply { if (i > 0) marginStart = Ui.dp(c, 10) })
                }
                // an odd tile keeps the same width as the others
                if (pair.size == 1) addView(android.view.View(c), LinearLayout.LayoutParams(0, 1, 1f).apply { marginStart = Ui.dp(c, 10) })
            })
        }
    }

    private fun view(c: Context, tile: Tile, colour: Int) = LinearLayout(c).apply {
        orientation = LinearLayout.VERTICAL
        background = press(c, round(c, Color.WHITE, 20))
        elevation = Ui.dp(c, 2).toFloat()
        setPadding(Ui.dp(c, 14), Ui.dp(c, 14), Ui.dp(c, 14), Ui.dp(c, 14))
        addView(text(c, tile.icon, 22f, colour).apply {
            gravity = Gravity.CENTER
            background = round(c, (colour and 0x00FFFFFF) or 0x1F000000, 14)
        }, LinearLayout.LayoutParams(Ui.dp(c, 46), Ui.dp(c, 46)))
        addView(text(c, tile.title, 15f, Ui.NAVY, true).apply { setPadding(0, Ui.dp(c, 10), 0, Ui.dp(c, 2)) })
        addView(text(c, tile.about, 12f, Ui.MUTED))
        setOnClickListener { tile.open() }
    }
}
