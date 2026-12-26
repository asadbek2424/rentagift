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
import android.view.MotionEvent
import android.view.WindowManager
import android.widget.Button
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/**
 * ARES ekrandagi ko'rinishi (Siri kabi, lekin ekranni egallamaydi):
 *  1. uyg'onganda — faqat kichik orb va to'lqinlar («Tinglayapman…»);
 *  2. buyruq va javob — orb ostida qisqa matn (ko'pi bilan 3 qator);
 *  3. ekranning istalgan joyiga tegilsa — o'chadi: ovoz ham, tinglash ham;
 *  4. panelni bosib turilsa — kengayadi: to'liq matn, ⌨ yozish, 🎤 gapirish, ✕ yopish.
 * Oyna fokus olmaydi: video va boshqa ilovalar ishlashda davom etadi.
 */
object Overlay {
    private val main = Handler(Looper.getMainLooper())
    private var root: LinearLayout? = null
    private var orb: BrainView? = null
    private var glow: GlowView? = null
    private var app: Context? = null
    private var label: TextView? = null
    private var panel: LinearLayout? = null
    private var wm: WindowManager? = null
    private var lp: WindowManager.LayoutParams? = null
    private var fullText = ""
    // ovoz o'qilayotganda panel yopilmaydi: u yo'qolsa, egasi ovozni o'chira olmay qoladi
    private val hide = object : Runnable {
        override fun run() { if (AresService.talking) main.postDelayed(this, 700) else remove() }
    }

    /** Egasi ekranga tegdi: hammasi o'chadi (ovoz, tinglash, panel) */
    private fun touched() {
        if (FingerActivity.open || UnlockActivity.open || android.os.SystemClock.uptimeMillis() - AresAccessibility.gestureAt < 900) return
        AresService.instance?.dismiss("teginish") ?: remove()
    }

    private enum class Mode { LISTEN, THINK, SHOW }
    private var mode = Mode.SHOW
    private var expanded = false

    fun listening(c: Context) = show(c, "Tinglayapman…", Mode.LISTEN, 20_000)
    fun status(c: Context, text: String) = show(c, text, Mode.THINK, 120_000)
    fun heard(c: Context, text: String) = show(c, "«$text»", Mode.THINK, 120_000)
    fun reply(c: Context, text: String, ok: Boolean) {
        val shown = text.trim().ifEmpty { "Bajarildi." }
        val ms = (5_000 + shown.length * 55L).coerceIn(5_000, 25_000)
        show(c, if (ok) shown else "⚠ $shown", Mode.SHOW, ms)
    }

    /** Ovoz o'qilayotganda panel yopilib qolmasin */
    fun keep(ms: Long) = main.post {
        if (root == null && !ListenActivity.open) return@post
        main.removeCallbacks(hide)
        main.postDelayed(hide, ms)
    }

