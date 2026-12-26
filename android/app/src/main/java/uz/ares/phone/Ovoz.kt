package uz.ares.phone

import android.content.Context
import android.util.Log
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

/** Yozib olingan buyruq. mine — egasining ovozi (telefon ichida tekshirilgan); pre — matnga aylantirish allaqachon boshlangan */
class Heard(val wav: ByteArray, val mine: Boolean, val rid: String, val pre: Boolean)

/**
 * Buyruqni tinglash va KIM aytganini tekshirish. «Ares» dan keyin boshqa odam gapirsa ham bajarilmaydi:
 * uyg'otgan so'z va buyruq birga solishtiriladi (uzunroq gapda ovoz ancha aniq taniladi).
 * Tekshiruvdan o'tmagan ovoz serverga yuborilmaydi.
 * Tezlik: gap to'xtagan zahoti tekshiriladi va yuboriladi, davom etsa — bekor bo'ladi. Shunda jimlikni kutish vaqti bekor ketmaydi.
 */
class Take(private val c: Context, private val wake: ShortArray?) {
    val rid: String = UUID.randomUUID().toString().take(8)
    private var gen = 0
    private var job: Future<Boolean>? = null
    @Volatile private var sent = -1

    /** Gap to'xtadi (hali tugamagan bo'lishi mumkin) */
    fun pause(pcm: ShortArray, wav: () -> ByteArray) {
        val g = ++gen
        job = pool.submit(Callable {
            val ok = mine(c, wake, pcm)
            if (ok && g == gen && AresService.instance?.early(rid, wav()) == true) sent = g
            ok
        })
    }

    /** Gap davom etdi: hozirgi natija yaroqsiz */
    fun more() { gen++; job = null }

    fun done(pcm: ShortArray, wav: ByteArray): Heard {
        val ok = try { job?.get(4, TimeUnit.SECONDS) } catch (_: Exception) { null } ?: mine(c, wake, pcm)
        return Heard(wav, ok, rid, ok && sent == gen)
    }

    companion object {
        private val pool = Executors.newSingleThreadExecutor()

        fun mine(c: Context, wake: ShortArray?, pcm: ShortArray): Boolean {
            val o = Owner.load(c) ?: return false
            val gap = ShortArray(1600)
            val cut = Hotword.trim(pcm)
            val all = if (wake != null) wake + gap + cut else cut
            val t = android.os.SystemClock.elapsedRealtime()
            val e = SpeakerId(c).embed(if (all.size > 16000 * 6) all.copyOf(16000 * 6) else all) ?: return false
            val s = o.rankLong(c, e)
            val need = Owner.LONG[Prefs.sens(c)]
            // buyruqning o'zi alohida ham: «Ares»ni egasi aytib, davomini boshqa odam gapirsa, o'tib ketmasin
            val own = if (wake == null) s else SpeakerId(c).embed(if (cut.size > 16000 * 5) cut.copyOf(16000 * 5) else cut)?.let { o.rankLong(c, it) } ?: return false
            val low = need - if (cut.size < 16000) 0.9f else 0.4f // qisqa gapda o'lchov noaniqroq
            Log.i(AresService.TAG, "buyruq egasi=%.2f chegara=%.2f, o'zi=%.2f/%.2f (%.1f s, %d ms)".format(s, need, own, low, all.size / 16000f, android.os.SystemClock.elapsedRealtime() - t))
            return s >= need && own >= low
        }
    }
}
