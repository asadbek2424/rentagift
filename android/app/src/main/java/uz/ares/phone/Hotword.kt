package uz.ares.phone

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AudioEffect
import android.media.audiofx.NoiseSuppressor
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import java.io.File
import java.util.zip.ZipInputStream
import kotlin.concurrent.thread
import kotlin.math.abs

/**
 * «Hey ARES» so'zini oflayn tinglash (Vosk, kichik rus modeli — telefon ichida ishlaydi, ovoz hech qayerga ketmaydi).
 * Model birinchi marta ~45 MB yuklab olinadi (alphacephei.com) va telefonda saqlanadi.
 *
 * Noto'g'ri uyg'onishdan himoya:
 *  - jimlikda tanib olish ishlamaydi (VAD) — protsessor ham tejaladi;
 *  - so'z ishonchliligi (confidence) chegaradan past bo'lsa — uyg'onmaydi;
 *  - video/musiqa ijro etilayotganda faqat aniq «Hey ARES» va qisqa ibora qabul qilinadi;
 *  - uyg'ongandan keyin va ARES o'zi gapirgandan keyin qisqa vaqt qayta uyg'onmaydi;
 *  - imkon bo'lsa shovqin pasaytirish (NS) va aks-sado o'chirish (AEC) yoqiladi.
 */
class Hotword(private val ctx: Context, private val onWake: () -> Unit) {
    private var model: Model? = null
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var loop: Thread? = null
    @Volatile var running = false
        private set
    @Volatile private var paused = false
    /** Shu vaqtgacha uyg'onmaymiz (uyg'ongandan keyin, ARES gapirgandan keyin) */
    @Volatile private var quietUntil = 0L
    @Volatile private var quietIsEcho = false
    /** Tinglagich «tirikmi»: har 100 ms yangilanadi */
    @Volatile var beat = 0L
        private set

    /** Ishlashi kerak, lekin 20 s dan beri ovoz o'qilmayapti yoki to'xtagan */
    fun stuck(): Boolean = !paused && model != null && (!running || SystemClock.elapsedRealtime() - beat > 20_000)

    /** Mikrofonni qaytadan ochish (uyqudan keyin) */
    fun restart() {
        main.post {
            stopLoop()
            if (!paused) listen()
        }
    }

    fun start() {
        thread(name = "ares-hotword-init") {
            try {
                val dir = ensureModel(ctx)
                model = Model(dir.absolutePath)
                main.post { if (!paused) listen() }
            } catch (e: Exception) {
                Log.w(AresService.TAG, "hotword: ${e.message}")
                state = "Tinglash ishga tushmadi: ${e.message}"
                MainActivity.refresh()
            }
        }
    }

    /** Uyg'onishni vaqtincha cheklash. echo=true — ARES o'z ovozidan keyin */
    fun quiet(ms: Long, echo: Boolean = false) {
        val until = SystemClock.elapsedRealtime() + ms
        if (until > quietUntil) {
            quietUntil = until
            quietIsEcho = echo
        }
    }

    private fun listen() {
        val m = model ?: return
        if (loop != null) return
        val t = Thread({ runLoop(m) }, "ares-hotword")
        loop = t
        running = true
        beat = SystemClock.elapsedRealtime()
        state = "«Hey ARES» deb chaqirishingizni kutyapman"
        t.start()
        MainActivity.refresh()
    }

    private fun stopLoop() {
        val t = loop
        loop = null
        running = false
        if (t != null && t !== Thread.currentThread()) try { t.join(600) } catch (_: InterruptedException) {}
    }

    /** Buyruq yozilayotganda mikrofonni bo'shatamiz (qaytguncha kutamiz — yozuv bilan to'qnashmasin) */
    fun pause() {
        paused = true
        stopLoop()
    }

    fun resume() {
        paused = false
        if (model != null && loop == null) main.postDelayed({ if (!paused && loop == null) listen() }, 300)
    }

