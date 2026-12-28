package uz.ares.phone

import android.content.Context
import android.util.Log
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

/** Yozib olingan buyruq. mine — egasining ovozi (telefon ichida tekshirilgan); pre — matnga aylantirish allaqachon boshlangan */
class Heard(val wav: ByteArray, val mine: Boolean, val rid: String, val pre: Boolean, val cmd: Buyruq.Cmd? = null, val said: String = "")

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
    /** Telefonning o'zi tushungan buyruq: qolgan jimlikni kutmasdan darhol bajariladi */
    @Volatile var hit: Buyruq.Cmd? = null
        private set
    @Volatile private var said = ""

    // so'zlar gapirilayotgan paytning o'zida taniladi: gap tugaganda matn tayyor turadi
    private val q = java.util.concurrent.LinkedBlockingQueue<Any>()
    private var live: Thread? = null
    fun feed(b: ShortArray) {
        if (live == null) {
            if (!Stt.ready()) return
            live = kotlin.concurrent.thread(name = "ares-soz") {
                try {
                    Stt.Stream().use { s ->
                        var t = ""
                        while (true) when (val x = q.take()) {
                            is ShortArray -> t = s.push(x)
                            is java.util.concurrent.CompletableFuture<*> -> @Suppress("UNCHECKED_CAST") (x as java.util.concurrent.CompletableFuture<String>).complete(t)
                            else -> return@use
                        }
                    }
                } catch (e: Throwable) { Log.w(AresService.TAG, "so'z oqimi: ${e.message}") }
            }
        }
        q.offer(ShortArray(b.size) { (b[it] * 2).coerceIn(-32767, 32767).toShort() })
    }
    fun close() { if (live != null) q.offer("tamom") }

    /** Gap to'xtadi (hali tugamagan bo'lishi mumkin) */
    fun pause(pcm: ShortArray, wav: () -> ByteArray) {
        val g = ++gen
        job = pool.submit(Callable {
            // ovoz egasi va so'zlar bir vaqtda tekshiriladi
            val now = Holat.now(c)
            val ask = java.util.concurrent.CompletableFuture<String>()
            if (live != null) q.offer(ask)
            val ok = mine(c, wake, pcm)
            val fast = if (ok && live != null) try { ask.get(700, TimeUnit.MILLISECONDS) } catch (_: Exception) { "" } else ""
            val fx = fast.takeIf { it.isNotBlank() }?.let { Buyruq.parse(it, now) }?.takeIf { Buyruq.sure(it) }
            if (fx != null && g == gen) { said = fast; hit = fx }
            else if (ok) {
                val tf = words.submit(Callable { Stt.text(Hotword.trim(pcm)) })
                val t = try { tf.get(4, TimeUnit.SECONDS) } catch (_: Exception) { null }
                val x = t?.let { Buyruq.near(it, now, free = false, strict = true) }?.takeIf { Buyruq.sure(it) }
                if (g == gen) { said = t ?: ""; hit = x }
            }
            if (ok && hit == null && g == gen && AresService.instance?.early(rid, wav()) == true) sent = g
            ok
        })
    }

    /** Gap davom etdi: hozirgi natija yaroqsiz */
    fun more() { gen++; job = null; hit = null }

    fun done(pcm: ShortArray, wav: ByteArray): Heard {
        val ok = try { job?.get(4, TimeUnit.SECONDS) } catch (_: Exception) { null } ?: mine(c, wake, pcm)
        return Heard(wav, ok, rid, ok && sent == gen, if (ok) hit else null, said)
    }

    companion object {
        private val pool = Executors.newSingleThreadExecutor()
        private val words = Executors.newSingleThreadExecutor()
        /** Oxirgi buyruqda ovoz chegaradan qancha yuqori: qulf paroli faqat aniq ovozda ishlatiladi */
        @Volatile var margin = 0f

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
            margin = s - need
            return s >= need && own >= low
        }
    }
}
