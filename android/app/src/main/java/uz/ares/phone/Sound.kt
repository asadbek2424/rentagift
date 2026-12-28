package uz.ares.phone

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

/** Signal, naushnik va musiqani vaqtincha to'xtatish */
object Sound {
    private const val RATE = 44100
    private val ATTR = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    private var focus: AudioFocusRequest? = null
    /** Suhbat boshlanganda chalinayotgan musiqa ilovasi */
    @Volatile var held: String? = null

    /** Naushnik yoki quloqchin ulangan (AirPods ham) */
    fun headset(c: Context): Boolean = try {
        c.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_OUTPUTS).any {
            it.type in setOf(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_HEADSET, 26 /* BLE_HEADSET */)
        }
    } catch (_: Exception) {
        false
    }

    /** Quloqchin mikrofoni uchun aloqa rejimini ARES o'zi yoqqan (qo'ng'iroq emas) */
    @Volatile var ownRoute = false
    /** Musiqani oxirgi marta ARES o'zi boshqargan vaqt: quloqchin bosilganidan ajratish uchun */
    @Volatile var touched = 0L
    fun mark() { touched = android.os.SystemClock.elapsedRealtime() }

    /** Mikrofonli Bluetooth quloqchin (AirPods ham) */
    fun bt(c: Context): Boolean = try {
        c.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_ALL).any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || it.type == 26 || it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP }
    } catch (_: Exception) {
        false
    }

    /** Musiqa jim bo'ladi; release() dan keyin o'zi davom etadi */
    fun hold(c: Context) {
        if (focus != null) return
        // quloqchin yoki AUX: musiqa to'xtamaydi, faqat pasayib turadi
        val duck = headset(c)
        mark()
        held = Device.controllers(c)?.firstOrNull { it.playbackState?.state == android.media.session.PlaybackState.STATE_PLAYING }?.packageName
        val r = AudioFocusRequest.Builder(if (duck) AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK else AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(ATTR).setOnAudioFocusChangeListener { }.build()
        if (c.getSystemService(AudioManager::class.java).requestAudioFocus(r) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) focus = r
    }

    fun release(c: Context) {
        mark()
        focus?.let { c.getSystemService(AudioManager::class.java).abandonAudioFocusRequest(it) }
        focus = null
        held = null
    }

    /** Musiqa telefon karnayidan chalinyapti: uyg'otish so'zi qattiqroq tekshiriladi */
    fun loudHere(c: Context): Boolean = try { c.getSystemService(AudioManager::class.java).isMusicActive && !headset(c) } catch (_: Exception) { false }

    /** «Eshityapman» (ko'tariluvchi) va «tushundim» (pasayuvchi) signali. Tugaguncha kutadi. */
    fun chime(up: Boolean) {
        val f = if (up) floatArrayOf(587.33f, 880f) else floatArrayOf(880f, 659.25f)
        val each = RATE * 85 / 1000
        val tail = RATE * 130 / 1000
        val a = ShortArray(each + tail + each)
        for (k in 0..1) for (i in 0 until a.size - k * each) {
            val t = i / RATE.toFloat()
            val env = (1 - exp(-t * 420f)) * exp(-t * 17f)
            val v = env * (sin(2 * PI * f[k] * t) + 0.28 * sin(4 * PI * f[k] * t)).toFloat()
            val j = i + k * each
            a[j] = (a[j] + v * 7600).toInt().coerceIn(-32000, 32000).toShort()
        }
        try {
            val tr = AudioTrack.Builder().setAudioAttributes(ATTR)
                .setAudioFormat(AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(a.size * 2).build()
            tr.write(a, 0, a.size)
            tr.play()
            Thread.sleep(a.size * 1000L / RATE + 40)
            tr.release()
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
        } catch (_: Exception) {
        }
    }
}
