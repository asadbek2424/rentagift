package uz.ares.phone

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.service.notification.StatusBarNotification
import android.telecom.TelecomManager
import android.telephony.SmsManager
import android.telephony.TelephonyManager

/** Qo'ng'iroqlar: kim qilyapti, ko'tarish, tugatish, karnay */
object Calls {
    @Volatile var ringing = false
        private set
    @Volatile var active = false
        private set
    /** Qo'ng'iroq boshlangan payt */
    @Volatile var since = 0L
        private set
    /** Qo'ng'iroqdan oldin boshlangan ish ekranni bosib yubormasin */
    fun blocks() = (ringing || active) && AresService.askAt < since
    @Volatile private var number = ""
    @Volatile private var songPkg: String? = null
    private fun ok(c: Context, p: String) = c.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    private val rx = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            @Suppress("DEPRECATION") i.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)?.let { number = it }
            val was = ringing to active
            when (i.getStringExtra(TelephonyManager.EXTRA_STATE)) {
                TelephonyManager.EXTRA_STATE_RINGING -> { ringing = true; if (!was.first) songPkg = Device.playing(c)?.packageName }
                TelephonyManager.EXTRA_STATE_OFFHOOK -> { ringing = false; active = true; if (!was.first && !was.second) songPkg = Device.playing(c)?.packageName ?: songPkg }
                TelephonyManager.EXTRA_STATE_IDLE -> { ringing = false; active = false }
            }
            if (!was.first && !was.second) since = android.os.SystemClock.elapsedRealtime()
            if (was != (ringing to active)) AresService.instance?.callChanged(was.first, was.second)
        }
    }

    fun watch(c: Context) { if (Build.VERSION.SDK_INT >= 33) c.registerReceiver(rx, IntentFilter(TelephonyManager.ACTION_PHONE_STATE_CHANGED), Context.RECEIVER_EXPORTED) else c.registerReceiver(rx, IntentFilter(TelephonyManager.ACTION_PHONE_STATE_CHANGED)) }
    fun unwatch(c: Context) = try { c.unregisterReceiver(rx) } catch (_: Exception) {}

    /** Ilova orqali qo'ng'iroq (Telegram, WhatsApp) bildirishnomasi */
    private fun appCall(): StatusBarNotification? = AresNotificationListener.active().firstOrNull { it.notification.category == Notification.CATEGORY_CALL && (it.notification.actions?.size ?: 0) > 0 }
    fun isRinging() = ringing || appCall()?.let { action(it, UP) != null } == true
    /** Tizimning o'zidan: xabar (broadcast) kechiksa ham to'g'ri */
    @SuppressLint("MissingPermission")
    private fun line(c: Context) = try { ok(c, Manifest.permission.READ_PHONE_STATE) && c.getSystemService(TelecomManager::class.java).isInCall } catch (_: Exception) { false }
    fun isActive(c: Context) = active || !ringing && line(c) || c.getSystemService(AudioManager::class.java).mode.let { it == AudioManager.MODE_IN_CALL || it == AudioManager.MODE_IN_COMMUNICATION && !Sound.ownRoute }

    fun who(c: Context): String = if (number.isNotEmpty()) Odam.byPhone(c, number) ?: "Noma'lum raqam" else appCall()?.notification?.extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: "Kimdir"

    private val UP = Regex("(answer|accept|javob|ko.tar|qabul|ответ|принять)", RegexOption.IGNORE_CASE)
    private val DOWN = Regex("(decline|reject|hang ?up|end|dismiss|rad|tugat|отклон|сброс|заверш|положить)", RegexOption.IGNORE_CASE)
    private fun action(s: StatusBarNotification, re: Regex) = s.notification.actions?.firstOrNull { re.containsMatchIn(it.title ?: "") }

    @SuppressLint("MissingPermission")
    fun answer(c: Context) {
        if (!isRinging()) throw IllegalStateException("Hozir hech kim qo'ng'iroq qilmayapti")
        if (ringing) {
            if (!ok(c, Manifest.permission.ANSWER_PHONE_CALLS)) throw SecurityException("«Telefon» ruxsati yo'q. Ruxsatlar bo'limida yoqing")
            @Suppress("DEPRECATION") c.getSystemService(TelecomManager::class.java).acceptRingingCall()
        } else appCall()?.let { action(it, UP)?.actionIntent?.send() } ?: throw IllegalStateException("Ko'tarib bo'lmadi")
    }

    @SuppressLint("MissingPermission")
    fun end(c: Context) {
        if (ringing || active || line(c)) {
            if (!ok(c, Manifest.permission.ANSWER_PHONE_CALLS)) throw SecurityException("«Telefon» ruxsati yo'q. Ruxsatlar bo'limida yoqing")
            if (Build.VERSION.SDK_INT >= 28 && @Suppress("DEPRECATION") c.getSystemService(TelecomManager::class.java).endCall()) return
            for (i in 0 until 12) { Thread.sleep(200); if (!ringing && !active && !line(c)) return } // suhbatdosh o'zi qo'yib bo'lgan yoki endi tugadi
        }
        val n = appCall()
        if (n != null) { action(n, DOWN)?.actionIntent?.send() ?: throw IllegalStateException("Qo'ng'iroqni tugatib bo'lmadi"); return }
        if (!ringing && !isActive(c)) throw IllegalStateException("Hozir qo'ng'iroq yo'q")
        throw IllegalStateException("Qo'ng'iroqni tugatib bo'lmadi")
    }

    fun number() = number

    @SuppressLint("MissingPermission")
    fun dial(c: Context, phone: String) {
        if (!ok(c, Manifest.permission.CALL_PHONE)) throw SecurityException("«Telefon» ruxsati yo'q. Ruxsatlar bo'limida yoqing")
        number = phone
        c.getSystemService(TelecomManager::class.java).placeCall(Uri.fromParts("tel", if (phone.length >= 11) "+$phone" else phone, null), Bundle())
    }

    /** WhatsApp yoki Telegram orqali ovozli qo'ng'iroq: ilova kontaktga qo'shib qo'ygan yozuv orqali, ekranda qidirmasdan */
    fun via(c: Context, name: String, app: String) {
        val D = android.provider.ContactsContract.Data.CONTENT_URI
        val types = if (app == "telegram") listOf("vnd.android.cursor.item/vnd.org.telegram.messenger.android.call") else listOf("vnd.android.cursor.item/vnd.com.whatsapp.voip.call", "vnd.android.cursor.item/vnd.com.whatsapp.w4b.voip.call")
        for (t in types) c.contentResolver.query(D, arrayOf("_id"), "mimetype=? AND display_name=?", arrayOf(t, name), null)?.use {
            if (it.moveToFirst()) {
                AresAccessibility.need().launch(Intent(Intent.ACTION_VIEW).setDataAndType(android.content.ContentUris.withAppendedId(D, it.getLong(0)), t))
                return
            }
        }
        throw IllegalStateException("$name ${if (app == "telegram") "Telegram" else "WhatsApp"}'da qo'ng'iroq uchun topilmadi")
    }

    @SuppressLint("MissingPermission")
    fun speaker(c: Context, on: Boolean) {
        if (!isActive(c)) throw IllegalStateException("Hozir qo'ng'iroq yo'q")
        val am = c.getSystemService(AudioManager::class.java)
        val a = AresAccessibility.instance
        @Suppress("DEPRECATION") fun now() = am.isSpeakerphoneOn
        if (now() == on) return
        try { if (ok(c, Manifest.permission.READ_PHONE_STATE)) c.getSystemService(TelecomManager::class.java).showInCallScreen(false) } catch (_: Exception) {}
        val end = android.os.SystemClock.elapsedRealtime() + 2_500
        while (a != null && android.os.SystemClock.elapsedRealtime() < end) { if (a.press(Regex("^(speaker|speakerphone|karnay|dinamik|динамик|громкая связь|громк).*", RegexOption.IGNORE_CASE))) break; Thread.sleep(200) }
        Thread.sleep(300)
        if (now() != on) @Suppress("DEPRECATION") am.isSpeakerphoneOn = on
        Thread.sleep(300)
        if (now() != on) throw IllegalStateException("Karnay tugmasi bosilmadi")
    }

    /** Qo'ng'iroq tugadi: oldin chalinayotgan musiqa o'zi davom etmasa, davom ettiramiz */
    fun resumeSong(c: Context) { val p = songPkg ?: return; songPkg = null; Device.controllers(c)?.firstOrNull { it.packageName == p }?.takeIf { it.playbackState?.state != android.media.session.PlaybackState.STATE_PLAYING }?.transportControls?.play() }
}

