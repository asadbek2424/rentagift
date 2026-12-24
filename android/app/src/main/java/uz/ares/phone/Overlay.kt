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
 *  3. bosilsa — kengaytirilgan panel: to'liq matn, ⌨ yozish, 🎤 gapirish, ✕ yopish;
 *  4. ekranning boshqa joyiga bosilsa — yopiladi (bosish o'sha ilovaga o'tadi).
 * Oyna fokus olmaydi: video va boshqa ilovalar ishlashda davom etadi.
 */
object Overlay {
    private val main = Handler(Looper.getMainLooper())
    private var root: LinearLayout? = null
    private var orb: OrbView? = null
    private var label: TextView? = null
    private var panel: LinearLayout? = null
    private var wm: WindowManager? = null
    private var lp: WindowManager.LayoutParams? = null
    private var fullText = ""
    private val hide = Runnable { remove() }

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
        if (root == null) return@post
        main.removeCallbacks(hide)
        main.postDelayed(hide, ms)
    }

    private fun dp(c: Context, v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), c.resources.displayMetrics).toInt()

    private fun show(c: Context, text: String, mode: Mode, ms: Long) = main.post {
        try {
            ensure(c)
            this.mode = mode
            fullText = text
            label?.text = text
            label?.setTextColor(if (text.startsWith("⚠")) Color.parseColor("#ff8a8a") else Color.WHITE)
            orb?.mode = when (mode) { Mode.LISTEN -> OrbView.Mode.LISTEN; Mode.THINK -> OrbView.Mode.THINK; else -> OrbView.Mode.IDLE }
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
            setOnClickListener { if (!expanded) expand(c) }
        }
        val o = OrbView(c).apply { layoutParams = LinearLayout.LayoutParams(dp(c, 210), dp(c, 72)) }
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
                if (AresService.busy) AresService.instance?.cancel()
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
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = dp(c, 36)
        }
        // ekranning boshqa joyiga bosilsa — panel yopiladi (bosish o'sha joyga ham o'tadi)
        box.setOnTouchListener { _, e -> if (e.action == MotionEvent.ACTION_OUTSIDE) remove(); false }
        w.addView(box, p)
        wm = w
        lp = p
        root = box
        orb = o
        label = t
        panel = ctl
    }

    fun remove() = main.post {
        val r = root ?: return@post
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
                        setStroke(dp(c, 1), Color.parseColor("#3d8bff"))
                    }
                    elevation = dp(c, 12).toFloat()
                }
                box.addView(OrbView(c).apply {
                    layoutParams = LinearLayout.LayoutParams(-1, dp(c, 56))
                })
                box.addView(TextView(c).apply {
                    text = title
                    textSize = 16f
                    setTextColor(Color.parseColor("#8fd3ff"))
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
                row.addView(btn("Ha, bajar", Color.parseColor("#2f8bff"), Color.WHITE, true))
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

    /** «To'xtat»: ochiq savol yopiladi, javob «Yo'q» */
    fun dismissAsk() {
        main.post { answer(false) }
        main.postDelayed({ answer(false) }, 400) // shu lahzada ochilayotgani ham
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
