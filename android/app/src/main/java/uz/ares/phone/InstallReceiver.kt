package uz.ares.phone

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.app.Notification
import android.app.NotificationManager

/** O'rnatish natijasi. Tizim egasidan tasdiq so'rasa — bildirishnoma chiqaramiz (bosilsa o'rnatish oynasi ochiladi). */
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        when (i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirm: Intent = (if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                else @Suppress("DEPRECATION") i.getParcelableExtra(Intent.EXTRA_INTENT)) ?: return
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                try {
                    c.startActivity(confirm)
                } catch (_: Exception) {
                }
                notify(c, "ARES yangilanishi tayyor", "O'rnatish uchun bosing", PendingIntent.getActivity(c, 11, confirm, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            }
            PackageInstaller.STATUS_SUCCESS -> Updater.state = "Yangilandi ✓"
            else -> {
                Updater.state = "O'rnatilmadi: ${i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "xato"}"
                MainActivity.refresh()
            }
        }
    }

    private fun notify(c: Context, title: String, text: String, pi: PendingIntent) {
        try {
            c.getSystemService(NotificationManager::class.java).notify(
                12, Notification.Builder(c, AresApp.CH_ALERT).setSmallIcon(R.drawable.ic_ares).setContentTitle(title).setContentText(text)
                    .setContentIntent(pi).setAutoCancel(true).build()
            )
        } catch (_: SecurityException) {
        }
    }
}
