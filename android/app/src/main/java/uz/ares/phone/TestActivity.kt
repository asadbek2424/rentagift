package uz.ares.phone

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.BatteryManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Haqiqiy telefonda sinov: o'zim 50, uch begona 50 tadan, televizor 3 soat. Hamma son haqiqiy tinglagichdan olinadi. */
class TestActivity : Activity() {
    private class Kind(val id: String, val title: String, val note: String, val total: Int)

    private val kinds = listOf(
        Kind("men", "Men: 50 marta", "Signal chiqqanda «Salom Ares» deng", 50),
        Kind("b1", "Begona 1: 50 marta", "Boshqa odam aytadi", 50),
        Kind("b2", "Begona 2: 50 marta", "Boshqa odam aytadi", 50),
        Kind("b3", "Begona 3: 50 marta", "Boshqa odam aytadi", 50),
        Kind("tv", "Televizor: 3 soat", "Telefonni televizor yoniga qo'ying, zaryadga ulamang", 0),
    )
    private val main = Handler(Looper.getMainLooper())
    private lateinit var col: LinearLayout
    private var live: TextView? = null
    private var run: Kind? = null
    private var n = 0
    private var hit = 0
    private var foreign = 0
    private var open = false
    private var t0 = 0L
    private var bat0 = 0
    private var uah0 = 0L
    private var cpu0 = 0L
    private var charged = false

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun prefs() = getSharedPreferences("ares_sinov", Context.MODE_PRIVATE)
    private fun res(id: String) = prefs().getString(id, null)?.let { JSONObject(it) }

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        window.statusBarColor = Color.parseColor("#050a18")
        window.navigationBarColor = Color.parseColor("#050a18")
        col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(20), dp(20), dp(30)) }
        setContentView(ScrollView(this).apply { setBackgroundColor(Color.parseColor("#050a18")); addView(col) })
        list()
    }

    private fun tv(s: String, size: Float, color: String, bold: Boolean = false) = TextView(this).apply {
        text = s
        textSize = size
        setTextColor(Color.parseColor(color))
        if (bold) typeface = Typeface.DEFAULT_BOLD
        setPadding(0, dp(4), 0, dp(4))
        col.addView(this)
    }

    private fun bt(s: String, primary: Boolean = false, f: () -> Unit) = Button(this).apply {
        text = s
        isAllCaps = false
        setTextColor(Color.WHITE)
        background = GradientDrawable().apply {
            cornerRadius = dp(18).toFloat()
            if (primary) colors = intArrayOf(Color.parseColor("#3a9bff"), Color.parseColor("#1550d6")) else setColor(Color.parseColor("#0e1a3a"))
        }
        layoutParams = LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(8); bottomMargin = dp(4) }
        setOnClickListener { f() }
        col.addView(this)
    }

    private fun line(k: Kind): String {
        val o = res(k.id) ?: return "Hali sinalmagan"
        return when (k.id) {
            "men" -> "To'g'ri yondi: ${o.optInt("hit")} / ${o.optInt("n")}"
            "tv" -> {
                val m = o.optLong("min")
                "Yolg'on yondi: ${o.optInt("hit")} marta, ${m / 60} soat ${m % 60} daqiqada\n" + power(o)
            }
            else -> "Yolg'on yondi: ${o.optInt("hit")} / ${o.optInt("n")}"
        }
    }

    private fun power(o: JSONObject): String {
        if (o.optBoolean("charged")) return "Batareya: o'lchanmadi, zaryadga ulangan edi"
        val h = o.optLong("min").coerceAtLeast(1) / 60.0
        val mah = o.optDouble("mah", 0.0)
        return "Batareya: ${o.optInt("drop")}% (soatiga %.1f%%)".format(o.optInt("drop") / h) + (if (mah > 0) ", %.0f mAh".format(mah) else "") +
            "\nARES protsessor vaqti: soatiga %.0f soniya".format(o.optLong("cpu") / 1000.0 / h)
    }

    private fun list() {
        col.removeAllViews()
        tv("Sinov", 26f, "#ffffff", true)
        tv("Tinglagich aynan kundalikdagidek ishlaydi, faqat yonish o'rniga sanaydi. Sezgirlik: ${Prefs.sens(this) + 1} / 5.", 14f, "#93a3c4")
        if (!Owner.ready(this)) {
            tv("Avval ovozingizni o'rgating.", 16f, "#ffab40")
            bt("O'rgatish", true) { startActivity(android.content.Intent(this, EnrollActivity::class.java)); finish() }
            return
        }
        for (k in kinds) {
            tv(k.title, 18f, "#8fd3ff", true).setPadding(0, dp(18), 0, 0)
            tv(line(k), 15f, "#ffffff")
            bt(if (res(k.id) == null) "Boshlash" else "Qayta sinash") { start(k) }
        }
        if (kinds.any { res(it.id) != null }) bt("Natijani botga yuborish", true) {
            val ok = AresService.instance?.report(summary()) == true
            android.widget.Toast.makeText(this, if (ok) "Yuborildi" else "Server bilan aloqa yo'q", android.widget.Toast.LENGTH_SHORT).show()
        }
    }

    private fun summary() = "📊 Uyg'otish sinovi (${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}, ilova ${BuildConfigInfo.versionName(this)}, sezgirlik ${Prefs.sens(this) + 1}/5)\n\n" +
        kinds.joinToString("\n\n") { "${it.title}\n${line(it)}" }

    private fun start(k: Kind) {
        if (!WakeService.want(this) || WakeService.instance == null) {
            android.widget.Toast.makeText(this, "Avval «Salom Ares» tinglashni yoqing", android.widget.Toast.LENGTH_LONG).show()
            return
        }
        run = k
        n = 0; hit = 0; foreign = 0; open = false
        t0 = SystemClock.elapsedRealtime()
        val bm = getSystemService(BatteryManager::class.java)
        bat0 = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        uah0 = bm.getLongProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER)
        cpu0 = android.os.Process.getElapsedCpuTime()
        charged = bm.isCharging
        Hotword.probe = { e -> main.post { event(e) } }
        if (k.total > 0) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        col.removeAllViews()
        tv(k.title, 26f, "#ffffff", true)
        tv(k.note + if (k.total == 0) ". Ekranni o'chirsangiz ham bo'ladi, ilovani yopmang." else ". Har safar signaldan keyin bir marta.", 15f, "#c9d3ea")
        live = tv("", 22f, "#8fd3ff", true).apply { gravity = Gravity.CENTER; setPadding(0, dp(40), 0, dp(40)) }
        bt("Tugatish va saqlash") { done() }
        show()
        if (k.total > 0) main.postDelayed(ask, 1500) else main.postDelayed(tick, 10_000)
    }

    /** Har 5 soniyada bitta urinish: signal → 4 soniya ichida yonishi (yoki yonmasligi) kerak */
    private val ask = object : Runnable {
        override fun run() {
            val k = run ?: return
            if (n >= k.total) return done()
            n++
            open = true
            show()
            Thread { Sound.chime(true) }.start()
            main.postDelayed(this, 5000)
        }
    }

    private val tick = object : Runnable {
        override fun run() {
            if (run == null) return
            if (getSystemService(BatteryManager::class.java).isCharging) charged = true
            show()
            if (SystemClock.elapsedRealtime() - t0 >= 3 * 3600_000L) done() else main.postDelayed(this, 10_000)
        }
    }

    private fun event(e: Hotword.Event) {
        val k = run ?: return
        if (!e.mine) foreign++ else if (k.total == 0) hit++ else if (open) { hit++; open = false }
        show()
    }

    private fun show() {
        val k = run ?: return
        live?.text = if (k.total > 0) "$n / ${k.total}\n\nyondi: $hit\nbegona deb rad etildi: $foreign"
        else { val s = (SystemClock.elapsedRealtime() - t0) / 1000; "%d:%02d:%02d\n\nyolg'on yondi: %d\nbegona deb rad etildi: %d".format(s / 3600, s / 60 % 60, s % 60, hit, foreign) }
    }

    private fun done() {
        val k = run ?: return
        val last = if (open && k.total > 0) 4500L else 0L // oxirgi urinishga ham vaqt beramiz
        main.removeCallbacks(ask); main.removeCallbacks(tick)
        main.postDelayed({ save(k) }, if (n >= k.total && k.total > 0) last else 0)
    }

    private fun save(k: Kind) {
        if (run !== k) return
        run = null
        Hotword.probe = null
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val bm = getSystemService(BatteryManager::class.java)
        val min = (SystemClock.elapsedRealtime() - t0) / 60_000
        if (n > 0 || min >= 1) {
            val uah = uah0 - bm.getLongProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER)
            prefs().edit().putString(k.id, JSONObject().put("n", n).put("hit", hit).put("foreign", foreign).put("min", min)
                .put("drop", bat0 - bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)).put("mah", if (uah0 > 0 && uah > 0) uah / 1000.0 else 0.0)
                .put("cpu", android.os.Process.getElapsedCpuTime() - cpu0).put("charged", charged || bm.isCharging)
                .put("at", SimpleDateFormat("dd.MM HH:mm", Locale.US).format(Date())).toString()).apply()
        }
        list()
    }

    override fun onResume() {
        super.onResume()
        if (run == null) list()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (run != null) done() else @Suppress("DEPRECATION") super.onBackPressed()
    }

    override fun onDestroy() {
        run = null
        Hotword.probe = null
        main.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
