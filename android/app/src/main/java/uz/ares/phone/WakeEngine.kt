package uz.ares.phone

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import java.nio.FloatBuffer
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.PI
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Uyg'otish iborasi va ovoz egasi — hammasi telefon ichida (ONNX), internetsiz:
 *  1) mel → 96 o'lchamli nutq belgisi (har 80 ms) → ibora modeli («salom ares», «hey ares», «privet ares»);
 *  2) ibora topilsa, o'sha 1–2 soniyadan ovoz egasining belgisi olinadi va o'rgatilgan ovoz bilan solishtiriladi.
 * Ovoz faqat xotirada (oxirgi ~3 s) turadi, diskka yozilmaydi.
 */
object Models {
    private val env: OrtEnvironment by lazy { OrtEnvironment.getEnvironment() }
    private val cache = HashMap<String, OrtSession>()

    @Synchronized
    fun get(c: Context, asset: String): OrtSession = cache.getOrPut(asset) {
        val o = OrtSession.SessionOptions().apply { setIntraOpNumThreads(1); setInterOpNumThreads(1); addConfigEntry("session.intra_op.allow_spinning", "0") }
        env.createSession(c.assets.open("wake/$asset.onnx").use { it.readBytes() }, o)
    }

    fun run(s: OrtSession, x: FloatArray, vararg shape: Long): FloatArray =
        OnnxTensor.createTensor(env, FloatBuffer.wrap(x), shape).use { t ->
            s.run(mapOf(s.inputNames.first() to t)).use { r ->
                val b = (r[0] as OnnxTensor).floatBuffer
                FloatArray(b.remaining()).also { b.get(it) }
            }
        }

    fun env() = env
}

/** Oqim: 80 ms (1280 namuna) beriladi, har iboraning ehtimoli (0..1) qaytadi */
class PhraseSpotter(c: Context, private val phrases: List<String>) {
    private val mel = Models.get(c, "melspectrogram")
    private val emb = Models.get(c, "embedding_model")
    private val heads = phrases.map { Models.get(c, "${it}_ares") }
    private val weights = phrases.map { Personal.general(c, it) }
    /** Egasining talaffuziga moslangan oxirgi qatlam (o'rgatilgan bo'lsa) */
    private val mine = phrases.map { Personal.fitted(c, it) }
    /** Mustaqil o'rgatilgan ikkinchi model: ikkalasining o'rtachasi olinadi, o'xshash gaplarga yonish ikki barobar kamayadi (o'lchov: android/test/wake/juft.py) */
    private val twins = phrases.map { Models.get(c, "${it}_ares2") to Personal.second(c, it) }
    private val raw = FloatArray(STEP + 480)
    private val mels = FloatArray(76 * 32)
    private val feats = FloatArray(16 * 96)
    private var warm = 0

    fun reset() {
        raw.fill(0f); mels.fill(0f); feats.fill(0f)
        warm = 0
    }

    init { reset() }

    /** Jimlikdan keyingi tayyor holat: tovush boshlanganda 3 soniyani qayta hisoblamaymiz, telefon sekin bo'lsa ham ulguradi */
    fun calmReset() {
        val q = synchronized(Companion) {
            calm ?: run {
                reset()
                val r = java.util.Random(1)
                repeat(34) { push(ShortArray(STEP) { (r.nextGaussian() * 9).toInt().toShort() }, false) }
                Calm(raw.copyOf(), mels.copyOf(), feats.copyOf(), warm).also { calm = it }
            }
        }
        q.raw.copyInto(raw); q.mels.copyInto(mels); q.feats.copyInto(feats); warm = q.warm
    }
    /** Shu bo'lakni yarim qadam siljitib va pastroq balandlikda qayta o'qiydi: eng kichik ehtimol */
    fun confirm(phrase: String, l: List<ShortArray>, gain: Float): Float {
        val a = ShortArray(l.size * STEP)
        l.forEachIndexed { i, x -> System.arraycopy(x, 0, a, i * STEP, STEP) }
        var worst = 1f
        for ((shift, g) in if (phrase == "salom") listOf(320 to 1f, 960 to 0.15f) else listOf(320 to 1f)) {
            calmReset()
            val n = (a.size - shift) / STEP
            var m = 0f
            for (i in 0 until n) {
                val b = ShortArray(STEP) { (a[shift + i * STEP + it] * gain * g).toInt().coerceIn(-32767, 32767).toShort() }
                val (p, w) = push(b, i >= n - 7)
                if (w == phrase) m = max(m, p)
            }
            worst = min(worst, m)
        }
        return worst
    }
    private class Calm(val raw: FloatArray, val mels: FloatArray, val feats: FloatArray, val warm: Int)

