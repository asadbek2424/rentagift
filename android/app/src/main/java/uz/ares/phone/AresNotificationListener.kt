package uz.ares.phone

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject

/** Kelgan bildirishnomalarni ARES'ga uzatadi (telefoningiz egasi so'raganda o'qish uchun). */
class AresNotificationListener : NotificationListenerService() {
    override fun onListenerConnected() { me = this }
    override fun onListenerDisconnected() { if (me === this) me = null }

    private val seen = LinkedHashMap<String, Long>()

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val s = sbn ?: return
        if (s.packageName == packageName) return
        val n = s.notification ?: return
        if (n.flags and Notification.FLAG_ONGOING_EVENT != 0) return
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        val ex = n.extras
        val title = ex.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
        val text = (ex.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: ex.getCharSequence(Notification.EXTRA_TEXT))?.toString() ?: ""
        if (title.isBlank() && text.isBlank()) return
        val key = "${s.packageName}|$title|$text"
        val now = System.currentTimeMillis()
        if ((seen[key] ?: 0) > now - 60_000) return
        seen[key] = now
        while (seen.size > 200) seen.remove(seen.keys.first())
        val app = try {
            packageManager.getApplicationLabel(packageManager.getApplicationInfo(s.packageName, 0)).toString()
        } catch (e: Exception) {
            s.packageName
        }
        Xat.parse(this, s)?.let { AresService.instance?.newMessage(it) }
        // parol, bank va SMS kodlar telefondan chiqmaydi
        val (t, x) = Maxfiy.notif(s.packageName, app, title, text) ?: return
        AresService.queueNotif(
            JSONObject().put("pkg", s.packageName).put("app", app).put("title", t.take(300)).put("text", x.take(2000)).put("at", s.postTime)
        )
    }

    companion object {
        @Volatile private var me: AresNotificationListener? = null
        fun active(): List<StatusBarNotification> = try { me?.activeNotifications?.toList() ?: emptyList() } catch (_: Exception) { emptyList() }

        fun enabled(c: Context): Boolean {
            val flat = Settings.Secure.getString(c.contentResolver, "enabled_notification_listeners") ?: return false
            val me = ComponentName(c, AresNotificationListener::class.java).flattenToString()
            return flat.split(':').any { it == me }
        }
    }
}
