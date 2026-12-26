package uz.ares.phone

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.concurrent.thread
import kotlin.math.abs
import kotlin.math.min

/**
 * Ovozni o'rgatish: 10 marta «Ares», 6 marta «Salom Ares», 4 ta o'xshash so'z (yonmasligi uchun), 6 ta buyruq. Har biridan faqat raqamli belgi olinadi, ovoz yozuvi saqlanmaydi.
 * Turli holat (uzoqdan, sekin, tez, musiqa bilan) — keyin ko'chada ham tanishi uchun.
 */
class EnrollActivity : Activity() {
    /** say — ekranda ko'rinadigan gap; phrase — ibora modeli (buyruqda null) */
    private class Step(val phrase: String?, val say: String, val how: String)

    private val steps = List(10) { Step("ares", "Ares", if (it < 5) "Oddiy ovozda ayting" else if (it < 7) "Telefonni bir qadam uzoqroq qo'yib ayting" else if (it < 9) "Past ovozda ayting" else "Tezroq ayting") } +
        List(6) { Step("salom", "Salom Ares", if (it < 3) "Oddiy ovozda ayting" else if (it < 5) "Uzoqroqdan ayting" else "Tezroq ayting") } +
        listOf("Adres", "Salom", "Salom Aziz", "Aka, keling").map { Step(NO, it, "Bu so'zga ARES yonmasligi kerak. Oddiy ovozda ayting") } +
        listOf("Ares, telefonni qulfla", "Ares, musiqa qo'yib ber", "Ares, bugun qanday rejalarim bor", "Ares, Telegramni ochib ber", "Ares, ovozni biroz pasaytir", "Ares, ekran qulfini och").map { Step(null, it, "Endi buyruq bilan, to'xtamay ayting") }

    private companion object { const val NO = "yonmasin" }

