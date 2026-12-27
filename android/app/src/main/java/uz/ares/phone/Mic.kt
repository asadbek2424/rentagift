package uz.ares.phone

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.ApplicationInfo
import android.media.AudioFormat
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AudioEffect
import android.os.Build
import android.os.SystemClock
import java.io.File

/** Mikrofon: 16 kHz, mono. O'rgatish, tinglash va buyruq uchun bir xil manba. */
interface Mic {
    /** To'liq o'qiydi; false — mikrofon uzildi */
    fun read(b: ShortArray): Boolean
    fun close()
    /** Android mikrofon o'rniga jimlik beryapti (fonda huquq yo'q yoki boshqa ilova band qilgan) */
    val silenced: Boolean get() = false

    companion object {
        const val RATE = 16000

        /** headset — tugma bilan chaqirilganda naushnikning o'z mikrofoni (telefon cho'ntakda bo'lishi mumkin) */
        fun open(c: Context, headset: Boolean = false): Mic = (if (c.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) TestMic.make(c) else null) ?: Real(c, headset)
    }

    /** Past ovozni kuchaytiradi; baland gapirilsa, o'zi pasayadi (buzilmaydi) */
    class Boost(private val m: Mic, @Volatile var gain: Float) : Mic {
        override fun read(b: ShortArray): Boolean {
            if (!m.read(b)) return false
            var p = 1
            for (v in b) p = maxOf(p, kotlin.math.abs(v.toInt()))
            if (p * gain > 26000f) gain = maxOf(1f, 26000f / p)
            if (gain > 1.01f) for (i in b.indices) b[i] = (b[i] * gain).toInt().toShort()
            return true
        }
        override fun close() = m.close()
        override val silenced: Boolean get() = m.silenced
    }

    @SuppressLint("MissingPermission")
    private class Real(c: Context, headset: Boolean) : Mic {
        private var routed: AudioManager? = null
        private val fx = ArrayList<AudioEffect>()
        private val ar: AudioRecord

        init {
            if (headset) if (Build.VERSION.SDK_INT >= 31) route(c) else old(c)
            val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            ar = AudioRecord(if (routed != null) MediaRecorder.AudioSource.VOICE_COMMUNICATION else MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, RATE * 2 * 6)) // 6 s zaxira: telefon ilovani sekinlashtirsa ham ovoz yo'qolmaydi
            if (ar.state != AudioRecord.STATE_INITIALIZED) { ar.release(); unroute(); throw IllegalStateException("mikrofon band") }
            // shovqin kesgich yoqilmaydi: u uzoqdagi past ovozni ham «shovqin» deb o'chirib yuboradi
            if (Prefs.echoGuard(c) && Sound.loudHere(c)) {
                try { if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(ar.audioSessionId)?.let { it.enabled = true; fx += it } } catch (_: Exception) {}
            }
            ar.startRecording()
            if (ar.recordingState != AudioRecord.RECORDSTATE_RECORDING) { close(); throw IllegalStateException("mikrofon band") }
        }

        override val silenced: Boolean get() = Build.VERSION.SDK_INT >= 29 && try { ar.activeRecordingConfiguration?.isClientSilenced == true } catch (_: Exception) { false }

        @android.annotation.TargetApi(31)
        private fun route(c: Context) = try {
            val am = c.getSystemService(AudioManager::class.java)
            val d = am.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || it.type == AudioDeviceInfo.TYPE_BLE_HEADSET }
            if (d != null && am.setCommunicationDevice(d)) {
                routed = am
                val end = SystemClock.elapsedRealtime() + 1_500
                while (am.communicationDevice?.id != d.id && SystemClock.elapsedRealtime() < end) Thread.sleep(50)
                Thread.sleep(250) // aloqa barqaror bo'lsin
            }
            Unit
        } catch (e: InterruptedException) {
            unroute()
            throw e
        } catch (_: Exception) {
            unroute() // naushnik bermasa — telefon mikrofoni
        }

        /** Android 8–11: quloqchin mikrofoni eski usulda yoqiladi */
        @Suppress("DEPRECATION")
        private fun old(c: Context) {
            val am = c.getSystemService(AudioManager::class.java)
            if (!Sound.bt(c) || !am.isBluetoothScoAvailableOffCall) return
            try {
                Sound.ownRoute = true
                am.mode = AudioManager.MODE_IN_COMMUNICATION
                am.startBluetoothSco()
                am.isBluetoothScoOn = true
                routed = am
                val end = SystemClock.elapsedRealtime() + 2_000
                while (SystemClock.elapsedRealtime() < end && c.registerReceiver(null, android.content.IntentFilter(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED))?.getIntExtra(AudioManager.EXTRA_SCO_AUDIO_STATE, -1) != AudioManager.SCO_AUDIO_STATE_CONNECTED) Thread.sleep(60)
            } catch (e: InterruptedException) { unroute(); throw e } catch (_: Exception) { unroute() }
        }

        private fun unroute() {
            if (Build.VERSION.SDK_INT >= 31) try { routed?.clearCommunicationDevice() } catch (_: Exception) {}
            else routed?.let { am -> @Suppress("DEPRECATION") try { am.isBluetoothScoOn = false; am.stopBluetoothSco(); am.mode = AudioManager.MODE_NORMAL } catch (_: Exception) {} }
            Sound.ownRoute = false
            routed = null
        }

        override fun read(b: ShortArray): Boolean {
            var n = 0
            while (n < b.size) {
                val k = ar.read(b, n, b.size - n)
                if (k <= 0) return false
                n += k
            }
            return true
        }

        override fun close() {
            for (f in fx) try { f.release() } catch (_: Exception) {}
            fx.clear()
            try { ar.stop() } catch (_: Exception) {}
            ar.release()
            unroute()
        }
    }
}

/** Faqat debug yig'mada (emulyator sinovi): mikrofon o'rniga fayldagi ovoz, haqiqiy vaqt tezligida */
private class TestMic : Mic {
    private var at = SystemClock.elapsedRealtime()
    override val silenced: Boolean get() = File(file.parentFile, "mic.deaf").exists()

    override fun read(b: ShortArray): Boolean {
        val need = at + b.size * 1000L / Mic.RATE
        val w = need - SystemClock.elapsedRealtime()
        if (w > 0) try { Thread.sleep(w) } catch (_: InterruptedException) { return false }
        load()
        if (silenced) { b.fill(0); at = need; return true }
        val off = ((at - t0) * Mic.RATE / 1000).toInt()
        for (i in b.indices) b[i] = if (off + i in data.indices) data[off + i] else ((i * 7919 + off) % 23 - 11).toShort()
        at = need
        return true
    }

    override fun close() {}

    companion object {
        private var data = ShortArray(0)
        private var t0 = 0L
        private lateinit var file: File

        fun make(c: Context): Mic? {
            file = File(c.filesDir, "mic.pcm")
            return if (File(c.filesDir, "mic.on").exists()) TestMic() else null
        }

        @Synchronized
        private fun load() {
            if (!file.exists()) return
            val b = file.readBytes()
            if (b.size < 2 || !file.delete()) return
            val s = java.nio.ByteBuffer.wrap(b).order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            data = ShortArray(s.remaining()).also { s.get(it) }
            t0 = SystemClock.elapsedRealtime()
        }
    }
}
