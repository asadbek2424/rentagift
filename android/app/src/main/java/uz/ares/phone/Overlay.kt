package uz.ares.phone

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.WindowManager
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Siri kabi kichik panel: ekran pastida ARES orbi (tinglayotganda «nafas oladi») va qisqa matn (ko'pi bilan 3 qator).
 * To'liq javob — ilovaning o'zida (panelni bossangiz ochiladi).
 */
object Overlay {
    private val main = Handler(Looper.getMainLooper())
    private var root: LinearLayout? = null
    private var orb: ImageView? = null
    private var label: TextView? = null
    private var wm: WindowManager? = null
    private var anim: ValueAnimator? = null
    private val hide = Runnable { remove() }

    private enum class Mode { LISTEN, THINK, SHOW }

    fun listening(c: Context) = show(c, "Eshityapman…", Mode.LISTEN, 20_000)
    fun status(c: Context, text: String) = show(c, text, Mode.THINK, 120_000)
    fun heard(c: Context, text: String) = show(c, "«$text»", Mode.THINK, 120_000)
    fun reply(c: Context, text: String, ok: Boolean) {
        val shown = text.trim().ifEmpty { "Bajarildi." }
        val ms = (5_000 + shown.length * 55L).coerceIn(5_000, 25_000)
        show(c, if (ok) shown else "⚠ $shown", Mode.SHOW, ms)
    }

    /** Ovoz o'qilayotganda panel yopilib qolmasin */
    fun keep(ms: Long) = main.post {
        if (root == null) return@post
        main.removeCallbacks(hide)
        main.postDelayed(hide, ms)
    }

    private fun dp(c: Context, v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), c.resources.displayMetrics).toInt()

    private fun show(c: Context, text: String, mode: Mode, ms: Long) = main.post {
        try {
            ensure(c)
            label?.text = text
            label?.setTextColor(if (text.startsWith("⚠")) Color.parseColor("#ff8a8a") else Color.WHITE)
            animate(mode)
            main.removeCallbacks(hide)
            main.postDelayed(hide, ms)
        } catch (_: Exception) {
            // ruxsat yo'q — panel chiqmaydi, javob baribir ovozda va ilovada
        }
    }

    private fun animate(mode: Mode) {
        val o = orb ?: return
        anim?.cancel()
        o.scaleX = 1f
        o.scaleY = 1f
        o.alpha = 1f
        if (mode == Mode.SHOW) return
        val (to, dur) = if (mode == Mode.LISTEN) 1.18f to 520L else 1.07f to 1100L
        anim = ObjectAnimator.ofFloat(1f, to).apply {
            duration = dur
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
            interpolator = AccelerateDecelerateInterpolator()
            addUpdateListener {
                val v = it.animatedValue as Float
                o.scaleX = v
                o.scaleY = v
                o.alpha = 0.75f + (v - 1f) * 1.4f
            }
            start()
        }
    }

    private fun ensure(c0: Context) {
        if (root != null) return
        val a11y = AresAccessibility.instance
        val c: Context = a11y ?: c0.applicationContext
        val type = when {
            a11y != null -> WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
            Settings.canDrawOverlays(c) -> WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else -> throw IllegalStateException("overlay")
        }
        val w = c.getSystemService(WindowManager::class.java)
        val box = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(c, 16), dp(c, 6), dp(c, 16), dp(c, 12))
            background = GradientDrawable().apply {
                cornerRadius = dp(c, 26).toFloat()
                setColor(Color.argb(225, 6, 10, 20))
                setStroke(dp(c, 1), Color.argb(90, 56, 198, 255))
            }
            elevation = dp(c, 10).toFloat()
            setOnClickListener {
                remove()
                try {
                    c0.applicationContext.startActivity(Intent(c0.applicationContext, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (_: Exception) {
                }
            }
        }
        val img = ImageView(c).apply {
            setImageResource(R.drawable.ares_orb)
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = LinearLayout.LayoutParams(dp(c, 150), dp(c, 64))
        }
        val t = TextView(c).apply {
            textSize = 14f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            maxLines = 3
            ellipsize = TextUtils.TruncateAt.END
            setLineSpacing(0f, 1.1f)
        }
        box.addView(img)
        box.addView(t)
        val lp = WindowManager.LayoutParams(
            dp(c, 320).coerceAtMost(c.resources.displayMetrics.widthPixels - dp(c, 24)),
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = dp(c, 36)
        }
        w.addView(box, lp)
        wm = w
        root = box
        orb = img
        label = t
    }

    fun remove() = main.post {
        anim?.cancel()
        anim = null
        val r = root ?: return@post
        try {
            wm?.removeView(r)
        } catch (_: Exception) {
        }
        root = null
        orb = null
        label = null
        wm = null
    }
}
