package uz.ares.phone

import android.app.SearchManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Musiqa va video qo'yish: qidiruv sahifasida qolib ketmaydi, topilgani darhol chalinadi. */
object Music {
    private class Video(val id: String, val title: String)

    /** Oxirgi qidiruv: «keyingi» ishlamasa, ro'yxatdagi navbatdagisi ochiladi */
    private var found: List<Video> = emptyList()
    private var at = 0
    private var foundAt = 0L

    private val APP = mapOf("ytmusic" to "com.google.android.apps.youtube.music", "spotify" to "com.spotify.music", "yandex" to "ru.yandex.music")
    /** Emulyator sinovida (faqat debug yig'ma) YouTube o'rnida kichik sinov ilovasi */
    private fun yt(c: Context) = if (c.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0 && has(c, "uz.sinov.tube")) "uz.sinov.tube" else "com.google.android.youtube"

    private fun has(c: Context, pkg: String) = try { c.packageManager.getPackageInfo(pkg, 0); true } catch (_: Exception) { false }

    fun play(c: Context, a: JSONObject): JSONObject {
        val q = a.optString("query").trim()
        if (q.isEmpty()) throw IllegalArgumentException("Nima qo'yilsin?")
        Sound.release(c) // musiqa ilovasi ovozni bemalol olsin
        val pkg = APP[a.optString("app")]
        if (pkg != null && has(c, pkg)) {
            launch(c, Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH).setPackage(pkg)
                .putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*").putExtra(SearchManager.QUERY, q))
            return result(c, pkg, q, null)
        }
        if (a.optString("video").matches(ID)) found = listOf(Video(a.getString("video"), a.optString("title", q)))
        else found = search(q).ifEmpty { throw IllegalStateException("YouTube'da «$q» topilmadi") }
        at = 0
        foundAt = SystemClock.elapsedRealtime()
        return open(c, found[0])
    }

    /** Chalinayotgan ilovaning o'zida qidirib qo'yish (ekran ochilmaydi). false — ilova buni bilmaydi */
    fun inPlace(c: Context, q: String, app: String): Boolean {
        val want = APP[app]
        val m = Device.controllers(c)?.firstOrNull { if (want != null) it.packageName == want else it.packageName in APP.values && (it.playbackState?.state == android.media.session.PlaybackState.STATE_PLAYING || it.packageName == Sound.held) } ?: return false
        if ((m.playbackState?.actions ?: 0) and android.media.session.PlaybackState.ACTION_PLAY_FROM_SEARCH == 0L) return false
        val was = m.metadata?.getString(android.media.MediaMetadata.METADATA_KEY_TITLE)
        Sound.release(c)
        m.transportControls.playFromSearch(q, null)
        val end = SystemClock.elapsedRealtime() + 6_000
        while (SystemClock.elapsedRealtime() < end) { SystemClock.sleep(250); Halt.check(); if (m.metadata?.getString(android.media.MediaMetadata.METADATA_KEY_TITLE) != was) return true }
        return false
    }

    /** Hozirgi qo'shiqqa o'xshashi: YouTube'ning o'xshashlar ro'yxatidan navbatdagisi */
    fun similar(c: Context, s: Pair<String, String?>) {
        val l = search("${s.first} ${s.second ?: ""}".trim())
        val base = l.firstOrNull() ?: throw IllegalStateException("O'xshashi topilmadi")
        Sound.release(c)
        found = l; at = 0; foundAt = SystemClock.elapsedRealtime()
        open(c, base)
        Device.media(c, "next")
    }

    /** «Keyingi» tugmasi ish bermasa (bitta video ochilgan): ro'yxatdagi navbatdagi video */
    fun step(c: Context, by: Int): JSONObject? {
        val n = at + by
        if (n !in found.indices || SystemClock.elapsedRealtime() - foundAt > 3 * 3600_000 || ListenActivity.locked(c)) return null
        at = n
        return open(c, found[n]).put("changed", true)
    }

    private fun open(c: Context, v: Video): JSONObject {
        // RD… — shu qo'shiqqa o'xshashlar ro'yxati: tugagach va «keyingi» deganda o'zi davom etadi
        val i = Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=${v.id}&list=RD${v.id}"))
        val yt = yt(c).takeIf { has(c, it) }
        if (yt != null) i.setPackage(yt)
        launch(c, i)
        return result(c, yt ?: "", v.title, v.id)
    }

    private fun launch(c: Context, i: Intent) {
        Halt.check()
        val acc = AresAccessibility.instance
        if (acc != null) acc.launch(i) else c.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** Haqiqatan chalinyaptimi — kutib tekshiramiz; pauzada turgan bo'lsa o'zimiz boshlaymiz */
    private fun result(c: Context, pkg: String, title: String, id: String?): JSONObject {
        val o = JSONObject().put("title", title)
        if (id != null) o.put("video", id)
        val t0 = SystemClock.elapsedRealtime()
        var pushed = false
        while (SystemClock.elapsedRealtime() - t0 < 9_000) {
            SystemClock.sleep(400)
            Halt.check()
            val s = Device.controllers(c) ?: break
            val m = s.firstOrNull { it.packageName == pkg } ?: s.firstOrNull { pkg.isEmpty() }
            val st = m?.playbackState?.state
            if (st == android.media.session.PlaybackState.STATE_PLAYING) return o.put("playing", true)
            if (m != null && st == android.media.session.PlaybackState.STATE_PAUSED && !pushed && SystemClock.elapsedRealtime() - t0 > 2_500) { pushed = true; m.transportControls.play() }
        }
        // ruxsat yo'q bo'lsa holatni bilmaymiz: ovoz chiqayotganiga qaraymiz
        return o.put("playing", c.getSystemService(android.media.AudioManager::class.java).isMusicActive)
    }

    private val ID = Regex("[\\w-]{11}")
    private val HIT = Regex("\"videoRenderer\":\\{\"videoId\":\"([\\w-]{11})\"")
    private val TITLE = Regex("\"title\":\\{\"runs\":\\[\\{\"text\":(\"(?:[^\"\\\\]|\\\\.)*\")")

    private fun search(q: String): List<Video> {
        val h = URL("$BASE/results?search_query=" + URLEncoder.encode(q, "UTF-8") + "&sp=EgIQAQ%253D%253D&hl=en").openConnection() as HttpURLConnection
        try {
            h.connectTimeout = 6000
            h.readTimeout = 9000
            h.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36")
            h.setRequestProperty("Cookie", "SOCS=CAI")
            h.setRequestProperty("Accept-Language", "en")
            val s = h.inputStream.bufferedReader().use { it.readText() }
            val hits = HIT.findAll(s).toList()
            return hits.take(12).mapIndexed { i, m ->
                val end = minOf(hits.getOrNull(i + 1)?.range?.first ?: s.length, m.range.last + 6000, s.length)
                Video(m.groupValues[1], TITLE.find(s.substring(m.range.first, end))?.let { org.json.JSONArray("[${it.groupValues[1]}]").getString(0) } ?: q)
            }.distinctBy { it.id }
        } catch (e: java.io.IOException) {
            Log.w(AresService.TAG, "youtube: ${e.message}")
            throw IllegalStateException("YouTube'da qidirib bo'lmadi")
        } finally {
            h.disconnect()
        }
    }

    private const val BASE = "https://www.youtube.com"
}
