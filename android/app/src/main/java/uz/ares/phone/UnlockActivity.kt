package uz.ares.phone

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.WindowManager
import java.lang.ref.WeakReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Buyruq ekranni talab qiladi, telefon esa qulfda: tizimning o'z qulf oynasi chiqadi (barmoq izi, yuz yoki PIN).
 * Egasi ochgach ish o'zi davom etadi.
 * PIN'ni ovoz chiqarib aytsa ham bo'ladi (sozlamada o'chiriladi): ARES uni tizim oynasida teradi, saqlamaydi va jurnalga yozmaydi.
 * Ketma-ket 3 marta noto'g'ri bo'lsa, 10 daqiqa ovozda qabul qilinmaydi.
 */
class UnlockActivity : Activity() {
    private var asked = false

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        current = WeakReference(this)
        if (latch == null) return finish()
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else @Suppress("DEPRECATION") window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    override fun onResume() {
        super.onResume()
        if (asked) return
        asked = true
        window.decorView.postDelayed({
            if (!isFinishing) getSystemService(KeyguardManager::class.java).requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() = done(true)
                override fun onDismissCancelled() = done(false)
                override fun onDismissError() = done(!ListenActivity.locked(this@UnlockActivity))
            })
        }, 250)
    }

    private fun done(ok: Boolean) {
        result = ok
        latch?.countDown()
        finish()
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        super.onDestroy()
    }

    companion object {
        @Volatile private var latch: CountDownLatch? = null
        @Volatile private var result = false
        @Volatile private var current: WeakReference<UnlockActivity>? = null
        @Volatile private var refusedAt = 0L
        val open: Boolean get() = latch != null

        /** Shu amallar uchun ekran ochiq bo'lishi kerak */
        private val NEED = setOf("open_app", "open_url", "screen", "tap", "type", "scroll", "nav", "screenshot", "message", "settings", "unlock", "play", "toggle")
        /** Shaxsiy ma'lumot: telefonning o'zidan (ovozda) so'ralsa, qulf ochilishi kerak. Botdan so'ralsa — egasi baribir o'zi. */
        private val PRIVATE = setOf("files", "file_get", "contacts", "location")

        private val fails = ArrayList<Long>()
        private fun wrong(): Int { fails.removeAll { SystemClock.elapsedRealtime() - it > 10 * 60_000 }; return fails.size }

        /** Fon oqimidan. Qulf ochiq bo'lsa darhol qaytadi. */
        @Synchronized
        fun need(c: Context, action: String) {
            if ((action !in NEED && !(action in PRIVATE && AresService.busy)) || !ListenActivity.locked(c)) return
            Halt.check()
            // rad etilgan bo'lsa, shu ishning keyingi qadamlari uchun qayta-qayta so'ramaymiz
            if (SystemClock.elapsedRealtime() - refusedAt < 20_000 && refusedAt > 0) throw SecurityException(MSG)
            val l = CountDownLatch(1)
            var why = ""
            result = false
            latch = l
            try {
                AresService.instance?.hold(if (Parol.has(c) && AresService.instance?.byVoice() == true) "Ochyapman…" else "Telefonni oching, davom etaman")
                (AresAccessibility.instance ?: c).startActivity(Intent(c, UnlockActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS or Intent.FLAG_ACTIVITY_NO_ANIMATION))
                val end = SystemClock.elapsedRealtime() + 50_000
                var pin = AresService.takePin()
                val svc = AresService.instance
                val acc = AresAccessibility.instance
                // egasi ilovada kiritib qo'ygan parol: faqat o'z ovozi bilan aytilgan ishda
                var stored = false
                if (pin == null && acc != null && svc?.byVoice() == true && Parol.has(c)) { pin = Parol.get(c); stored = pin != null }
                // ovozda PIN faqat shu telefondan gapirib so'ralgan ishda; botdan kelgan buyruqda mikrofon yoqilmaydi
                var voice = (stored || Prefs.voicePin(c)) && svc != null && acc != null && AresService.busy && wrong() < 3
                if (!voice && pin != null) why = if (wrong() >= 3) "PIN 3 marta noto'g'ri aytildi. Hozir barmoq izi bilan oching" else if (acc == null) "PIN'ni terish uchun «Maxsus imkoniyatlar»da ARES'ni yoqing" else ""
                var hear: java.util.concurrent.Future<String?>? = null
                var again = false
                try {
                    // egasi boshqa yo'l bilan (barmoq izi) ochsa ham bilamiz
                    while (SystemClock.elapsedRealtime() < end && !l.await(200, TimeUnit.MILLISECONDS)) {
                        if (!ListenActivity.locked(c)) break
                        if (!voice) continue
                        val p = pin
                        if (!p.isNullOrEmpty()) {
                            pin = null
                            if (!acc!!.enterPin(p)) { voice = false; svc?.hold("PIN oynasi topilmadi, o'zingiz oching"); continue }
                            val t = SystemClock.elapsedRealtime() + 2_500
                            while (SystemClock.elapsedRealtime() < t && ListenActivity.locked(c)) Thread.sleep(100)
                            if (!ListenActivity.locked(c)) break
                            fails += SystemClock.elapsedRealtime()
                            if (stored) { stored = false; Parol.clear(c); Journal.add(c, "saqlangan ekran paroli to'g'ri kelmadi, o'chirildi"); why = "Saqlangan parol to'g'ri kelmadi, ilovada qayta kiriting"; if (!Prefs.voicePin(c)) voice = false; continue }
                            why = "PIN to'g'ri kelmadi"
                            again = true
                            if (wrong() >= 3) voice = false
                        } else if (hear == null) hear = svc!!.hearPin(again)
                        else if (hear.isDone) {
                            pin = try { hear.get() } catch (_: Exception) { null }
                            hear = null
                            if (pin == null) voice = false // aytmadi: barmoq izini kutamiz
                            else if (pin.isEmpty()) again = true
                        }
                    }
                } finally {
                    hear?.cancel(true)
                }
                if (ListenActivity.locked(c) && !result) {
                    refusedAt = SystemClock.elapsedRealtime()
                    throw SecurityException(if (why.isNotEmpty()) "Telefon qulfda qoldi. $why" else MSG)
                }
                refusedAt = 0
            } finally {
                latch = null
                current?.get()?.let { a -> a.runOnUiThread { a.finish() } }
            }
            ListenActivity.close()
            AresService.instance?.hold("Ochildi, davom etyapman…")
            Thread.sleep(300)
            Halt.check()
        }

        private const val MSG = "Telefon qulfda, egasi ochmadi. Barmoq izi yoki PIN bilan ochilgandan keyin bajariladi"
    }
}