/** SMS va bildirishnoma orqali yozish: ekran ochilmaydi, qulfda ham ishlaydi */
object Xat {
    class Msg(val sbn: StatusBarNotification, val app: String, val from: String, val text: String, val at: Long, val group: Boolean)
    /** Oxirgi o'qilgan yoki kelgan xabar: «javob yoz» shunga ketadi */
    @Volatile var last: String? = null

    private val CHAT = Regex("(telegram|whatsapp|messaging|\\.mms|viber|instagram|facebook\\.orca|imo|messenger|nekogram|plus|challegram|sinov\\.xabar)", RegexOption.IGNORE_CASE)
    fun isChat(pkg: String) = CHAT.containsMatchIn(pkg)

    fun parse(c: Context, s: StatusBarNotification): Msg? {
        val n = s.notification
        if (s.packageName == c.packageName || n.flags and Notification.FLAG_GROUP_SUMMARY != 0 || n.flags and Notification.FLAG_ONGOING_EVENT != 0) return null
        if (!isChat(s.packageName) && n.category != Notification.CATEGORY_MESSAGE) return null
        val ex = n.extras
        val title = ex.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString() ?: ex.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: return null
        val lines = if (Build.VERSION.SDK_INT >= 28) ex.getParcelableArray(Notification.EXTRA_MESSAGES)?.mapNotNull { (it as? Bundle)?.getCharSequence("text")?.toString() }?.takeLast(5) else null
        val text = lines?.joinToString(". ")?.ifBlank { null } ?: (ex.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: ex.getCharSequence(Notification.EXTRA_TEXT))?.toString() ?: ""
        val label = try { c.packageManager.getApplicationLabel(c.packageManager.getApplicationInfo(s.packageName, 0)).toString() } catch (_: Exception) { s.packageName }
        // bank xabari va kodlar ovozda ham o'qilmaydi
        val (t, x) = Maxfiy.notif(s.packageName, label, title, text) ?: return null
        val group = ex.getBoolean("android.isGroupConversation", false)
        return Msg(s, label, t.replace(Regex("\\s*[(:]\\s*\\d+ .*$"), "").trim(), x, s.postTime, group)
    }

