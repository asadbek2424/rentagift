package uz.ares.phone

import android.annotation.SuppressLint
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Base64
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Server (ARES) buyruqlari. Har biri JSON qaytaradi yoki tushunarli xato tashlaydi. */
object Commands {
    private val HANDS = setOf("tap", "type", "scroll", "nav", "open_app", "open_url", "settings", "toggle")

    fun run(c: Context, action: String, a: JSONObject): Any = (if (action in HANDS && Calls.blocks()) throw IllegalStateException("Qo'ng'iroq ketyapti, ekranga tegmadim") else Unit).let { UnlockActivity.need(c, action) }.let { Halt.check(); when (action) {
        "info" -> info(c)
        "unlock" -> JSONObject().put("open", true) // qulf ochiqligi yuqorida tekshirildi
        "apps" -> apps(c, a.optString("query"))
        "open_app" -> openApp(c, a.getString("query"), a.optBoolean("fast"))
        "open_url" -> openUrl(c, a.getString("url"))
        "screen" -> AresAccessibility.need().dump()
        "tap" -> AresAccessibility.need().tap(if (a.has("ref")) a.getInt("ref") else null, a.optString("text").ifBlank { null }, a.optBoolean("long"), kinds(a), a.optString("to"))
        "type" -> AresAccessibility.need().type(if (a.has("ref")) a.getInt("ref") else null, a.getString("text"))
        "scroll" -> AresAccessibility.need().scroll(a.optString("dir", "down"))
        "nav" -> AresAccessibility.need().nav(a.getString("key"))
        "screenshot" -> AresAccessibility.need().screenshot()
        "files" -> if (a.optString("query").isNotBlank()) search(c, a.getString("query")) else files(c, a.optString("dir", "downloads"), a.optBoolean("recent"))
        "file_get" -> fileGet(c, a.getString("path"))
        "location" -> location(c)
        "contacts" -> Messaging.contactsJson(Messaging.find(c, a.getString("query")))
        "message" -> Messaging.send(c, a)
        "dial" -> Messaging.dial(c, a)
        "play" -> Music.play(c, a)
        "media" -> Device.media(c, a.optString("action", "status"))
        "volume" -> Device.volume(c, a)
        "alarm" -> Device.alarm(c, a)
        "timer" -> Device.timer(c, a)
        "flashlight" -> Device.flashlight(c, a.optBoolean("on", true))
        "brightness" -> { tune(c); Device.brightness(c, a) }
        "settings" -> Device.settings(c, a.optString("panel", "main"))
        "toggle" -> { tune(c); AresAccessibility.need().toggle(a.getString("what"), a.getBoolean("on")) }
        "tune" -> { tune(c); Device.tune(c, a) }
        "lock" -> AresAccessibility.need().lockNow()
        // gapning o'zi (botda yozilgan yoki aytilgan): telefon tushunsa, o'zi bajaradi
        "aytdi" -> {
            val t = a.getString("text")
            val r = Ijro.answerPending(c, t)
            val x = if (r == null) Buyruq.parse(t, Holat.now(c)) else null
            val z = r ?: x?.takeIf { it.act != "unlock" }?.let { Ijro.run(c, it) }
            JSONObject().put("took", z != null).put("act", x?.act ?: "").put("text", z?.text ?: "").put("done", z?.ok ?: false).put("ask", Ijro.waiting())
        }
        "power" -> { if (!Prefs.power(c)) throw SecurityException("Telefonni o'chirish buyrug'i ilova sozlamasida o'chiq"); AresAccessibility.need().power(a.optString("action", "off")) }
        else -> throw IllegalArgumentException("Noma'lum buyruq: $action")
    } }

