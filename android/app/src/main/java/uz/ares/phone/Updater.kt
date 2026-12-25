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
    private val http = OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).build()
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
                if (manual) state = "Yangilab bo'lmadi: ${e.message}"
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
        val meta = version(c)
        val code = meta.getLong("versionCode")
        val mine = BuildConfigInfo.versionCode(c)
        if (code <= mine) {
            state = "Eng so'nggi versiya o'rnatilgan (${BuildConfigInfo.versionName(c)})"
            return
        }
        val url = meta.getString("url")
        if (!url.startsWith("https://github.com/asadbek2424/rentagift/releases/download/")) throw SecurityException("Noma'lum manzil")
        val sha = meta.getString("sha256").lowercase()
        val name = meta.optString("versionName")
        // yarim yuklangan fayl saqlanadi: keyingi urinish (hatto ertaga ham) shu joydan davom etadi
        val apk = File(c.cacheDir, "update-${sha.take(16)}.apk")
        c.cacheDir.listFiles()?.filter { it.name.startsWith("update") && it != apk }?.forEach { it.delete() }
        download(c, url, sha, apk, meta.optLong("size", 0), name)
        val got = MessageDigest.getInstance("SHA-256").digest(apk.readBytes()).joinToString("") { "%02x".format(it) }
        if (got != sha) {
            apk.delete()
            throw SecurityException("APK xeshi mos emas — o'rnatilmadi")
        }
        state = "Yangi versiya $name yuklandi. Telefon so'rasa, «O'rnatish» ni bosing"
        MainActivity.refresh()
        install(c, apk)
    }

    /** O'z serverimiz (kaliti bilan); ulanmagan bo'lsa yo'q */
    private fun mine(c: Context, path: String): Request.Builder? {
        val host = Prefs.host(c) ?: return null
        val token = Prefs.token(c) ?: return null
        return Request.Builder().url("https://$host/phone/app/$path").header("Authorization", "Bearer $token")
    }

    private fun version(c: Context): JSONObject {
        var err: Exception? = null
        for (b in listOfNotNull(mine(c, "version.json"), Request.Builder().url(VERSION_URL))) {
            try {
                return http.newCall(b.header("Cache-Control", "no-cache").build()).execute().use { r ->
                    if (!r.isSuccessful) throw IllegalStateException("version.json (${r.code})")
                    JSONObject(r.body!!.string())
                }
            } catch (e: Exception) {
                err = e
            }
        }
        throw err ?: IllegalStateException("version.json")
    }

    /** Uzilsa — shu joydan davom etadi. Avval o'z serverimiz, bo'lmasa GitHub, navbat bilan. */
    private fun download(c: Context, url: String, sha: String, apk: File, size: Long, name: String) {
        var idle = 0
        var turn = 0
        var err: Exception? = null
        while (size <= 0 || apk.length() < size) {
            val from = apk.length()
            val own = if (turn++ % 2 == 0) mine(c, "$sha.apk") else null
            try {
                val req = (own ?: Request.Builder().url(url)).header("Accept-Encoding", "identity").apply { if (from > 0) header("Range", "bytes=$from-") }.build()
                http.newCall(req).execute().use { r ->
                    if (!r.isSuccessful) throw IllegalStateException("APK (${r.code})")
                    val append = r.code == 206
                    java.io.FileOutputStream(apk, append).use { out ->
                        val buf = ByteArray(64 * 1024)
                        var done = if (append) from else 0L
                        var shown = -10L
                        val src = r.body!!.byteStream()
                        while (true) {
                            val n = src.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            done += n
                            val p = if (size > 0) done * 100 / size else 0
                            if (p >= shown + 5) {
                                shown = p
                                state = "Yangi versiya $name yuklanmoqda: $p%"
                                MainActivity.refresh()
                            }
                        }
                    }
                }
                if (size <= 0) return
            } catch (e: Exception) {
                err = e
            }
            // oldinga siljigan bo'lsa urinish hisoblanmaydi
            idle = if (apk.length() > from) 0 else idle + 1
            if (apk.length() < size) {
                if (idle >= 8) throw IllegalStateException("internet sekin (${apk.length() * 100 / size}% yuklandi). Qayta bossangiz, shu joydan davom etadi", err)
                state = "Aloqa uzildi, davom ettirilmoqda: ${apk.length() * 100 / size}%"
                MainActivity.refresh()
                Thread.sleep(minOf(2000L * (idle + 1), 10_000L))
            }
        }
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
