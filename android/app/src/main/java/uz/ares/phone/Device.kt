package uz.ares.phone

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.SystemClock
import android.provider.AlarmClock
import android.provider.Settings
import android.view.KeyEvent
import org.json.JSONArray
import org.json.JSONObject

/** Telefonning o'zini boshqarish: musiqa, ovoz, budilnik, taymer, chiroq, yorqinlik, sozlamalar oynalari. */
object Device {
    // ------------------------------------------------------------ musiqa / media
    fun controllers(c: Context) = try {
        c.getSystemService(MediaSessionManager::class.java).getActiveSessions(ComponentName(c, AresNotificationListener::class.java))
    } catch (e: SecurityException) {
        null // «Bildirishnomalarga kirish» berilmagan — faol musiqa ilovasini bilib bo'lmaydi
    }

    private fun appName(c: Context, pkg: String) = try {
        c.packageManager.getApplicationLabel(c.packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (e: Exception) {
        pkg
    }

    fun nowPlaying(c: Context): JSONObject {
        val list = controllers(c) ?: return JSONObject().put("note", "Faol musiqa ilovasini bilish uchun «Bildirishnomalarga kirish» ruxsati kerak")
        val arr = JSONArray()
        for (s in list) {
            val st = s.playbackState?.state
            val md = s.metadata
            arr.put(
                JSONObject().put("app", appName(c, s.packageName)).put("pkg", s.packageName)
                    .put("playing", st == PlaybackState.STATE_PLAYING)
                    .put("held", s.packageName == Sound.held) // suhbat uchun jim turibdi, chalinayotgan edi
                    .put("title", md?.getString(android.media.MediaMetadata.METADATA_KEY_TITLE) ?: JSONObject.NULL)
                    .put("artist", md?.getString(android.media.MediaMetadata.METADATA_KEY_ARTIST) ?: JSONObject.NULL)
            )
        }
        val am = c.getSystemService(AudioManager::class.java)
        return JSONObject().put("sessions", arr).put("music_active", am.isMusicActive)
    }

    /** Buyruq aynan chalinayotgan (yoki suhbat uchun jim turgan) ilovaga boradi */
    private fun target(c: Context) = controllers(c)?.let { l -> l.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING } ?: l.firstOrNull { it.packageName == Sound.held } ?: l.firstOrNull { it.metadata != null } ?: l.firstOrNull() }

    private fun titleOf(m: android.media.session.MediaController?) = m?.metadata?.let { it.getString(android.media.MediaMetadata.METADATA_KEY_TITLE) + "|" + it.getString(android.media.MediaMetadata.METADATA_KEY_ARTIST) }

    fun playing(c: Context) = controllers(c)?.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }

    /** Hozirgi qo'shiq: nomi va ijrochisi */
    fun song(c: Context): Pair<String, String?>? = target(c)?.metadata?.let { m -> m.getString(android.media.MediaMetadata.METADATA_KEY_TITLE)?.let { it to m.getString(android.media.MediaMetadata.METADATA_KEY_ARTIST) } }

    @Volatile private var loopOn = false

