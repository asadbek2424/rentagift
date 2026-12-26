package uz.ares.phone

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import kotlin.math.abs

/**
 * Uyg'otish iborasini tinglash. Hammasi telefon ichida: ovoz diskka yozilmaydi va internetga chiqmaydi.
 *  1) jimlikda hech narsa hisoblanmaydi (batareya);
 *  2) ovoz bo'lsa — ibora modeli har 80 ms tekshiradi;
 *  3) faqat to'liq iboraga yonadi, kim aytsa ham. «Faqat mening ovozimga» yoqilgan bo'lsa, ovoz egasi ham tekshiriladi.
 */
class Hotword(private val ctx: Context, private val onWake: (tail: ByteArray?, phrase: String) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var loop: Thread? = null
    @Volatile var running = false
        private set
    @Volatile private var paused = false
    val halted: Boolean get() = paused || loop == null
    /** Yondi: ibora ortidan aytilgan buyruq yozilyapti */
    @Volatile var firing = false
        private set
    @Volatile private var quietUntil = 0L
    @Volatile private var quietIsEcho = false
    /** Tinglagich «tirikmi»: har 80 ms yangilanadi */
    @Volatile private var beat = 0L

    fun stuck(): Boolean = !paused && (!running || SystemClock.elapsedRealtime() - beat > 20_000)

    fun restart() {
        main.post {
            stopLoop()
            if (!paused) listen()
        }
    }

    fun start() { main.post { if (!paused) listen() } }

    /** Uyg'onishni vaqtincha cheklash. echo=true — ARES o'z ovozidan keyin */
    fun quiet(ms: Long, echo: Boolean = false) {
        val until = SystemClock.elapsedRealtime() + ms
        if (until > quietUntil) { quietUntil = until; quietIsEcho = echo }
    }

    private fun listen() {
        if (loop != null) return
        val t = Thread({ runLoop() }, "ares-hotword")
        loop = t
        running = true
        beat = SystemClock.elapsedRealtime()
        state = "${Prefs.names(ctx)} deyishingizni kutyapman"
        t.start()
        MainActivity.refresh()
    }

    private fun stopLoop() {
        val t = loop
        loop = null
        running = false
        if (t != null && t !== Thread.currentThread()) try { t.join(600) } catch (_: InterruptedException) {}
    }

    /** Buyruq yozilayotganda mikrofonni bo'shatamiz */
    fun pause() { paused = true; stopLoop() }

    fun resume() {
        paused = false
        if (loop == null) main.postDelayed({ if (!paused && loop == null) listen() }, 250)
    }

    fun stop() { pause(); state = "O'chirilgan" }

    private fun runLoop() {
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO)
        val me = Thread.currentThread()
        var mic: Mic? = null
        try {
            val owner = if (Prefs.ownerOnly(ctx)) Owner.load(ctx) else null // null — hamma uchun
            val spot = PhraseSpotter(ctx, Prefs.phrases(ctx))
            val who = owner?.let { SpeakerId(ctx) }
            SpeechGate(ctx) // oldindan yuklansin
            Log.i(AresService.TAG, "tinglagich tayyor")
            mic = Mic.open(ctx)
            val S = PhraseSpotter.STEP
            val ring = ArrayDeque<ShortArray>() // oxirgi ~3 s, faqat xotirada
            // boshida jimlik bilan to'ldiramiz: model 2 s kutmasdan darhol eshitadi
            fun hush() { ring.clear(); val r = java.util.Random(); repeat(34) { ring.addLast(ShortArray(S) { (r.nextGaussian() * 9).toInt().toShort() }) } }
            hush()
            var noise = 150.0
            var hang = 0
            var peak = 0f
            var name = ""
            var top = 0f
            var topName = ""
            var after = -1
            var music = false
            while (loop === me && !paused) {
                val b = ShortArray(S)
                if (!mic.read(b)) throw IllegalStateException("mikrofon uzildi")
                beat = SystemClock.elapsedRealtime()
                ring.addLast(b)
                if (ring.size > 38) ring.removeFirst()
                var sum = 0L
                for (v in b) sum += abs(v.toInt())
                val level = sum.toDouble() / S
                val loud = level > maxOf(60.0, noise * 1.5)
                noise = if (loud) noise * 0.997 + level * 0.003 else noise * 0.95 + level * 0.05
                val was = hang > 0
                if (loud) hang = 20 else if (hang > 0) hang--
                if (hang == 0) {
                    if (top > 0.02f) Log.i(AresService.TAG, "gap: «$topName» %.2f".format(top))
                    top = 0f; peak = 0f; after = -1; continue
                }
                var p: Pair<Float, String> = 0f to ""
                if (!was) { music = Sound.loudHere(ctx); spot.reset(); for (r in ring) p = spot.push(r) } else p = spot.push(b)
                val sens = Prefs.sens(ctx)
                // telefon karnayidan musiqa yoki video chalinyapti: qo'shiq so'zlariga yonib ketmasin (bir pog'ona)
                val th = PHRASE[p.second]?.get(if (music) maxOf(0, sens - 1) else sens) ?: 1f
                if (p.first > top) { top = p.first; topName = p.second }
                if (p.first > th) {
                    if (p.first > peak) { peak = p.first; name = p.second }
                    if (after < 0) after = 0
                }
                if (after < 0) continue
                // ibora oxirigacha eshitilsin: cho'qqidan keyin yana 160 ms
                if (++after < 3 && p.first > th) continue
                after = -1
                // taqillash, eshik, cholg'u: ibora modeliga o'xshab ketsa ham odam ovozi bo'lmasa yonmaydi
                val talk = voiced(ring, S)
                if (talk < 7) {
                    Log.i(AresService.TAG, "odam ovozi emas: «$name» %.2f, nutq $talk".format(peak))
                    peak = 0f
                    spot.reset(); hush(); hang = 0
                    continue
                }
                val e = who?.embed(tail(ring, S))
                val sv = if (owner == null) 9f else if (e == null) -9f else owner.rank(ctx, e)
                val need = if (owner == null) 0f else OWN[sens]
                Log.i(AresService.TAG, "wake «$name» ibora=%.2f egasi=%.2f chegara=%.2f".format(peak, sv, need))
                val pr = probe
                val mine = sv >= need
                val quiet = SystemClock.elapsedRealtime() < quietUntil
                val shown = peak
                peak = 0f
                if (pr != null) { // «Sinov» bo'limi: faqat sanaymiz
                    pr(Event(mine, name, sv))
                    spot.reset(); hush(); hang = 0
                    continue
                }
                when {
                    quiet -> if (quietIsEcho) Prefs.bump(ctx, "echo")
                    !mine -> Prefs.bump(ctx, "begona")
                    else -> {
                        Prefs.bump(ctx, "wake")
                        quiet(3000)
                        fire(mic, me, name, shown)
                        return
                    }
                }
                spot.reset(); hush(); hang = 0
            }
        } catch (e: Throwable) {
            Log.w(AresService.TAG, "hotword: ${e.message}")
            running = false
            state = "Mikrofon band yoki ruxsat yo'q. Qayta urinilmoqda"
            MainActivity.refresh()
            main.postDelayed({ if (!paused && loop === me) { loop = null; listen() } }, 3000)
        } finally {
            mic?.close()
        }
    }

    /**
     * Yondi. «Salom Ares, Chrome och» deb to'xtamay aytilgan bo'lsa — shu gapning o'zi buyruq bo'ladi;
     * to'xtab turilgan bo'lsa — signal chiqadi va buyruq kutiladi.
     */
    private fun fire(mic: Mic, me: Thread, name: String, p: Float) {
        firing = true
        paused = true
        loop = null
        running = false
        main.post { Overlay.listening(ctx) } // darhol ko'rinsin
        AresService.instance?.woke(name, p) // javob beruvchi tayyorlanib tursin (ovoz yuborilmaydi)
        var cmd: ByteArray? = null
        try {
            val gate = SpeechGate(ctx)
            val head = ShortArray(512 * 16)
            val b = ShortArray(512)
            var talk = 0
            for (i in 0 until 16) {
                if (!mic.read(b)) break
                System.arraycopy(b, 0, head, i * 512, 512)
                if (gate.prob(b, 0) > 0.5f && i >= 4) talk++
            }
            if (talk >= 7) cmd = Recorder.record(ctx, mic, head)
        } catch (e: Exception) {
            Log.w(AresService.TAG, "fire: ${e.message}")
        }
        mic.close()
        main.post { firing = false; onWake(cmd, name) }
    }

    /** Oxirgi ~2 s da nechta 32 ms bo'lak odam gapi (Silero) */
    private fun voiced(ring: ArrayDeque<ShortArray>, s: Int): Int {
        val l = ring.toList().takeLast(26)
        val a = ShortArray(l.size * s)
        l.forEachIndexed { i, x -> System.arraycopy(x, 0, a, i * s, s) }
        val g = SpeechGate(ctx)
        var n = 0
        for (i in 0 until a.size / 512) if (g.prob(a, i * 512) > 0.4f) n++
        return n
    }

    /** Iboraning o'zi: oxirgi ~1.7 s, boshidagi jimliksiz */
    private fun tail(ring: ArrayDeque<ShortArray>, s: Int): ShortArray {
        val l = ring.toList().takeLast(21)
        val a = ShortArray(l.size * s)
        l.forEachIndexed { i, x -> System.arraycopy(x, 0, a, i * s, s) }
        return trim(a)
    }

    class Event(val mine: Boolean, val phrase: String, val score: Float)

    companion object {
        /** Sezgirlik 0..4: ibora ehtimoli chegarasi (o'lchov: android/test/wake/juft.py, 17,6 soat olti tildagi begona nutq) */
        val PHRASE = mapOf(
            "salom" to floatArrayOf(0.85f, 0.5f, 0.2f, 0.1f, 0.05f),
            "hey" to floatArrayOf(0.95f, 0.85f, 0.6f, 0.3f, 0.12f),
            "privet" to floatArrayOf(0.9f, 0.6f, 0.3f, 0.15f, 0.08f),
        )
        /** Sezgirlik 0..4: ovoz egasi chegarasi. O'lchovda begonalarning 0.1 / 0.5 / 1 / 1.5 / 2 foizi o'tadi */
        private val OWN = floatArrayOf(2.1f, 1.4f, 1.0f, 0.75f, 0.45f)

        /** Sinov bo'limi ochiq: yonish o'rniga faqat hodisa beriladi */
        @Volatile var probe: ((Event) -> Unit)? = null
        @Volatile var state: String = "O'chiq"

        fun trim(a: ShortArray): ShortArray {
            val w = 320
            var m = 1.0
            val e = DoubleArray(a.size / w) { k -> var s = 0L; for (i in 0 until w) s += abs(a[k * w + i].toInt()); (s.toDouble() / w).also { if (it > m) m = it } }
            val th = m * 0.12
            val f = maxOf(0, e.indexOfFirst { it > th } - 2)
            val t = minOf(e.size - 1, e.indexOfLast { it > th } + 3)
            return if (t - f < 20) a else a.copyOfRange(f * w, minOf(a.size, (t + 1) * w))
        }
    }
}
