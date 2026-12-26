package com.familyguard.child

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.View
import org.json.JSONArray
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin

/** Draws one step of a picture lesson: simple shapes on a square sheet 100 wide and 100 high. */
class PictureView(context: Context, private val shapes: JSONArray) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val colours = mapOf("blue" to "#3b82f6", "green" to "#22c55e", "orange" to "#f97316", "red" to "#ef4444", "yellow" to "#facc15", "grey" to "#94a3b8")

    override fun onMeasure(width: Int, height: Int) {
        val side = MeasureSpec.getSize(width)
        setMeasuredDimension(side, side)
    }

    override fun onDraw(canvas: Canvas) {
        canvas.drawColor(Color.WHITE)
        canvas.scale(width / 100f, width / 100f)
        for (i in 0 until shapes.length()) {
            val s = shapes.getJSONObject(i)
            fun n(key: String) = s.optDouble(key).toFloat()
            fun shape(draw: () -> Unit) {
                colours[s.optString("fill")]?.let { paint.style = Paint.Style.FILL; paint.color = Color.parseColor(it); draw() }
                paint.style = Paint.Style.STROKE; paint.color = INK; paint.strokeWidth = 0.8f; draw()
            }
            fun box() = RectF(n("x") - n("r"), n("y") - n("r"), n("x") + n("r"), n("y") + n("r"))
            fun line(x1: Float, y1: Float, x2: Float, y2: Float) { paint.style = Paint.Style.STROKE; paint.color = INK; paint.strokeWidth = 0.8f; canvas.drawLine(x1, y1, x2, y2, paint) }
            when (s.getString("t")) {
                "circle" -> shape { canvas.drawCircle(n("x"), n("y"), n("r"), paint) }
                "rect" -> shape { canvas.drawRect(n("x"), n("y"), n("x") + n("w"), n("y") + n("h"), paint) }
                // degrees run clockwise from the top; Android counts from the right
                "slice" -> shape { canvas.drawArc(box(), n("from") - 90, n("to") - n("from"), n("to") - n("from") < 360, paint) }
                "line" -> line(n("x1"), n("y1"), n("x2"), n("y2"))
                "arrow" -> {
                    line(n("x1"), n("y1"), n("x2"), n("y2"))
                    val angle = atan2(n("y2") - n("y1"), n("x2") - n("x1"))
                    for (turn in listOf(0.5f, -0.5f)) line(n("x2"), n("y2"), n("x2") - 4 * cos(angle + turn), n("y2") - 4 * sin(angle + turn))
                }
                "text" -> {
                    paint.style = Paint.Style.FILL; paint.color = INK; paint.textAlign = Paint.Align.CENTER
                    paint.textSize = s.optDouble("size", 6.0).toFloat()
                    canvas.drawText(s.getString("text"), n("x"), n("y") - (paint.ascent() + paint.descent()) / 2, paint)
                }
            }
        }
    }

    private companion object { val INK = Color.parseColor("#1f2937") }
}