    /** Boshidan, surish, yoqtirish, takrorlash: ekran yoqilmaydi */
    fun extra(c: Context, what: String, by: Int) {
        if (what == "unloop") { loopOn = false }
        val m = target(c) ?: if (what == "unloop") return else throw IllegalStateException("Hozir musiqa chalinmayapti")
        val t = m.transportControls
        val st = m.playbackState
        fun pos() = m.playbackState?.let { it.position + if (it.state == PlaybackState.STATE_PLAYING) ((SystemClock.elapsedRealtime() - it.lastPositionUpdateTime) * it.playbackSpeed).toLong() else 0L } ?: 0L
        fun custom(re: Regex) = st?.customActions?.firstOrNull { re.containsMatchIn("${it.action} ${it.name}") }
        val canSeek = (st?.actions ?: 0) and PlaybackState.ACTION_SEEK_TO != 0L
        when (what) {
            "restart" -> { if (canSeek) t.seekTo(0) else t.skipToPrevious(); if (m.packageName != Sound.held) t.play() }
            "seek" -> { if (!canSeek) throw IllegalStateException("Bu ilova surishga ruxsat bermaydi"); t.seekTo(maxOf(0, pos() + by * 1000L)) }
            "like" -> {
                val a = custom(Regex("(like|favo|heart|thumb.?up|нрав|yoqt)", RegexOption.IGNORE_CASE))?.takeIf { !Regex("dislike|unlike", RegexOption.IGNORE_CASE).containsMatchIn(it.action) }
                if (a != null) t.sendCustomAction(a, null)
                else if ((st?.actions ?: 0) and PlaybackState.ACTION_SET_RATING != 0L) t.setRating(if (m.ratingType == android.media.Rating.RATING_THUMB_UP_DOWN) android.media.Rating.newThumbRating(true) else android.media.Rating.newHeartRating(true))
                else throw IllegalStateException("${appName(c, m.packageName)} tashqaridan yoqtirishga ruxsat bermaydi")
            }
            "loop" -> {
                // ilovalarda umumiy «takrorlash» yo'q: qo'shiq oxirida boshiga qaytaramiz
                if (!canSeek) throw IllegalStateException("Bu ilova takrorlashga ruxsat bermaydi")
                loopOn = true
                val name = titleOf(m)
                kotlin.concurrent.thread(name = "ares-takror") {
                    var gone = 0
                    while (loopOn && gone < 240) {
                        SystemClock.sleep(500)
                        val x = controllers(c)?.firstOrNull { it.packageName == m.packageName }
                        val len = x?.metadata?.getLong(android.media.MediaMetadata.METADATA_KEY_DURATION) ?: 0
                        if (x == null || x.playbackState?.state != PlaybackState.STATE_PLAYING) { gone++; continue }
                        gone = 0
                        if (titleOf(x) != name) { if (SystemClock.elapsedRealtime() - stepAt < 8_000) break; x.transportControls.skipToPrevious(); SystemClock.sleep(1500); continue }
                        val p = x.playbackState!!.let { it.position + (SystemClock.elapsedRealtime() - it.lastPositionUpdateTime) }
                        if (len > 5_000 && p > len - 1_300) { x.transportControls.seekTo(0); SystemClock.sleep(1200) }
                    }
                    loopOn = false
                }
            }
        }
    }
    @Volatile private var stepAt = 0L

    fun brightNow(c: Context) = try { Settings.System.getInt(c.contentResolver, Settings.System.SCREEN_BRIGHTNESS) * 100 / 255 } catch (_: Exception) { 50 }