    private fun dp(c: Context, v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), c.resources.displayMetrics).toInt()

    private fun show(c: Context, text: String, mode: Mode, ms: Long) = main.post {
        app = c.applicationContext
        Fx.mode = when { mode == Mode.LISTEN -> Fx.Mode.LISTEN; mode == Mode.THINK -> Fx.Mode.THINK; AresService.speaking -> Fx.Mode.SPEAK; else -> Fx.Mode.SHOW }
        // qulf yoki o'chiq ekran: qulf ustidagi to'liq oyna
        if (ListenActivity.open || ListenActivity.locked(c) || ListenActivity.dark(c)) {
            drop()
            ListenActivity.show(c, text)
            main.removeCallbacks(hide)
            main.postDelayed(hide, ms)
            return@post
        }
        try {
            ensure(c)
            this.mode = mode
            fullText = text
            label?.text = text
            label?.setTextColor(if (text.startsWith("⚠")) Color.parseColor("#ff8a8a") else Color.WHITE)
            if (expanded) label?.maxLines = 10
            main.removeCallbacks(hide)
            main.postDelayed(hide, if (expanded) maxOf(ms, 30_000) else ms)
        } catch (_: Exception) {
            // ruxsat yo'q — panel chiqmaydi, javob baribir ilovada
        }
    }

    /** Kichik indikatordan kengaytirilgan panelga */
    private fun expand(c: Context) {
        val r = root ?: return
        val p = panel ?: return
        expanded = true
        p.visibility = android.view.View.VISIBLE
        r.background = GradientDrawable().apply {
            cornerRadius = dp(c, 28).toFloat()
            setColor(Color.argb(235, 6, 12, 30))
            setStroke(dp(c, 1), Color.argb(160, 60, 150, 255))
        }
        r.setPadding(dp(c, 14), dp(c, 6), dp(c, 14), dp(c, 14))
        label?.maxLines = 10
        label?.setShadowLayer(0f, 0f, 0f, 0)
        main.removeCallbacks(hide)
        main.postDelayed(hide, 30_000)
    }

    private fun roundBtn(c: Context, icon: Int, big: Boolean, onClick: () -> Unit) = ImageView(c).apply {
        setImageResource(icon)
        setColorFilter(Color.WHITE)
        val pad = dp(c, if (big) 14 else 12)
        setPadding(pad, pad, pad, pad)
        background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            if (big) {
                colors = intArrayOf(Color.parseColor("#2f8bff"), Color.parseColor("#1446c8"))
                setStroke(dp(c, 2), Color.parseColor("#6fc8ff"))
            } else {
                setColor(Color.parseColor("#1a2440"))
                setStroke(dp(c, 1), Color.parseColor("#2a3a66"))
            }
        }
        val s = dp(c, if (big) 60 else 48)
        layoutParams = LinearLayout.LayoutParams(s, s).apply { marginStart = dp(c, 14); marginEnd = dp(c, 14) }
        setOnClickListener { onClick() }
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
        val app = c0.applicationContext
        val w = c.getSystemService(WindowManager::class.java)
        expanded = false
        val box = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            // kichik holatda fon yo'q — faqat orb va matn
            setPadding(dp(c, 8), 0, dp(c, 8), dp(c, 4))
            setOnClickListener { if (!expanded) touched() }
            setOnLongClickListener { if (!expanded) expand(c); true }
        }
        val o = BrainView(c).apply { layoutParams = LinearLayout.LayoutParams(dp(c, 170), dp(c, 128)) }
        val t = TextView(c).apply {
            textSize = 14f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            maxLines = 3
            ellipsize = TextUtils.TruncateAt.END
            setLineSpacing(0f, 1.1f)
            // har qanday (oq yoki qora) ekranda o'qilsin — qora soya
            setShadowLayer(dp(c, 4).toFloat(), 0f, dp(c, 1).toFloat(), Color.argb(230, 0, 0, 0))
        }
        val ctl = LinearLayout(c).apply {
            gravity = Gravity.CENTER
            visibility = android.view.View.GONE
            setPadding(0, dp(c, 12), 0, 0)
            addView(roundBtn(c, R.drawable.ic_keyboard, false) {
                remove()
                try {
                    app.startActivity(Intent(app, MainActivity::class.java).putExtra(MainActivity.EXTRA_TYPE, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (_: Exception) {
                }
            })
            addView(roundBtn(c, R.drawable.ic_mic, true) {
                val s = AresService.instance
                if (s != null) s.listenNow() else AresService.start(app, AresService.ACTION_LISTEN)
            })
            addView(roundBtn(c, R.drawable.ic_close, false) {
                AresService.instance?.cancel()
                remove()
            })
        }
        box.addView(o)
        box.addView(t)
        box.addView(ctl)
        val p = WindowManager.LayoutParams(
            dp(c, 340).coerceAtMost(c.resources.displayMetrics.widthPixels - dp(c, 20)),
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = dp(c, 36)
        }
        // ekranning istalgan joyiga tegilsa — o'chadi (bosish o'sha ilovaga ham o'tadi)
        box.setOnTouchListener { _, e -> if (e.action == MotionEvent.ACTION_OUTSIDE) touched(); false }
        if (Prefs.glow(c)) try {
            val g = GlowView(c)
            w.addView(g, WindowManager.LayoutParams(-1, -1, type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                PixelFormat.TRANSLUCENT).apply {
                if (android.os.Build.VERSION.SDK_INT >= 28) layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                // Android 12+: boshqa ilova ustidagi oyna 0.8 dan xiraroq bo'lsagina bosishlar ostidagi ilovaga o'tadi
                if (type == WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY) alpha = 0.78f
            })
            glow = g
        } catch (_: Exception) {
        }
        w.addView(box, p)
        wm = w
        lp = p
        root = box
        orb = o
        label = t
        panel = ctl
    }

    fun remove() = main.post {
        ListenActivity.close()
        drop()
    }

    private fun drop() {
        glow?.let { try { wm?.removeView(it) } catch (_: Exception) {} }
        glow = null
        val r = root ?: return
        try {
            wm?.removeView(r)
        } catch (_: Exception) {
        }
        root = null
        orb = null
        label = null
        panel = null
        wm = null
        lp = null
        expanded = false
    }
}
