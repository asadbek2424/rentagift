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

    /**
     * head — uyg'onish iborasidan keyin to'xtamay davom etgan gapning boshi (bo'lsa, gap boshlangan hisoblanadi).
     * strict — gap aniqlanmasa hech narsa qaytarmaydi.
     */
    fun record(c: Context, mic: Mic, head: ShortArray? = null, waitMs: Int = 6000, maxMs: Int = 25_000): ByteArray? {
        val gate = SpeechGate(c)
        val out = ArrayList<ShortArray>()
        var spoke = 0
        var silent = 0
        var total = 0
        var first = -1
        if (head != null) {
            var i = 0
            while (i + F <= head.size) { gate.prob(head, i); out += head.copyOfRange(i, i + F); i += F }
            spoke = 400
            first = 0
        }
        val b = ShortArray(F)
        while (total < maxMs) {
            if (Thread.currentThread().isInterrupted || !mic.read(b)) break
            total += 32
            var s = 0L
            for (v in b) s += abs(v.toInt())
            Fx.level = min(1f, s.toFloat() / F / 2600f)
            out += b.copyOf()
            val p = gate.prob(b, 0)
            if (p > 0.5f || (p > 0.35f && silent == 0 && spoke > 0)) {
                spoke += 32
                silent = 0
                if (first < 0) first = out.size
            } else silent += 32
            // qisqa gapdan keyin biroz ko'proq kutamiz: odam davomini o'ylayotgan bo'lishi mumkin
            if (spoke >= 160 && silent >= if (spoke < 900) 1200 else 900) break
            if (spoke < 160 && total > waitMs) break
        }
        Fx.level = 0f
        if (spoke < 160) return null
        val from = maxOf(0, first - 12)
        return wav(out.subList(from, out.size))
    }

    private fun wav(l: List<ShortArray>): ByteArray {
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
