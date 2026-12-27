package uz.ares.phone

import android.app.AlarmManager
import android.app.Notification
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Handler
import android.os.Looper

/** ARES'ning o'z signali: kechiktirilgan budilnik va musiqa taymeri. Oddiy budilnik va taymerni telefonning soat ilovasi qo'yadi. */
object Ring {
    @Volatile var on = false
        private set
    @Volatile var text = ""
        private set
    private var mp: MediaPlayer? = null
    private val main = Handler(Looper.getMainLooper())

    private fun pi(c: Context, code: Int, act: String, t: String) = PendingIntent.getBroadcast(c, code, Intent(c, RingReceiver::class.java).setAction(act).putExtra("t", t), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    private fun open(c: Context) = PendingIntent.getActivity(c, 41, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)

    fun set(c: Context, at: Long, t: String) {
        c.getSystemService(AlarmManager::class.java).setAlarmClock(AlarmManager.AlarmClockInfo(at, open(c)), pi(c, 42, "ring", t))
        Prefs.setRing(c, at, t)
    }

    fun sleep(c: Context, sec: Int) {
        c.getSystemService(AlarmManager::class.java).setAlarmClock(AlarmManager.AlarmClockInfo(System.currentTimeMillis() + sec * 1000L, open(c)), pi(c, 43, "sleep", ""))
    }

    fun start(c: Context, t: String) {
        text = t
        on = true
        Prefs.setRing(c, 0, "")
        try {
            mp = MediaPlayer().apply {
                setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                setDataSource(c, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM))
                isLooping = true
                prepare()
                start()
            }
        } catch (_: Exception) {
        }
        c.getSystemService(android.app.NotificationManager::class.java).notify(44, Notification.Builder(c, AresApp.CH_ALERT).setSmallIcon(R.drawable.ic_ares).setContentTitle("⏰ $t").setContentText("«O'chir» yoki «5 daqiqadan keyin» deng")
            .setCategory(Notification.CATEGORY_ALARM).setFullScreenIntent(open(c), true).setOngoing(true).addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?, "O'chirish", pi(c, 45, "off", "")).build()).build())
        main.postDelayed({ if (on) stop() }, 10 * 60_000L)
    }

    fun stop() {
        on = false
        try { mp?.stop(); mp?.release() } catch (_: Exception) {}
        mp = null
        AresApp.ctx?.getSystemService(android.app.NotificationManager::class.java)?.cancel(44)
    }
}

class RingReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        when (i.action) {
            "ring" -> Ring.start(c.applicationContext, i.getStringExtra("t") ?: "Budilnik")
            "off" -> Ring.stop()
            "sleep" -> { Sound.release(c); try { Device.media(c, "pause") } catch (_: Exception) {}; Journal.add(c, "taymer: musiqa to'xtatildi") }
        }
    }
}
