package uz.ares.phone

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import android.view.View
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sin

/**
 * ARES orbi: ko'k doira, ichida «A» uchburchak belgisi, ikki yonidan to'lqinlar.
 * Rejimlar: IDLE — tinch; LISTEN — to'lqinlar faol; THINK — sekin «nafas»; LOGO — faqat belgi (sarlavha uchun).
 */
class OrbView(c: Context) : View(c) {
    enum class Mode { IDLE, LISTEN, THINK, LOGO }

    var mode = Mode.IDLE
        set(v) {
            field = v
            if (isAttachedToWindow) restart()
            invalidate()
        }

    /** To'lqinlarni chizish (kichik tugmalarda o'chiriladi) */
    var waves = true

    private var phase = 0f
    private val d = c.resources.displayMetrics.density

    private val glow = Paint(Paint.ANTI_ALIAS_FLAG)
    private val disk = Paint(Paint.ANTI_ALIAS_FLAG)
    private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val ringGlow = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val wave = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND }
    private val logo = Paint(Paint.ANTI_ALIAS_FLAG)
    private val path = Path()
    private val tri = Path().apply { fillType = Path.FillType.EVEN_ODD }

    // shader'lar o'lcham o'zgargandagina qayta yaratiladi (har kadrda emas) — GPU bilan yengil chiziladi
    private var cacheKey = -1f

    /** Kadrlar chastotasi cheklangan animatsiya: batareya va protsessorni tejaydi */
    private val tick = object : Runnable {
        override fun run() {
            val now = android.os.SystemClock.uptimeMillis()
            val period = when (mode) { Mode.LISTEN -> 1400f; Mode.THINK -> 2600f; else -> 5200f }
            phase = ((now % period.toLong()) / period) * (2 * PI).toFloat()
            invalidate()
            postDelayed(this, frameMs())
        }
    }

    private fun frameMs(): Long = when (mode) { Mode.LISTEN -> 40L; Mode.THINK -> 60L; else -> 85L }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        restart()
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(tick)
        super.onDetachedFromWindow()
    }

    override fun onWindowVisibilityChanged(v: Int) {
        super.onWindowVisibilityChanged(v)
        if (v == VISIBLE) restart() else removeCallbacks(tick)
    }

    private fun restart() {
        removeCallbacks(tick)
        // tinch holatda animatsiya yo'q (batareya) — faqat tinglash va o'ylash paytida harakatlanadi
        if (mode == Mode.LOGO || mode == Mode.IDLE || !isAttachedToWindow) return
        post(tick)
    }

    override fun onDraw(cv: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        val cx = w / 2
        val cy = h / 2
        if (mode == Mode.LOGO) {
            drawLogo(cv, cx, cy, min(w, h) * 0.46f)
            return
        }
        val breathe = when (mode) {
            Mode.THINK -> 1f + 0.04f * sin(phase)
            Mode.LISTEN -> 1f + 0.025f * sin(phase * 2)
            else -> 1f
        }
        val r = min(h * 0.36f, w * 0.28f) * breathe

        // tashqi nur — ko'rinish chegarasidan chiqmaydi (to'rtburchak bo'lib qirqilmasin)
        val gr = min(h / 2f, w / 2f) * 0.99f
        val r0 = min(h * 0.36f, w * 0.28f)
        if (cacheKey != w * 10000 + h) {
            cacheKey = w * 10000 + h
            glow.shader = RadialGradient(cx, cy, gr, intArrayOf(Color.argb(140, 40, 120, 255), Color.argb(45, 30, 90, 255), Color.TRANSPARENT), floatArrayOf(r0 / gr, (r0 / gr + 1f) / 2f, 1f), Shader.TileMode.CLAMP)
            disk.shader = RadialGradient(cx, cy - r0 * 0.25f, r0 * 1.1f, intArrayOf(Color.parseColor("#123b8f"), Color.parseColor("#071636"), Color.parseColor("#030a1c")), floatArrayOf(0f, 0.65f, 1f), Shader.TileMode.CLAMP)
        }
        cv.drawCircle(cx, cy, gr, glow)

        // to'lqinlar
        if (waves) drawWaves(cv, w, cx, cy, r)

        // doira
        cv.drawCircle(cx, cy, r, disk)

        // halqa nuri: bir nechta shaffof halqa (blur'siz)
        val base = if (mode == Mode.LISTEN) 110 else 70
        for (k in 3 downTo 1) {
            ringGlow.strokeWidth = (2 + k * 3) * d
            ringGlow.color = Color.argb(base / (k + 1), 60, 160, 255)
            cv.drawCircle(cx, cy, r, ringGlow)
        }
        ring.strokeWidth = 2.2f * d
        ring.color = Color.parseColor("#5fc4ff")
        cv.drawCircle(cx, cy, r, ring)

        drawLogo(cv, cx, cy + r * 0.04f, r * 0.52f)
    }

    private fun drawWaves(cv: Canvas, w: Float, cx: Float, cy: Float, r: Float) {
        val amp = when (mode) { Mode.LISTEN -> r * 0.5f; Mode.THINK -> r * 0.3f; else -> r * 0.22f }
        val spread = w * 0.26f
        val colors = intArrayOf(Color.argb(220, 90, 190, 255), Color.argb(160, 60, 120, 255), Color.argb(130, 140, 110, 255))
        for (k in 0..2) {
            path.reset()
            var x = 0f
            val step = 3 * d
            var first = true
            while (x <= w) {
                val env = exp(-((x - cx) / spread).let { it * it }).toFloat()
                val y = cy + amp * env * sin(x / (14 * d + k * 5 * d) + phase * (1.2f + k * 0.35f) + k * 1.7f)
                if (first) { path.moveTo(x, y); first = false } else path.lineTo(x, y)
                x += step
            }
            wave.strokeWidth = (2.2f - k * 0.5f) * d
            wave.color = colors[k]
            cv.drawPath(path, wave)
        }
    }

    /** «A» shaklidagi uchburchak (tashqi uchburchak ichida bo'shliq) */
    private fun drawLogo(cv: Canvas, cx: Float, cy: Float, s: Float) {
        tri.reset()
        tri.moveTo(cx, cy - s)
        tri.lineTo(cx + s * 0.92f, cy + s * 0.82f)
        tri.lineTo(cx, cy + s * 0.42f)
        tri.lineTo(cx - s * 0.92f, cy + s * 0.82f)
        tri.close()
        tri.moveTo(cx, cy - s * 0.32f)
        tri.lineTo(cx + s * 0.42f, cy + s * 0.5f)
        tri.lineTo(cx, cy + s * 0.3f)
        tri.lineTo(cx - s * 0.42f, cy + s * 0.5f)
        tri.close()
        logo.shader = LinearGradient(cx, cy - s, cx, cy + s, Color.parseColor("#8fe3ff"), Color.parseColor("#1f6dff"), Shader.TileMode.CLAMP)
        cv.drawPath(tri, logo)
    }
}
