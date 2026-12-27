package uz.ares.phone

import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.WindowManager
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Tinglagich uxlab qolmasin. Egasi tinglashni yoqqan bo'lsa (doimiy bildirishnoma ko'rinib turadi),
 * telefon ilovani o'ldirsa yoki mikrofonni «jim» qilib qo'ysa, tinglash o'zi tiklanadi.
 *
 * Nega jim qoladi: tizim o'ldirib, fonda qayta yoqqan xizmatga Android 11+ mikrofonning o'rniga jimlik beradi.
 * Xizmat ishlayotgandek ko'rinadi, lekin hech narsa eshitmaydi. Davosi: xizmat ekranda ko'rinib turgan oynadan qayta yoqiladi.
 */
object Alive {
    private const val EVERY = 10 * 60_000L
    private val main = Handler(Looper.getMainLooper())
    private var tries = 0
    private var next = 0L

    /** Tinglash kerak, lekin xizmat yo'q */
    fun check(c: Context, why: String) {
        if (!Prefs.paired(c) || !Prefs.background(c)) return
        try { if (AresService.instance == null) AresService.start(c) } catch (_: Exception) {}
        if (WakeService.want(c) && WakeService.instance == null) revive(c, why)
    }

    /** Tinglash yana ishladi */
    fun ok() { tries = 0; next = 0 }

    fun revive(c: Context, why: String) {
        main.post {
            val now = SystemClock.elapsedRealtime()
            if (now < next || !WakeService.want(c)) return@post
            if (AresAssistant.chosen(c) && tries == 0) {
                // asosiy yordamchiga tizim fonda ham mikrofon beradi
                tries++
                next = now + 6_000
                Journal.add(c, "tiklash (yordamchi): $why")
                WakeService.sync(c, true)
                return@post
            }
            // oyna faqat ekran yoniqda ochiladi; o'chiq bo'lsa, ekran yonishi bilan qayta urinamiz
            if (!c.getSystemService(PowerManager::class.java).isInteractive) { Journal.once(c, "ekran o'chiq, tiklash kutilyapti: $why"); return@post }
            tries++
            next = now + if (tries <= 3) 8_000L else if (tries <= 6) 60_000L else 5 * 60_000L
            val from = AresAccessibility.instance ?: if (Settings.canDrawOverlays(c)) c else null
            Journal.add(c, "tiklash $tries: $why" + if (from == null) " (ruxsat yo'q)" else "")
            if (from != null) try {
                from.startActivity(Intent(from, ReviveActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS))
            } catch (e: Exception) {
                Log.w(AresService.TAG, "revive: ${e.message}")
            }
            if (from == null || tries == 3) WakeService.notifyStoppedOnce(c)
        }
    }

    /** Har 10 daqiqada tekshiruv: jarayon o'ldirilgan bo'lsa ham tizim uyg'otadi */
    fun pulse(c: Context) {
        val pi = PendingIntent.getBroadcast(c, 40, Intent(c, PulseReceiver::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        try { c.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + EVERY, pi) } catch (_: Exception) {}
    }

    fun xiaomi() = Build.MANUFACTURER.lowercase() in setOf("xiaomi", "redmi", "poco")

    /** MIUI «Avtozapusk» yoqilganmi. null — bilib bo'lmadi */
    fun autostart(c: Context): Boolean? = try {
        val m = android.app.AppOpsManager::class.java.getMethod("checkOpNoThrow", Int::class.javaPrimitiveType, Int::class.javaPrimitiveType, String::class.java)
        m.invoke(c.getSystemService(android.app.AppOpsManager::class.java), 10008, android.os.Process.myUid(), c.packageName) == 0
    } catch (_: Throwable) {
        null
    }
}

class PulseReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        Alive.pulse(c)
        Alive.check(c, "tinglagich o'chib qolgan")
        // har kecha telefondagi yangiliklarni o'rganish
        val h = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)
        if (h in 2..5 && Organish.done(c) && Organish.due(c)) { val r = goAsync(); kotlin.concurrent.thread { try { Organish.run(c.applicationContext) } catch (_: Exception) {} finally { r.finish() } } }
    }
}

/** Ko'rinmas oyna, bir soniyadan kam turadi: shu paytda Android mikrofon xizmatini to'liq huquq bilan yoqadi */
class ReviveActivity : Activity() {
    private var done = false

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        window.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
    }

    override fun onResume() {
        super.onResume()
        if (done) return
        done = true
        AresService.open(this)
        WakeService.sync(this, true)
        Handler(Looper.getMainLooper()).postDelayed({ finish(); @Suppress("DEPRECATION") overridePendingTransition(0, 0) }, 700)
    }
}

/** Sinov jurnali: chaqirish urinishlari va tinglash uzilishlari. Ovoz yozilmaydi, faqat raqamlar. Telefonda qoladi. */
object Journal {
    private var lastOnce = ""
    private fun file(c: Context) = java.io.File(c.filesDir, "jurnal.txt")

    @Synchronized
    fun add(c: Context, s: String) {
        Log.i(AresService.TAG, "jurnal: $s")
        lastOnce = ""
        try {
            val f = file(c)
            if (f.length() > 60_000) f.writeText(f.readLines().takeLast(300).joinToString("\n") + "\n")
            f.appendText(SimpleDateFormat("dd.MM HH:mm:ss", Locale.US).format(Date()) + "  " + s + "\n")
        } catch (_: Exception) {
        }
    }

    /** Ketma-ket bir xil yozuv takrorlanmaydi */
    fun once(c: Context, s: String) { if (lastOnce != s) { add(c, s); lastOnce = s } }

    fun last(c: Context, n: Int): List<String> = try { file(c).readLines().takeLast(n) } catch (_: Exception) { emptyList() }
}