    fun unread(c: Context) = AresNotificationListener.active().mapNotNull { parse(c, it) }.sortedByDescending { it.at }

    private fun input(s: StatusBarNotification) = s.notification.actions?.firstOrNull { a -> a.remoteInputs?.any { it.allowFreeFormInput } == true }

    fun canReply(m: Msg) = input(m.sbn) != null

    fun reply(c: Context, m: Msg, text: String) {
        val a = input(m.sbn) ?: throw IllegalStateException("Bu xabarga bildirishnomadan javob yozib bo'lmaydi")
        val r = a.remoteInputs.first { it.allowFreeFormInput }
        val i = Intent()
        RemoteInput.addResultsToIntent(a.remoteInputs, i, Bundle().apply { putCharSequence(r.resultKey, text) })
        a.actionIntent.send(c, 0, i)
    }

    fun sms(c: Context, phone: String, text: String) {
        if (c.checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) throw SecurityException("«SMS» ruxsati yo'q. Ruxsatlar bo'limida yoqing")
        val m = if (Build.VERSION.SDK_INT >= 31) c.getSystemService(SmsManager::class.java) else @Suppress("DEPRECATION") SmsManager.getDefault()
        m.sendMultipartTextMessage(if (phone.length >= 11) "+$phone" else phone, null, m.divideMessage(text), null, null)
    }
}

