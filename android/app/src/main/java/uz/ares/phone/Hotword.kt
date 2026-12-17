package uz.ares.phone

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.android.RecognitionListener
import org.vosk.android.SpeechService
import java.io.File
import java.util.zip.ZipInputStream
import kotlin.concurrent.thread

/**
 * «ARES» so'zini oflayn tinglash (Vosk, kichik rus modeli — telefon ichida ishlaydi, ovoz hech qayerga ketmaydi).
 * Model birinchi marta ~45 MB yuklab olinadi (alphacephei.com) va telefonda saqlanadi.
 */
class Hotword(private val ctx: Context, private val onWake: () -> Unit) {
    private var model: Model? = null
    private var service: SpeechService? = null
    private val main = Handler(Looper.getMainLooper())
    @Volatile var running = false
        private set
    @Volatile private var paused = false
    private var lastWake = 0L
    /** Tinglagich «tirikmi»: Vosk har ~0.1 s natija beradi; uzoq jimlik — to'xtab qolgan */
    @Volatile var beat = 0L
        private set

    /** Ishlashi kerak, lekin 20 s dan beri natija yo'q yoki to'xtagan */
    fun stuck(): Boolean = !paused && model != null && (!running || SystemClock.elapsedRealtime() - beat > 20_000)

    /** Mikrofonni qaytadan ochish (uyqudan keyin) */
    fun restart() {
        main.post {
            service?.stop()
            service?.shutdown()
            service = null
            running = false
            if (!paused) listen()
        }
    }

    fun start() {
        thread(name = "ares-hotword") {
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

    private fun listen() {
        val m = model ?: return
        try {
            // faqat kerakli so'zlar: shunda «ARES» ancha aniq taniladi, boshqa gap [unk] bo'ladi
            val rec = Recognizer(m, 16000f, GRAMMAR)
            service = SpeechService(rec, 16000f).also { it.startListening(listener) }
            running = true
            beat = SystemClock.elapsedRealtime()
            state = "«ARES» deb chaqirishingizni kutyapman"
        } catch (e: Exception) {
            running = false
            state = "Mikrofon band yoki ruxsat yo'q"
        }
        MainActivity.refresh()
    }

    /** Buyruq yozilayotganda mikrofonni bo'shatamiz */
    fun pause() {
        paused = true
        service?.stop()
        service?.shutdown()
        service = null
        running = false
    }

    fun resume() {
        paused = false
        if (model != null && service == null) main.postDelayed({ if (!paused && service == null) listen() }, 300)
    }

    fun stop() {
        pause()
        model?.close()
        model = null
        state = "O'chirilgan"
    }

    private val listener = object : RecognitionListener {
        override fun onPartialResult(hypothesis: String?) { beat = SystemClock.elapsedRealtime(); check(hypothesis, "partial") }
        override fun onResult(hypothesis: String?) { beat = SystemClock.elapsedRealtime(); check(hypothesis, "text") }
        override fun onFinalResult(hypothesis: String?) { beat = SystemClock.elapsedRealtime(); check(hypothesis, "text") }
        override fun onError(exception: Exception?) {
            running = false
            main.postDelayed({ if (!paused) { service?.shutdown(); service = null; listen() } }, 2000)
        }
        override fun onTimeout() {}
    }

    private fun check(json: String?, key: String) {
        val t = try {
            JSONObject(json ?: return).optString(key).lowercase()
        } catch (e: Exception) {
            return
        }
        if (t.isBlank()) return
        if (WAKE.containsMatchIn(t) && System.currentTimeMillis() - lastWake > 2500) {
            lastWake = System.currentTimeMillis()
            onWake()
        }
    }

    companion object {
        // «ARES» rus modelida turlicha chiqishi mumkin: арес, арест, орес, орест, арис, арэс.
        // Lug'atda yo'q so'zlarni Vosk o'zi tashlab yuboradi — shuning uchun bir nechta yaqin variant.
        private const val GRAMMAR = "[\"арес\", \"арест\", \"орес\", \"орест\", \"арис\", \"арэс\", \"ares\", \"салам\", \"салом\", \"привет\", \"эй\", \"[unk]\"]"
        private val WAKE = Regex("(^|\\s)((а|о)р(е|э|и)ст?|ares)(\\s|$)")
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
