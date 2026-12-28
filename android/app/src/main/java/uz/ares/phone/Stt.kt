package uz.ares.phone

import android.content.Context
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import org.vosk.LibVosk
import org.vosk.LogLevel
import org.vosk.Model
import org.vosk.Recognizer
import java.io.File
import java.security.MessageDigest
import java.util.zip.ZipInputStream
import kotlin.concurrent.thread

/**
 * Nutqni telefonning o'zida matnga aylantirish (o'zbekcha, internetsiz). Model bir marta yuklab olinadi (49 MB).
 * Ovoz telefondan chiqmaydi. Murakkab gaplar uchun aniqroq server tanigichi ishlatiladi.
 */
object Stt {
    private const val URL = "https://github.com/asadbek2424/rentagift/releases/download/vosk-uz/vosk-uz.zip"
    private const val SHA = "ffb77328df64f222a3fac6e368e0baff9dc1258f11b6b5ca5deaa82e5f688e6a"
    @Volatile private var model: Model? = null
    @Volatile var note = ""
        private set
    @Volatile private var busy = false
    private var said = false
    /** Model oxirgi marta ochilgan payt */
    @Volatile var at = 0L
        private set

    private fun dir(c: Context) = File(c.filesDir, "nutq")
    fun ready() = model != null
    fun has(c: Context) = File(dir(c), "tayyor").exists()

    private val lock = Any()
    private fun open(): Recognizer? = synchronized(lock) { model?.let { Recognizer(it, 16000f) } }

    /** Xotira kam: model yopiladi, keyingi chaqiruvda qayta ochiladi */
    fun free(): Boolean = synchronized(lock) { val m = model ?: return false; model = null; m.close(); true }

    /** Model bo'lsa ochadi, bo'lmasa fonda yuklab oladi */
    fun prepare(c: Context) {
        if (model != null || busy) return
        busy = true
        thread(name = "ares-nutq") {
            try {
                if (!has(c)) load(c)
                LibVosk.setLogLevel(LogLevel.WARNINGS)
                val root = dir(c).listFiles()?.firstOrNull { it.isDirectory } ?: throw IllegalStateException("model papkasi yo'q")
                val m = Model(root.path)
                synchronized(lock) { model = m; at = android.os.SystemClock.elapsedRealtime() }
                note = "Tayyor"
                Log.i(AresService.TAG, "nutq modeli tayyor")
                if (!said) { said = true; Journal.add(c, "internetsiz tanish tayyor") }
            } catch (e: Throwable) {
                note = "Yuklanmadi: ${e.message}"
                Log.w(AresService.TAG, "nutq: ${e.message}")
            } finally {
                busy = false
                MainActivity.refresh()
            }
        }
    }

    private fun load(c: Context) {
        val d = dir(c)
        d.deleteRecursively()
        d.mkdirs()
        val zip = File(c.cacheDir, "nutq.zip")
        // emulyator sinovi: model oldindan qo'yilgan bo'lishi mumkin
        val put = File(c.filesDir, "nutq.zip")
        if (put.exists()) put.renameTo(zip) else {
            note = "Yuklanmoqda…"
            MainActivity.refresh()
            OkHttpClient().newCall(Request.Builder().url(URL).build()).execute().use { r ->
                if (!r.isSuccessful) throw IllegalStateException("server ${r.code}")
                val total = r.body!!.contentLength()
                r.body!!.byteStream().use { i -> zip.outputStream().use { o ->
                    val b = ByteArray(65536); var got = 0L; var shown = 0L
                    while (true) { val n = i.read(b); if (n < 0) break; o.write(b, 0, n); got += n; if (got - shown > 2_000_000 && total > 0) { shown = got; note = "Yuklanmoqda: ${got * 100 / total}%"; MainActivity.refresh() } }
                } }
            }
        }
        val h = MessageDigest.getInstance("SHA-256")
        zip.inputStream().use { i -> val b = ByteArray(65536); while (true) { val n = i.read(b); if (n < 0) break; h.update(b, 0, n) } }
        if (h.digest().joinToString("") { "%02x".format(it) } != SHA) { zip.delete(); throw IllegalStateException("fayl buzuq keldi") }
        ZipInputStream(zip.inputStream().buffered()).use { z ->
            while (true) {
                val e = z.nextEntry ?: break
                val f = File(d, e.name)
                if (!f.canonicalPath.startsWith(d.canonicalPath)) continue
                if (e.isDirectory) f.mkdirs() else { f.parentFile?.mkdirs(); f.outputStream().use { z.copyTo(it) } }
            }
        }
        zip.delete()
        File(d, "tayyor").createNewFile()
    }

    /** Butun gap → matn. Tayyor bo'lmasa null */
    fun text(pcm: ShortArray): String? {
        val t = android.os.SystemClock.elapsedRealtime()
        return (open() ?: return null).use { r ->
            val x = loud(pcm)
            r.acceptWaveForm(x, x.size)
            JSONObject(r.finalResult).optString("text")
        }.also { Log.i(AresService.TAG, "nutq (telefonda): «${mask(it)}» ${android.os.SystemClock.elapsedRealtime() - t} ms") }
    }

    fun mask(t: String) = if (Regex("\\d{4,}").containsMatchIn(t) || Buyruq.manyNumbers(t) || Regex("parol|pin|kod").containsMatchIn(t)) "(yashirildi)" else t

    private fun loud(a: ShortArray): ShortArray {
        var p = 1
        for (v in a) p = maxOf(p, kotlin.math.abs(v.toInt()))
        val g = (22000f / p).coerceIn(1f, 12f)
        val out = ShortArray(a.size + 6400)
        for (i in a.indices) out[i + 1600] = (a[i] * g).toInt().toShort()
        return out
    }

    /** Uzluksiz oqim: musiqa ustidan qisqa buyruqni tutish uchun */
    class Stream : AutoCloseable {
        private val r = open() ?: throw IllegalStateException("model yopiq")
        private var n = 0
        fun push(b: ShortArray): String {
            r.acceptWaveForm(b, b.size)
            n += b.size
            return JSONObject(r.partialResult).optString("partial")
        }
        fun full() = n > 16000 * 5
        fun end(): String { val t = JSONObject(r.finalResult).optString("text"); n = 0; return t }
        fun reset() { r.reset(); n = 0 }
        override fun close() = r.close()
    }
}