/** Hozir telefonda nima ketyapti */
object Holat {
    fun now(c: Context): Buyruq.Ish = when {
        Calls.isRinging() -> Buyruq.Ish.JIRINGLAYAPTI
        Calls.isActive(c) -> Buyruq.Ish.QONGIROQ
        alarm(c) -> Buyruq.Ish.BUDILNIK
        nav() != null -> Buyruq.Ish.YOL
        Device.playing(c) != null || Sound.held != null -> Buyruq.Ish.MUSIQA
        else -> Buyruq.Ish.YOQ
    }

    fun alarm(c: Context) = Ring.on || try { c.getSystemService(AudioManager::class.java).activePlaybackConfigurations.any { it.audioAttributes.usage == AudioAttributes.USAGE_ALARM } } catch (_: Exception) { false }

    fun nav(): StatusBarNotification? = AresNotificationListener.active().firstOrNull { it.notification.category == Notification.CATEGORY_NAVIGATION || (it.isOngoing && Regex("maps|navi|yandexmaps").containsMatchIn(it.packageName) && it.notification.category != Notification.CATEGORY_SERVICE) }

    private val OFF = Regex("(dismiss|stop|o.chir|to.xtat|отключ|выключ|стоп|остан)", RegexOption.IGNORE_CASE)
    private val LATER = Regex("(snooze|keyinroq|отлож|позже|\\+ ?1|add)", RegexOption.IGNORE_CASE)

    private fun clock() = AresNotificationListener.active().filter { it.notification.category == Notification.CATEGORY_ALARM || Regex("clock|alarm").containsMatchIn(it.packageName) }.sortedByDescending { it.postTime }

    fun ringOff(c: Context) {
        if (Ring.on) return Ring.stop()
        for (s in clock()) s.notification.actions?.firstOrNull { OFF.containsMatchIn(it.title ?: "") }?.let { it.actionIntent.send(); return }
        if (AresAccessibility.instance?.press(Regex("^(dismiss|stop|o.chirish|to.xtatish|отключить|выключить|стоп).*", RegexOption.IGNORE_CASE)) == true) return
        throw IllegalStateException("Budilnik tugmasi topilmadi, o'zingiz bosing")
    }

    fun ringLater(c: Context, min: Int) {
        val own = Ring.on
        val text = Ring.text
        ringOff(c)
        Ring.set(c, System.currentTimeMillis() + min * 60_000L, if (own) text else "Budilnik")
    }

    fun mapOff(c: Context) {
        val n = nav()
        val a = n?.notification?.actions?.firstOrNull { Regex("(exit|stop|end|close|chiqish|tugat|to.xtat|выйти|закр|стоп|заверш)", RegexOption.IGNORE_CASE).containsMatchIn(it.title ?: "") }
        a?.actionIntent?.send()
        AresAccessibility.instance?.nav("home")
        if (n != null && a == null) throw IllegalStateException("Xaritadan chiqdim, lekin yo'l ko'rsatishni o'zingiz to'xtating")
    }

    fun left(): String {
        val e = nav()?.notification?.extras ?: throw IllegalStateException("Hozir yo'l ko'rsatilmayapti")
        val l = listOf(Notification.EXTRA_SUB_TEXT, Notification.EXTRA_TITLE, Notification.EXTRA_TEXT, Notification.EXTRA_BIG_TEXT).mapNotNull { e.getCharSequence(it)?.toString() }
        return l.firstOrNull { Regex("\\d+\\s*(min|мин|daq|h|ч|soat)").containsMatchIn(it) } ?: l.firstOrNull() ?: throw IllegalStateException("Xarita qancha qolganini bermadi")
    }
}