    /** Oxirgi qadamda har ibora modelining 64 o'lchamli belgisi (moslash uchun) */
    val last = Array(phrases.size) { FloatArray(64) }

    /** Natija: eng yuqori ehtimol va iborasi. Yetarli ovoz yig'ilmaguncha 0. */
    fun push(pcm: ShortArray, judge: Boolean = true): Pair<Float, String> {
        System.arraycopy(raw, STEP, raw, 0, 480)
        for (i in 0 until STEP) raw[480 + i] = pcm[i].toFloat()
        val m = Models.run(mel, raw, 1, raw.size.toLong())
        val n = m.size / 32
        System.arraycopy(mels, n * 32, mels, 0, mels.size - n * 32)
        for (i in m.indices) mels[mels.size - m.size + i] = m[i] / 10f + 2f
        warm++
        if (warm < 10) return 0f to ""
        val e = Models.run(emb, mels, 1, 76, 32, 1)
        System.arraycopy(feats, 96, feats, 0, feats.size - 96)
        System.arraycopy(e, 0, feats, feats.size - 96, 96)
        if (warm < 26 || !judge) return 0f to ""
        var best = 0f
        var rel = 0f
        var who = ""
        heads.forEachIndexed { i, h ->
            val z = Models.run(h, feats, 1, 16, 96) // [0] — umumiy javob, qolgani — belgi
            System.arraycopy(z, 1, last[i], 0, 64)
            val w = weights[i]
            var s = w[64]
            for (k in 0 until 64) s += w[k] * last[i][k]
            val (net, v) = twins[i]
            val y = Models.run(net, feats, 1, 16, 96)
            var q = v[64]
            for (k in 0 until 64) q += v[k] * y[k + 1]
            s = (s + q) / 2
            // moslangan model yaxshiroq eshitsa — o'sha. Begona ovozni egasi tekshiruvi to'xtatadi
            mine[i]?.let { m -> var o = m[64]; for (k in 0 until 64) o += m[k] * last[i][k]; s = max(s, o) }
            val p = 1f / (1f + exp(-s))
            // iboralar chegarasi har xil: chegarasiga nisbatan eng kuchlisi
            val r = p / (Hotword.PHRASE[phrases[i]]?.get(2) ?: 1f)
            if (r > rel) { rel = r; best = p; who = phrases[i] }
        }
        return best to who
    }

    companion object {
        const val STEP = 1280
        private var calm: Calm? = null
    }
}

/** Ovoz egasining belgisi: 80 polosali log-mel (Kaldi uslubi) → 120 o'lchamli vektor */
class SpeakerId(c: Context) {
    private val net = Models.get(c, "speaker")
    private val lda: FloatArray = java.nio.ByteBuffer.wrap(c.assets.open("wake/speaker_lda.bin").use { it.readBytes() }).order(java.nio.ByteOrder.LITTLE_ENDIAN).asFloatBuffer().let { b -> FloatArray(b.remaining()).also { b.get(it) } }

    fun embed(pcm: ShortArray): FloatArray? {
        val f = fbank(pcm) ?: return null
        val e = norm(Models.run(net, f, 1, (f.size / MEL).toLong(), MEL.toLong()))
        // qisqa iboraga moslash: odamni farqlaydigan yo'nalishlar kuchaytiriladi (o'rtacha + 120 qatorli matritsa)
        val d = e.size
        return norm(FloatArray(lda.size / d - 1) { r -> var v = 0f; val o = (r + 1) * d; for (i in 0 until d) v += (e[i] - lda[i]) * lda[o + i]; v })
    }

