package uz.ares.phone

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log

/**
 * «Ares» tinglagichi — alohida, ochiq (foreground) xizmat:
 *  - o'z doimiy bildirishnomasi bor: mikrofon ishlayotgani doim ko'rinib turadi, «To'xtatish» tugmasi bilan;
 *  - so'z va ovoz egasi telefon ichida taniladi, ovoz hech qayerga yuborilmaydi;
 *  - «ARES» eshitilgandagina AresService buyruqni yozib serverga yuboradi;
 *  - Android mikrofonni bermasa — yashirin yo'l qidirmaymiz, egasiga bildirishnoma ko'rsatamiz.
 */
class WakeService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private var hotword: Hotword? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var screenOn = true

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        screenOn = getSystemService(PowerManager::class.java).isInteractive
        registerReceiver(screenRx, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
        })
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            // egasi bildirishnomadan to'xtatdi — qayta yoqilguncha tinglamaymiz
            Prefs.setWake(this, false)
            stopNow()
            return START_NOT_STICKY
        }
        if (!want(this)) {
            // startForegroundService() dan keyin startForeground() majburiy — aks holda Android ilovani yopadi
            try {
                if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, buildNotif(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                else startForeground(NOTIF_ID, buildNotif())
            } catch (_: Exception) {
            }
            stopNow()
            return START_NOT_STICKY
        }
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, buildNotif(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            else startForeground(NOTIF_ID, buildNotif())
        } catch (e: Exception) {
            // Android fonda mikrofon xizmatini boshlashga ruxsat bermadi (masalan qayta yongandan keyin)
            Log.w(AresService.TAG, "wake fg rad etildi: ${e.message}")
            state = State.BLOCKED
            notifyBlocked(this, "«ARES» tinglash to'xtadi", "Android mikrofonni fonda bermadi. Qayta yoqish uchun bosing.")
            MainActivity.refresh()
            stopSelf()
            return START_NOT_STICKY
        }
        if (hotword == null) begin()
        return START_STICKY
    }

    override fun onDestroy() {
        try { unregisterReceiver(screenRx) } catch (_: Exception) {}
        main.removeCallbacksAndMessages(null)
        hotword?.stop()
        hotword = null
        holdCpu(false)
        if (instance === this) instance = null
        if (state != State.BLOCKED) state = State.STOPPED
        Stats.stop()
        MainActivity.refresh()
        super.onDestroy()
    }

    private fun stopNow() {
        state = State.STOPPED
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        MainActivity.refresh()
    }

    private fun begin() {
        instance = this
        state = State.RUNNING
        stoppedNotified = false
        getSystemService(android.app.NotificationManager::class.java).cancel(NOTIF_BLOCKED)
        Stats.start(this)
        hotword = Hotword(this) { cmd, name ->
            Stats.wakes++
            paused = true // mikrofonni tinglagich o'zi bo'shatdi
            AresService.instance?.listenNow(fromWake = true, ready = cmd, phrase = name) ?: AresService.start(this, AresService.ACTION_LISTEN)
        }.also { it.start() }
        applyScreen()
        main.postDelayed(watchdog, 4_000)
        MainActivity.refresh()
    }

    // ------------------------------------------------------------ batareya: ekran o'chiqda tinglash ixtiyoriy
    private val screenRx = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            // quvvat tugmasi bosildi: gapirayotgan yoki tinglayotgan bo'lsa jim bo'ladi
            if (i?.action == Intent.ACTION_SCREEN_OFF && (AresService.talking || AresService.listening)) AresService.instance?.dismiss("ekran o'chdi")
            screenOn = i.action == Intent.ACTION_SCREEN_ON
            applyScreen()
        }
    }

    /** «Ekran o'chiqda ham tinglash» o'chiq bo'lsa — ekran o'chganda mikrofon va protsessor qo'yib yuboriladi */
    fun applyScreen() {
        val h = hotword ?: return
        val listen = screenOn || Prefs.screenOffListen(this)
        if (listen) {
            if (!paused) h.resume()
            holdCpu(!screenOn)
        } else {
            h.pause()
            holdCpu(false)
        }
        idle = !listen
        try {
            getSystemService(android.app.NotificationManager::class.java).notify(NOTIF_ID, buildNotif())
        } catch (_: Exception) {
        }
        MainActivity.refresh()
    }

    /** Protsessorni faqat ekran o'chiq va tinglash kerak bo'lgandagina uyg'oq tutamiz */
    private fun holdCpu(on: Boolean) {
        if (on) {
            if (wakeLock?.isHeld == true) return
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ARES:hotword").apply { setReferenceCounted(false); acquire() }
        } else {
            wakeLock?.let { if (it.isHeld) it.release() }
            wakeLock = null
        }
    }

    /** Har 4 s: tinglagich to'xtab qolgan bo'lsa — qayta ochamiz */
    private val watchdog = object : Runnable {
        override fun run() {
            val h = hotword
            if (h != null && !paused && !idle && h.stuck() && ++dead >= 2) { // ikki marta ketma-ket: endigina yoqilayotganini uzib qo'ymaymiz
                dead = 0
                Log.i(AresService.TAG, "hotword to'xtab qolgan — qayta ochilmoqda")
                h.restart()
            }
            if (h?.stuck() != true) dead = 0
            // tinglagich to'xtatib qo'yilgan, lekin hech kim mikrofon ishlatmayapti: uxlab qolgan, uyg'otamiz
            val used = AresService.listening || AresService.talking || enrolling || AresService.pinning || h?.firing == true || FingerActivity.open
            if (h != null && !idle && !used && (paused || h.halted)) {
                if (++asleep >= 2) {
                    Log.i(AresService.TAG, "tinglagich uxlab qolgan edi, uyg'otildi")
                    asleep = 0
                    doResume()
                }
            } else asleep = 0
            main.postDelayed(this, 4_000)
        }
    }
    private var asleep = 0
    private var dead = 0

    @Volatile private var paused = false
    @Volatile private var idle = false

    /** Audio sozlamasi (AEC/NS) o'zgardi — mikrofonni qayta ochamiz */
    fun reloadAudio() {
        val h = hotword ?: return
        if (!paused && !idle) h.restart()
    }

    private fun doPause() {
        paused = true
        hotword?.pause()
    }

    private fun doResume() {
        paused = false
        if (!idle) hotword?.resume()
    }

    private fun buildNotif(): Notification {
        val open = PendingIntent.getActivity(this, 30, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val talk = PendingIntent.getService(this, 31, Intent(this, AresService::class.java).setAction(AresService.ACTION_LISTEN), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stop = PendingIntent.getService(this, 32, Intent(this, WakeService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this, AresApp.CH_MIC)
            .setSmallIcon(R.drawable.ic_ares)
            .setContentTitle(if (idle) "🎤 Ekran o'chiq, tinglash to'xtatilgan" else "🎤 «Ares» deyishingizni kutyapman")
            .setContentText("Ovoz faqat telefon ichida tekshiriladi, saqlanmaydi va yuborilmaydi")
            .setOngoing(true)
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?, "Gapirish", talk).build())
            .addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?, "Tinglashni to'xtatish", stop).build())
            .build()
    }

    enum class State { STOPPED, RUNNING, BLOCKED }

    /** Batareya sarfi — faqat haqiqiy o'lchovlar (taxminiy raqam to'qilmaydi) */
    object Stats {
        @Volatile var since = 0L
        @Volatile var wakes = 0
        @Volatile var batteryAtStart = -1
        @Volatile var cpuAtStart = 0L
        @Volatile var lastDuration = 0L

        fun start(c: Context) {
            since = SystemClock.elapsedRealtime()
            wakes = 0
            batteryAtStart = battery(c)
            cpuAtStart = android.os.Process.getElapsedCpuTime()
        }

        fun stop() {
            if (since > 0) lastDuration = SystemClock.elapsedRealtime() - since
            since = 0
        }

        fun battery(c: Context): Int = try {
            c.getSystemService(BatteryManager::class.java).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        } catch (_: Exception) {
            -1
        }

        fun charging(c: Context): Boolean = try {
            c.getSystemService(BatteryManager::class.java).isCharging
        } catch (_: Exception) {
            false
        }
    }

    companion object {
        /** Ovoz o'rgatilyapti: mikrofon band */
        @Volatile var enrolling = false

        const val NOTIF_ID = 8
        const val NOTIF_BLOCKED = 21
        const val ACTION_STOP = "uz.ares.WAKE_STOP"
        @Volatile var instance: WakeService? = null
        @Volatile var state: State = State.STOPPED

        private fun hasMic(c: Context) = c.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

        /** Tinglash kerakmi: ovoz o'rgatilgan + ulangan + fon rejimi + ovozli uyg'otish + mikrofon ruxsati */
        fun want(c: Context) = Owner.ready(c) && Prefs.paired(c) && Prefs.background(c) && Prefs.wake(c) && hasMic(c)

        /**
         * Sozlamaga moslab yoqadi yoki o'chiradi. Faqat ilova ochiq paytda yoki egasi bildirishnomani
         * bosganda chaqiriladi — Android cheklovlarini aylanib o'tmaymiz.
         */
        fun sync(c: Context) {
            if (want(c)) {
                if (instance == null) try {
                    c.startForegroundService(Intent(c, WakeService::class.java))
                } catch (e: Exception) {
                    Log.w(AresService.TAG, "wake start: ${e.message}")
                    state = State.BLOCKED
                }
            } else {
                instance?.let { c.stopService(Intent(c, WakeService::class.java)) }
                if (!Prefs.wake(c) || !Prefs.background(c)) state = State.STOPPED
            }
            MainActivity.refresh()
        }

        /** Buyruq yozilayotganda yoki ovoz o'qilayotganda mikrofonni bo'shatamiz */
        fun pause() { instance?.let { s -> s.main.post { s.doPause() } } }
        fun resume() { instance?.let { s -> s.main.post { s.doResume() } } }

        /** Qisqa vaqt uyg'onmaslik (echo=true — ARES o'z ovozini eshitib uyg'onmasin) */
        fun quiet(c: Context, ms: Long, echo: Boolean) {
            if (echo && !Prefs.echoGuard(c)) return
            instance?.hotword?.quiet(ms, echo)
        }

        fun running() = instance?.hotword?.running == true

        @Volatile private var stoppedNotified = false

        /** Tinglash to'xtagani haqida bir marta bildirish (qayta yoqilguncha takrorlanmaydi) */
        fun notifyStoppedOnce(c: Context) {
            if (AresAssistant.chosen(c)) return sync(c) // asosiy yordamchi: tizim fonda ham ruxsat beradi
            if (stoppedNotified) return
            stoppedNotified = true
            state = State.BLOCKED
            notifyBlocked(c, "«ARES» tinglash to'xtadi", "Telefon ilovani uxlatib qo'ydi. Qayta yoqish uchun bosing.")
            MainActivity.refresh()
        }

        /** Tinglagich to'xtab qolganini egasiga ochiq bildirish (bir bosish — ilova ochiladi va qayta yoqiladi) */
        fun notifyBlocked(c: Context, title: String, text: String) {
            val pi = PendingIntent.getActivity(c, NOTIF_BLOCKED, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            try {
                c.getSystemService(android.app.NotificationManager::class.java).notify(
                    NOTIF_BLOCKED, Notification.Builder(c, AresApp.CH_ALERT).setSmallIcon(R.drawable.ic_ares)
                        .setContentTitle(title).setContentText(text)
                        .setStyle(Notification.BigTextStyle().bigText(text))
                        .setContentIntent(pi).setAutoCancel(true).build()
                )
            } catch (_: SecurityException) {
            }
        }
    }
}