    private lateinit var big: TextView
    private lateinit var how: TextView
    private lateinit var info: TextView
    private lateinit var btn: Button
    private lateinit var skip: Button
    @Volatile private var stop = false
    @Volatile private var pass = false
    private var going = false

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.statusBarColor = Color.parseColor("#050a18")
        window.navigationBarColor = Color.parseColor("#050a18")
        fun tv(size: Float, color: String, bold: Boolean = false) = TextView(this).apply {
            textSize = size
            setTextColor(Color.parseColor(color))
            gravity = Gravity.CENTER
            if (bold) typeface = Typeface.DEFAULT_BOLD
        }
        big = tv(30f, "#ffffff", true)
        how = tv(16f, "#c9d3ea")
        info = tv(14f, "#8fd3ff")
        fun bt(main: Boolean) = Button(this).apply {
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                cornerRadius = dp(18).toFloat()
                if (main) colors = intArrayOf(Color.parseColor("#3a9bff"), Color.parseColor("#1550d6")) else setColor(Color.parseColor("#0e1a3a"))
            }
            layoutParams = LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(12) }
        }
        btn = bt(true)
        skip = bt(false).apply { text = "Shu namunani o'tkazib yuborish"; visibility = android.view.View.INVISIBLE; setOnClickListener { pass = true } }
        Fx.mode = Fx.Mode.SHOW
        setContentView(FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#050a18"))
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setPadding(dp(26), dp(20), dp(26), dp(26))
                addView(BrainView(context).apply { layoutParams = LinearLayout.LayoutParams(-1, dp(230)) })
                addView(big)
                addView(how, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
                addView(info, LinearLayout.LayoutParams(-1, dp(66)).apply { topMargin = dp(14) })
                addView(btn)
                addView(skip)
            })
        })
        intro()
    }

    private fun intro() {
        big.text = "Ovozingizni o'rgatamiz"
        how.text = "Ekranda chiqqan ${steps.size} ta gapni aytasiz, 2 daqiqa. Shundan keyin ARES faqat sizning ovozingizga yonadi va faqat sizning buyrug'ingizni bajaradi.\n\nTinch xonada, yolg'iz o'zingiz ayting."
        info.text = "Ovoz yozuvi saqlanmaydi. Telefonda faqat raqamli belgisi qoladi."
        btn.text = "Boshlash"
        btn.setOnClickListener { begin() }
    }

    private fun begin() {
        if (going) return
        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(android.Manifest.permission.RECORD_AUDIO), 1)
            return
        }
        going = true
        stop = false
        skip.visibility = android.view.View.VISIBLE
        btn.text = "Bekor qilish"
        btn.setOnClickListener { finish() }
        WakeService.enrolling = true
        WakeService.pause()
        thread(name = "ares-enroll") { work() }
    }

    override fun onRequestPermissionsResult(c: Int, p: Array<out String>, r: IntArray) {
        if (r.isNotEmpty() && r[0] == 0) begin() else info.text = "Mikrofonsiz o'rgatib bo'lmaydi"
    }

    private fun ui(f: () -> Unit) = runOnUiThread { if (!isFinishing) f() }

    private fun work() {
        try {
            Thread.sleep(500) // tinglagich mikrofonni bo'shatsin
            val id = SpeakerId(this)
            val got = ArrayList<FloatArray>()
            val cmds = ArrayList<FloatArray>()
            val heard = HashMap<String, ArrayList<List<FloatArray>>>()
            val belgi = HashMap<String, ArrayList<FloatArray>>()
            val yot = HashMap<String, ArrayList<FloatArray>>()
            Personal.clear(this) // moslash umumiy modeldan boshlanadi
            val calc = java.util.concurrent.Executors.newSingleThreadExecutor()
            val mic = Mic.open(this)
            try {
                steps.forEachIndexed { i, s ->
                    pass = false
                    ui { info.text = "${i + 1} / ${steps.size}" }
                    while (!stop && !pass) {
                        val name = s.say
                        ui { big.text = "«$name»"; how.text = s.how; Fx.mode = Fx.Mode.LISTEN }
                        val a = utter(mic) ?: continue
                        val why0 = when {
                            a.size < if (s.phrase == null) 16000 else 16000 * 28 / 100 -> "Juda qisqa eshitildi"
                            a.size > if (s.phrase == null) 16000 * 6 else 16000 * 22 / 10 -> "Uzun gap bo'lib ketdi. Faqat «$name» deng"
                            else -> null
                        }
                        if (why0 == null) {
                            // hisob orqa fonda: keyingi iborani kutmasdan aytish mumkin
                            calc.execute {
                                val e = id.embed(a)
                                if (s.phrase == null) { if (e != null) cmds += e; return@execute }
                                if (s.phrase == NO) {
                                    for ((p, _) in Prefs.ALL) yot.getOrPut(p) { ArrayList() }.addAll(marks(a, p, 0f, true).second.take(3))
                                    return@execute
                                }
                                val m = marks(a, s.phrase, 0f)
                                if (e != null) {
                                    got += e
                                    heard.getOrPut(s.phrase) { ArrayList() } += m.second.take(4)
                                    // to'liq eshitilmagan («Salom»siz «Ares») namuna modelni buzadi: unga moslashmaymiz
                                    if (m.first > 0.15f) belgi.getOrPut(s.phrase) { ArrayList() }.apply { addAll(m.second.take(3)); addAll(marks(a, s.phrase, 0.3f).second.take(2)) }
                                }
                            }
                            ui { info.text = "✓  ${i + 1} / ${steps.size}" }
                            Sound.chime(true)
                            break
                        }
                        ui { info.text = "$why0. Yana bir marta ayting" }
                    }
                    if (stop) return
                }
            } finally {
                mic.close()
                calc.shutdown()
                Fx.level = 0f
                Fx.mode = Fx.Mode.SHOW
            }
            ui { big.text = "Hisoblanmoqda…"; how.text = "Ovozingizga moslayapman"; info.text = ""; skip.visibility = android.view.View.INVISIBLE }
            calc.awaitTermination(3, java.util.concurrent.TimeUnit.MINUTES)
            if (stop) return
            if (got.size < 12 || cmds.size < 4) return again("Namunalar yetmadi (${got.size + cmds.size} ta). Tinchroq joyda qayta urinib ko'ring.")
            // boshqalariga o'xshamagan namuna (yo'tal, begona ovoz) chiqariladi
            var l: List<FloatArray> = got
            repeat(2) { val o = Owner(l); l = l.filter { o.score(it) > o.self - 0.2f } }
            if (l.size < 11) return again("Namunalar bir-biriga o'xshamadi. Yoningizda boshqa odam gapirmasin, qayta urinib ko'ring.")
            var m: List<FloatArray> = cmds
            Owner(cmds).let { o -> m = m.filter { o.score(it) > o.self - 0.25f } }
            if (m.size < 3) return again("Buyruqlar bir-biriga o'xshamadi. Yoningizda boshqa odam gapirmasin, qayta urinib ko'ring.")
            for ((p, x) in belgi) Personal.adapt(this, p, x, yot[p] ?: emptyList())
            val known = Prefs.ALL.joinToString(", ") { (p, n) -> "$n ${heard[p]?.count { Personal.knows(this, p, it) } ?: 0}/${heard[p]?.size ?: 0}" }
            android.util.Log.i(AresService.TAG, "o'rgatildi: $known")
            Owner.save(this, l, m)
            Prefs.resetStats(this)
            ui {
                big.text = "Tayyor!"
                how.text = "Endi ARES faqat sizning ovozingizga yonadi. «Ares» deb ko'ring."
                info.text = "${l.size + m.size} ta namuna o'rganildi. Tanildi: $known"
                skip.visibility = android.view.View.INVISIBLE
                btn.text = "Yopish"
                btn.setOnClickListener { finish() }
            }
            runOnUiThread { WakeService.enrolling = false; WakeService.sync(this); WakeService.resume(); WakeService.instance?.reloadAudio() }
        } catch (e: Exception) {
            if (!stop) again("Xato: ${e.message}")
        }
    }

    private fun again(why: String) {
        going = false
        ui {
            intro()
            info.text = why
            btn.text = "Qayta boshlash"
            skip.visibility = android.view.View.INVISIBLE
        }
    }

    /** Ibora ehtimoli va eng kuchli paytlardagi belgilari. hiss — ustiga qo'shiladigan shovqin (ko'chaga chidamli bo'lsin) */
    private fun marks(a: ShortArray, want: String, hiss: Float, top: Boolean = false): Pair<Float, List<FloatArray>> {
        val s = PhraseSpotter(this, listOf(want))
        val x = ShortArray(16000 * 2 + a.size + 6400)
        var pw = 0.0
        for (v in a) pw += v.toDouble() * v
        val amp = 8 + hiss * kotlin.math.sqrt(pw / a.size)
        val r = java.util.Random(a.size.toLong())
        for (i in x.indices) x[i] = ((if (i - 32000 in a.indices) a[i - 32000].toInt() else 0) + r.nextGaussian() * amp).toInt().coerceIn(-32767, 32767).toShort()
        val all = ArrayList<Pair<Float, FloatArray>>()
        val near = ArrayList<FloatArray>()
        val b = ShortArray(PhraseSpotter.STEP)
        var i = 0
        while (i + b.size <= x.size) { System.arraycopy(x, i, b, 0, b.size); val p = s.push(b).first
            i += b.size
            if (p > 0f) {
                all += p to s.last[0].copyOf()
                if (i - (32000 + a.size) in 0..4 * PhraseSpotter.STEP) near += s.last[0].copyOf()
            }
        }
        val best = all.maxOfOrNull { it.first } ?: 0f
        // talaffuz modelga notanish bo'lsa: ibora tugagan paytdagi belgilar olinadi, model shularga moslashadi
        return best to (if (top || best > 0.3f) all.sortedByDescending { it.first }.map { it.second } else near)
    }

    /** Bitta aytilgan ibora: boshidan oxirigacha */
    private fun utter(mic: Mic): ShortArray? {
        val g = SpeechGate(this)
        val pre = ArrayDeque<ShortArray>()
        val out = ArrayList<ShortArray>()
        var silent = 0
        var spoke = 0
        while (!stop && !pass) {
            val b = ShortArray(512)
            if (!mic.read(b)) throw IllegalStateException("mikrofon uzildi")
            var s = 0L
            for (v in b) s += abs(v.toInt())
            Fx.level = min(1f, s.toFloat() / b.size / 2600f)
            val p = g.prob(b, 0)
            if (out.isEmpty()) {
                pre.addLast(b)
                if (pre.size > 8) pre.removeFirst()
                if (p > 0.5f) { out.addAll(pre); spoke = 1 }
                continue
            }
            out += b
            if (p > 0.4f) { silent = 0; spoke++ } else silent++
            if (silent >= 16 || out.size > 110) {
                if (spoke < 6) { out.clear(); pre.clear(); silent = 0; continue }
                val a = ShortArray(out.size * 512)
                out.forEachIndexed { i, x -> System.arraycopy(x, 0, a, i * 512, 512) }
                return Hotword.trim(a)
            }
        }
        return null
    }

    override fun onDestroy() {
        stop = true
        WakeService.enrolling = false
        Fx.level = 0f
        if (going) WakeService.resume()
        super.onDestroy()
    }
}
