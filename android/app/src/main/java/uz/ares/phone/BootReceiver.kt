package uz.ares.phone

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Telefon yonganda va ilova yangilangandan keyin: aloqa xizmatini qayta boshlaydi.
 * Egasi «Ares» tinglashni yoqqan bo'lsa, u ham tiklanadi (Alive).
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (i.action != Intent.ACTION_BOOT_COMPLETED && i.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        Prefs.ringAt(c).let { if (it > System.currentTimeMillis()) Ring.set(c, it, Prefs.ringText(c)) }
        if (!Prefs.paired(c) || !Prefs.background(c)) return
        try {
            AresService.start(c)
        } catch (_: Exception) {
        }
        if (!Owner.ready(c)) {
            if (Prefs.wake(c)) WakeService.notifyBlocked(c, "ARES yangilandi", "Endi faqat sizning ovozingizga yonadi. Ovozingizni o'rgatish uchun bosing, 2 daqiqa.")
            return
        }
        Alive.pulse(c)
        // Maxsus imkoniyatlar yoki yordamchi yoqilgan bo'lsa, tinglash o'zi tiklanadi; bo'lmasa bildirishnoma chiqadi
        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ Alive.check(c.applicationContext, "telefon yondi yoki ilova yangilandi") }, 6_000)
    }
}
