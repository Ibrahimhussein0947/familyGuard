package com.familyguard.child

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import android.os.SystemClock
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import kotlin.math.cos
import kotlin.math.sin

/** The Dot Trails board: a night sky, dots that glow and breathe, and a burst of stars when the last pair is joined. */
class DotBoardView(context: Context, private val board: DotRules.Board, private val changed: () -> Unit, private val won: () -> Unit) : View(context) {
    private val size = board.level.size
    private val colours = listOf("#FF5C7A", "#FFC93C", "#3DDC97", "#38BDF8", "#B57BFF", "#FF8A3D", "#F472D0").map(Color::parseColor)
    // each colour also has its own shape, so the pairs can be told apart without seeing colour
    private val marks = listOf("●", "★", "▲", "■", "◆", "♥", "✚")
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var cell = 0f
    private var at = -1
    private var finishedAt = 0L

    override fun onMeasure(w: Int, h: Int) {
        val side = MeasureSpec.getSize(w)
        setMeasuredDimension(side, side)
    }

    override fun onSizeChanged(w: Int, h: Int, oldW: Int, oldH: Int) { cell = w / size.toFloat() }

    private fun x(c: Int) = (c % size + 0.5f) * cell
    private fun y(c: Int) = (c / size + 0.5f) * cell
    private fun faded(colour: Int, alpha: Int) = Color.argb(alpha, Color.red(colour), Color.green(colour), Color.blue(colour))

    override fun onDraw(canvas: Canvas) {
        val now = SystemClock.uptimeMillis()
        val beat = sin(now / 320.0).toFloat()
        paint.style = Paint.Style.FILL
        // a gradient is drawn as see-through as the last colour was, so make that solid first
        paint.color = Color.WHITE
        paint.shader = LinearGradient(0f, 0f, width.toFloat(), height.toFloat(), Color.parseColor("#15104A"), Color.parseColor("#3B1C78"), Shader.TileMode.CLAMP)
        canvas.drawRoundRect(0f, 0f, width.toFloat(), height.toFloat(), cell * 0.3f, cell * 0.3f, paint)
        paint.shader = null

        // squares, lit in the colour of the trail that runs through them
        for (c in 0 until size * size) {
            val owner = board.trails.indexOfFirst { c in it }
            paint.color = if (owner < 0) Color.argb(22, 255, 255, 255) else faded(colours[owner], 55)
            val gap = cell * 0.04f
            val left = c % size * cell + gap
            val top = c / size * cell + gap
            canvas.drawRoundRect(left, top, left + cell - 2 * gap, top + cell - 2 * gap, cell * 0.2f, cell * 0.2f, paint)
        }

        // trails: a soft wide glow, the colour, then a thin shine
        paint.style = Paint.Style.STROKE
        paint.strokeCap = Paint.Cap.ROUND
        paint.strokeJoin = Paint.Join.ROUND
        board.trails.forEachIndexed { i, trail ->
            if (trail.size < 2) return@forEachIndexed
            val line = Path().apply { moveTo(x(trail[0]), y(trail[0])); trail.drop(1).forEach { lineTo(x(it), y(it)) } }
            val glow = if (board.joined(i)) 80 + (30 * beat).toInt() else 60
            for ((wide, colour) in listOf(0.56f to faded(colours[i], glow), 0.34f to colours[i], 0.08f to Color.argb(150, 255, 255, 255))) {
                paint.strokeWidth = cell * wide
                paint.color = colour
                canvas.drawPath(line, paint)
            }
        }

        paint.style = Paint.Style.FILL
        paint.textAlign = Paint.Align.CENTER
        paint.textSize = cell * 0.3f
        board.level.dots.forEachIndexed { i, pair ->
            val colour = colours[i]
            val breathe = if (board.joined(i)) 1f else 1f + 0.06f * sin(now / 320.0 + i).toFloat()
            val r = cell * 0.31f * breathe
            for (c in listOf(pair.first, pair.second)) {
                paint.color = Color.WHITE
                paint.shader = RadialGradient(x(c), y(c), r * 1.7f, faded(colour, 150), faded(colour, 0), Shader.TileMode.CLAMP)
                canvas.drawCircle(x(c), y(c), r * 1.7f, paint)
                paint.shader = RadialGradient(x(c) - r * 0.35f, y(c) - r * 0.35f, r * 1.5f, Ui.lighter(colour, 0.65f), colour, Shader.TileMode.CLAMP)
                canvas.drawCircle(x(c), y(c), r, paint)
                paint.shader = null
                paint.color = Color.argb(235, 255, 255, 255)
                canvas.drawText(marks[i], x(c), y(c) - (paint.ascent() + paint.descent()) / 2, paint)
            }
        }

        // the burst of stars at the end
        if (finishedAt > 0) {
            val t = ((now - finishedAt) / CELEBRATE_MS.toFloat()).coerceAtMost(1f)
            paint.textSize = cell * 0.45f
            for (n in 0 until 36) {
                val angle = n * 2.4
                val far = width * 0.62f * t * (0.45f + (n % 5) * 0.14f)
                paint.color = faded(colours[n % size], (255 * (1f - t)).toInt())
                canvas.drawText(if (n % 3 == 0) "★" else "✦", width / 2f + (cos(angle) * far).toFloat(), height / 2f + (sin(angle) * far).toFloat() + width * 0.2f * t * t, paint)
            }
        }
        if (isAttachedToWindow) postInvalidateOnAnimation()
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(e: MotionEvent): Boolean {
        if (finishedAt > 0 || cell <= 0f) return true
        val cx = (e.x / cell).toInt().coerceIn(0, size - 1)
        val cy = (e.y / cell).toInt().coerceIn(0, size - 1)
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                // the page must not scroll away under a finger that is drawing
                parent.requestDisallowInterceptTouchEvent(true)
                if (board.start(cy * size + cx)) { at = cy * size + cx; changed() }
            }
            MotionEvent.ACTION_MOVE -> {
                if (board.drawing < 0) return true
                // a quick finger skips squares, so walk to where it is one step at a time
                var step = 0
                while (step++ < 2 * size) {
                    val head = board.trails[board.drawing].last()
                    val dx = cx - head % size
                    val dy = cy - head / size
                    if (dx == 0 && dy == 0) break
                    val next = if (Math.abs(dx) >= Math.abs(dy)) head + Integer.signum(dx) else head + size * Integer.signum(dy)
                    val was = board.joined(board.drawing)
                    if (!board.drag(next)) break
                    at = next
                    if (!was && board.joined(board.drawing)) performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                    changed()
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                board.stop()
                changed()
                if (e.actionMasked == MotionEvent.ACTION_UP && board.solved) {
                    finishedAt = SystemClock.uptimeMillis()
                    postDelayed({ won() }, CELEBRATE_MS)
                }
            }
        }
        invalidate()
        return true
    }

    private companion object { const val CELEBRATE_MS = 1500L }
}
