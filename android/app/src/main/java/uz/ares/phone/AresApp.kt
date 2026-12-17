package uz.ares.phone

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context

class AresApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CH_SERVICE, "ARES ishlayapti", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        nm.createNotificationChannel(NotificationChannel(CH_ALERT, "ARES xabarlari", NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel(CH_MIC, "«Hey ARES» tinglash (mikrofon)", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
    }

    companion object {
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
    /** Fon rejimi: ilova yopiq bo'lsa ham ARES ishlab turadi (o'chiq — xizmatlar to'xtatiladi) */
    fun background(c: Context) = p(c).getBoolean("background", true)
    fun setBackground(c: Context, on: Boolean) = p(c).edit().putBoolean("background", on).apply()
    /** Ekran o'chiq paytda ham «Hey ARES» tinglash (o'chiq — batareya tejaladi) */
    fun screenOffListen(c: Context) = p(c).getBoolean("screen_off_listen", true)
    fun setScreenOffListen(c: Context, on: Boolean) = p(c).edit().putBoolean("screen_off_listen", on).apply()
    /** Uyg'otish sezgirligi: 0 — past (faqat «Hey ARES», aniq), 1 — o'rta, 2 — yuqori */
    fun sensitivity(c: Context) = p(c).getInt("wake_sens", 1)
    fun setSensitivity(c: Context, v: Int) = p(c).edit().putInt("wake_sens", v.coerceIn(0, 2)).apply()
    /** Video rejimi: video/musiqa ijro etilayotganda faqat aniq «Hey ARES»ga uyg'onish, «Aha» ovozsiz */
    fun videoMode(c: Context) = p(c).getBoolean("video_mode", true)
    fun setVideoMode(c: Context, on: Boolean) = p(c).edit().putBoolean("video_mode", on).apply()
    /** O'z ovozini tanish himoyasi: ARES gapirayotganda va undan keyin qisqa vaqt uyg'onmaslik, AEC/NS */
    fun echoGuard(c: Context) = p(c).getBoolean("echo_guard", true)
    fun setEchoGuard(c: Context, on: Boolean) = p(c).edit().putBoolean("echo_guard", on).apply()
    /** Uyg'otish statistikasi (faqat shu telefonda) */
    fun stat(c: Context, k: String) = p(c).getInt("st_$k", 0)
    fun bump(c: Context, k: String) = synchronized(this) { p(c).edit().putInt("st_$k", stat(c, k) + 1).apply() }
    fun resetStats(c: Context) = p(c).edit().apply { for (k in STATS) remove("st_$k") }.apply()
    val STATS = listOf("wake", "false", "low", "verify", "video", "echo")
    /** Javobni ovoz bilan o'qish — standart: o'chiq (javob faqat ekranda) */
    fun speak(c: Context) = p(c).getBoolean("speak_v2", false)
    fun setSpeak(c: Context, on: Boolean) = p(c).edit().putBoolean("speak_v2", on).apply()
    /** «ARES» deganda qisqa «Aha» deb javob berish */
    fun aha(c: Context) = p(c).getBoolean("aha", true)
    fun setAha(c: Context, on: Boolean) = p(c).edit().putBoolean("aha", on).apply()
    /** Suhbat rejimi: javobdan keyin «ARES»siz yana tinglash */
    fun follow(c: Context) = p(c).getBoolean("follow", true)
    fun setFollow(c: Context, on: Boolean) = p(c).edit().putBoolean("follow", on).apply()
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
