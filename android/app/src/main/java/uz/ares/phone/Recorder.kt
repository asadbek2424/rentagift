package uz.ares.phone

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs

/** Buyruqni yozish: gap boshlanishini kutadi, ~1.3 s jimlikdan keyin to'xtaydi (ko'pi bilan 15 s). Natija — WAV. */
object Recorder {
    private const val RATE = 16000

    @SuppressLint("MissingPermission")
    /** strict=true (suhbat davomi): gap aniqlanmasa — hech narsa yuborilmaydi; waitMs — gap boshlanishini kutish */
    fun record(maxMs: Int = 15_000, strict: Boolean = false, waitMs: Int = 7000): ByteArray? {
        val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, RATE))
        val pcm = ByteArrayOutputStream()
        val buf = ShortArray(RATE / 10) // 100 ms
        val bytes = ByteBuffer.allocate(buf.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        var spoke = false
        var silentMs = 0
        var total = 0
        var noise = 120.0
        var peakLevel = 0.0
        try {
            rec.startRecording()
            while (total < maxMs) {
                val n = rec.read(buf, 0, buf.size)
                if (n <= 0) break
                total += n * 1000 / RATE
                var sum = 0L
                for (i in 0 until n) sum += abs(buf[i].toInt())
                val level = sum.toDouble() / n
                if (!spoke && total < 500) noise = noise * 0.6 + level * 0.4 // fon shovqinini o'lchaymiz
                if (level > peakLevel) peakLevel = level
                // past ovozli mikrofonlar (Xiaomi va b.) uchun ham: shovqindan 1.8 baravar baland bo'lsa — gap
                val loud = level > maxOf(180.0, noise * 1.8)
                if (loud) { spoke = true; silentMs = 0 } else silentMs += n * 1000 / RATE
                bytes.clear()
                for (i in 0 until n) bytes.putShort(buf[i])
                pcm.write(bytes.array(), 0, n * 2)
                if (spoke && silentMs > 1300) break
                if (!spoke && total > waitMs) break // 7 s hech narsa demadi
            }
        } finally {
            try { rec.stop() } catch (_: Exception) {}
            rec.release()
        }
        val raw = pcm.toByteArray()
        // ovoz aniqlanmasa ham, biror tovush bo'lsa — serverga yuboramiz (u yerda aniqroq tekshiriladi)
        if (raw.size < RATE || (!spoke && (strict || peakLevel < 60))) return null
        return wav(normalize(raw))
    }

    /** Past ovozni kuchaytirish (ko'pi bilan 8 baravar), cho'qqi ~90% */
    private fun normalize(pcm: ByteArray): ByteArray {
        val bb = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN)
        var peak = 1
        while (bb.remaining() >= 2) peak = maxOf(peak, abs(bb.short.toInt()))
        val gain = (29000.0 / peak).coerceIn(1.0, 8.0)
        if (gain < 1.2) return pcm
        val out = ByteBuffer.allocate(pcm.size).order(ByteOrder.LITTLE_ENDIAN)
        bb.rewind()
        while (bb.remaining() >= 2) out.putShort((bb.short * gain).toInt().coerceIn(-32767, 32767).toShort())
        return out.array()
    }

    private fun wav(pcm: ByteArray): ByteArray {
        val h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        h.put("RIFF".toByteArray()).putInt(36 + pcm.size).put("WAVE".toByteArray())
        h.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(RATE).putInt(RATE * 2).putShort(2).putShort(16)
        h.put("data".toByteArray()).putInt(pcm.size)
        return h.array() + pcm
    }
}
