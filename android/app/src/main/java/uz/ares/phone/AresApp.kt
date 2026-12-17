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
