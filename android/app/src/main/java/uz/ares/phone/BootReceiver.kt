package uz.ares.phone

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Telefon yonganda va ilova yangilangandan keyin: aloqa xizmatini qayta boshlaydi.
 * Mikrofonni esa fonda o'zi yoqmaydi (Android 14 bunga ruxsat bermaydi) —
 * «Hey ARES» yoqilgan bo'lsa, egasiga bir bosishda yoqish uchun bildirishnoma ko'rsatadi.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (i.action != Intent.ACTION_BOOT_COMPLETED && i.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (!Prefs.paired(c) || !Prefs.background(c)) return
        try {
            AresService.start(c)
        } catch (_: Exception) {
        }
        if (WakeService.want(c)) {
            val title = if (i.action == Intent.ACTION_BOOT_COMPLETED) "Telefon qayta yondi" else "ARES yangilandi"
            WakeService.notifyBlocked(c, title, "«Hey ARES» tinglashni yoqish uchun bosing.")
            WakeService.state = WakeService.State.BLOCKED
        }
    }
}
