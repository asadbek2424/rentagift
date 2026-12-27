package uz.ares.phone

import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Qo'ng'iroq paytidagi kichik panel: «Qo'yish» va «Karnay». Maxsus imkoniyatlar oynasi ekran ustida turganda
 * Android qo'ng'iroq ketayotgan bo'lsa ham mikrofonni ARES bilan bo'lishadi (developer.android.com, sharing-audio-input).
 */
object CallBar {
    private var v: LinearLayout? = null
    private var wm: WindowManager? = null

    fun show() {
        val a = AresAccessibility.instance ?: return
        if (v != null) return
        fun dp(x: Int) = (x * a.resources.displayMetrics.density).toInt()
        val box = LinearLayout(a).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(6), dp(6), dp(6))
            background = GradientDrawable().apply { cornerRadius = dp(26).toFloat(); setColor(Color.parseColor("#e6081024")) }
        }
        box.addView(TextView(a).apply { text = "ARES"; setTextColor(Color.parseColor("#7fe3ff")); textSize = 13f; setPadding(0, 0, dp(10), 0) })
        fun b(t: String, color: String, f: () -> Unit) = box.addView(TextView(a).apply {
            text = t
            setTextColor(Color.WHITE)
            textSize = 15f
            minHeight = dp(44)
            gravity = Gravity.CENTER
            setPadding(dp(16), 0, dp(16), 0)
            background = GradientDrawable().apply { cornerRadius = dp(22).toFloat(); setColor(Color.parseColor(color)) }
            setOnClickListener { f() }
        }, LinearLayout.LayoutParams(-2, dp(44)).apply { marginStart = dp(6) })
        b("Karnay", "#28406a") { AresService.instance?.runFree(Buyruq.Cmd("speaker", mapOf("on" to true))) }
        b("Qo'yish", "#d43a3a") { hang("tugma") }
        val p = WindowManager.LayoutParams(-2, -2, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED, PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL; y = dp(36) }
        try { wm = a.getSystemService(WindowManager::class.java); wm?.addView(box, p); v = box } catch (e: Exception) { v = null }
        a.keys(true)
        val q = box.getChildAt(box.childCount - 1)
        box.postDelayed({ val l = IntArray(2); q.getLocationOnScreen(l); android.util.Log.i(AresService.TAG, "qoyish tugmasi ${l[0] + q.width / 2} ${l[1] + q.height / 2}") }, 500)
    }

    fun hide() {
        val x = v
        v = null
        if (x != null) try { wm?.removeViewImmediate(x) } catch (_: Exception) {}
        AresAccessibility.instance?.keys(false)
    }

    /** Tugma yoki ovoz tugmasi: ovozli buyruqqa bog'liq emas */
    fun hang(by: String) {
        val c = AresApp.ctx ?: return
        kotlin.concurrent.thread {
            try { Calls.end(c); Journal.add(c, "qo'ng'iroq tugatildi ($by)") } catch (e: Exception) { Journal.add(c, "qo'ng'iroq tugamadi ($by): ${e.message}") }
        }
    }
}
