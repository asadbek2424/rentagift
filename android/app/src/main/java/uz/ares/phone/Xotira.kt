package uz.ares.phone

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Debug
import android.os.Environment
import android.os.StatFs
import android.os.SystemClock
import android.provider.Settings
import android.provider.Telephony
import android.telecom.TelecomManager

/**
 * Tezkor xotira (RAM). Joy tugasa Android fondagi ilovalarni yopadi va ular qayta boshidan ochiladi.
 * ARES boshqa ilovani majburan ushlab tura olmaydi. Qila oladigani: o'zi kam joy olish va
 * anchadan beri ochilmagan ilovalarni yopib, hozirgilariga joy bo'shatish.
 */
object Xotira {
    class Ram(val free: Long, val total: Long, val low: Boolean) { val tight get() = low || free * 100 < total * 15 }

    private val used = LinkedHashMap<String, Long>()
    /** Hozir ekrandagi ilova */
    @Volatile var front = ""
        private set
    private var next = 0L
    @Volatile private var ime = ""

    fun ram(c: Context): Ram {
        val m = ActivityManager.MemoryInfo()
        c.getSystemService(ActivityManager::class.java).getMemoryInfo(m)
        return Ram(m.availMem, m.totalMem, m.lowMemory)
    }

    /** ARES'ning o'zi olgan joy, MB */
    fun own() = Debug.getPss() / 1024

    fun disk(): Pair<Long, Long> = StatFs(Environment.getDataDirectory().path).let { it.availableBytes to it.totalBytes }

    /** Dasturchi sozlamasi: yoqiq bo'lsa, har qanday ilova chiqilgan zahoti yopiladi */
    fun killsAll(c: Context) = Settings.Global.getInt(c.contentResolver, Settings.Global.ALWAYS_FINISH_ACTIVITIES, 0) == 1

    fun seen(c: Context, pkg: String) {
        if (pkg == front || pkg == "com.android.systemui" || pkg == c.packageName) return
        if (ime.isEmpty()) ime = Settings.Secure.getString(c.contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)?.substringBefore('/') ?: "-"
        if (pkg == ime) return
        front = pkg
        synchronized(used) { used.remove(pkg); used[pkg] = SystemClock.elapsedRealtime() }
    }

    private fun keep(c: Context, idle: Long): Set<String> {
        val pm = c.packageManager
        val now = SystemClock.elapsedRealtime()
        val s = HashSet<String>()
        synchronized(used) { val l = used.keys.toList(); s += l.takeLast(5); s += used.filter { now - it.value < idle }.keys }
        s += c.packageName
        s += ime
        pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0).forEach { s += it.activityInfo.packageName }
        try { c.getSystemService(TelecomManager::class.java).defaultDialerPackage?.let { s += it } } catch (_: Exception) {}
        try { Telephony.Sms.getDefaultSmsPackage(c)?.let { s += it } } catch (_: Exception) {}
        Device.controllers(c)?.forEach { s += it.packageName }
        return s
    }

    /** Uzoq vaqt ochilmagan ilovalarning fondagi qismini yopadi. Ochiq turgan, chalayotgan ilova va messenjerlarga tegmaydi. Bo'shagan joy, MB */
    @Synchronized
    fun clean(c: Context, idle: Long): Long {
        val before = ram(c).free
        val am = c.getSystemService(ActivityManager::class.java)
        val keep = keep(c, idle)
        for (a in c.packageManager.getInstalledApplications(0)) {
            if (a.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_STOPPED) != 0 || a.packageName in keep || Xat.isChat(a.packageName)) continue
            try { am.killBackgroundProcesses(a.packageName) } catch (_: Exception) {}
        }
        Thread.sleep(1500)
        return maxOf(0, (ram(c).free - before) / 1_048_576)
    }

    /** Har daqiqada: joy tugayotgan bo'lsa bo'shatadi */
    fun tidy(c: Context) {
        val now = SystemClock.elapsedRealtime()
        if (now < next) return
        next = now + 60_000
        val tight = ram(c).tight
        // ARES'ning o'zi yengil tursin: nutq modeli faqat kerak paytda ochiq (chaqirilganda, qo'ng'iroq va musiqada o'zi qayta ochiladi)
        val calm = Holat.now(c) == Buyruq.Ish.YOQ
        if (now > Hotword.freeUntil + (if (tight) 60_000 else 10 * 60_000) && (calm || tight) && !AresService.busy && !AresService.listening && now - Stt.at > 60_000) Stt.free()
        if (!tight) return
        if (!Prefs.tidy(c) || Calls.isActive(c) || Calls.isRinging()) return
        val mb = clean(c, 30 * 60_000L)
        Journal.add(c, "telefon xotirasi kam edi, $mb MB bo'shatildi")
        next = SystemClock.elapsedRealtime() + if (mb < 100) 60 * 60_000L else 10 * 60_000L
    }

    fun gb(b: Long) = "%.1f".format(java.util.Locale.US, b / 1_073_741_824.0).replace('.', ',')
}
