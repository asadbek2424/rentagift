package uz.ares.phone

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * ARES xizmati — doim ishlab turadi (foreground):
 *  - server bilan WebSocket aloqasi (uzilsa o'zi qayta ulanadi);
 *  - «ARES» so'zini oflayn tinglash (Hotword) → buyruqni yozib serverga yuborish;
 *  - server buyruqlarini bajarish (Commands) va natijani qaytarish;
 *  - javobni ekranda (Overlay) ko'rsatish va ovoz bilan o'qish (TTS);
 *  - kelgan bildirishnomalarni serverga yuborish.
 */
class AresService : Service(), TextToSpeech.OnInitListener {
    private val main = Handler(Looper.getMainLooper())
    private val pool = Executors.newFixedThreadPool(3)
    private val http = OkHttpClient.Builder().pingInterval(30, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
    private var ws: WebSocket? = null
    private var connected = false
    private var retryMs = 2000L
    private var stopped = false
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var hotword: Hotword? = null
    private var micInFg = false
    private var lastServerMsg = System.currentTimeMillis()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        tts = TextToSpeech(this, this)
        startFg()
        connect()
        main.postDelayed(notifFlusher, 3000)
        main.postDelayed(watchdog, 30_000)
        Updater.schedule(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // har bir startForegroundService() dan keyin startForeground() chaqirilishi shart
        try {
            fg(buildNotif(status), fgType)
        } catch (_: Exception) {
        }
        when (intent?.action) {
            ACTION_LISTEN -> listenNow()
            ACTION_WAKE_CHANGED -> applyWake()
            ACTION_RECONNECT -> reconnect()
            ACTION_CANCEL -> cancel()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        stopped = true
        instance = null
        hotword?.stop()
        holdCpu(false)
        stopVoice()
        ws?.close(1000, "stop")
        tts?.shutdown()
        main.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    // ------------------------------------------------------------ foreground
    private fun has(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    private fun startFg() {
        var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        micInFg = Prefs.wake(this) && has(android.Manifest.permission.RECORD_AUDIO)
        if (micInFg) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        if (has(android.Manifest.permission.ACCESS_FINE_LOCATION) || has(android.Manifest.permission.ACCESS_COARSE_LOCATION)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        try {
            fg(buildNotif("Ulanmoqda…"), type)
        } catch (e: Exception) {
            // Android 14: qayta yongandan keyin fonda mikrofon xizmatini boshlab bo'lmaydi — mikrofonsiz ishlaymiz
            Log.w(TAG, "fg mic rad etildi: ${e.message}")
            micInFg = false
            fg(buildNotif("Ulanmoqda…"), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        }
        applyWake()
    }

    private fun buildNotif(text: String): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val talk = PendingIntent.getService(this, 1, Intent(this, AresService::class.java).setAction(ACTION_LISTEN), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this, AresApp.CH_SERVICE)
            .setSmallIcon(R.drawable.ic_ares)
            .setContentTitle("ARES")
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?, "🎤 Gapirish", talk).build())
            .addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?, "⏹ To'xtatish", PendingIntent.getService(this, 2, Intent(this, AresService::class.java).setAction(ACTION_CANCEL), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)).build())
            .build()
    }

    private var fgType = 0

    private fun fg(n: Notification, type: Int) {
        fgType = type
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, type) else startForeground(NOTIF_ID, n)
    }

    private fun setStatus(text: String) {
        status = text
        try {
            getSystemService(android.app.NotificationManager::class.java).notify(NOTIF_ID, buildNotif(text))
        } catch (_: Exception) {
        }
        MainActivity.refresh()
    }

    // ------------------------------------------------------------ WebSocket
    private fun connect() {
        if (stopped) return
        val host = Prefs.host(this) ?: return setStatus("Ulanmagan — ilovada kalitni kiriting")
        val token = Prefs.token(this) ?: return setStatus("Ulanmagan — ilovada kalitni kiriting")
        val req = Request.Builder().url("wss://$host/phone/ws").build()
        ws = http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(JSONObject().put("type", "auth").put("token", token).put("info", deviceInfo()).put("aha", if (ahaFile().exists()) Prefs.ahaId(this@AresService) else "").toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                lastServerMsg = System.currentTimeMillis()
                try {
                    handle(webSocket, JSONObject(text))
                } catch (e: Exception) {
                    Log.w(TAG, "msg: ${e.message}")
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = dropped(webSocket, code)
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = dropped(webSocket, 0)
        })
    }

    private fun dropped(w: WebSocket, code: Int) {
        if (w !== ws) return
        connected = false
        if (code == 4003) {
            setStatus("Bu telefon ARES'dan uzilgan — Telegram'da /telefon bilan qayta ulang")
            return
        }
        setStatus("Aloqa yo'q — qayta ulanmoqda…")
        main.postDelayed({ if (!connected) connect() }, retryMs)
        retryMs = (retryMs * 2).coerceAtMost(60_000)
    }

    fun reconnect() {
        ws?.cancel()
        ws = null
        connected = false
        retryMs = 2000
        connect()
    }

    /** Jim uzilish (masalan Wi-Fi → mobil internet) — 90 s server xabari bo'lmasa qayta ulanamiz */
    private val watchdog = object : Runnable {
        override fun run() {
            if (connected && System.currentTimeMillis() - lastServerMsg > 90_000) reconnect()
            checkWake()
            main.postDelayed(this, 30_000)
        }
    }

    private fun send(o: JSONObject): Boolean = ws?.takeIf { connected }?.send(o.toString()) ?: false

    private fun handle(w: WebSocket, m: JSONObject) {
        when (m.optString("type")) {
            "ready" -> {
                serverTts = m.optBoolean("tts")
                connected = true
                retryMs = 2000
                setStatus("Ulangan ✓  «ARES» deb chaqiring")
            }
            "auth_failed" -> {
                Prefs.clear(this)
                setStatus(m.optString("error", "Token noto'g'ri"))
            }
            "cmd" -> {
                val id = m.getString("id")
                val action = m.getString("action")
                val args = m.optJSONObject("args") ?: JSONObject()
                pool.execute {
                    val res = JSONObject().put("type", "result").put("id", id)
                    try {
                        res.put("ok", true).put("data", Commands.run(this, action, args))
                    } catch (e: Exception) {
                        res.put("ok", false).put("error", e.message ?: e.javaClass.simpleName)
                    }
                    w.send(res.toString())
                }
            }
            "status" -> Overlay.status(this, m.optString("text"))
            "heard" -> Overlay.heard(this, m.optString("text"))
            "reply" -> {
                busy = false
                val t = m.optString("text")
                Overlay.reply(this, t, m.optBoolean("ok", true))
                lastReply = t
                MainActivity.refresh()
                if (m.optBoolean("voice")) {
                    // server ElevenLabs ovozini yuboradi; 25 s kelmasa — telefonning o'z ovozi
                    val rid = m.optString("rid")
                    pendingVoice = rid
                    main.postDelayed({ if (pendingVoice == rid) { pendingVoice = null; speak(t) } }, 25_000)
                } else speak(t)
                if (m.optBoolean("ok", true)) scheduleFollow(if (Prefs.speak(this)) 1500 else 2200) else followCount = 0
            }
            "speech" -> {
                val rid = m.optString("rid")
                if (m.has("error")) {
                    voiceNote = "ElevenLabs xatosi: " + m.optString("error").take(160)
                    MainActivity.refresh()
                }
                if (rid != pendingVoice) return
                pendingVoice = null
                val data = m.optString("data")
                if (data.isNotEmpty()) main.post { play(data) } else main.post { speak(lastReply) }
            }
            "file" -> pool.execute { Downloads.fetch(this, m.getString("id"), m.optString("name", "fayl")) }
            "aha" -> {
                // ElevenLabs «Aha» — telefonda saqlanadi, keyin internetsiz ijro etiladi
                try {
                    ahaFile().writeBytes(Base64.decode(m.getString("data"), Base64.DEFAULT))
                    Prefs.setAhaId(this, m.optString("id"))
                } catch (e: Exception) {
                    Log.w(TAG, "aha: ${e.message}")
                }
            }
            "remind" -> {
                val t = m.optString("text")
                Overlay.reply(this, "⏰ $t", true)
                try {
                    getSystemService(android.app.NotificationManager::class.java).notify(
                        (System.currentTimeMillis() % 100000).toInt() + 1000,
                        Notification.Builder(this, AresApp.CH_ALERT).setSmallIcon(R.drawable.ic_ares).setContentTitle("⏰ Eslatma").setContentText(t)
                            .setStyle(Notification.BigTextStyle().bigText(t)).setAutoCancel(true).build()
                    )
                } catch (_: SecurityException) {
                }
            }
            "ping" -> {}
        }
    }

    private fun deviceInfo(): JSONObject {
        val bm = getSystemService(BatteryManager::class.java)
        return JSONObject()
            .put("app", BuildConfigInfo.versionName(this))
            .put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
            .put("android", Build.VERSION.RELEASE)
            .put("battery", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY))
            .put("accessibility", AresAccessibility.instance != null)
            .put("notifications", AresNotificationListener.enabled(this))
            .put("wake", hotword?.running == true)
    }

    // ------------------------------------------------------------ savol (matn yoki ovoz)
    /** Bajarilayotgan ishni to'xtatish (panelni bosish, ilovadagi yoki bildirishnomadagi tugma) */
    fun cancel() {
        tts?.stop()
        pendingVoice = null
        stopVoice()
        if (busy && send(JSONObject().put("type", "cancel"))) Overlay.status(this, "To'xtatilmoqda…") else Overlay.remove()
        busy = false
        MainActivity.refresh()
    }

    fun askText(text: String) {
        lastAskVoice = false
        busy = true
        MainActivity.refresh()
        val rid = UUID.randomUUID().toString().take(8)
        Overlay.heard(this, text)
        if (!send(JSONObject().put("type", "ask").put("rid", rid).put("text", text).put("speak", Prefs.speak(this)))) Overlay.reply(this, "Server bilan aloqa yo'q. Internetni tekshiring.", false)
    }

    private fun askAudio(wav: ByteArray) {
        lastAskVoice = true
        busy = true
        MainActivity.refresh()
        val rid = UUID.randomUUID().toString().take(8)
        Overlay.status(this, "Tushunyapman…")
        val o = JSONObject().put("type", "ask").put("rid", rid).put("audio", Base64.encodeToString(wav, Base64.NO_WRAP)).put("mime", "audio/wav").put("ext", "wav").put("speak", Prefs.speak(this))
        if (!send(o)) Overlay.reply(this, "Server bilan aloqa yo'q. Internetni tekshiring.", false)
    }

    /** «ARES» eshitildi yoki «Gapirish» bosildi: tinglash → yozish → yuborish */
    @Volatile private var lastAskVoice = false
    private var followCount = 0

    /** Javobdan keyin: ovozli suhbat bo'lsa — «ARES»siz yana tinglaymiz (ko'pi bilan 5 marta ketma-ket) */
    private fun scheduleFollow(delayMs: Long) {
        if (!lastAskVoice || !Prefs.follow(this) || followCount >= 5) {
            followCount = 0
            return
        }
        main.postDelayed({ if (!busy && player == null && tts?.isSpeaking != true) listenNow(follow = true) else scheduleFollow(800) }, delayMs)
    }

    fun listenNow(follow: Boolean = false) {
        if (follow) followCount++ else followCount = 0
        if (!has(android.Manifest.permission.RECORD_AUDIO)) {
            Overlay.reply(this, "Mikrofon ruxsati yo'q — ilovani ochib ruxsat bering.", false)
            return
        }
        tts?.stop()
        pendingVoice = null
        stopVoice()
        hotword?.pause()
        Overlay.listening(this)
        pool.execute {
            // «Aha» — tinglayotganini bildiradi; tugashini kutamiz (aks holda o'z ovozi yozuvga tushadi)
            if (Prefs.aha(this) && !follow) sayAha() else Thread.sleep(350) // «ARES» tinglagichi mikrofonni bo'shatishini kutamiz
            val wav = try {
                if (follow) Recorder.record(strict = true, waitMs = 5000) else Recorder.record()
            } catch (e: Exception) {
                null
            }
            main.post {
                hotword?.resume()
                when {
                    wav != null -> askAudio(wav)
                    follow -> { followCount = 0; Overlay.remove() } // suhbat tugadi — jim yopamiz
                    else -> Overlay.reply(this, "Gapingizni eshitmadim.", false)
                }
            }
        }
    }

    // ------------------------------------------------------------ «ARES» tinglagichini uyg'oq tutish
    private var wakeLock: android.os.PowerManager.WakeLock? = null

    /** Ekran o'chganda ham protsessor uxlamasin — aks holda tinglash to'xtaydi */
    private fun holdCpu(on: Boolean) {
        if (on) {
            if (wakeLock?.isHeld == true) return
            wakeLock = getSystemService(android.os.PowerManager::class.java)
                .newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "ARES:hotword").apply { setReferenceCounted(false); acquire() }
        } else {
            wakeLock?.let { if (it.isHeld) it.release() }
            wakeLock = null
        }
    }

    /** Har 30 s: tinglagich to'xtab qolgan bo'lsa — qayta ochamiz */
    fun checkWake() {
        if (!Prefs.wake(this) || !has(android.Manifest.permission.RECORD_AUDIO)) return
        val h = hotword
        when {
            h == null -> applyWake()
            h.stuck() && player == null -> {
                Log.i(TAG, "hotword to'xtab qolgan — qayta ochilmoqda")
                h.restart()
            }
        }
    }

    /** Mikrofon xizmati ishlamayapti (masalan MIUI ilovani o'chirib, tizim fonda qayta ochgan) */
    fun wakeBroken(): Boolean = Prefs.wake(this) && (!micInFg || hotword == null)

    private var brokenNotified = false

    /**
     * Android fonda qayta ishga tushgan xizmatga mikrofonni bermaydi — buni aylanib o'tmaymiz,
     * egasiga ochiq bildirishnoma: bir bosish bilan ilova ochiladi va tinglash qayta yoqiladi.
     */
    fun notifyWakeBroken() {
        if (brokenNotified) return
        brokenNotified = true
        val pi = PendingIntent.getActivity(this, 21, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        try {
            getSystemService(android.app.NotificationManager::class.java).notify(
                21, Notification.Builder(this, AresApp.CH_ALERT).setSmallIcon(R.drawable.ic_ares)
                    .setContentTitle("«ARES» tinglash to'xtadi")
                    .setContentText("Telefon ilovani uxlatib qo'ydi. Qayta yoqish uchun bosing.")
                    .setContentIntent(pi).setAutoCancel(true).build()
            )
        } catch (_: SecurityException) {
        }
    }

    fun applyWake() {
        val want = Prefs.wake(this) && has(android.Manifest.permission.RECORD_AUDIO)
        if (want && hotword == null) {
            if (!micInFg) {
                // xizmat mikrofonsiz boshlangan (masalan telefon qayta yongandan keyin) — mikrofon bilan qayta boshlaymiz
                try {
                    fg(buildNotif(status), fgType or ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                    micInFg = true
                } catch (e: Exception) {
                    setStatus("«ARES» tinglash uchun ilovani bir marta oching")
                    return
                }
            }
            hotword = Hotword(this) { main.post { listenNow() } }.also { it.start() }
            holdCpu(true)
            brokenNotified = false
            getSystemService(android.app.NotificationManager::class.java).cancel(21)
        } else if (!want) {
            hotword?.stop()
            hotword = null
            holdCpu(false)
        }
        MainActivity.refresh()
    }

    // ------------------------------------------------------------ ovoz (TTS)
    override fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) return
        val t = tts ?: return
        // o'zbekcha ovoz bo'lmasa — turkcha (lotin yozuvini eng yaqin o'qiydi), u ham bo'lmasa — standart
        for (loc in listOf(Locale("uz", "UZ"), Locale("tr", "TR"), Locale.getDefault())) {
            val r = t.setLanguage(loc)
            if (r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED) break
        }
        t.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
            override fun onStart(id: String?) {}
            override fun onDone(id: String?) {
                if (id == "aha") ahaLatch?.countDown()
            }

            @Deprecated("Deprecated in Java")
            override fun onError(id: String?) {
                if (id == "aha") ahaLatch?.countDown()
            }
        })
        // ayol ovozi bo'lsa — shuni tanlaymiz («Aha» uchun)
        try {
            t.voices?.filter { it.locale.language == t.voice?.locale?.language && !it.isNetworkConnectionRequired }
                ?.firstOrNull { it.name.contains("female", true) || it.features?.any { f -> f.contains("female", true) } == true }
                ?.let { t.voice = it }
        } catch (_: Exception) {
        }
        ttsReady = true
    }

    @Volatile private var pendingVoice: String? = null
    private var player: android.media.MediaPlayer? = null

    /** ElevenLabs mp3 ni ijro etish (o'qib bo'lguncha «ARES» tinglash to'xtatiladi — o'z ovozini eshitmasin) */
    private fun play(b64: String) {
        if (!Prefs.speak(this)) return
        try {
            stopVoice()
            val f = java.io.File(cacheDir, "javob.mp3")
            f.writeBytes(Base64.decode(b64, Base64.DEFAULT))
            hotword?.pause()
            player = android.media.MediaPlayer().apply {
                setAudioAttributes(android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_ASSISTANT).setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH).build())
                setDataSource(f.path)
                setOnCompletionListener { stopVoice() }
                setOnErrorListener { _, _, _ -> stopVoice(); true }
                prepare()
                Overlay.keep(duration.toLong() + 2500)
                start()
            }
        } catch (e: Exception) {
            Log.w(TAG, "play: ${e.message}")
            stopVoice()
            speak(lastReply)
        }
    }

    private fun stopVoice() {
        val p = player
        player = null
        if (p != null) {
            try { p.stop() } catch (_: Exception) {}
            p.release()
            hotword?.resume()
        }
    }

    @Volatile private var ahaLatch: java.util.concurrent.CountDownLatch? = null

    private fun ahaFile() = java.io.File(filesDir, "aha.mp3")

    private fun sayAha() {
        // avval ElevenLabs ovozi (saqlangan fayl), bo'lmasa — telefon ovozi
        val f = ahaFile()
        if (f.exists() && f.length() > 500) {
            val l = java.util.concurrent.CountDownLatch(1)
            try {
                val mp = android.media.MediaPlayer()
                mp.setAudioAttributes(android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_ASSISTANT).setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH).build())
                mp.setDataSource(f.path)
                mp.setOnCompletionListener { l.countDown() }
                mp.setOnErrorListener { _, _, _ -> l.countDown(); true }
                mp.prepare()
                mp.start()
                l.await(2500, java.util.concurrent.TimeUnit.MILLISECONDS)
                try { mp.stop() } catch (_: Exception) {}
                mp.release()
                Thread.sleep(120)
                return
            } catch (e: Exception) {
                Log.w(TAG, "aha play: ${e.message}")
            }
        }
        val t = tts
        if (!ttsReady || t == null) {
            Thread.sleep(350) // mikrofon bo'shashini kutamiz
            return
        }
        val l = java.util.concurrent.CountDownLatch(1)
        ahaLatch = l
        t.setPitch(1.15f)
        t.setSpeechRate(1.1f)
        t.speak("Aha", TextToSpeech.QUEUE_FLUSH, null, "aha")
        l.await(1500, java.util.concurrent.TimeUnit.MILLISECONDS)
        t.setPitch(1f)
        t.setSpeechRate(1f)
        Thread.sleep(120)
    }

    private fun speak(text: String) {
        if (!Prefs.speak(this) || !ttsReady) return
        val clean = text.replace(Regex("[*_`#>|\\[\\]]"), " ").replace(Regex("https?://\\S+"), "havola").take(1200)
        tts?.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "ares")
    }

    // ------------------------------------------------------------ bildirishnomalar → server
    private val notifFlusher = object : Runnable {
        override fun run() {
            val batch = JSONArray()
            synchronized(notifQueue) {
                while (notifQueue.isNotEmpty() && batch.length() < 50) batch.put(notifQueue.removeFirst())
            }
            if (batch.length() > 0 && !send(JSONObject().put("type", "notif").put("items", batch))) {
                synchronized(notifQueue) { for (i in batch.length() - 1 downTo 0) notifQueue.addFirst(batch.getJSONObject(i)) }
            }
            main.postDelayed(this, 3000)
        }
    }

    companion object {
        const val TAG = "ARES"
        const val NOTIF_ID = 7
        const val ACTION_LISTEN = "uz.ares.LISTEN"
        const val ACTION_WAKE_CHANGED = "uz.ares.WAKE"
        const val ACTION_RECONNECT = "uz.ares.RECONNECT"
        const val ACTION_CANCEL = "uz.ares.CANCEL"
        @Volatile var instance: AresService? = null
        @Volatile var status: String = "To'xtagan"
        @Volatile var lastReply: String = ""
        @Volatile var busy = false
        @Volatile var serverTts = false
        @Volatile var voiceNote = ""
        val notifQueue = ArrayDeque<JSONObject>()

        fun queueNotif(o: JSONObject) = synchronized(notifQueue) {
            notifQueue.addLast(o)
            while (notifQueue.size > 300) notifQueue.removeFirst()
        }

        fun start(c: Context, action: String? = null) {
            val i = Intent(c, AresService::class.java)
            if (action != null) i.action = action
            c.startForegroundService(i)
        }
    }
}

object BuildConfigInfo {
    fun versionName(c: Context): String = try {
        c.packageManager.getPackageInfo(c.packageName, 0).versionName ?: "?"
    } catch (e: Exception) {
        "?"
    }

    fun versionCode(c: Context): Long = try {
        val pi = c.packageManager.getPackageInfo(c.packageName, 0)
        if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
    } catch (e: Exception) {
        0
    }
}