    companion object {
        const val MEL = 80
        private const val N = 512
        private const val LEN = 400
        private const val HOP = 160
        private val win = FloatArray(LEN) { (0.54 - 0.46 * cos(2 * PI * it / (LEN - 1))).toFloat() }
        private val cosT = FloatArray(N / 2) { cos(2 * PI * it / N).toFloat() }
        private val sinT = FloatArray(N / 2) { sin(2 * PI * it / N).toFloat() }
        private fun hz2mel(h: Double) = 1127.0 * ln(1 + h / 700)
        private val bank: Array<FloatArray> = run {
            val lo = hz2mel(20.0); val hi = hz2mel(8000.0); val dm = (hi - lo) / (MEL + 1)
            Array(MEL) { b ->
                val l = lo + b * dm; val c = l + dm; val r = c + dm
                FloatArray(N / 2) { k -> val m = hz2mel(k * 16000.0 / N); (if (m <= l || m >= r) 0.0 else if (m <= c) (m - l) / dm else (r - m) / dm).toFloat() }
            }
        }

        fun norm(e: FloatArray): FloatArray {
            var s = 0f
            for (v in e) s += v * v
            s = sqrt(s) + 1e-9f
            return FloatArray(e.size) { e[it] / s }
        }

        fun cos(a: FloatArray, b: FloatArray): Float {
            var s = 0f
            for (i in a.indices) s += a[i] * b[i]
            return s
        }

        fun fbank(x: ShortArray): FloatArray? {
            val t = (x.size - LEN) / HOP + 1
            if (t < 20) return null
            val out = FloatArray(t * MEL)
            val re = FloatArray(N); val im = FloatArray(N)
            for (f in 0 until t) {
                val o = f * HOP
                var mean = 0f
                for (i in 0 until LEN) mean += x[o + i]
                mean /= LEN
                re.fill(0f); im.fill(0f)
                for (i in LEN - 1 downTo 0) {
                    val v = x[o + i] - mean
                    val q = if (i > 0) x[o + i - 1] - mean else v
                    re[i] = (v - 0.97f * q) * win[i]
                }
                fft(re, im)
                for (b in 0 until MEL) {
                    var s = 0f
                    val w = bank[b]
                    for (k in 0 until N / 2) if (w[k] != 0f) s += w[k] * (re[k] * re[k] + im[k] * im[k])
                    out[f * MEL + b] = ln(max(s, 1.1920929e-7f))
                }
            }
            for (b in 0 until MEL) {
                var m = 0f
                for (f in 0 until t) m += out[f * MEL + b]
                m /= t
                for (f in 0 until t) out[f * MEL + b] -= m
            }
            return out
        }

        private fun fft(re: FloatArray, im: FloatArray) {
            var j = 0
            for (i in 1 until N) {
                var bit = N shr 1
                while (j and bit != 0) { j = j xor bit; bit = bit shr 1 }
                j = j xor bit
                if (i < j) { val a = re[i]; re[i] = re[j]; re[j] = a; val b = im[i]; im[i] = im[j]; im[j] = b }
            }
            var len = 2
            while (len <= N) {
                val st = N / len
                for (i in 0 until N step len) for (k in 0 until len / 2) {
                    val c = cosT[k * st]; val s = -sinT[k * st]
                    val p = i + k; val q = p + len / 2
                    val a = re[q] * c - im[q] * s; val b = re[q] * s + im[q] * c
                    re[q] = re[p] - a; im[q] = im[p] - b
                    re[p] += a; im[p] += b
                }
                len = len shl 1
            }
        }
    }
}

/** O'rgatilgan ovoz: faqat raqamli belgilar saqlanadi (ovoz yozuvi emas). Faqat shu telefonda. */
class Owner(val list: List<FloatArray>, private val cmds: List<FloatArray> = emptyList()) {
    private fun mean(l: List<FloatArray>) = SpeakerId.norm(FloatArray(l[0].size) { i -> l.sumOf { it[i].toDouble() }.toFloat() })
    private val center: FloatArray = mean(list)
    /** Uzunroq gap (buyruq) uchun: qisqa so'z va buyruq namunalari teng ulushda */
    private val wide: FloatArray = if (cmds.isEmpty()) center else mean(listOf(center, mean(cmds)))
    /** O'z namunalarining o'zaro o'xshashligi (har biri qolganlarining markazi bilan) */
    val self: Float = list.indices.map { k ->
        val c = SpeakerId.norm(FloatArray(center.size) { i -> list.indices.filter { it != k }.sumOf { list[it][i].toDouble() }.toFloat() })
        SpeakerId.cos(c, list[k])
    }.sorted().let { it[it.size / 5] }

    /** Oddiy o'xshashlik (−1..1) */
    fun score(e: FloatArray): Float = SpeakerId.cos(center, e)

    @Volatile private var mine: Pair<Float, Float>? = null
    @Volatile private var mineWide: Pair<Float, Float>? = null