    fun media(c: Context, action: String): JSONObject {
        if (action == "next" || action == "prev") stepAt = SystemClock.elapsedRealtime()
        if (action != "status") Sound.mark()
        val m = if (action == "status") null else target(c)
        if (m != null) {
            val t = m.transportControls
            val before = titleOf(m)
            if (action != "pause" && action != "stop") Sound.release(c)
            when (action) {
                "play" -> t.play()
                "pause", "stop" -> { t.pause(); Sound.held = null }
                "toggle" -> if (m.playbackState?.state == PlaybackState.STATE_PLAYING) t.pause() else t.play()
                "next" -> t.skipToNext()
                "prev", "previous" -> t.skipToPrevious()
                else -> throw IllegalArgumentException("Noma'lum amal: $action")
            }
            if (action != "next" && action != "prev" && action != "previous") {
                SystemClock.sleep(350)
                return nowPlaying(c).put("done", action)
            }
            // qo'shiq haqiqatan almashganini kutamiz
            val end = SystemClock.elapsedRealtime() + 3_500
            while (SystemClock.elapsedRealtime() < end) {
                SystemClock.sleep(200)
                Halt.check()
                val now = titleOf(target(c))
                if (now != null && now != before) { t.play(); SystemClock.sleep(150); return nowPlaying(c).put("done", action).put("changed", true) }
            }
            if (action == "next" || before == null) Music.step(c, if (action == "next") 1 else -1)?.let { r -> return nowPlaying(c).put("done", action).put("changed", true).put("title", r.optString("title")) }
            t.play()
            return nowPlaying(c).put("done", action).put("changed", false)
        }
        val key = when (action) {
            "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
            "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
            "toggle" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
            "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
            "prev", "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
            "stop" -> KeyEvent.KEYCODE_MEDIA_STOP
            "status" -> return nowPlaying(c)
            else -> throw IllegalArgumentException("Noma'lum amal: $action")
        }
        val am = c.getSystemService(AudioManager::class.java)
        am.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, key))
        am.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, key))
        SystemClock.sleep(900)
        return nowPlaying(c).put("done", action)
    }

    // ------------------------------------------------------------ ovoz balandligi
    private fun stream(name: String) = when (name) {
        "ring", "qo'ng'iroq" -> AudioManager.STREAM_RING
        "alarm", "budilnik" -> AudioManager.STREAM_ALARM
        "notification", "bildirishnoma" -> AudioManager.STREAM_NOTIFICATION
        "call", "voice" -> AudioManager.STREAM_VOICE_CALL
        else -> AudioManager.STREAM_MUSIC
    }

    fun volume(c: Context, a: JSONObject): JSONObject {
        val am = c.getSystemService(AudioManager::class.java)
        val s = stream(a.optString("stream", "music"))
        val max = am.getStreamMaxVolume(s)
        try {
            when {
                a.has("level") -> am.setStreamVolume(s, (a.getInt("level").coerceIn(0, 100) * max + 50) / 100, AudioManager.FLAG_SHOW_UI)
                a.optString("change") == "up" -> repeat(a.optInt("by", 1).coerceIn(1, 6)) { am.adjustStreamVolume(s, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI) }
                a.optString("change") == "down" -> repeat(a.optInt("by", 1).coerceIn(1, 6)) { am.adjustStreamVolume(s, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI) }
                a.optString("change") == "mute" -> am.adjustStreamVolume(s, AudioManager.ADJUST_MUTE, AudioManager.FLAG_SHOW_UI)
                a.optString("change") == "unmute" -> am.adjustStreamVolume(s, AudioManager.ADJUST_UNMUTE, AudioManager.FLAG_SHOW_UI)
            }
        } catch (e: SecurityException) {
            throw SecurityException("«Bezovta qilmang» rejimi tufayli bu ovozni o'zgartirib bo'lmadi")
        }
        val cur = am.getStreamVolume(s)
        return JSONObject().put("level", if (max > 0) cur * 100 / max else 0).put("steps", "$cur/$max")
    }

    // ------------------------------------------------------------ budilnik / taymer (soat ilovasi orqali)
    private fun start(c: Context, i: Intent) {
        val acc = AresAccessibility.instance
        if (acc != null) acc.launch(i) else c.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    fun alarm(c: Context, a: JSONObject): JSONObject {
        val i = Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, a.getInt("hour").coerceIn(0, 23))
            .putExtra(AlarmClock.EXTRA_MINUTES, a.optInt("minute", 0).coerceIn(0, 59))
            .putExtra(AlarmClock.EXTRA_MESSAGE, a.optString("label", "ARES").take(60))
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        val days = a.optJSONArray("days")
        if (days != null && days.length() > 0) {
            // 1 = yakshanba … 7 = shanba (Android Calendar)
            val list = ArrayList<Int>()
            for (k in 0 until days.length()) list.add(days.getInt(k).coerceIn(1, 7))
            i.putExtra(AlarmClock.EXTRA_DAYS, list)
        }
        if (i.resolveActivity(c.packageManager) == null) throw IllegalStateException("Telefonda soat (budilnik) ilovasi topilmadi")
        start(c, i)
        return JSONObject().put("ok", true).put("alarm", "%02d:%02d".format(a.getInt("hour"), a.optInt("minute", 0)))
    }

    fun timer(c: Context, a: JSONObject): JSONObject {
        val sec = a.getInt("seconds").coerceIn(1, 24 * 3600)
        val i = Intent(AlarmClock.ACTION_SET_TIMER)
            .putExtra(AlarmClock.EXTRA_LENGTH, sec)
            .putExtra(AlarmClock.EXTRA_MESSAGE, a.optString("label", "ARES").take(60))
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        if (i.resolveActivity(c.packageManager) == null) throw IllegalStateException("Telefonda taymer ilovasi topilmadi")
        start(c, i)
        return JSONObject().put("ok", true).put("seconds", sec)
    }

    // ------------------------------------------------------------ chiroq, yorqinlik
    fun flashlight(c: Context, on: Boolean): JSONObject {
        val cm = c.getSystemService(CameraManager::class.java)
        val id = cm.cameraIdList.firstOrNull { cm.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true }
            ?: throw IllegalStateException("Telefonda chiroq (flesh) yo'q")
        cm.setTorchMode(id, on)
        return JSONObject().put("flashlight", on)
    }

    fun brightness(c: Context, a: JSONObject): JSONObject {
        if (!Settings.System.canWrite(c)) throw SecurityException("Yorqinlikni o'zgartirish uchun ARES ilovasida «Tizim sozlamalari» ruxsatini bering")
        val cr = c.contentResolver
        if (a.optBoolean("auto")) {
            Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_AUTOMATIC)
            return JSONObject().put("auto", true)
        }
        val level = a.getInt("level").coerceIn(1, 100)
        Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
        Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS, level * 255 / 100)
        return JSONObject().put("level", level)
    }

    /** Oynasiz o'zgaradigan sozlamalar */
    fun tune(c: Context, a: JSONObject): JSONObject {
        if (!Settings.System.canWrite(c)) throw SecurityException("ARES ilovasi, Ruxsatlar bo'limida «Tizim sozlamalari»ni yoqing")
        val cr = c.contentResolver
        val o = JSONObject()
        if (a.has("rotate")) { Settings.System.putInt(cr, Settings.System.ACCELEROMETER_ROTATION, if (a.getBoolean("rotate")) 1 else 0); o.put("rotate", a.getBoolean("rotate")) }
        if (a.has("timeout")) { val s = a.getInt("timeout").coerceIn(15, 1800); Settings.System.putInt(cr, Settings.System.SCREEN_OFF_TIMEOUT, s * 1000); o.put("timeout", s) }
        if (a.has("font")) { val f = a.getDouble("font").coerceIn(0.85, 1.6).toFloat(); Settings.System.putFloat(cr, Settings.System.FONT_SCALE, f); o.put("font", f.toDouble()) }
        if (o.length() == 0) throw IllegalArgumentException("Nimani o'zgartirish aytilmadi")
        return o
    }

    // ------------------------------------------------------------ sozlamalar oynalari (yoqish/o'chirishni egasi o'zi bosadi)
    fun settings(c: Context, panel: String): JSONObject {
        val action = when (panel) {
            "wifi" -> if (android.os.Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_WIFI else Settings.ACTION_WIFI_SETTINGS
            "internet", "mobile_data" -> if (android.os.Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_INTERNET_CONNECTIVITY else Settings.ACTION_WIRELESS_SETTINGS
            "volume" -> if (android.os.Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_VOLUME else Settings.ACTION_SOUND_SETTINGS
            "nfc" -> if (android.os.Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_NFC else Settings.ACTION_NFC_SETTINGS
            "bluetooth" -> Settings.ACTION_BLUETOOTH_SETTINGS
            "location" -> Settings.ACTION_LOCATION_SOURCE_SETTINGS
            "display", "brightness" -> Settings.ACTION_DISPLAY_SETTINGS
            "sound" -> Settings.ACTION_SOUND_SETTINGS
            "battery" -> Intent.ACTION_POWER_USAGE_SUMMARY
            "airplane" -> Settings.ACTION_AIRPLANE_MODE_SETTINGS
            "dnd" -> Settings.ACTION_ZEN_MODE_PRIORITY_SETTINGS
            "hotspot" -> Settings.ACTION_WIRELESS_SETTINGS
            "apps" -> Settings.ACTION_APPLICATION_SETTINGS
            else -> Settings.ACTION_SETTINGS
        }
        start(c, Intent(action))
        return JSONObject().put("opened", panel).put("note", "Sozlama oynasi ochildi")
    }
}
