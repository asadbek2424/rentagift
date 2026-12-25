package uz.ares.phone

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.SweepGradient
import android.os.Build
import android.os.SystemClock
import android.view.Choreographer
import android.view.RoundedCorner
import android.view.View
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sin

/** Ekrandagi animatsiya holati. Ovoz balandligi (level) haqiqiy mikrofon yoki javob ovozidan olinadi. */
object Fx {
    enum class Mode { LISTEN, THINK, SPEAK, SHOW }
    @Volatile var mode = Mode.SHOW
    /** 0..1 */
    @Volatile var level = 0f
}

/** Har kadrda chaqiriladigan ko'rinish: oynada bo'lmasa to'xtaydi */
abstract class LiveView(c: Context) : View(c), Choreographer.FrameCallback {
    protected val d: Float = c.resources.displayMetrics.density
    private var on = false
    protected var time = 0f
    protected var lvl = 0f
    private var last = 0L

    override fun onAttachedToWindow() { super.onAttachedToWindow(); run(true) }
    override fun onDetachedFromWindow() { run(false); super.onDetachedFromWindow() }
    override fun onWindowVisibilityChanged(v: Int) { super.onWindowVisibilityChanged(v); run(v == VISIBLE) }

    private fun run(v: Boolean) {
        if (v == on) return
        on = v
        last = SystemClock.uptimeMillis()
        if (v) Choreographer.getInstance().postFrameCallback(this) else Choreographer.getInstance().removeFrameCallback(this)
    }

    override fun doFrame(t: Long) {
        if (!on) return
        val now = SystemClock.uptimeMillis()
        val dt = min(0.05f, (now - last) / 1000f)
        last = now
        time += dt
        lvl += (Fx.level - lvl) * min(1f, dt * 12f)
        step(dt)
        invalidate()
        Choreographer.getInstance().postFrameCallback(this)
    }

    protected open fun step(dt: Float) {}
}

/** Ekran chetlaridagi nur: tinglaganda ovozga qarab kengayadi, o'ylaganda aylanadi */
class GlowView(c: Context) : LiveView(c) {
    private val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val r = RectF()
    private val m = Matrix()
    private var shader: SweepGradient? = null
    private var show = 0f
    private var turn = 0f
    private var corner = 28 * d

    override fun onSizeChanged(w: Int, h: Int, ow: Int, oh: Int) {
        shader = SweepGradient(w / 2f, h / 2f, intArrayOf(
            Color.parseColor("#2f8bff"), Color.parseColor("#7fe0ff"), Color.parseColor("#ffffff"), Color.parseColor("#4aa0ff"),
            Color.parseColor("#7a6cff"), Color.parseColor("#1f5cff"), Color.parseColor("#8fe3ff"), Color.parseColor("#2f8bff")), null)
        if (Build.VERSION.SDK_INT >= 31) rootWindowInsets?.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.let { if (it.radius > 0) corner = it.radius.toFloat() }
    }

    override fun step(dt: Float) {
        show = min(1f, show + dt * 3.2f)
        turn += dt * when (Fx.mode) { Fx.Mode.THINK -> 150f; Fx.Mode.LISTEN -> 45f + 160f * lvl; Fx.Mode.SPEAK -> 60f; else -> 25f }
    }

    override fun onDraw(cv: Canvas) {
        val s = shader ?: return
        val e = 1f - (1f - show) * (1f - show)
        m.setRotate(turn % 360f, width / 2f, height / 2f)
        s.setLocalMatrix(m)
        p.shader = s
        val breathe = 0.5f + 0.5f * sin(time * 2.4f)
        val size = d * (10f + 5f * breathe + when (Fx.mode) { Fx.Mode.LISTEN, Fx.Mode.SPEAK -> 34f * lvl; Fx.Mode.THINK -> 6f; else -> 0f }) * e
        val n = 16
        // tashqaridan ichkariga so'nadigan halqalar — blur'siz, istalgan telefonda yengil
        for (i in 0 until n) {
            val k = (i + 0.5f) / n
            val o = k * size
            p.strokeWidth = size / n + 1f
            p.alpha = (230 * e * exp(-3.6f * k * k) * (1f - k * 0.35f)).toInt().coerceIn(0, 255)
            r.set(o, o, width - o, height - o)
            val c = (corner - o * 0.6f).coerceAtLeast(6 * d)
            cv.drawRoundRect(r, c, c, p)
        }
    }
}