    /**
     * Begonalarga nisbatan o'xshashlik: bu ovoz egasiga 339 xil odamga qaraganda qanchalik yaqin.
     * O'lchovda 1.0 dan yuqorisini begonalarning ~1% i, egasining ~94% i oladi (android/test/wake/egasi.py).
     */
    fun rank(c: Context, e: FloatArray): Float {
        val co = cohort(c)
        val m = mine ?: top(co, center).also { mine = it }
        val t = top(co, e)
        val s = score(e)
        return ((s - m.first) / m.second + (s - t.first) / t.second) / 2
    }

    /** Buyruq (1,5–6 s) uchun xuddi shu hisob */
    fun rankLong(c: Context, e: FloatArray): Float {
        val co = cohort(c)
        val m = mineWide ?: top(co, wide).also { mineWide = it }
        val t = top(co, e)
        val s = SpeakerId.cos(wide, e)
        return ((s - m.first) / m.second + (s - t.first) / t.second) / 2
    }

    private fun top(co: FloatArray, x: FloatArray): Pair<Float, Float> {
        val d = x.size
        val l = FloatArray(co.size / d) { r -> var s = 0f; for (i in 0 until d) s += co[r * d + i] * x[i]; s }
        l.sortDescending()
        val k = l.copyOf(minOf(60, l.size))
        val a = k.average()
        return a.toFloat() to (sqrt(k.sumOf { (it - a) * (it - a) } / k.size).toFloat() + 1e-6f)
    }

    companion object {
        private var co: FloatArray? = null
        /** Sezgirlik 0..4: chegaralar (o'lchov: android/test/wake/yolgiz.py) */
        // «Ares»ning o'zi: begonalarning 0,3 / 0,5 / 1,6 / 2,5 / 5 foizi o'tadi, egasining 68 / 76 / 89 / 92 / 97 foizi
        // Yonish uchun yumshoqroq: buyruqning o'zi baribir LONG bilan qattiq tekshiriladi, begona yoqsa ham hech narsa qila olmaydi
        val SHORT = floatArrayOf(2.16f, 1.35f, 0.6f, 0.2f, -0.3f)
        // «Ares» + buyruq: begonalarning 0,1 / 0,3 / 0,5 / 1 / 2 foizi, egasining 88 / 95 / 97 / 98 / 100 foizi
        val LONG = floatArrayOf(2.61f, 2.14f, 1.88f, 1.45f, 0.93f)

        @Synchronized
        private fun cohort(c: Context): FloatArray = co ?: java.nio.ByteBuffer.wrap(c.assets.open("wake/speaker_cohort.bin").use { it.readBytes() })
            .order(java.nio.ByteOrder.LITTLE_ENDIAN).asFloatBuffer().let { b -> FloatArray(b.remaining()).also { b.get(it) } }.also { co = it }

        private fun file(c: Context) = java.io.File(c.filesDir, "ovozim2.bin") // 2: «Ares» va buyruq namunalari bilan
        @Volatile private var cached: Owner? = null
        fun ready(c: Context) = file(c).exists()

        fun load(c: Context): Owner? = cached ?: try {
            java.io.DataInputStream(file(c).inputStream().buffered()).use { s ->
                val n = s.readInt(); val m = s.readInt(); val d = s.readInt()
                fun rows(k: Int) = List(k) { FloatArray(d) { s.readFloat() } }
                Owner(rows(n), rows(m)).also { cached = it }
            }
        } catch (_: Exception) {
            null
        }

        fun save(c: Context, l: List<FloatArray>, m: List<FloatArray>) {
            java.io.DataOutputStream(file(c).outputStream().buffered()).use { s ->
                s.writeInt(l.size); s.writeInt(m.size); s.writeInt(l[0].size)
                for (e in l + m) for (v in e) s.writeFloat(v)
            }
            java.io.File(c.filesDir, "ovozim.bin").delete()
            cached = Owner(l, m)
        }

        fun clear(c: Context) { file(c).delete(); Personal.clear(c); cached = null }
    }
}

/**
 * Ibora modelini egasining talaffuziga moslash (telefon ichida, ~1 s): umumiy modelning oxirgi qatlami
 * uning namunalariga suriladi, minglab «yonmasin» misollari bilan ushlab turiladi.
 */
object Personal {
    private fun floats(b: ByteArray) = java.nio.ByteBuffer.wrap(b).order(java.nio.ByteOrder.LITTLE_ENDIAN).asFloatBuffer().let { f -> FloatArray(f.remaining()).also { f.get(it) } }
    private fun asset(c: Context, n: String) = floats(c.assets.open("wake/$n").use { it.readBytes() })
    private fun file(c: Context, p: String) = java.io.File(c.filesDir, "ibora_$p.bin")

