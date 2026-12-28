package uz.ares.phone

import android.content.Context
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.min

/**
 * Buyruqni yozish. Gap boshlanishini kutadi, gap tugaganini o'zi sezadi (Silero VAD: musiqa va shovqin gap hisoblanmaydi).
 * Yozuv faqat xotirada; natija — WAV (faqat uyg'ongandan keyin).
 */
object Recorder {
    private const val F = 512 // 32 ms
    /** Oxirgi so'z tugagan payt (tezlik o'lchovi) */
    @Volatile var endAt = 0L

    /**
     * head — uyg'onish iborasidan keyin to'xtamay davom etgan gapning boshi (bo'lsa, gap boshlangan hisoblanadi).
     * strict — gap aniqlanmasa hech narsa qaytarmaydi.
     */
    fun record(c: Context, mic: Mic, head: ShortArray? = null, waitMs: Int = 5000, maxMs: Int = 25_000, wake: ShortArray? = null, pre: ShortArray? = null, stop: () -> Boolean = { false }): Heard? {
        val take = Take(c, wake)
        return try { go(c, mic, take, head, waitMs, maxMs, pre, stop) } finally { take.close() }
    }

    private fun go(c: Context, mic: Mic, take: Take, head: ShortArray?, waitMs: Int, maxMs: Int, pre: ShortArray?, stop: () -> Boolean): Heard? {
        var asked = false
        val gate = SpeechGate(c)
        val out = ArrayList<ShortArray>()
        var spoke = 0
        var silent = 0
        var total = 0
        var first = -1
        if (head != null) {
            var i = 0
            while (i + F <= head.size) { gate.prob(head, i); out += head.copyOfRange(i, i + F); i += F }
            take.feed(head)
            spoke = 400
            first = 0
        }
        // signaldan oldingi ovoz ham saqlanadi: gapning boshi kesilmasin
        if (pre != null) { var i = 0; while (i + F <= pre.size) { gate.prob(pre, i); out += pre.copyOfRange(i, i + F); i += F } }
        if (pre != null) take.feed(pre)
        val b = ShortArray(F)
        while (total < maxMs) {
            if (stop()) return null
            if (asked && take.hit?.let { silent >= Buyruq.more(it) } == true) break
            if (Thread.currentThread().isInterrupted || !mic.read(b)) break
            total += 32
            var s = 0L
            for (v in b) s += abs(v.toInt())
            Fx.level = min(1f, s.toFloat() / F / 2600f)
            out += b.copyOf()
            take.feed(b)
            val p = gate.prob(b, 0)
            if (p > 0.5f || (p > 0.35f && silent == 0 && spoke > 0)) {
                spoke += 32
                silent = 0
                endAt = android.os.SystemClock.elapsedRealtime()
                if (asked) { asked = false; take.more() }
                if (first < 0) first = out.size
            } else silent += 32
            // gap to'xtashi bilan ovoz egasi tekshiriladi va yuboriladi; davom etsa bekor bo'ladi
            if (!asked && spoke >= 320 && silent >= 224) {
                asked = true
                val part = out.subList(maxOf(0, first - 12), out.size).toList()
                take.pause(join(part)) { wav(part) }
            }
            // gap tugadi: 1,2 s jimlik (telefon buyruqni oldinroq tushungan bo'lsa, kutilmaydi)
            if (spoke >= 160 && silent >= 1200) break
            if (spoke < 160 && total > waitMs) break
        }
        Fx.level = 0f
        if (spoke < 160) return null
        val from = maxOf(0, first - 12)
        val l = out.subList(from, out.size)
        return take.done(join(l), wav(l))
    }

    private fun join(l: List<ShortArray>): ShortArray { val a = ShortArray(l.size * F); l.forEachIndexed { i, x -> System.arraycopy(x, 0, a, i * F, F) }; return a }

    fun wav(l: List<ShortArray>): ByteArray {
        var peak = 1
        for (a in l) for (v in a) peak = maxOf(peak, abs(v.toInt()))
        val gain = (29000f / peak).coerceIn(1f, 8f)
        val n = l.sumOf { it.size } * 2
        val h = ByteBuffer.allocate(44 + n).order(ByteOrder.LITTLE_ENDIAN)
        h.put("RIFF".toByteArray()).putInt(36 + n).put("WAVE".toByteArray())
        h.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(Mic.RATE).putInt(Mic.RATE * 2).putShort(2).putShort(16)
        h.put("data".toByteArray()).putInt(n)
        for (a in l) for (v in a) h.putShort((v * gain).toInt().coerceIn(-32767, 32767).toShort())
        return h.array()
    }
}
