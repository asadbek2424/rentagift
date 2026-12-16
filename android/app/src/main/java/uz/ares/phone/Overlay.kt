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
    private var mode = Mode.SHOW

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
            this.mode = mode
            label?.text = if (mode == Mode.THINK) "$text\n(to'xtatish uchun bosing)" else text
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
                // ish ketayotgan bo'lsa — bosish uni to'xtatadi; aks holda ilova ochiladi
                if (mode != Mode.SHOW && AresService.busy) {
                    AresService.instance?.cancel()
                    return@setOnClickListener
                }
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
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = dp(c, 36)
        }
        // ekranning boshqa joyiga bosilsa — panel yopiladi (bosish o'sha joyga ham o'tadi)
        box.setOnTouchListener { _, e -> if (e.action == MotionEvent.ACTION_OUTSIDE) remove(); false }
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

    // ------------------------------------------------------------ tasdiq («Ha, yubor» / «Yo'q»)
    private var askBox: LinearLayout? = null
    private var askWm: WindowManager? = null
    private var askCb: ((Boolean) -> Unit)? = null

    /**
     * Har qanday ekran ustida tasdiq so'rash (Maxsus imkoniyatlar oynasi — Xiaomi fon cheklovi unga ta'sir qilmaydi).
     * Tashqariga bosish yoki 60 s javobsiz — «Yo'q». Tasdiq faqat «Ha» tugmasi bilan.
     * Oyna ochilmasa false qaytaradi.
     */
    fun confirm(title: String, body: String, cb: (Boolean) -> Unit): Boolean {
        val a = AresAccessibility.instance ?: return false
        val latch = java.util.concurrent.CountDownLatch(1)
        var ok = false
        main.post {
            try {
                answer(false)
                val c: Context = a
                val w = c.getSystemService(WindowManager::class.java)
                val box = LinearLayout(c).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(dp(c, 20), dp(c, 16), dp(c, 20), dp(c, 14))
                    background = GradientDrawable().apply {
                        cornerRadius = dp(c, 24).toFloat()
                        setColor(Color.argb(245, 8, 12, 22))
                        setStroke(dp(c, 1), Color.parseColor("#ffb547"))
                    }
                    elevation = dp(c, 12).toFloat()
                }
                box.addView(ImageView(c).apply {
                    setImageResource(R.drawable.ares_orb)
                    layoutParams = LinearLayout.LayoutParams(-1, dp(c, 48))
                })
                box.addView(TextView(c).apply {
                    text = title
                    textSize = 16f
                    setTextColor(Color.parseColor("#ffb547"))
                    gravity = Gravity.CENTER
                    setPadding(0, dp(c, 6), 0, 0)
                })
                box.addView(TextView(c).apply {
                    text = body
                    textSize = 14f
                    setTextColor(Color.WHITE)
                    gravity = Gravity.CENTER
                    maxLines = 4
                    ellipsize = TextUtils.TruncateAt.END
                    setPadding(0, dp(c, 6), 0, dp(c, 12))
                })
                val row = LinearLayout(c).apply { gravity = Gravity.CENTER }
                fun btn(t: String, fill: Int, fg: Int, v: Boolean) = Button(c).apply {
                    text = t
                    isAllCaps = false
                    setTextColor(fg)
                    background = GradientDrawable().apply {
                        cornerRadius = dp(c, 16).toFloat()
                        setColor(fill)
                    }
                    layoutParams = LinearLayout.LayoutParams(0, dp(c, 48), 1f).apply { marginStart = dp(c, 5); marginEnd = dp(c, 5) }
                    setOnClickListener { answer(v) }
                }
                row.addView(btn("Yo'q", Color.parseColor("#1b2336"), Color.WHITE, false))
                row.addView(btn("Ha, yubor", Color.parseColor("#ffb547"), Color.BLACK, true))
                box.addView(row)
                box.setOnTouchListener { _, e -> if (e.action == MotionEvent.ACTION_OUTSIDE) answer(false); false }
                val lp = WindowManager.LayoutParams(
                    dp(c, 330).coerceAtMost(c.resources.displayMetrics.widthPixels - dp(c, 24)),
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
                    PixelFormat.TRANSLUCENT
                ).apply {
                    gravity = Gravity.CENTER
                }
                w.addView(box, lp)
                askBox = box
                askWm = w
                askCb = cb
                main.postDelayed(askTimeout, 60_000)
                ok = true
            } catch (_: Exception) {
                ok = false
            }
            latch.countDown()
        }
        latch.await(5, java.util.concurrent.TimeUnit.SECONDS)
        return ok
    }

    private val askTimeout = Runnable { answer(false) }

    private fun answer(v: Boolean) {
        main.removeCallbacks(askTimeout)
        val b = askBox
        val cb = askCb
        askBox = null
        askCb = null
        if (b != null) try {
            askWm?.removeView(b)
        } catch (_: Exception) {
        }
        askWm = null
        cb?.invoke(v)
    }
}