    fun general(c: Context, p: String): FloatArray = asset(c, "${p}_w.bin")

    /** Egasining talaffuziga moslangani (bo'lmasa null) */
    fun fitted(c: Context, p: String): FloatArray? = try {
        file(c, p).takeIf { it.length() == 65L * 4 }?.let { floats(it.readBytes()) }
    } catch (_: Exception) {
        null
    }

    fun second(c: Context, p: String) = asset(c, "${p}_w2.bin")

    fun clear(c: Context) = Prefs.ALL.forEach { file(c, it.first).delete() }

    /** Moslashgandan keyin shu namuna o'rtacha sezgirlikda yonarmidi */
    fun knows(c: Context, p: String, z: List<FloatArray>): Boolean {
        val w = try { floats(file(c, p).readBytes()) } catch (_: Exception) { asset(c, "${p}_w.bin") }
        val th = Hotword.PHRASE[p]?.get(2) ?: 0.5f
        // tinglashda ham umumiy va moslangan modelning kuchlisi olinadi
        return listOf(w, asset(c, "${p}_w.bin")).any { v -> z.any { x -> var s = v[64]; for (k in 0 until 64) s += v[k] * x[k]; 1f / (1f + exp(-s)) > th } }
    }

    /** pos — uning «Ares»lari, yot — uning o'zi aytgan o'xshash so'zlar («Adres», «Salom Aziz»): bularga yonmasin */
    fun adapt(c: Context, p: String, pos: List<FloatArray>, yot: List<FloatArray>) {
        if (pos.size < 6) return
        val w0 = asset(c, "${p}_w.bin")
        val neg = asset(c, "${p}_neg.bin")
        val n = neg.size / 64
        val w = DoubleArray(65) { w0[it].toDouble() }
        val g = DoubleArray(65)
        for (it in 0 until 400) {
            for (k in 0..64) g[k] = 0.02 * (w[k] - w0[k])
            for (x in pos) {
                var s = w[64]
                for (k in 0 until 64) s += w[k] * x[k]
                val e = (1 / (1 + exp(-s)) - 1) * 0.5 / pos.size
                for (k in 0 until 64) g[k] += e * x[k]
                g[64] += e
            }
            for (x in yot) {
                var s = w[64]
                for (k in 0 until 64) s += w[k] * x[k]
                val e = 1 / (1 + exp(-s)) * (if (p == "salom") 0.2 else 0.5) / yot.size
                for (k in 0 until 64) g[k] += e * x[k]
                g[64] += e
            }
            for (i in 0 until n) {
                var s = w[64]
                val o = i * 64
                for (k in 0 until 64) s += w[k] * neg[o + k]
                val e = 1 / (1 + exp(-s)) * 3 / n
                if (e < 1e-9) continue
                for (k in 0 until 64) g[k] += e * neg[o + k]
                g[64] += e
            }
            for (k in 0..64) w[k] -= 0.05 * g[k]
        }
        val b = java.nio.ByteBuffer.allocate(65 * 4).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        for (v in w) b.putFloat(v.toFloat())
        file(c, p).writeBytes(b.array())
    }
}

/** Gap bor-yo'qligi (Silero VAD, 32 ms). Musiqa va shovqinni nutqdan ajratadi. */
class SpeechGate(c: Context) {
    private val net = Models.get(c, "silero_vad")
    private var state = FloatArray(2 * 128)
    private val ctx = FloatArray(64)

    fun prob(pcm: ShortArray, off: Int): Float {
        val x = FloatArray(576)
        System.arraycopy(ctx, 0, x, 0, 64)
        for (i in 0 until 512) x[64 + i] = pcm[off + i] / 32768f
        System.arraycopy(x, 512, ctx, 0, 64)
        val env = Models.env()
        OnnxTensor.createTensor(env, FloatBuffer.wrap(x), longArrayOf(1, 576)).use { a ->
            OnnxTensor.createTensor(env, FloatBuffer.wrap(state), longArrayOf(2, 1, 128)).use { b ->
                OnnxTensor.createTensor(env, java.nio.LongBuffer.wrap(longArrayOf(16000)), longArrayOf()).use { sr ->
                    net.run(mapOf("input" to a, "state" to b, "sr" to sr)).use { r ->
                        (r[1] as OnnxTensor).floatBuffer.get(state)
                        return (r[0] as OnnxTensor).floatBuffer.get(0)
                    }
                }
            }
        }
    }
}
