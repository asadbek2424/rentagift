package uz.ares.phone

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Telefon yonganda va ilova yangilangandan keyin xizmatni qayta ishga tushiradi. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (i.action != Intent.ACTION_BOOT_COMPLETED && i.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (!Prefs.paired(c)) return
        try {
            AresService.start(c)
        } catch (_: Exception) {
        }
    }
}
