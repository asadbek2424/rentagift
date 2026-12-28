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
 *  3) faqat EGASINING ovoziga yonadi. Ovoz o'rgatilmagan bo'lsa, umuman tinglamaydi;
 *  4) «Ares» gap ichida kelsa yonmaydi: oldida jimlik bo'lishi kerak.
 */
class Hotword(private val ctx: Context, private val onWake: (cmd: Heard?, phrase: String) -> Unit) {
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
    /** Yaqinda deyarli yongan urinish: egasi qayta chaqirsa, biroz yumshoqroq tekshiriladi */
    private var nearAt = 0L
    /** Shuncha jimlikdan keyin mikrofon qayta ochiladi (1 daqiqa); telefon jimlikni o'zi nol qilsa, tez-tez uzilmaslik uchun o'sib boradi */
    private var zeroMax = 750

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
        if (!Owner.ready(ctx)) { state = "Avval ovozingizni o'rgating"; MainActivity.refresh(); return }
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
            val owner = Owner.load(ctx) ?: throw IllegalStateException("ovoz o'rgatilmagan")
            val spot = PhraseSpotter(ctx, if (Prefs.hush(ctx)) listOf("salom") else Prefs.phrases(ctx))
            val who = SpeakerId(ctx)
            SpeechGate(ctx) // oldindan yuklansin
            Log.i(AresService.TAG, "tinglagich tayyor")
            mic = Mic.open(ctx, headset = Sound.bt(ctx) && (Prefs.ear(ctx) == "c" || Calls.isRinging()))
            val S = PhraseSpotter.STEP
            val ring = ArrayDeque<ShortArray>() // oxirgi ~3 s, faqat xotirada
            // boshida jimlik bilan to'ldiramiz: model 2 s kutmasdan darhol eshitadi
            fun hush() { ring.clear(); val r = java.util.Random(); repeat(34) { ring.addLast(ShortArray(S) { (r.nextGaussian() * 9).toInt().toShort() }) } }
            hush()
            var noise = 1000.0
            var hang = 0
            var peak = 0f
            var name = ""
            var top = 0f
            var topName = ""
            var after = -1
            var music = false
            var zeros = 0
            var loudest = 0.0
            // chaqirmasdan: oxirgi suhbatdan 60 s ichida yoki ish ketayotganda (musiqa, qo'ng'iroq, budilnik, yo'l)
            var tick = 0
            var ish = Buyruq.Ish.YOQ
            // Instagram, TikTok kabi lenta ekranda ochiq: barmoq bilan boshqariladi, og'ir tanish telefonni qotirmasin
            var watching = false
            var rest = 0
            fun free() = Prefs.free(ctx) && !Prefs.hush(ctx) && Stt.ready() && probe == null && (SystemClock.elapsedRealtime() < freeUntil || ish != Buyruq.Ish.YOQ && !(ish == Buyruq.Ish.MUSIQA && watching))
            // kuchaytirish: past eshitilgan ovoz model o'rgangan balandlikka keltiriladi (o'lchov: android/test/wake/uzoq.py)
            val seg = ArrayDeque<ShortArray>()
            var gain = 0f
            fun up(b: ShortArray, g: Float) = if (g <= 1.01f) b else ShortArray(b.size) { (b[it] * g).toInt().coerceIn(-32767, 32767).toShort() }
            var frames = 0L
            var began = SystemClock.elapsedRealtime()
            var lateAt = 0L
            while (loop === me && !paused) {
                val b = ShortArray(S)
                if (!mic.read(b)) throw IllegalStateException("mikrofon uzildi")
                beat = SystemClock.elapsedRealtime()
                // ulgurmayaptimi: ovoz vaqti haqiqiy vaqtdan qancha orqada
                frames++
                val late = beat - began - frames * 80
                if (late < 0) began = beat - frames * 80
                if (late > 2_500 && beat - lateAt > 600_000) { lateAt = beat; Journal.add(ctx, "telefon ilovani sekinlashtiryapti: %.1f s orqada".format(late / 1000.0)) }
                ring.addLast(b)
                if (ring.size > 38) ring.removeFirst()
                var sum = 0L
                for (v in b) sum += abs(v.toInt())
                val level = sum.toDouble() / S
                // mikrofon ochiq, lekin faqat nol kelyapti: xizmat «ishlayapti», aslida kar
                if (sum == 0L) {
                    if (++zeros % 25 == 0) {
                        if (mic.silenced) WakeService.deaf(true)
                        else if (zeros >= zeroMax) { zeroMax *= 6; Journal.once(ctx, "mikrofondan 1 daqiqa jimlik, qayta ochildi"); throw IllegalStateException("mikrofon jim") }
                    }
                } else { if (zeros >= 25) WakeService.deaf(false); zeros = 0 }
                // yoqilgan zahoti xona shovqini birinchi yarim soniyadan olinadi: past ovoz shu paytda ham o'tib ketmaydi
                if (frames <= 6 && sum > 0) noise = minOf(noise, level)
                val loud = level > maxOf(6.0, noise * 1.3)
                noise = if (loud) noise * 0.997 + level * 0.003 else noise * 0.95 + level * 0.05
                val was = hang > 0
                if (tick++ % 12 == 0) {
                    ish = try { Holat.now(ctx) } catch (_: Exception) { Buyruq.Ish.YOQ }
                    watching = ish == Buyruq.Ish.MUSIQA && !Sound.headset(ctx) && FEED.containsMatchIn(Xotira.front)
                    if (ish != Buyruq.Ish.YOQ && !watching && Prefs.free(ctx) && !Stt.ready() && Stt.has(ctx)) Stt.prepare(ctx)
                }
                if (free()) { rest = 0; val e = ear ?: Ear(owner).also { ear = it; it.start() }; e.offer(b, loud, ish) } else if (ear != null) { ear?.idle(); if (++rest > 375) { ear?.stop(); ear = null; rest = 0 } } // 30 s kerak bo'lmadi: xotira bo'shaydi
                if (loud) hang = 20 else if (hang > 0) hang--
                if (loud && level > loudest) loudest = level
                if (hang == 0) {
                    if (top > 0.15f) { Journal.add(ctx, "yonmadi «$topName»: o'xshashlik %.0f%%, balandlik %.0f".format(top * 100, loudest)); nearAt = SystemClock.elapsedRealtime() }
                    loudest = 0.0
                    if (top > 0.02f) Log.i(AresService.TAG, "gap: «$topName» %.2f".format(top))
                    top = 0f; peak = 0f; after = -1; gain = 0f; seg.clear(); continue
                }
                var p: Pair<Float, String> = 0f to ""
                if (!was) { music = Sound.loudHere(ctx); seg.clear(); gain = 0f; ring.toList().takeLast(5).dropLast(1).forEach { seg.addLast(it) } }
                seg.addLast(b)
                if (seg.size > 30) seg.removeFirst()
                var mx = 1
                for (x in seg) for (v in x) mx = maxOf(mx, abs(v.toInt()))
                val want = (9000f / mx).coerceIn(1f, 40f)
                if (gain == 0f || want < gain / 1.5f) { gain = want; spot.calmReset(); for (x in seg) p = spot.push(up(x, gain)) } else p = spot.push(up(b, gain))
                val sens = Prefs.sens(ctx)
                // telefon karnayidan musiqa yoki video chalinyapti: qo'shiq so'zlariga yonib ketmasin (bir pog'ona)
                val again = SystemClock.elapsedRealtime() - nearAt < 6_000
                val th = (PHRASE[p.second]?.get(if (music) maxOf(0, sens - 1) else sens) ?: 1f) * if (again) 0.75f else 1f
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
                // ikkinchi tekshiruv: xuddi shu ovoz boshqa balandlik va siljishda ham «Ares» bo'lib chiqsin (o'xshash so'zlarni to'sadi)
                val sure = if (name in CONFIRM) spot.confirm(name, seg.toList().takeLast(20), gain) else 1f
                if (sure < (CONFIRM[name] ?: 0f)) {
                    Journal.add(ctx, "yonmadi: «$name»ga o'xshash so'z, %.0f%%, tasdiq %.0f%%".format(peak * 100, sure * 100))
                    peak = 0f; hush(); hang = 0; top = 0f
                    continue
                }
                val hear = ArrayDeque(ring.map { up(it, gain) })
                val v = voiced(hear, S)
                val talk = v.count { it }
                if (talk < 5) {
                    Log.i(AresService.TAG, "odam ovozi emas: «$name» %.2f, nutq $talk".format(peak))
                    peak = 0f
                    hush(); hang = 0; top = 0f
                    continue
                }
                val said = tail(hear, S)
                val e = who.embed(said)
                val sv = if (e == null) -9f else owner.rank(ctx, e)
                // suhbat ichida aytilgan «Ares»: ovoz juda aniq bo'lmasa, yonmaydi
                val inside = spokenBefore(v) > if (name == "ares") 30 else 48
                val need = Owner.SHORT[sens] + (if (inside) 0.7f else 0f) - (if (again) 0.5f else 0f) - (if (peak >= 0.9f && !inside) 0.4f else 0f)
                Log.i(AresService.TAG, "wake «$name» ibora=%.2f egasi=%.2f chegara=%.2f%s".format(peak, sv, need, if (inside) " (gap ichida)" else ""))
                val pr = probe
                val mine = sv >= need && (!inside || peak >= 0.8f)
                val quiet = SystemClock.elapsedRealtime() < quietUntil
                val shown = peak
                Journal.add(ctx, (if (quiet) "yonmadi (endigina yongan edi)" else if (mine) "YONDI" else "yonmadi (ovoz egasi tanilmadi)") + " «$name»: o'xshashlik %.0f%%, ovoz %.1f / %.1f, balandlik %.0f, kuchaytirish %.0f×".format(shown * 100, sv, need, loudest, gain))
                if (!mine && sv >= need - 1.2f) nearAt = SystemClock.elapsedRealtime()
                peak = 0f
                if (pr != null) { // «Sinov» bo'limi: faqat sanaymiz
                    pr(Event(mine, name, sv))
                    hush(); hang = 0; top = 0f
                    continue
                }
                when {
                    quiet -> if (quietIsEcho) Prefs.bump(ctx, "echo")
                    !mine -> Prefs.bump(ctx, "begona")
                    else -> {
                        Prefs.bump(ctx, "wake")
                        quiet(3000)
                        Hotword.gain = gain; fire(Mic.Boost(mic, gain), me, name, shown, said)
                        return
                    }
                }
                hush(); hang = 0; top = 0f
            }
        } catch (e: Throwable) {
            Log.w(AresService.TAG, "hotword: ${e.message}")
            if (loop === me) Journal.once(ctx, "mikrofon xatosi: ${e.message}")
            running = false
            state = "Mikrofon band yoki ruxsat yo'q. Qayta urinilmoqda"
            MainActivity.refresh()
            main.postDelayed({ if (!paused && loop === me) { loop = null; listen() } }, 3000)
        } finally {
            mic?.close()
            ear?.stop(); ear = null
        }
    }

    private var ear: Ear? = null

    /**
     * Chaqirmasdan aytilgan qisqa buyruqlar. Alohida oqimda: og'ir hisob «Ares»ni eshitishga xalaqit bermaydi.
     */
    private inner class Ear(private val owner: Owner) {
        private val q = java.util.concurrent.LinkedBlockingQueue<Triple<ShortArray, Boolean, Buyruq.Ish>>(80)
        @Volatile private var on = true
        @Volatile private var used = false
        fun start() = kotlin.concurrent.thread(name = "ares-quloq") { try { run() } catch (_: InterruptedException) {} catch (e: Throwable) { Log.w(AresService.TAG, "quloq: ${e.message}") } }.let {}
        /** Tovush boshlanishidan oldingi bo'laklar: so'zning boshi kesilmasin */
        private val pre = ArrayDeque<ShortArray>()
        fun offer(b: ShortArray, loud: Boolean, ish: Buyruq.Ish) {
            if (loud || used) {
                if (!used) { pre.forEach { q.offer(Triple(it, true, ish)) }; pre.clear() }
                used = true
                if (!q.offer(Triple(b, loud, ish))) q.clear()
            } else { pre.addLast(b); if (pre.size > 3) pre.removeFirst() }
        }
        fun idle() { if (used) { used = false; q.clear() } }
        fun stop() { on = false; q.clear(); q.offer(Triple(ShortArray(0), false, Buyruq.Ish.YOQ)) }

        private fun run() {
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_DEFAULT)
            val who = SpeakerId(ctx)
            Stt.Stream().use { st ->
                val gap = ArrayList<ShortArray>()
                var calm = 0; var partial = ""; var same = 0; var g = 1f
                fun clear() { gap.clear(); calm = 0; partial = ""; same = 0; st.reset(); used = q.isNotEmpty() }
                while (on) {
                    val (b, loud, ish) = q.take()
                    if (!on) break
                    if (!loud && gap.isEmpty()) { used = false; continue }
                    if (gap.isEmpty()) g = 1f
                    gap += b
                    calm = if (loud) 0 else calm + 1
                    var m = 1
                    for (x in gap) for (v in x) m = maxOf(m, abs(v.toInt()))
                    val w0 = (9000f / m).coerceIn(1f, 40f)
                    var p = ""
                    if (gap.size == 1 || w0 < g / 1.5f) { g = w0; st.reset(); for (x in gap) p = st.push(boost(x, g)) } else p = st.push(boost(b, g))
                    same = if (p == partial && p.isNotEmpty()) same + 1 else 0
                    partial = p
                    // jimlik kelsa — gap tugagan; musiqa ustidan esa jimlik bo'lmaydi: matn o'zgarmay qolsa tekshiriladi
                    if (calm != 3 && calm < 5 && same != 3 && same != 5 && gap.size <= 62) continue
                    val win = SystemClock.elapsedRealtime() < freeUntil
                    val end = calm >= 5 || gap.size > 62
                    val text = if (end) st.end() else p
                    val w = text.split(" ")
                    val x = if (calm >= 3) hear(text, ish, win)?.takeIf { end || Buyruq.more(it) == 0 } else (minOf(3, w.size) downTo 1).firstNotNullOfOrNull { hear(w.takeLast(it).joinToString(" "), ish, win) }
                    if (x != null) {
                        val n = PhraseSpotter.STEP
                        val pcm = ShortArray(gap.size * n); gap.forEachIndexed { i, a -> System.arraycopy(boost(a, g), 0, pcm, i * n, n) }
                        val cut = trim(if (calm >= 3) pcm else pcm.copyOfRange(maxOf(0, pcm.size - 16000 * 2), pcm.size))
                        val sv = who.embed(cut)?.let { owner.rankLong(ctx, it) } ?: -9f
                        val need = Owner.LONG[sens0()] + 0.1f // chaqirilmagan: chegara yumshatilmaydi
                        Journal.add(ctx, (if (sv >= need) "chaqirmasdan: " else "chaqirmasdan rad etildi (begona ovoz): ") + "${x.act}, ovoz %.1f / %.1f".format(sv, need))
                        Take.margin = sv - need
                        if (sv >= need && on) { keep(); main.post { AresService.instance?.runFree(x) } }
                        clear()
                    } else if (end) {
                        // telefon tushunmadi, lekin 60 soniya ichida egasi buyruq ohangida aytdi: AI'ga
                        if (win && ish != Buyruq.Ish.QONGIROQ && ish != Buyruq.Ish.JIRINGLAYAPTI && gap.size >= 12 && Buyruq.wish(text)) {
                            val n = PhraseSpotter.STEP
                            val pcm = ShortArray(gap.size * n); gap.forEachIndexed { i, a -> System.arraycopy(boost(a, g), 0, pcm, i * n, n) }
                            val sv = who.embed(trim(pcm))?.let { owner.rankLong(ctx, it) } ?: -9f
                            val ok = sv >= Owner.LONG[sens0()] + 0.1f
                            Journal.add(ctx, (if (ok) "chaqirmasdan, AI'ga: " else "chaqirmasdan rad etildi (begona ovoz): ") + "ovoz %.1f".format(sv))
                            if (ok && on) { keep(); main.post { AresService.instance?.freeAsk(pcm) } }
                        }
                        clear()
                    }
                }
            }
        }
        private fun boost(b: ShortArray, g: Float) = if (g <= 1.01f) b else ShortArray(b.size) { (b[it] * g).toInt().coerceIn(-32767, 32767).toShort() }
    }
    private fun sens0() = Prefs.sens(ctx)

    /** Chaqirilmagan gap: ish paytida — faqat qisqa ro'yxat; 60 soniya ichida — har qanday tushunarli buyruq */
    private fun hear(text: String, ish: Buyruq.Ish, win: Boolean): Buyruq.Cmd? {
        if (text.isBlank()) return null
        Buyruq.near(text, ish, free = true)?.let { return it }
        return if (win && ish != Buyruq.Ish.QONGIROQ && ish != Buyruq.Ish.JIRINGLAYAPTI) Buyruq.parse(text, ish)?.takeIf { Buyruq.sure(it) && it.act !in setOf("power", "stop") } else null
    }

    /**
     * Yondi. «Salom Ares, Chrome och» deb to'xtamay aytilgan bo'lsa — shu gapning o'zi buyruq bo'ladi;
     * to'xtab turilgan bo'lsa — signal chiqadi va buyruq kutiladi.
     */
    private fun fire(mic: Mic, me: Thread, name: String, p: Float, said: ShortArray) {
        firing = true
        paused = true
        loop = null
        running = false
        ear?.stop(); ear = null
        freeUntil = SystemClock.elapsedRealtime() + FREE
        empty = false
        if (Prefs.hush(ctx)) Prefs.setHush(ctx, false)
        main.post { Overlay.listening(ctx) } // darhol ko'rinsin
        AresService.instance?.woke(name, p) // javob beruvchi tayyorlanib tursin (ovoz yuborilmaydi)
        var cmd: Heard? = null
        last = said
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
            if (talk >= 7) cmd = Recorder.record(ctx, mic, head, wake = said)
            else if (!Sound.bt(ctx) && !Prefs.aha(ctx) && AresService.instance != null) {
                // mikrofon yopilmaydi: signal chalinayotganda aytilgan gap ham kesilmaydi
                empty = true
                AresService.instance?.prelisten()
                kotlin.concurrent.thread { Sound.chime(true) }
                cmd = Recorder.record(ctx, mic, waitMs = 5500, wake = said, pre = head) { !AresService.listening }
                if (cmd != null && cmd.cmd == null) Sound.chime(false)
            }
        } catch (e: Exception) {
            Log.w(AresService.TAG, "fire: ${e.message}")
        }
        mic.close()
        main.post { firing = false; onWake(cmd, name) }
    }

    /** Oxirgi ~2,4 s: har 32 ms da odam gapi bormi (Silero) */
    private fun voiced(ring: ArrayDeque<ShortArray>, s: Int): BooleanArray {
        val l = ring.toList().takeLast(30)
        val a = ShortArray(l.size * s)
        l.forEachIndexed { i, x -> System.arraycopy(x, 0, a, i * s, s) }
        val g = SpeechGate(ctx)
        return BooleanArray(a.size / 512) { g.prob(a, it * 512) > 0.4f }
    }

    /** Ibora bilan bir nafasda aytilgan gapning uzunligi (32 ms bo'laklarda): 250 ms jimlikkacha orqaga */
    private fun spokenBefore(v: BooleanArray): Int {
        var i = v.size - 1
        while (i >= 0 && !v[i]) i--
        val end = i
        var hush = 0
        while (i >= 0) { if (v[i]) hush = 0 else if (++hush >= 8) break; i-- }
        return end - i - hush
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
        const val FREE = 60_000L
        /** Oxirgi yongandagi kuchaytirish: tugma bilan gapirilganda ham past ovoz eshitilsin */
        @Volatile var gain = 1f
        /** Shu vaqtgacha «Ares»siz tinglanadi; har buyruqdan keyin yangilanadi */
        private val FEED = Regex("instagram|musically|trill|tiktok|snapchat|likee|facebook\\.katana")
        @Volatile var freeUntil = 0L
        fun keep(ms: Long = FREE) { freeUntil = maxOf(freeUntil, SystemClock.elapsedRealtime() + ms) }
        /** Yondi, lekin gapirilmadi (shu mikrofon bilan kutib bo'lingan) */
        @Volatile var empty = false
        /** Sezgirlik 0..4: ibora ehtimoli chegarasi (o'lchov: juft.py, yolgiz.py). «Ares»: moslashgandan keyin 79 / 89 / ~91 / 97 / 98% eshitadi, begona nutqda soatiga 0 / 0 / 0 / 0,1 / 0,35 marta (ovoz egasi tekshiruvidan OLDIN) */
        val PHRASE = mapOf(
            "ares" to floatArrayOf(0.7f, 0.5f, 0.3f, 0.1f, 0.05f),
            "salom" to floatArrayOf(0.85f, 0.5f, 0.25f, 0.1f, 0.05f),
        )
        // yolg'iz «Ares»da bu tekshiruv haqiqiy chaqiruvlarning ham 8–10 foizini to'sardi (o'lchov: uzoq.py), shuning uchun faqat «Salom Ares»da
        private val CONFIRM = mapOf("salom" to 0.1f)
        /** Uyg'otgan so'zning o'zi: buyruq bilan birga tekshiriladi */
        @Volatile var last: ShortArray? = null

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
            return if (t - f < 14) a else a.copyOfRange(f * w, minOf(a.size, (t + 1) * w))
        }
    }
}