/** ARES miyasi: saytdagi miyaning o'zi, nuqtalar bilan. Tinglaydi, o'ylaydi, gapiradi. */
class BrainView(c: Context) : LiveView(c) {
    private val pts: ByteArray = data(c)
    private val n = pts.size / 8
    private val B = 6
    private val buf = Array(B) { FloatArray(n * 2) }
    private val cnt = IntArray(B)
    private val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND }
    private var yaw = 0.6f
    private var grow = 0f
    private val col = intArrayOf(0xFF2A4F9E.toInt(), 0xFF3B74DE.toInt(), 0xFF4F9BFF.toInt(), 0xFF7CC4FF.toInt(), 0xFFB5E4FF.toInt(), 0xFFFFFFFF.toInt())

    override fun step(dt: Float) {
        grow = min(1f, grow + dt * 2.6f)
        yaw += dt * if (Fx.mode == Fx.Mode.THINK) 0.9f else 0.35f
    }

    override fun onDraw(cv: Canvas) {
        val cx = width / 2f
        val cy = height / 2f
        val pulse = 1f + (if (Fx.mode == Fx.Mode.SPEAK || Fx.mode == Fx.Mode.LISTEN) 0.10f * lvl else 0f) + 0.012f * sin(time * 2.2f)
        val R = min(width / 2.3f, height / 2.05f) * pulse
        val cs = cos(yaw); val sn = sin(yaw)
        val tilt = 0.18f; val ct = cos(tilt); val st = sin(tilt)
        cnt.fill(0)
        val e = 1f - (1f - grow) * (1f - grow) * (1f - grow)
        val think = Fx.mode == Fx.Mode.THINK
        for (i in 0 until n) {
            val o = i * 8
            var x = pts[o] / 127f; var y = pts[o + 1] / 127f; var z = pts[o + 2] / 127f
            val nx = pts[o + 3] / 127f; val ny = pts[o + 4] / 127f; val nz = pts[o + 5] / 127f
            val fold = pts[o + 6] / 127f
            if (e < 1f) { val s = 1f + (1f - e) * (1.2f + 1.6f * ((i * 37 % 101) / 101f)); x *= s; y *= s; z *= s }
            // aylantirish: Y o'qi, keyin biroz egish
            val x1 = x * cs + z * sn; val z1 = -x * sn + z * cs
            val y2 = y * ct - z1 * st; val z2 = y * st + z1 * ct
            val nz1 = -nx * sn + nz * cs
            val f = ny * st + nz1 * ct // tomoshabinga qaragani
            if (f < -0.15f) continue
            // chet va burmalar yorug'roq
            var b = 0.22f + 0.55f * (1f - f.coerceIn(0f, 1f)).let { it * it } + 0.34f * (1f - fold)
            if (think) { val w = sin(y2 * 5f + x1 * 3f - time * 6f); if (w > 0.72f) b += (w - 0.72f) * 2.6f }
            else if (Fx.mode != Fx.Mode.SHOW) { val w = exp(-((y2 + 1f - (time * 0.9f % 1f) * 2.4f) * 4f).let { it * it }); b += w * 0.35f + lvl * 0.35f }
            val k = (b * e * B).toInt().coerceIn(0, B - 1)
            val a = buf[k]; val j = cnt[k]
            a[j] = cx + x1 * R; a[j + 1] = cy - y2 * R
            cnt[k] = j + 2
        }
        for (k in 0 until B) {
            p.color = col[k]
            p.alpha = (255 * (0.45f + 0.11f * k) * e).toInt().coerceIn(0, 255)
            p.strokeWidth = d * (0.9f + 0.28f * k) * (R / (90 * d)).coerceIn(0.7f, 1.6f)
            cv.drawPoints(buf[k], 0, cnt[k], p)
        }
    }

    companion object {
        private var cache: ByteArray? = null
        private fun data(c: Context): ByteArray = cache ?: c.resources.openRawResource(R.raw.miya).use { it.readBytes() }.also { cache = it }
    }
}
