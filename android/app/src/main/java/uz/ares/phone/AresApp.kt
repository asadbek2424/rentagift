package uz.ares.phone

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context

class AresApp : Application() {
    override fun onCreate() {
        super.onCreate()
        ctx = this
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CH_SERVICE, "ARES ishlayapti", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        nm.createNotificationChannel(NotificationChannel(CH_ALERT, "ARES xabarlari", NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel(CH_MIC, "«Ares» tinglash (mikrofon)", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
    }

    companion object {
        @Volatile var ctx: Context? = null
        const val CH_SERVICE = "ares_service"
        const val CH_ALERT = "ares_alert"
        const val CH_MIC = "ares_mic"
    }
}

/** Sozlamalar: server manzili, token, tinglash yoqilganmi. Faqat shu ilova o'qiydi (MODE_PRIVATE). */
object Prefs {
    private fun p(c: Context) = c.getSharedPreferences("ares", Context.MODE_PRIVATE)
    fun host(c: Context): String? = p(c).getString("host", null)
    fun token(c: Context): String? = p(c).getString("token", null)
    fun save(c: Context, host: String, token: String) = p(c).edit().putString("host", host).putString("token", token).apply()
    fun clear(c: Context) = p(c).edit().remove("token").apply()
    fun paired(c: Context) = !host(c).isNullOrBlank() && !token(c).isNullOrBlank()
    fun wake(c: Context) = p(c).getBoolean("wake", true)
    fun setWake(c: Context, on: Boolean) = p(c).edit().putBoolean("wake", on).apply()
    /** «Tinglama» deyilgan: faqat «Salom Ares» qaytaradi */
    fun hush(c: Context) = p(c).getBoolean("hush", false)
    fun setHush(c: Context, on: Boolean) = p(c).edit().putBoolean("hush", on).apply()
    /** Yo'lda: kelgan xabarlar o'zi o'qiladi */
    fun drive(c: Context) = p(c).getBoolean("drive", false)
    fun setDrive(c: Context, on: Boolean) = p(c).edit().putBoolean("drive", on).apply()
    /** ARES'ning o'z signali (telefon qayta yonsa tiklanadi) */
    fun ringAt(c: Context) = p(c).getLong("ring_at", 0)
    fun ringText(c: Context) = p(c).getString("ring_text", "") ?: ""
    fun setRing(c: Context, at: Long, t: String) = p(c).edit().putLong("ring_at", at).putString("ring_text", t).apply()
    /** Chaqirgandan keyin 60 soniya va ish paytida «Ares»siz tinglash */
    fun free(c: Context) = p(c).getBoolean("free", true)
    fun setFree(c: Context, on: Boolean) = p(c).edit().putBoolean("free", on).apply()
    /** Quloqchin: a — telefon mikrofoni, b — quloqchinni bosish, c — quloqchin doim ochiq */
    fun ear(c: Context) = p(c).getString("ear", "a") ?: "a"
    fun setEar(c: Context, v: String) = p(c).edit().putString("ear", v).apply()
    /** Tinglagich oxirgi marta tirik bo'lgan vaqt */
    fun beat(c: Context) = p(c).getLong("beat", 0)
    fun setBeat(c: Context) = p(c).edit().putLong("beat", System.currentTimeMillis()).apply()
    /** Fon rejimi: ilova yopiq bo'lsa ham ARES ishlab turadi (o'chiq — xizmatlar to'xtatiladi) */
    fun background(c: Context) = p(c).getBoolean("background", true)
    fun setBackground(c: Context, on: Boolean) = p(c).edit().putBoolean("background", on).apply()
    /** Ekran o'chiq paytda ham «Salom Ares» tinglash (o'chiq — batareya tejaladi) */
    fun screenOffListen(c: Context) = p(c).getBoolean("screen_off_listen", true)
    fun setScreenOffListen(c: Context, on: Boolean) = p(c).edit().putBoolean("screen_off_listen", on).apply()
    /** Uyg'otish sezgirligi: 0 (qattiq) … 4 (yumshoq), o'rtasi 2 */
    fun sens(c: Context) = p(c).getInt("sens5", 2).coerceIn(0, 4)
    fun setSens(c: Context, v: Int) = p(c).edit().putInt("sens5", v.coerceIn(0, 4)).apply()
    /** Qaysi so'zlarga yonadi (egasi: faqat «Ares» va «Salom Ares») */
    val ALL = listOf("ares" to "Ares", "salom" to "Salom Ares")
    fun phrases(c: Context): List<String> = (p(c).getString("phrases2", null)?.split(',') ?: ALL.map { it.first }).filter { x -> ALL.any { it.first == x } }.ifEmpty { listOf("salom") }
    fun setPhrases(c: Context, l: List<String>) = p(c).edit().putString("phrases2", l.filter { x -> ALL.any { it.first == x } }.ifEmpty { listOf("salom") }.joinToString(",")).apply()
    fun names(c: Context) = ALL.filter { it.first in phrases(c) }.joinToString(", ") { "«${it.second}»" }
    /** ARES fayllarni ko'ra oladimi (Android ruxsatidan tashqari, egasining o'z kaliti) */
    fun files(c: Context) = p(c).getBoolean("can_files", android.os.Build.VERSION.SDK_INT < 30 || android.os.Environment.isExternalStorageManager())
    fun setFiles(c: Context, on: Boolean) = p(c).edit().putBoolean("can_files", on).apply()
    /** ARES telefon sozlamalarini o'zgartira oladimi: egasi o'chirib qo'yishi mumkin */
    fun tune(c: Context) = p(c).getBoolean("can_tune", true)
    fun setTune(c: Context, on: Boolean) = p(c).edit().putBoolean("can_tune", on).apply()
    /** Telefonni o'chirish va qayta yoqish buyrug'i */
    fun power(c: Context) = p(c).getBoolean("can_power", true)
    fun setPower(c: Context, on: Boolean) = p(c).edit().putBoolean("can_power", on).apply()
    /** Qo'ng'iroqda telefon quloqda bo'lsa, ekran bosilmaydi */
    fun shield(c: Context) = p(c).getBoolean("shield", true)
    fun setShield(c: Context, on: Boolean) = p(c).edit().putBoolean("shield", on).apply()
    /** Xotira kam qolganda eski ilovalar fondan yopiladi */
    fun tidy(c: Context) = p(c).getBoolean("tidy", true)
    fun setTidy(c: Context, on: Boolean) = p(c).edit().putBoolean("tidy", on).apply()
    /** Ekran chetidagi nur va miya */
    fun glow(c: Context) = p(c).getBoolean("glow", true)
    fun setGlow(c: Context, on: Boolean) = p(c).edit().putBoolean("glow", on).apply()
    /** Botdan kelgan sozlamaning raqami (eskisi yangisini bosib ketmasin) */
    fun wakeRev(c: Context) = p(c).getLong("wake_rev", 0)
    fun setWakeRev(c: Context, v: Long) = p(c).edit().putLong("wake_rev", v).apply()
    /** Gaplashayotganda musiqa va video vaqtincha to'xtaydi, keyin o'zi davom etadi */
    fun holdMusic(c: Context) = p(c).getBoolean("hold_music", true)
    fun setHoldMusic(c: Context, on: Boolean) = p(c).edit().putBoolean("hold_music", on).apply()
    /** O'z ovozini tanish himoyasi: ARES gapirayotganda va undan keyin qisqa vaqt uyg'onmaslik, AEC/NS */
    fun echoGuard(c: Context) = p(c).getBoolean("echo_guard", true)
    fun setEchoGuard(c: Context, on: Boolean) = p(c).edit().putBoolean("echo_guard", on).apply()
    /** Qulfda PIN'ni ovoz chiqarib aytib ochish (egasining talabi). PIN saqlanmaydi */
    fun voicePin(c: Context) = p(c).getBoolean("voice_pin", true)
    fun setVoicePin(c: Context, on: Boolean) = p(c).edit().putBoolean("voice_pin", on).apply()
    /** Uyg'otish statistikasi (faqat shu telefonda) */
    fun stat(c: Context, k: String) = p(c).getInt("st_$k", 0)
    fun bump(c: Context, k: String) = synchronized(this) { p(c).edit().putInt("st_$k", stat(c, k) + 1).apply() }
    fun resetStats(c: Context) = p(c).edit().apply { for (k in STATS) remove("st_$k") }.apply()
    val STATS = listOf("wake", "false", "begona", "echo")
    /** Yozib so'ralganda ham javobni ovozda o'qish (ovozli buyruqqa javob doim ovozda) */
    fun speak(c: Context) = p(c).getBoolean("speak_v2", false)
    fun setSpeak(c: Context, on: Boolean) = p(c).edit().putBoolean("speak_v2", on).apply()
    /** Yonganda signal o'rniga «Aha» deyish */
    fun aha(c: Context) = p(c).getBoolean("aha2", false)
    fun setAha(c: Context, on: Boolean) = p(c).edit().putBoolean("aha2", on).apply()
    /** Suhbat rejimi: javobdan keyin «ARES»siz yana tinglash */
    fun follow(c: Context) = p(c).getBoolean("follow2", false)
    fun setFollow(c: Context, on: Boolean) = p(c).edit().putBoolean("follow2", on).apply()
    /** Serverdan olingan ElevenLabs «Aha» faylining versiyasi */
    fun ahaId(c: Context): String = p(c).getString("aha_id", "") ?: ""
    fun setAhaId(c: Context, id: String) = p(c).edit().putString("aha_id", id).apply()
}

/** Suhbat tarixi — faqat telefonda (oxirgi 50 ta savol-javob) */
object History {
    class Item(val time: Long, val q: String, val a: String, val ok: Boolean)

    private fun p(c: Context) = c.getSharedPreferences("ares_history", Context.MODE_PRIVATE)

    fun all(c: Context): List<Item> = try {
        val arr = org.json.JSONArray(p(c).getString("items", "[]"))
        (0 until arr.length()).map { val o = arr.getJSONObject(it); Item(o.optLong("t"), o.optString("q"), o.optString("a"), o.optBoolean("ok", true)) }
    } catch (_: Exception) {
        emptyList()
    }

    @Synchronized
    fun add(c: Context, q: String, a: String, ok: Boolean) {
        val list = all(c).takeLast(49) + Item(System.currentTimeMillis(), q, a, ok)
        val arr = org.json.JSONArray()
        for (i in list) arr.put(org.json.JSONObject().put("t", i.time).put("q", i.q.take(500)).put("a", i.a.take(2000)).put("ok", i.ok))
        p(c).edit().putString("items", arr.toString()).apply()
    }

    fun clear(c: Context) = p(c).edit().clear().apply()
}
