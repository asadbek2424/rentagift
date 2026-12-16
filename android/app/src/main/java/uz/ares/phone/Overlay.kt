package uz.ares.phone

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.method.ScrollingMovementMethod
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Siri kabi ekran paneli: pastda chiqadi — «Eshityapman…», eshitilgan gap, ARES javobi.
 * Maxsus imkoniyatlar yoqilgan bo'lsa — uning oynasi (ruxsatsiz ishlaydi), bo'lmasa «boshqa ilovalar ustida» ruxsati bilan.
 */
object Overlay {
    private val main = Handler(Looper.getMainLooper())
    private var root: LinearLayout? = null
    private var title: TextView? = null
    private var body: TextView? = null
    private var wm: WindowManager? = null
    private val hide = Runnable { remove() }

    fun listening(c: Context) = show(c, "🎤 Eshityapman…", "Gapiring", Color.parseColor("#38c6ff"), 20_000)
    fun status(c: Context, text: String) = show(c, "⏳ ARES", text, Color.parseColor("#ffc54d"), 120_000)
    fun heard(c: Context, text: String) = show(c, "Siz:", text, Color.parseColor("#9aa4b2"), 120_000)
    fun reply(c: Context, text: String, ok: Boolean) {
        val shown = text.trim().ifEmpty { "Bajarildi." }
        val ms = (6_000 + shown.length * 60L).coerceAtMost(45_000)
        show(c, if (ok) "ARES" else "ARES ⚠", shown, if (ok) Color.parseColor("#ffb547") else Color.parseColor("#ff6b6b"), ms)
    }

    private fun dp(c: Context, v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), c.resources.displayMetrics).toInt()

    private fun show(c: Context, head: String, text: String, accent: Int, ms: Long) = main.post {
        try {
            ensure(c)
            title?.text = head
            title?.setTextColor(accent)
            body?.text = text
            body?.scrollTo(0, 0)
            (root?.background as? GradientDrawable)?.setStroke(dp(c, 1), accent)
            main.removeCallbacks(hide)
            main.postDelayed(hide, ms)
        } catch (_: Exception) {
            // ruxsat yo'q — panel chiqmaydi, lekin javob baribir ovozda va ilovada ko'rinadi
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
            setPadding(dp(c, 18), dp(c, 14), dp(c, 18), dp(c, 16))
            background = GradientDrawable().apply {
                cornerRadius = dp(c, 22).toFloat()
                setColor(Color.argb(238, 10, 14, 24))
            }
            elevation = dp(c, 8).toFloat()
            setOnClickListener { remove() }
        }
        val t = TextView(c).apply {
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.08f
        }
        val b = TextView(c).apply {
            textSize = 16f
            setTextColor(Color.WHITE)
            maxLines = 9
            isVerticalScrollBarEnabled = true
            movementMethod = ScrollingMovementMethod()
            setPadding(0, dp(c, 6), 0, 0)
        }
        box.addView(t)
        box.addView(b)
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM
            x = 0
            y = dp(c, 28)
            horizontalMargin = 0.03f
        }
        if (Build.VERSION.SDK_INT >= 31) lp.blurBehindRadius = 0
        w.addView(box, lp)
        wm = w
        root = box
        title = t
        body = b
    }

    fun remove() = main.post {
        val r = root ?: return@post
        try {
            wm?.removeView(r)
        } catch (_: Exception) {
        }
        root = null
        title = null
        body = null
        wm = null
    }

}
