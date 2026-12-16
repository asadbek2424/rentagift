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
    fun record(maxMs: Int = 15_000): ByteArray? {
        val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, RATE))
        val pcm = ByteArrayOutputStream()
        val buf = ShortArray(RATE / 10) // 100 ms
        val bytes = ByteBuffer.allocate(buf.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        var spoke = false
        var silentMs = 0
        var total = 0
        var noise = 300.0
        try {
            rec.startRecording()
            while (total < maxMs) {
                val n = rec.read(buf, 0, buf.size)
                if (n <= 0) break
                total += n * 1000 / RATE
                var sum = 0L
                for (i in 0 until n) sum += abs(buf[i].toInt())
                val level = sum.toDouble() / n
                if (!spoke && total < 600) noise = noise * 0.7 + level * 0.3 // fon shovqinini o'lchaymiz
                val loud = level > maxOf(700.0, noise * 2.2)
                if (loud) { spoke = true; silentMs = 0 } else silentMs += n * 1000 / RATE
                bytes.clear()
                for (i in 0 until n) bytes.putShort(buf[i])
                pcm.write(bytes.array(), 0, n * 2)
                if (spoke && silentMs > 1300) break
                if (!spoke && total > 6000) break // 6 s hech narsa demadi
            }
        } finally {
            try { rec.stop() } catch (_: Exception) {}
            rec.release()
        }
        if (!spoke) return null
        return wav(pcm.toByteArray())
    }

    private fun wav(pcm: ByteArray): ByteArray {
        val h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        h.put("RIFF".toByteArray()).putInt(36 + pcm.size).put("WAVE".toByteArray())
        h.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(RATE).putInt(RATE * 2).putShort(2).putShort(16)
        h.put("data".toByteArray()).putInt(pcm.size)
        return h.array() + pcm
    }
}
