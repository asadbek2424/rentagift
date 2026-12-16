package uz.ares.phone

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Avto-yangilanish: GitHub Releases'dagi version.json → yangi versiya bo'lsa APK yuklanadi,
 * SHA-256 tekshiriladi va o'rnatiladi. Android APK imzosi bir xil bo'lmasa o'rnatmaydi — begona APK o'tmaydi.
 */
object Updater {
    const val VERSION_URL = "https://github.com/asadbek2424/rentagift/releases/download/phone-app/version.json"
    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder().callTimeout(10, TimeUnit.MINUTES).build()
    @Volatile var state: String = ""
    @Volatile private var busy = false
    private var scheduled = false

    fun schedule(c: Context) {
        if (scheduled) return
        scheduled = true
        val app = c.applicationContext
        val tick = object : Runnable {
            override fun run() {
                check(app, false)
                main.postDelayed(this, 6 * 3600_000L)
            }
        }
        main.postDelayed(tick, 90_000)
    }

    fun check(c: Context, manual: Boolean) {
        if (busy) return
        busy = true
        thread(name = "ares-update") {
            try {
                run(c, manual)
            } catch (e: Exception) {
                Log.w(AresService.TAG, "update: ${e.message}")
                if (manual) state = "Tekshirib bo'lmadi: ${e.message}"
            } finally {
                busy = false
                MainActivity.refresh()
            }
        }
    }

    private fun run(c: Context, manual: Boolean) {
        if (manual) {
            state = "Tekshirilmoqda…"
            MainActivity.refresh()
        }
        val meta = http.newCall(Request.Builder().url(VERSION_URL).header("Cache-Control", "no-cache").build()).execute().use { r ->
            if (!r.isSuccessful) throw IllegalStateException("version.json (${r.code})")
            JSONObject(r.body!!.string())
        }
        val code = meta.getLong("versionCode")
        val mine = BuildConfigInfo.versionCode(c)
        if (code <= mine) {
            state = "Eng so'nggi versiya o'rnatilgan (${BuildConfigInfo.versionName(c)})"
            return
        }
        val url = meta.getString("url")
        if (!url.startsWith("https://github.com/asadbek2424/rentagift/releases/download/")) throw SecurityException("Noma'lum manzil")
        val sha = meta.getString("sha256").lowercase()
        state = "Yangi versiya ${meta.optString("versionName")} yuklanmoqda…"
        MainActivity.refresh()
        val apk = File(c.cacheDir, "update.apk")
        http.newCall(Request.Builder().url(url).build()).execute().use { r ->
            if (!r.isSuccessful) throw IllegalStateException("APK (${r.code})")
            apk.outputStream().use { r.body!!.byteStream().copyTo(it) }
        }
        val got = MessageDigest.getInstance("SHA-256").digest(apk.readBytes()).joinToString("") { "%02x".format(it) }
        if (got != sha) {
            apk.delete()
            throw SecurityException("APK xeshi mos emas — o'rnatilmadi")
        }
        install(c, apk)
        state = "Yangi versiya ${meta.optString("versionName")} o'rnatilmoqda…"
    }

    private fun install(c: Context, apk: File) {
        val pi = c.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(c.packageName)
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = pi.createSession(params)
        pi.openSession(id).use { s ->
            s.openWrite("ares.apk", 0, apk.length()).use { out ->
                apk.inputStream().use { it.copyTo(out) }
                s.fsync(out)
            }
            val cb = PendingIntent.getBroadcast(
                c, id, Intent(c, InstallReceiver::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
            )
            s.commit(cb.intentSender)
        }
    }
}
