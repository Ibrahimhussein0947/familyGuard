package com.familyguard.child

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import android.view.View

/** Ras Dashen, with a marker for each climber as high up the trail as their metres this week. */
class MountainView(context: Context, private val climbers: List<Climber>) : View(context) {
    class Climber(val name: String, val metres: Int, val me: Boolean)

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val colours = listOf("#E53935", "#8E24AA", "#1E88E5", "#00897B", "#F4511E", "#6D4C41")

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        val d = resources.displayMetrics.density
        paint.shader = LinearGradient(0f, 0f, 0f, h, Color.parseColor("#3949AB"), Color.parseColor("#FFCC80"), Shader.TileMode.CLAMP)
        canvas.drawRoundRect(0f, 0f, w, h, 18 * d, 18 * d, paint)
        paint.shader = null

        val peakX = w * 0.55f
        val peakY = h * 0.14f
        fun triangle(colour: String, left: Float, top: Float, topX: Float, right: Float) {
            paint.color = Color.parseColor(colour)
            canvas.drawPath(Path().apply { moveTo(left, h); lineTo(topX, top); lineTo(right, h); close() }, paint)
        }
        triangle("#5C6BC0", -w * 0.2f, h * 0.45f, w * 0.18f, w * 0.7f)
        triangle("#2E7D32", w * 0.02f, peakY, peakX, w * 1.05f)
        // the snow cap follows the two slopes
        paint.color = Color.WHITE
        canvas.drawPath(Path().apply {
            moveTo(peakX, peakY)
            lineTo(peakX - (peakX - w * 0.02f) * 0.18f, peakY + (h - peakY) * 0.18f)
            lineTo(peakX, peakY + (h - peakY) * 0.13f)
            lineTo(peakX + (w * 1.05f - peakX) * 0.18f, peakY + (h - peakY) * 0.18f)
            close()
        }, paint)

        paint.textSize = 24 * d
        canvas.drawText("🚩", peakX - 4 * d, peakY, paint)

        climbers.take(6).forEachIndexed { i, c ->
            val up = (c.metres.toFloat() / SUMMIT).coerceIn(0f, 1f)
            val y = h - 18 * d - up * (h - 18 * d - peakY)
            // the trail narrows towards the top and each climber keeps to their own line
            val spread = (1f - up) * w * 0.11f
            val x = w * 0.45f + up * (peakX - w * 0.45f) + (i - (minOf(climbers.size, 6) - 1) / 2f) * spread
            paint.color = if (c.me) Color.parseColor("#FFD600") else Color.WHITE
            canvas.drawCircle(x, y, (if (c.me) 17 else 14) * d, paint)
            paint.color = Color.parseColor(colours[i % colours.size])
            canvas.drawCircle(x, y, 12 * d, paint)
            paint.color = Color.WHITE
            paint.textSize = 14 * d
            paint.textAlign = Paint.Align.CENTER
            paint.isFakeBoldText = true
            canvas.drawText(c.name.take(1).uppercase(), x, y + 5 * d, paint)
            paint.textAlign = Paint.Align.LEFT
            paint.isFakeBoldText = false
        }
    }

    companion object {
        const val SUMMIT = 4550 // metres, the height of Ras Dashen
    }
}
