package uz.ares.phone

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Environment

/** ARES yuborgan faylni telefonga yuklab olish → Yuklanmalar/ARES */
object Downloads {
    fun fetch(c: Context, id: String, name: String) {
        val host = Prefs.host(c) ?: return
        val token = Prefs.token(c) ?: return
        val clean = name.replace(Regex("[\\\\/:*?\"<>|]"), "_").take(120).ifBlank { "fayl" }
        val req = DownloadManager.Request(Uri.parse("https://$host/phone/file/$id"))
            .addRequestHeader("Authorization", "Bearer $token")
            .setTitle(clean)
            .setDescription("ARES yubordi")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "ARES/$clean")
        c.getSystemService(DownloadManager::class.java).enqueue(req)
        Overlay.status(c, "📥 Fayl yuklanmoqda: $clean")
    }
}
