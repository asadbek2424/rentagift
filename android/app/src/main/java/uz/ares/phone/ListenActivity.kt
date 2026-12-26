package uz.ares.phone

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.view.Gravity
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import java.lang.ref.WeakReference

/** Qulf ekrani ustida: ekranni yoqadi, miya va chetdagi nur, tinglayotgani va javobi. Qulfni ochmaydi. */
class ListenActivity : Activity() {
    private lateinit var label: TextView

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        current = WeakReference(this)
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else @Suppress("DEPRECATION") window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        val dp = resources.displayMetrics.density
        label = TextView(this).apply {
            textSize = 20f
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            maxLines = 9
            setLineSpacing(0f, 1.2f)
            setPadding((34 * dp).toInt(), 0, (34 * dp).toInt(), 0)
            text = lastText
        }
        setContentView(FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#02040c"))
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                addView(BrainView(context).apply { layoutParams = LinearLayout.LayoutParams(-1, (290 * dp).toInt()) })
                addView(label, LinearLayout.LayoutParams(-1, (190 * dp).toInt()))
            }, FrameLayout.LayoutParams(-1, -1))
            if (Prefs.glow(context)) addView(GlowView(context), FrameLayout.LayoutParams(-1, -1))
            // istalgan joyi bosilsa: ovoz, tinglash va oyna o'chadi
            setOnClickListener {
                AresService.instance?.dismiss("teginish")
                close()
            }
        })
        // panel yopilib ulgurgan bo'lsa — ochilib qolmasin
        if (!wanted) finish()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        AresService.instance?.dismiss("orqaga")
        close()
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        super.onDestroy()
    }

    companion object {
        private var current: WeakReference<ListenActivity>? = null
        private var lastText = ""
        private var wanted = false

        val open: Boolean get() = current?.get() != null

        fun locked(c: Context) = c.getSystemService(KeyguardManager::class.java).isKeyguardLocked
        fun dark(c: Context) = !c.getSystemService(PowerManager::class.java).isInteractive

        /** Asosiy oqimda chaqiriladi */
        fun show(c: Context, text: String) {
            lastText = text
            wanted = true
            current?.get()?.let { it.label.text = text; return }
            try {
                c.startActivity(Intent(c, ListenActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS))
            } catch (_: Exception) {
                // tizim ochishga qo'ymadi — ovoz va signal baribir ishlaydi
            }
        }

        fun close() {
            wanted = false
            val a = current?.get() ?: return
            current = null // keyingi xabar yangi joyda chiqsin
            a.runOnUiThread { a.finish() }
        }
    }
}