    fun stop() {
        pause()
        model?.close()
        model = null
        state = "O'chirilgan"
    }

    @SuppressLint("MissingPermission")
    private fun runLoop(m: Model) {
        val me = Thread.currentThread()
        var rec: Recognizer? = null
        var ar: AudioRecord? = null
        val fx = ArrayList<AudioEffect>()
        try {
            rec = Recognizer(m, RATE.toFloat(), GRAMMAR).apply { setWords(true) }
            val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            ar = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, RATE * 2))
            if (ar.state != AudioRecord.STATE_INITIALIZED) throw IllegalStateException("mikrofon band")
            if (Prefs.echoGuard(ctx)) {
                // telefon qo'llasa: shovqin pasaytirish va aks-sado o'chirish
                try { if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(ar.audioSessionId)?.let { it.enabled = true; fx += it } } catch (_: Exception) {}
                try { if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(ar.audioSessionId)?.let { it.enabled = true; fx += it } } catch (_: Exception) {}
            }
            effects = fx.size
            ar.startRecording()
            if (ar.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw IllegalStateException("mikrofon band")
            val buf = ShortArray(RATE / 10) // 100 ms
            val pre = ArrayDeque<ShortArray>()
            // shu gapning ovozi (ikkinchi tekshiruv uchun, ko'pi bilan 4 s)
            val seg = ArrayDeque<ShortArray>()
            var noise = 150.0
            var active = false
            var hang = 0
            while (loop === me && !paused) {
                val n = ar.read(buf, 0, buf.size)
                if (n < 0) throw IllegalStateException("mikrofon xatosi $n")
                if (n == 0) continue
                beat = SystemClock.elapsedRealtime()
                var sum = 0L
                for (i in 0 until n) sum += abs(buf[i].toInt())
                val level = sum.toDouble() / n
                val loud = level > maxOf(MIN_LEVEL, noise * 1.8)
                // fon shovqinini sekin o'lchab boramiz (gap paytida deyarli o'zgarmaydi)
                noise = if (loud) noise * 0.998 + level * 0.002 else noise * 0.95 + level * 0.05
                if (loud) {
                    if (!active) {
                        active = true
                        for (f in pre) { rec.acceptWaveForm(f, f.size); seg.addLast(f) } // gapning boshi yo'qolmasin
                        pre.clear()
                    }
                    hang = 8
                }
                if (active) {
                    seg.addLast(buf.copyOf(n))
                    while (seg.size > 40) seg.removeFirst()
                    if (rec.acceptWaveForm(buf, n)) { decide(rec.result, m, seg.toList()); seg.clear() }
                    else if (Prefs.sensitivity(ctx) == 2 && !videoPlaying()) partial(rec.partialResult)
                    if (!loud && --hang <= 0) {
                        active = false
                        decide(rec.finalResult, m, seg.toList())
                        seg.clear()
                    }
                } else {
                    pre.addLast(buf.copyOf(n))
                    if (pre.size > 4) pre.removeFirst()
                }
            }
        } catch (e: Exception) {
            Log.w(AresService.TAG, "hotword loop: ${e.message}")
            running = false
            state = "Mikrofon band yoki ruxsat yo'q — qayta urinilmoqda"
            MainActivity.refresh()
            main.postDelayed({ if (!paused && loop === me) { loop = null; listen() } }, 3000)
        } finally {
            for (f in fx) try { f.release() } catch (_: Exception) {}
            try { ar?.stop() } catch (_: Exception) {}
            ar?.release()
            try { rec?.close() } catch (_: Exception) {}
        }
    }

    private fun videoPlaying(): Boolean = try {
        Prefs.videoMode(ctx) && ctx.getSystemService(AudioManager::class.java).isMusicActive
    } catch (_: Exception) {
        false
    }

    /** Yakuniy natija: so'z, ishonchlilik va kontekst bo'yicha qaror */
    /**
     * Qaror (3 bosqich):
     *  1) cheklangan lug'at «ARES»ga o'xshash so'z topdi — ishonchlilik va davomiylik tekshiriladi;
     *  2) shu ovoz to'liq lug'atli tanigichdan qayta o'tkaziladi — shovqin/boshqa gap «ARES» bo'lib chiqmaydi;
     *  3) ketma-ket noto'g'ri uyg'onishlardan keyin 30 daqiqa faqat «Hey ARES» qabul qilinadi.
     */
    private fun decide(json: String?, m: Model, frames: List<ShortArray>) {
        val o = try { JSONObject(json ?: return) } catch (_: Exception) { return }
        val arr = o.optJSONArray("result") ?: return
        val items = (0 until arr.length()).map { arr.getJSONObject(it) }
        val words = items.map { it.optString("word").lowercase() to it.optDouble("conf", 0.0) }
        val i = words.indexOfFirst { WAKE_WORD.matches(it.first) }
        if (i < 0) return
        val conf = words[i].second
        val dur = items[i].optDouble("end", 0.0) - items[i].optDouble("start", 0.0)
        val hey = i > 0 && words[i - 1].first in HEY && words[i - 1].second >= 0.7
        val video = videoPlaying()
        val sens = Prefs.sensitivity(ctx)
        val strict = SystemClock.elapsedRealtime() < strictUntil
        val need = when {
            video || sens == 0 -> 0.9
            sens == 1 -> if (hey) 0.6 else 0.7
            else -> 0.6
        }
        if (SystemClock.elapsedRealtime() < quietUntil) {
            if (quietIsEcho) Prefs.bump(ctx, "echo")
            return
        }
        when {
            // video: faqat aniq «Hey ARES» va qisqa ibora (uzun gap ichidagi tasodifiy so'z emas)
            video && (!hey || conf < need || words.size > 4) -> { Prefs.bump(ctx, "video"); return }
            (sens == 0 || strict) && !hey -> { Prefs.bump(ctx, "low"); return }
            conf < need -> { Prefs.bump(ctx, "low"); return }
            // «ARES» so'zi 0.15–1.8 s davom etadi; qisqa «chirt» yoki cho'zilgan shovqin — emas
            sens < 2 && (dur < 0.15 || dur > 1.8) -> { Prefs.bump(ctx, "low"); return }
        }
        // 2-bosqich: to'liq lug'at bilan qayta tekshirish (yuqori sezgirlikda o'tkazib yuboriladi)
        // «Hey» + «ARES» birga aniq eshitilsa — ikkinchi tekshiruv shart emas (tezroq va ishonchliroq)
        if (sens < 2 && !(hey && conf >= 0.7) && !verify(m, frames)) {
            Prefs.bump(ctx, "verify")
            return
        }
        fire()
    }

    /** Shu ovozni cheklanmagan tanigichdan o'tkazamiz: matnda «арес»ga o'xshash narsa bo'lishi shart */
    private fun verify(m: Model, frames: List<ShortArray>): Boolean {
        if (frames.isEmpty()) return false
        var r: Recognizer? = null
        return try {
            r = Recognizer(m, RATE.toFloat())
            for (f in frames) r.acceptWaveForm(f, f.size)
            val text = JSONObject(r.finalResult).optString("text").lowercase()
            val joined = text.replace(" ", "")
            Log.i(AresService.TAG, "wake tekshiruv: «$text»")
            VERIFY.containsMatchIn(joined) || text.contains("ares")
        } catch (e: Exception) {
            Log.w(AresService.TAG, "verify: ${e.message}")
            true // tekshiruv ishlamasa — eski qoidaga tayanamiz
        } finally {
            try { r?.close() } catch (_: Exception) {}
        }
    }

    /** Yuqori sezgirlik: oraliq natijada ham (tezroq, lekin ishonchlilik tekshirilmaydi) */
    private fun partial(json: String?) {
        val t = try { JSONObject(json ?: return).optString("partial").lowercase() } catch (_: Exception) { return }
        if (t.isNotBlank() && WAKE.containsMatchIn(t) && SystemClock.elapsedRealtime() >= quietUntil) fire()
    }

    private fun fire() {
        // uyg'ongandan keyin 4 s qayta uyg'onmaymiz
        quiet(4000)
        Prefs.bump(ctx, "wake")
        main.post { onWake() }
    }

    companion object {
        // «ARES» rus modelida turlicha chiqishi mumkin: арес, арест, орес, орест, арис, арэс.
        // Lug'atda yo'q so'zlarni Vosk o'zi tashlab yuboradi — shuning uchun bir nechta yaqin variant.
        private const val GRAMMAR = "[\"эй арес\", \"хэй арес\", \"хей арес\", \"эй арас\", \"арес\", \"арест\", \"орес\", \"орест\", \"арис\", \"арэс\", \"арас\", \"орас\", \"эрес\", \"эрас\", \"ares\", \"hey\", \"эй\", \"хэй\", \"хей\", \"салам\", \"салом\", \"привет\", \"[unk]\"]"
        private val WAKE = Regex("(^|\\s)((а|о|э)р(а|е|э|и)ст?|ares)(\\s|$)")
        private val WAKE_WORD = Regex("^((а|о|э)р(а|е|э|и)ст?|ares)$")
        private val HEY = setOf("эй", "хэй", "хей", "hey")
        /** To'liq lug'atli matnda (bo'shliqlarsiz): арес, орес, арис, арэс, арест, эрес … */
        private val VERIFY = Regex("[аоэ]р[аеэиы]с")
        /** Shu vaqtgacha faqat «Hey ARES» (ketma-ket noto'g'ri uyg'onishlardan keyin) */
        @Volatile var strictUntil = 0L
        private val falseTimes = ArrayDeque<Long>()

        /** Buyruqsiz uyg'onish: 10 daqiqada 2 marta bo'lsa — 30 daqiqa qattiq rejim */
        @Synchronized
        fun falseWake() {
            val now = SystemClock.elapsedRealtime()
            falseTimes.addLast(now)
            while (falseTimes.isNotEmpty() && now - falseTimes.first() > 10 * 60_000) falseTimes.removeFirst()
            if (falseTimes.size >= 2) strictUntil = now + 30 * 60_000
        }
        private const val RATE = 16000
        private const val MIN_LEVEL = 110.0
        /** Ulangan audio effektlar soni (NS/AEC) — sozlamalarda ko'rsatiladi */
        @Volatile var effects = 0
        private const val MODEL_URL = "https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip"
        @Volatile var state: String = "O'chiq"

        fun modelDir(c: Context) = File(c.filesDir, "vosk-ru")
        fun modelReady(c: Context) = File(modelDir(c), "ready").exists()

        @Synchronized
        fun ensureModel(c: Context): File {
            val dir = modelDir(c)
            if (modelReady(c)) return dir
            state = "Tinglash modeli yuklanmoqda (~45 MB, bir marta)…"
            MainActivity.refresh()
            dir.deleteRecursively()
            dir.mkdirs()
            val resp = OkHttpClient().newCall(Request.Builder().url(MODEL_URL).build()).execute()
            if (!resp.isSuccessful) throw IllegalStateException("model yuklanmadi (${resp.code})")
            ZipInputStream(resp.body!!.byteStream()).use { zip ->
                while (true) {
                    val e = zip.nextEntry ?: break
                    // birinchi papka nomini olib tashlaymiz: vosk-model-small-ru-0.22/am/... → am/...
                    val rel = e.name.substringAfter('/', "")
                    if (rel.isEmpty() || rel.contains("..")) continue
                    val out = File(dir, rel)
                    if (e.isDirectory) out.mkdirs() else {
                        out.parentFile?.mkdirs()
                        out.outputStream().use { zip.copyTo(it) }
                    }
                }
            }
            File(dir, "ready").writeText("ok")
            return dir
        }
    }
}