    private fun info(c: Context): JSONObject {
        val bm = c.getSystemService(android.os.BatteryManager::class.java)
        return JSONObject()
            .put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
            .put("android", Build.VERSION.RELEASE)
            .put("app", BuildConfigInfo.versionName(c))
            .put("battery", bm.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY))
            .put("charging", bm.isCharging)
            .put("accessibility", AresAccessibility.instance != null)
            .put("notifications", AresNotificationListener.enabled(c))
            .put("files", Prefs.files(c) && (Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager()))
            .put("tune", Prefs.tune(c))
            .put("contacts", has(c, android.Manifest.permission.READ_CONTACTS))
            .put("location", has(c, android.Manifest.permission.ACCESS_FINE_LOCATION) || has(c, android.Manifest.permission.ACCESS_COARSE_LOCATION))
            .put("wake_sensitivity", Prefs.sens(c))
            .put("wake_stats", AresService.wakeStats(c))
    }

    private fun tune(c: Context) { if (!Prefs.tune(c)) throw SecurityException("Sozlamalarni o'zgartirish yoqilmagan. ARES ilovasi, Sozlamalar bo'limida «Telefon sozlamalarini o'zgartirish»ni yoqing") }

    private fun has(c: Context, p: String) = c.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    // ------------------------------------------------------------ ilovalar
    private data class App(val label: String, val pkg: String)

    private fun launchable(c: Context): List<App> {
        val pm = c.packageManager
        val i = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        return pm.queryIntentActivities(i, 0).map { App(it.loadLabel(pm).toString(), it.activityInfo.packageName) }.distinctBy { it.pkg }.sortedBy { it.label.lowercase() }
    }

    /** Ochiladigan ilovalar: nomi va paketi */
    fun menu(c: Context): List<Pair<String, String>> = launchable(c).map { it.label to it.pkg }

    private fun apps(c: Context, q: String): JSONArray {
        val all = launchable(c)
        val ql = q.trim().lowercase()
        val list = if (ql.isEmpty()) all else all.filter { it.label.lowercase().contains(ql) || it.pkg.lowercase().contains(ql) }
        return JSONArray().apply { list.take(300).forEach { put(JSONObject().put("name", it.label).put("pkg", it.pkg)) } }
    }

    /** Egasi shu ishda buyurgan amallar: qayta so'ralmaydi (server: life/consent.ts) */
    fun kinds(a: JSONObject): Set<String> = a.optJSONArray("free")?.let { l -> (0 until l.length()).map { l.optString(it) }.toSet() } ?: emptySet()

    private fun openApp(c: Context, q: String, fast: Boolean = false): JSONObject {
        val ql = q.trim().lowercase()
        val all = launchable(c)
        val app = all.firstOrNull { it.pkg.lowercase() == ql } ?: all.firstOrNull { it.label.lowercase() == ql }
            ?: all.firstOrNull { it.label.lowercase().startsWith(ql) } ?: all.takeIf { !fast }?.firstOrNull { it.label.lowercase().contains(ql) || it.pkg.lowercase().contains(ql) }
            ?: throw IllegalArgumentException("«$q» ilovasi topilmadi")
        val full = try {
            c.packageManager.getApplicationLabel(c.packageManager.getApplicationInfo(app.pkg, 0)).toString()
        } catch (_: Exception) {
            ""
        }
        if (Maxfiy.app(app.pkg, "${app.label} $full")) throw SecurityException("«${app.label}» bank yoki parol ilovasi. Uni o'zingiz oching")
        val i = c.packageManager.getLaunchIntentForPackage(app.pkg) ?: throw IllegalStateException("${app.label} ochilmaydi")
        start(c, i)
        if (fast) return JSONObject().put("opened", app.label).put("pkg", app.pkg)
        return afterOpen(JSONObject().put("opened", app.label).put("pkg", app.pkg))
    }

    private val SCHEMES = setOf("http", "https", "tel", "geo", "mailto", "market", "tg", "whatsapp", "intent")

    private fun openUrl(c: Context, url: String): JSONObject {
        val u = Uri.parse(url)
        val s = u.scheme?.lowercase() ?: throw IllegalArgumentException("Havola noto'g'ri")
        if (s !in SCHEMES || s == "intent") throw IllegalArgumentException("Bu turdagi havola ochilmaydi: $s")
        // tel: — faqat raqam terish oynasi ochiladi, qo'ng'iroqni egasining o'zi bosadi
        val i = if (s == "tel") Intent(Intent.ACTION_DIAL, u) else Intent(Intent.ACTION_VIEW, u)
        start(c, i)
        return afterOpen(JSONObject().put("opened", url))
    }

    private fun start(c: Context, i: Intent) {
        val a = AresAccessibility.instance
        if (a != null) a.launch(i) else {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            c.startActivity(i) // fondan ochish cheklangan bo'lishi mumkin — shuning uchun Maxsus imkoniyatlar tavsiya etiladi
        }
    }

    private fun afterOpen(o: JSONObject): JSONObject {
        val a = AresAccessibility.instance ?: return o.put("note", "Ekranni o'qish uchun Maxsus imkoniyatlarda ARES'ni yoqing")
        SystemClock.sleep(1800)
        Halt.check()
        return try {
            o.put("screen", a.dump())
        } catch (e: Exception) {
            o
        }
    }

    // ------------------------------------------------------------ fayllar
    private val ROOT get() = Environment.getExternalStorageDirectory()

    private fun dirOf(name: String): File = when (name.lowercase().trim()) {
        "", "downloads", "download", "yuklanmalar" -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        "dcim", "camera", "kamera" -> File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM), "Camera").takeIf { it.exists() } ?: Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM)
        "pictures", "rasmlar" -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
        "documents", "hujjatlar" -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS)
        "music", "musiqa" -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC)
        "movies", "video" -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
        "telegram" -> listOf(File(ROOT, "Download/Telegram"), File(ROOT, "Telegram"), File(ROOT, "Android/media/org.telegram.messenger/Telegram")).firstOrNull { it.exists() } ?: File(ROOT, "Telegram")
        else -> File(name)
    }

    private fun safe(f: File): File {
        val canon = f.canonicalFile
        val root = ROOT.canonicalFile
        if (!canon.path.startsWith(root.path)) throw SecurityException("Faqat ichki xotira ($root) ichidagi fayllar")
        if (canon.path.startsWith(File(root, "Android/data").path) || canon.path.startsWith(File(root, "Android/obb").path)) throw SecurityException("Ilovalarning yopiq papkasi")
        return canon
    }

    private fun needFiles(c: Context) {
        if (!Prefs.files(c)) throw SecurityException("Fayllarni ko'rish o'chirilgan. ARES ilovasi, Sozlamalar bo'limida «Fayllarni o'qish»ni yoqing")
        if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) throw SecurityException("«Barcha fayllarga ruxsat» berilmagan — ARES ilovasida yoqing")
    }

    private fun files(c: Context, dir: String, recent: Boolean): JSONObject {
        if (recent) return recentMedia(c)
        needFiles(c)
        val d = safe(dirOf(dir))
        if (!d.isDirectory) throw IllegalArgumentException("Papka topilmadi: $d")
        val list = (d.listFiles() ?: emptyArray()).filter { !it.name.startsWith(".") }.sortedByDescending { it.lastModified() }
        val arr = JSONArray()
        list.take(200).forEach { f ->
            arr.put(JSONObject().put("name", f.name).put("path", f.path).put("dir", f.isDirectory).put("size", if (f.isFile) f.length() else JSONObject.NULL).put("modified", f.lastModified()))
        }
        return JSONObject().put("dir", d.path).put("count", list.size).put("items", arr)
    }

    /** Butun ichki xotiradan nomi bo'yicha (yopiq va tizim papkalarisiz), ko'pi bilan 8 soniya */
    private fun search(c: Context, q: String): JSONObject {
        needFiles(c)
        val w = q.lowercase().split(Regex("\\s+")).filter { it.isNotBlank() }
        val end = SystemClock.elapsedRealtime() + 8_000
        val got = ArrayList<File>()
        val todo = ArrayDeque<File>().apply { add(ROOT) }
        while (todo.isNotEmpty() && SystemClock.elapsedRealtime() < end) {
            Halt.check()
            for (f in todo.removeFirst().listFiles() ?: continue) {
                if (f.name.startsWith(".") || f.path.startsWith(File(ROOT, "Android/data").path) || f.path.startsWith(File(ROOT, "Android/obb").path)) continue
                val n = f.name.lowercase()
                if (w.all { it in n }) got += f
                if (f.isDirectory) todo.addLast(f)
            }
        }
        val arr = JSONArray()
        got.sortedByDescending { it.lastModified() }.take(60).forEach { f -> arr.put(JSONObject().put("name", f.name).put("path", f.path).put("dir", f.isDirectory).put("size", if (f.isFile) f.length() else JSONObject.NULL).put("modified", f.lastModified())) }
        return JSONObject().put("query", q).put("count", got.size).put("full", todo.isEmpty()).put("items", arr)
    }

    private fun recentMedia(c: Context): JSONObject {
        if (!Prefs.files(c)) throw SecurityException("Fayllarni ko'rish ilova sozlamasida o'chirilgan")
        val arr = JSONArray()
        val cols = arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.DATE_ADDED, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATA, MediaStore.MediaColumns.MIME_TYPE)
        val all = ArrayList<JSONObject>()
        for (uri in listOf(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)) {
            try {
                c.contentResolver.query(uri, cols, null, null, "${MediaStore.MediaColumns.DATE_ADDED} DESC")?.use { cur ->
                    var n = 0
                    while (cur.moveToNext() && n < 40) {
                        n++
                        all.add(
                            JSONObject().put("name", cur.getString(1)).put("added", cur.getLong(2) * 1000).put("size", cur.getLong(3))
                                .put("path", cur.getString(4) ?: ContentUris.withAppendedId(uri, cur.getLong(0)).toString()).put("mime", cur.getString(5))
                        )
                    }
                }
            } catch (_: SecurityException) {
                throw SecurityException("Rasm/videolarga ruxsat berilmagan — ARES ilovasida yoqing")
            }
        }
        all.sortedByDescending { it.optLong("added") }.take(40).forEach { arr.put(it) }
        return JSONObject().put("recent", arr)
    }

    private const val MAX = 25L * 1024 * 1024

    private fun fileGet(c: Context, path: String): JSONObject {
        val bytes: ByteArray
        val name: String
        if (path.startsWith("content://")) {
            val u = Uri.parse(path)
            if (u.authority != MediaStore.AUTHORITY) throw SecurityException("Faqat media fayllar")
            bytes = c.contentResolver.openInputStream(u)?.use { it.readBytes() } ?: throw IllegalStateException("O'qib bo'lmadi")
            name = u.lastPathSegment ?: "fayl"
        } else {
            needFiles(c)
            val f = safe(File(path))
            if (!f.isFile) throw IllegalArgumentException("Fayl topilmadi: $path")
            if (f.length() > MAX) throw IllegalArgumentException("Fayl 25 MB dan katta (${f.length() / 1048576} MB)")
            bytes = f.readBytes()
            name = f.name
        }
        if (bytes.size > MAX) throw IllegalArgumentException("Fayl 25 MB dan katta")
        val ext = name.substringAfterLast('.', "").lowercase()
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
        return JSONObject().put("name", name).put("mime", mime).put("size", bytes.size).put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
    }

    // ------------------------------------------------------------ joylashuv
    @SuppressLint("MissingPermission")
    private fun location(c: Context): JSONObject {
        val fine = has(c, android.Manifest.permission.ACCESS_FINE_LOCATION)
        if (!fine && !has(c, android.Manifest.permission.ACCESS_COARSE_LOCATION)) throw SecurityException("Joylashuv ruxsati berilmagan — ARES ilovasida yoqing")
        val lm = c.getSystemService(LocationManager::class.java)
        if (Build.VERSION.SDK_INT >= 28 && !lm.isLocationEnabled) throw IllegalStateException("Telefonda joylashuv (GPS) o'chirilgan")
        val providers = lm.getProviders(true).filter { it != LocationManager.PASSIVE_PROVIDER }
        var best: Location? = null
        if (Build.VERSION.SDK_INT >= 30) {
            for (p in providers.sortedBy { if (it == LocationManager.GPS_PROVIDER) 1 else 0 }) {
                val latch = CountDownLatch(1)
                var got: Location? = null
                lm.getCurrentLocation(p, null, c.mainExecutor) { l -> got = l; latch.countDown() }
                latch.await(if (p == LocationManager.GPS_PROVIDER) 25 else 12, TimeUnit.SECONDS)
                got?.let { if (best == null || it.accuracy < best!!.accuracy) best = it }
                if ((best?.accuracy ?: 9999f) < 50f) break
            }
        }
        if (best == null) {
            best = providers.mapNotNull { lm.getLastKnownLocation(it) }.maxByOrNull { it.time }
        }
        val l = best ?: throw IllegalStateException("Joylashuv aniqlanmadi — ochiq joyda qayta urinib ko'ring")
        return JSONObject().put("lat", l.latitude).put("lon", l.longitude).put("accuracy", l.accuracy.toDouble()).put("at", l.time)
    }
}
