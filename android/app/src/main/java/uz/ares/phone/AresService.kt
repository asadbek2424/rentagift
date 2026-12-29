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
 *  - «Salom Ares» eshitilganda (WakeService) buyruqni yozib serverga yuborish;
 *  - server buyruqlarini bajarish (Commands) va natijani qaytarish;
 *  - javobni ekranda (Overlay) ko'rsatish va ovoz bilan o'qish (TTS);
 *  - kelgan bildirishnomalarni serverga yuborish.
 */
class AresService : Service(), TextToSpeech.OnInitListener {
    private val main = Handler(Looper.getMainLooper())
    private val pool = Executors.newCachedThreadPool() // tasdiq kutayotgan ish boshqasini to'sib qo'ymasin
    private val http = OkHttpClient.Builder().pingInterval(30, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
    private val running = ArrayList<java.util.concurrent.Future<*>>()
    private var ws: WebSocket? = null
    private var connected = false
    private var retryMs = 2000L
    private var stopped = false
    private var tts: TextToSpeech? = null
    @Volatile private var ttsReady = false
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
        Stt.prepare(this)
        Calls.watch(this)
        Quloqchin.start(this)
        Reklama.restore(this)
        if (Tg.linked(this)) pool.execute { Tg.start(this) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // har bir startForegroundService() dan keyin startForeground() chaqirilishi shart
        try {
            if (intent?.getBooleanExtra("open", false) == true && has(android.Manifest.permission.RECORD_AUDIO)) { fg(buildNotif(status), fgType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE); micInFg = true }
            else fg(buildNotif(status), fgType)
        } catch (_: Exception) {
            try { fg(buildNotif(status), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) } catch (_: Exception) {}
        }
        when (intent?.action) {
            ACTION_LISTEN -> listenNow(by = intent.getStringExtra("by") ?: "tugma")
            ACTION_WAKE_CHANGED -> applyWake()
            ACTION_RECONNECT -> reconnect()
            ACTION_CANCEL -> cancel()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        stopped = true
        instance = null
        Calls.unwatch(this)
        Quloqchin.stop(this)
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
        micInFg = has(android.Manifest.permission.RECORD_AUDIO)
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

            // server yopdi (masalan «Uzish» bosildi): javob yopilishini kutmasdan darhol bilamiz
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                dropped(webSocket, code)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = dropped(webSocket, code)
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = dropped(webSocket, 0)
        })
    }

    private fun dropped(w: WebSocket, code: Int) {
        if (w !== ws) return
        ws = null
        connected = false
        if (code == 4003) {
            setStatus("Bu telefon ARES'dan uzilgan — botda /ulash bilan qayta ulang")
            return
        }
        setStatus("Aloqa yo'q — qayta ulanmoqda…")
        // internet uzildi (masalan samolyot rejimi yoqildi): javob kelmaydi, panel osilib qolmasin
        val rid = curRid
        if (busy) main.postDelayed({
            if (!connected && busy && curRid == rid) {
                busy = false
                curRid = ""
                Overlay.reply(this, if (acted) "Bajarildi. Internet uzildi, qaytganda davom etaman." else "Internet uzildi.", acted)
                MainActivity.refresh()
            }
        }, 5000)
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
            Reklama.restore(this@AresService) // tarmoq yoki sozlama o'zgarib to'xtagan bo'lsa, o'zi qaytadi
            main.postDelayed(this, 30_000)
        }
    }

    private fun send(o: JSONObject): Boolean = ws?.takeIf { connected }?.send(o.toString()) ?: false

    private fun handle(w: WebSocket, m: JSONObject) {
        when (m.optString("type")) {
            "ready" -> {
                serverTts = m.optBoolean("tts")
                serverPre = m.optBoolean("pre")
                connected = true
                retryMs = 2000
                setStatus(if (WakeService.state == WakeService.State.RUNNING) "Ulangan ✓  «Ares» deb chaqiring" else "Ulangan ✓")
            }
            "auth_failed" -> {
                Prefs.clear(this)
                setStatus(m.optString("error", "Token noto'g'ri"))
            }
            "cmd" -> {
                val id = m.getString("id")
                val action = m.getString("action")
                val args = m.optJSONObject("args") ?: JSONObject()
                acted = true
                val f = pool.submit {
                    val res = JSONObject().put("type", "result").put("id", id)
                    try {
                        if (ListenActivity.locked(this)) w.send(JSONObject().put("type", "hold").put("id", id).toString()) // qulf ochilishini kutamiz
                        res.put("ok", true).put("data", Commands.run(this, action, args))
                    } catch (e: InterruptedException) {
                        res.put("ok", false).put("error", Halt.MSG)
                    } catch (e: Exception) {
                        res.put("ok", false).put("error", if (Thread.currentThread().isInterrupted) Halt.MSG else e.message ?: e.javaClass.simpleName)
                    }
                    w.send(res.toString())
                }
                synchronized(running) {
                    running.removeAll { it.isDone }
                    running.add(f)
                }
            }
            // tugagan yoki o'chirilgan ishning xabari panelni qayta ochmasin
            "status" -> if (busy && m.optString("rid") == curRid) Overlay.status(this, m.optString("text"))
            // server matnga aylantirdi: oddiy buyruq bo'lsa, telefonning o'zi bajaradi (Claude'ga bormaydi)
            "try" -> {
                val rid = m.optString("rid")
                val text = m.optString("text")
                val mineNow = rid == curRid
                pool.execute {
                    val had = Ijro.waiting()
                    val r = if (mineNow) try { Ijro.answerPending(this, text) } catch (_: InterruptedException) { null } else null
                    val x = if (r == null && mineNow && !had) Buyruq.parse(text, Holat.now(this)) else null
                    send(JSONObject().put("type", "tried").put("rid", rid).put("take", r != null || x != null || had))
                    if (r != null) main.post { finishLocal(r, text, "javob") }
                    else if (x != null) main.post { runLocal(x, text) }
                    else if (had && mineNow) main.post { finishLocal(Ijro.Res("Tushunmadim. Ismini to'liq ayting", ok = false, say = true), text, "javob") }
                }
            }
            "heard" -> {
                lastAsk = m.optString("text")
                if (busy && m.optString("rid") == curRid) Overlay.heard(this, lastAsk)
            }
            "reply" -> {
                val t = m.optString("text")
                // egasi ekranga tegib o'chirgan: javob jim saqlanadi (ilova tarixida), ovoz va panel chiqmaydi
                if (m.optString("rid") != curRid) {
                    lastReply = t
                    History.add(this, lastAsk, t, m.optBoolean("ok", true))
                    MainActivity.refresh()
                    return
                }
                busy = false
                Overlay.reply(this, t, m.optBoolean("ok", true))
                lastReply = t
                // server o'zbekcha o'qishga moslagan matn (raqamlar so'z bilan, belgilarsiz)
                lastSay = m.optString("say_local").ifBlank { t }
                History.add(this, lastAsk, t, m.optBoolean("ok", true))
                lastAsk = ""
                MainActivity.refresh()
                if (m.optBoolean("voice")) {
                    // server ElevenLabs ovozini yuboradi; 15 s kelmasa — telefonning o'z ovozi
                    val rid = m.optString("rid")
                    val say = lastSay
                    pendingVoice = rid
                    main.postDelayed({ if (pendingVoice == rid) { pendingVoice = null; speak(say) } }, 15_000)
                } else if (!m.optBoolean("silent")) speak(lastSay) // musiqa, ilova ochish kabi ishda ustidan gapirmaydi
                if (m.optBoolean("again") && lastAskVoice && askAgain++ < 1) { main.postDelayed({ listenAfterTalk() }, 600); return }
                askAgain = 0
                Hotword.keep()
                if (m.optBoolean("ok", true)) scheduleFollow(if (voiceOn()) 900 else 2200) else followCount = 0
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
                if (data.isNotEmpty()) main.post { play(data) } else main.post { speak(lastSay) }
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
            // server tasdiq kutyapti: «Bu sizmisiz?»
            "wait" -> setStatus(m.optString("text", "Botda «Ha, meniki» ni bosing"))
            // /stop: bajarilayotgan amal, ochiq savol va ovoz to'xtaydi (serverga qaytarib yuborilmaydi)
            "cancel" -> {
                synchronized(running) {
                    running.forEach { it.cancel(true) }
                    running.clear()
                }
                FingerActivity.dismiss()
                listening = false
                main.post {
                    curRid = ""
                    hush()
                    busy = false
                    Overlay.remove()
                    MainActivity.refresh()
                }
            }
            // botdan: iboralar, sezgirlik, qulfda tinglash, nur
            "wake_set" -> applySet(m)
            // Telegram ilova raqami (server sozlamasidan, egasi ilovada «Ulash»ni bosgandan keyin)
            "tg_api" -> if (m.optInt("id") != 0) pool.execute { Tg.setApi(this, m.optInt("id"), m.optString("hash")); Tg.start(this) } else main.post { android.widget.Toast.makeText(this, "Serverda Telegram API raqami yo'q", android.widget.Toast.LENGTH_LONG).show() }
            // serverdagi xavfli amal shu telefondan aytilgan: barmoq izi bilan tasdiqlanadi (botdagi tugma ham ishlaydi)
            "approve" -> {
                val id = m.optString("id")
                val f = pool.submit {
                    val ok = try {
                        FingerActivity.ask(this, m.optString("title").take(120), m.optString("detail").take(400))
                    } catch (e: Exception) {
                        if (e is SecurityException) Overlay.reply(this, e.message ?: "", false)
                        null // javob berilmadi: botdagi tugma kutadi
                    }
                    if (ok != null) send(JSONObject().put("type", "approve_answer").put("id", id).put("ok", ok))
                }
                approve = id to f
            }
            "approve_done" -> if (approve?.first == m.optString("id")) {
                approve?.second?.cancel(true)
                approve = null
                FingerActivity.dismiss()
            }
            // egasi qulfda aytgan PIN: xotirada bir marta, 30 soniya
            "pin" -> {
                val p = m.optString("pin").filter { it.isDigit() }.take(16)
                if (m.has("rid")) { if (m.optString("rid") == pinRid) { pinGot = p; pinLatch?.countDown() } }
                else if (Prefs.voicePin(this)) { pinHint = p; pinAt = android.os.SystemClock.elapsedRealtime() }
            }
            // bu buyruq emas ekan (televizor, begona suhbat): jim yopiladi
            "drop" -> if (m.optString("rid") == curRid) {
                Prefs.bump(this, "false")
                curRid = ""
                busy = false
                Overlay.remove()
                MainActivity.refresh()
            }
            "ping" -> {}
        }
    }

    @Volatile private var approve: Pair<String, java.util.concurrent.Future<*>>? = null

    private fun wakeState() = JSONObject().put("rev", Prefs.wakeRev(this)).put("phrases", JSONArray(Prefs.phrases(this))).put("sens", Prefs.sens(this)).put("on", Prefs.wake(this))
        .put("locked", Prefs.screenOffListen(this)).put("glow", Prefs.glow(this)).put("enrolled", Owner.ready(this)).put("owner", Owner.ready(this)).put("files", Prefs.files(this)).put("tune", Prefs.tune(this)).put("power", Prefs.power(this)).put("assistant", AresAssistant.chosen(this))
        .put("running", WakeService.running()).put("finger", FingerActivity.ready(this)).put("pin", Prefs.voicePin(this))

    private fun applySet(m: JSONObject) {
        if (m.optLong("rev") <= Prefs.wakeRev(this)) return
        m.optJSONArray("phrases")?.let { a -> Prefs.setPhrases(this, (0 until a.length()).map { a.optString(it) }) }
        if (m.has("sens")) Prefs.setSens(this, m.optInt("sens"))
        if (m.has("on")) Prefs.setWake(this, m.optBoolean("on"))
        if (m.has("locked")) Prefs.setScreenOffListen(this, m.optBoolean("locked"))
        if (m.has("glow")) Prefs.setGlow(this, m.optBoolean("glow"))
        Prefs.setWakeRev(this, m.optLong("rev"))
        main.post {
            WakeService.sync(this)
            WakeService.instance?.let { it.applyScreen(); it.reloadAudio() }
            MainActivity.refresh()
            main.postDelayed({ send(JSONObject().put("type", "wake_state").put("wake", wakeState())) }, 900)
        }
    }

    /** Qulf ochilishi kutilayotgani ekranda ko'rinsin (faqat shu telefondan so'ralgan ish bo'lsa) */
    fun hold(text: String) { if (busy) Overlay.status(this, text) }

    fun askTgApi(): Boolean = send(JSONObject().put("type", "tg_api"))

    /** «Sinov» natijasini botga yuborish */
    fun report(text: String): Boolean = send(JSONObject().put("type", "test_report").put("text", text))

    private fun deviceInfo(): JSONObject {
        val bm = getSystemService(BatteryManager::class.java)
        return JSONObject()
            .put("app", BuildConfigInfo.versionName(this))
            .put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
            .put("android", Build.VERSION.RELEASE)
            .put("battery", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY))
            .put("accessibility", AresAccessibility.instance != null)
            .put("notifications", AresNotificationListener.enabled(this))
            .put("local", 1)
            .put("wake", WakeService.running())
            .put("wake_set", wakeState())
            .put("wake_stats", wakeStats(this))
    }

    // ------------------------------------------------------------ savol (matn yoki ovoz)
    /** Bajarilayotgan ishni to'xtatish (panelni bosish, ilovadagi yoki bildirishnomadagi tugma) */
    /** Hozirgi savolning raqami; o'chirilsa bo'shaydi va kechikkan javob jim qoladi */
    @Volatile private var curRid = ""
    /** Shu savol bo'yicha ARES telefonda biror amal qilganmi */
    @Volatile private var acted = false

    /**
     * Egasi ekranga tegdi yoki ekranni o'chirdi: ovoz, tinglash va panel darhol o'chadi.
     * ARES shu telefonda ishlayotgan bo'lsa — ish ham to'xtaydi; boshqa ish (kompyuter, qidiruv) jim davom etadi.
     */
    fun dismiss(why: String) {
        if (!busy && !listening && !talking) { Overlay.remove(); return }
        Log.i(TAG, "o'chirildi: $why (ish: $busy, tinglash: $listening, ovoz: $talking)")
        if (busy && !acted && !listening) {
            curRid = ""
            busy = false
            hush()
            Overlay.remove()
            MainActivity.refresh()
        } else cancel()
    }

    /** «Gapiryapman» yoki «tinglayapman» belgisi osilib qolgan bo'lsa tozalanadi */
    fun unhang() {
        hush()
        speaking = false
        listening = false
    }

    private fun hush() {
        followCount = 0
        main.removeCallbacks(followRun)
        pendingVoice = null
        tts?.stop()
        stopVoice()
    }

    fun cancel() {
        curRid = ""
        hush()
        listening = false
        synchronized(running) { running.forEach { it.cancel(true) }; running.clear() }
        if (busy) send(JSONObject().put("type", "cancel"))
        Overlay.remove()
        busy = false
        MainActivity.refresh()
    }

    @Volatile private var askAgain = 0

    /** Gapirib bo'lgach, yana bir marta tinglaymiz */
    private fun listenAfterTalk() { if (speaking || pendingVoice != null || tts?.isSpeaking == true) main.postDelayed({ listenAfterTalk() }, 300) else listenNow(follow = true) }

    /** Telefonning o'zi bajaradigan buyruq */
    fun runLocal(x: Buyruq.Cmd, text: String) {
        busy = true
        acted = true
        if (curRid.isEmpty()) curRid = UUID.randomUUID().toString().take(8)
        lastAsk = text.ifBlank { x.act }
        val rid = curRid
        if (text.isNotBlank()) Overlay.heard(this, text)
        MainActivity.refresh()
        val f = pool.submit {
            val r = try { Ijro.run(this, x) } catch (_: InterruptedException) { return@submit }
            main.post { if (rid == curRid) { if (r.fix && connected && text.isNotBlank()) askAi(text, r.text) else finishLocal(r, text, x.act) } }
        }
        synchronized(running) { running.removeAll { it.isDone }; running.add(f) }
    }

    /** Chaqirilmasdan aytilgan qisqa buyruq: panel ochilmaydi, darhol bajariladi */
    fun runFree(x: Buyruq.Cmd) {
        if (busy || listening) return
        lastAskVoice = true
        curRid = ""
        runLocal(x, "")
    }

    /** Telefonning o'zi bajarolmadi: AI boshqa yo'l topib bajaradi */
    private fun askAi(text: String, why: String) {
        val rid = UUID.randomUUID().toString().take(8)
        curRid = rid
        busy = true
        lastAsk = text
        Journal.add(this, "AI'ga o'tdi: $why")
        Overlay.status(this, "Boshqa yo'l bilan qilyapman…")
        if (!send(JSONObject().put("type", "ask").put("rid", rid).put("text", text).put("failed", why).put("locked", ListenActivity.locked(this)).put("speak", lastAskVoice || Prefs.speak(this)))) finishLocal(Ijro.Res(why, ok = false, say = true), text, "")
    }

    /** 60 soniya ichida «Ares»siz aytilgan, telefon tushunmagan buyruq: AI'ga (faqat egasining ovozi) */
    fun freeAsk(pcm: ShortArray) {
        askAt = android.os.SystemClock.elapsedRealtime()
        if (busy || listening || !connected) return
        lastAskVoice = true
        askAudio(Heard(Recorder.wav(listOf(pcm)), true, UUID.randomUUID().toString().take(8), false), "suhbat")
    }

    private val MUTE_ACTS = setOf("call", "answer", "hangup", "reject", "speaker", "mic", "lock", "power", "type", "shot", "mute", "stop", "play", "media", "volume", "open", "unlock", "chain")

    private fun finishLocal(r: Ijro.Res, text: String, act: String) {
        busy = false
        curRid = ""
        lastReply = r.text
        lastSay = r.text
        if (text.isNotBlank() || !r.ok || r.say) Overlay.reply(this, r.text, r.ok)
        History.add(this, lastAsk, if (act == "read") "Xabarlarni o'qidim" else r.text, r.ok)
        // xabar matnlari serverga yuborilmaydi
        send(JSONObject().put("type", "done").put("q", lastAsk).put("a", if (act == "read") "Xabarlarni o'qib berdim" else r.text).put("ok", r.ok))
        lastAsk = ""
        MainActivity.refresh()
        Hotword.keep()
        when {
            r.say || !r.ok -> speak(r.text)
            act in MUTE_ACTS -> {}
            // bajardi: gapirmaydi. Musiqa yoki quloqchinda umuman jim, bo'lmasa qisqa signal
            Sound.headset(this) || Device.playing(this) != null || Sound.held != null -> {}
            else -> pool.execute { Sound.chime(false) }
        }
        if (Ijro.waiting() && lastAskVoice) main.postDelayed({ listenAfterTalk() }, 700)
    }

    /** Yondi, shu mikrofonda gap kutilyapti */
    fun prelisten() {
        listening = true
        Log.i(TAG, "tinglash boshlandi (uyg'onish: true, davomi: false)")
        main.post {
            if (Prefs.holdMusic(this)) Sound.hold(this)
            main.removeCallbacks(calm)
            main.postDelayed(calm, 1500)
            Overlay.listening(this)
            MainActivity.refresh()
        }
    }

    /** Yondi, lekin buyruq aytilmadi */
    fun closeEmpty() {
        Hotword.empty = false
        val stopped = !listening
        listening = false
        if (!stopped) Prefs.bump(this, "false")
        Overlay.remove()
        WakeService.resume()
        MainActivity.refresh()
    }

    fun haltAll() { main.post { cancel(); hush() } }

    /** Majburiy ovozli xabar (kim qo'ng'iroq qilyapti, xabar keldi) */
    private fun announce(text: String, then: () -> Unit = {}) {
        if (!ttsReady || busy || listening) return
        lastSay = text
        tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "ares")
        main.postDelayed({ then() }, 500)
    }

    fun callChanged(wasRinging: Boolean, wasActive: Boolean) {
        Journal.add(this, if (Calls.ringing) "qo'ng'iroq kelyapti" else if (Calls.active) "qo'ng'iroq ketyapti" else "qo'ng'iroq tugadi")
        if (Calls.ringing && !wasRinging && Sound.headset(this)) main.postDelayed({ if (Calls.ringing) pool.execute { val w = Calls.who(this); main.post { if (Calls.ringing) announce("$w qo'ng'iroq qilyapti") } } }, 900)
        if (!Calls.ringing && !Calls.active && (wasRinging || wasActive)) main.postDelayed({ Calls.resumeSong(this) }, 2000)
        // panel avval chiqsin: shundan keyin ochilgan mikrofon qo'ng'iroq paytida ham eshitadi
        if (Calls.ringing || Calls.active) { CallBar.show(); Stt.prepare(this) } else CallBar.hide()
        Himoya.check(this)
        main.postDelayed({ WakeService.instance?.reloadAudio() }, 700)
        if (Calls.active) main.postDelayed({ if (Calls.active) Journal.add(this, if (Himoya.mic) "qo'ng'iroqda tinglash to'xtatilgan (telefon quloqda)" else if (WakeService.isDeaf()) "qo'ng'iroqda mikrofon berilmadi: «Qo'yish» tugmasi ishlaydi" else "qo'ng'iroqda ham eshityapman") }, 9_000)
    }

    private var lastMsg = ""
    fun newMessage(m: Xat.Msg) {
        val k = m.sbn.key + m.text
        if (k == lastMsg || System.currentTimeMillis() - m.at > 60_000) return
        lastMsg = k
        pool.execute { try { if (!m.group) { Odam.chat(this, m.from, m.sbn.packageName); Organish.chat(this, m) } } catch (_: Exception) {} }
        val drive = Prefs.drive(this)
        if (m.group || !(drive || Sound.headset(this)) || Calls.isActive(this) || Calls.isRinging()) return
        Xat.last = m.sbn.key
        main.post { announce(if (drive) "${m.from}dan xabar: ${m.text.take(300)}" else "${m.from}dan xabar") { Hotword.keep(20_000) } }
    }

    fun askText(text: String) {
        askAt = android.os.SystemClock.elapsedRealtime()
        Buyruq.parse(text, Holat.now(this))?.takeIf { it.act != "unlock" }?.let { lastAskVoice = false; curRid = ""; runLocal(it, text); return }
        lastAsk = text
        lastAskVoice = false
        busy = true
        MainActivity.refresh()
        val rid = UUID.randomUUID().toString().take(8)
        curRid = rid
        acted = false
        Overlay.heard(this, text)
        if (!send(JSONObject().put("type", "ask").put("rid", rid).put("text", text).put("locked", ListenActivity.locked(this)).put("speak", Prefs.speak(this)))) Overlay.reply(this, "Server bilan aloqa yo'q. Internetni tekshiring.", false)
    }

    /** Ibora eshitildi (yoki tugma bosildi): server javob beruvchini tayyorlab turadi. Ovoz yuborilmaydi. */
    fun woke(phrase: String, p: Float) {
        askAt = android.os.SystemClock.elapsedRealtime()
        Stt.prepare(this) // xotira kam paytda yopilgan bo'lsa, qayta ochiladi
        send(JSONObject().put("type", "woke").put("phrase", phrase).put("p", p.toDouble()).put("locked", ListenActivity.locked(this)))
    }

    @Volatile private var pinRid = ""
    @Volatile private var pinGot = ""
    @Volatile private var pinLatch: java.util.concurrent.CountDownLatch? = null

    /** Qulf oynasi ochiq: PIN'ni aytishini so'raymiz. null — gapirmadi, "" — tushunilmadi */
    fun hearPin(again: Boolean): java.util.concurrent.Future<String?> = pool.submit(java.util.concurrent.Callable<String?> {
        pinning = true
        WakeService.pause()
        try {
            hold(if (again) "Qaytadan ayting" else "PIN'ni ayting")
            say(if (again) "Qaytadan ayting" else "PIN kodni ayting")
            Sound.chime(true)
            Log.i(TAG, "PIN tinglanyapti")
            val mic = Mic.Boost(Mic.open(this), Hotword.gain)
            val h = try { Recorder.record(this, mic, waitMs = 7000, maxMs = 12_000) } finally { mic.close() } ?: return@Callable null
            if (!h.mine) { Log.i(TAG, "PIN: begona ovoz"); return@Callable null } // PIN'ni ham faqat egasi ayta oladi
            val wav = h.wav
            if (Thread.currentThread().isInterrupted) return@Callable null
            val l = java.util.concurrent.CountDownLatch(1)
            pinGot = ""
            pinRid = UUID.randomUUID().toString().take(8)
            pinLatch = l
            if (!send(JSONObject().put("type", "pin").put("rid", pinRid).put("audio", Base64.encodeToString(wav, Base64.NO_WRAP)))) return@Callable null
            l.await(12, TimeUnit.SECONDS)
            pinGot
        } finally {
            pinRid = ""
            pinGot = ""
            pinLatch = null
            pinning = false
            WakeService.resume()
        }
    })

    /** Qisqa gap, tugaguncha kutadi */
    private fun say(text: String) {
        val t = tts
        if (!ttsReady || t == null) return
        val l = java.util.concurrent.CountDownLatch(1)
        ahaLatch = l
        if (t.speak(text, TextToSpeech.QUEUE_FLUSH, null, "aha") == TextToSpeech.SUCCESS) l.await(3500, TimeUnit.MILLISECONDS)
    }

    /** Gap tugashini kutmasdan matnga aylantirishni boshlash (faqat egasining ovozi tasdiqlangach). false — server eski yoki aloqa yo'q */
    fun early(rid: String, wav: ByteArray): Boolean = serverPre && send(JSONObject().put("type", "pre").put("rid", rid).put("audio", Base64.encodeToString(wav, Base64.NO_WRAP)))
    @Volatile private var serverPre = false

    private fun askAudio(h: Heard, phrase: String?) {
        lastAskVoice = true
        if (h.cmd != null && !Ijro.waiting()) { curRid = h.rid; return runLocal(h.cmd, h.said) }
        if (!connected) {
            // internet yo'q: telefonning o'zi tushunganicha bajaradi
            curRid = h.rid
            busy = true
            Overlay.status(this, "Tushunyapman…")
            pool.execute {
                val t = h.said.ifEmpty { Stt.text(pcmOf(h.wav)) ?: "" }
                val p = try { Ijro.answerPending(this, t) } catch (_: InterruptedException) { null }
                val x = if (p == null) Buyruq.near(t, Holat.now(this), free = false) else null
                main.post {
                    if (p != null) finishLocal(p, t, "javob")
                    else if (x != null) runLocal(x, t)
                    else finishLocal(Ijro.Res(if (!Stt.ready()) "Internet yo'q, oflayn tanish paketi hali yuklanmagan" else if (t.isBlank()) "Eshitmadim, qaytaring" else "Internet yo'q. Bu buyruqqa internet kerak", ok = false, say = true), t, "")
                }
            }
            return
        }
        lastAsk = "🎤"
        busy = true
        MainActivity.refresh()
        val rid = h.rid
        curRid = rid
        acted = false
        Overlay.status(this, "Tushunyapman…")
        val o = JSONObject().put("type", "ask").put("rid", rid).put("locked", ListenActivity.locked(this)).put("speak", true)
        if (h.pre) o.put("pre", true) else o.put("audio", Base64.encodeToString(h.wav, Base64.NO_WRAP)).put("mime", "audio/wav").put("ext", "wav")
        if (phrase != null) o.put("wake", phrase)
        if (!send(o)) Overlay.reply(this, "Server bilan aloqa yo'q. Internetni tekshiring.", false)
    }

    private fun pcmOf(wav: ByteArray): ShortArray { val s = java.nio.ByteBuffer.wrap(wav, 44, wav.size - 44).order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer(); return ShortArray(s.remaining()).also { s.get(it) } }

    /** «ARES» eshitildi yoki «Gapirish» bosildi: tinglash → yozish → yuborish */
    @Volatile private var lastAskVoice = false
    /** Hozirgi ish egasining aniq tanilgan ovozi bilan buyurilganmi (ekran paroli faqat shunda ishlatiladi) */
    fun byVoice() = busy && lastAskVoice && Take.margin >= 0.3f
    private var followCount = 0

    /** Javobdan keyin: ovozli suhbat bo'lsa — «ARES»siz yana tinglaymiz (sozlamada yoqilsa, ko'pi bilan 3 marta) */
    private fun scheduleFollow(delayMs: Long) {
        if (!lastAskVoice || !Prefs.follow(this) || followCount >= 3) {
            followCount = 0
            return
        }
        main.removeCallbacks(followRun)
        main.postDelayed(followRun, delayMs)
    }

    private val followRun = Runnable {
        if (!busy && !speaking && pendingVoice == null && player == null && tts?.isSpeaking != true) listenNow(follow = true) else scheduleFollow(800)
    }

    /** Ovozli buyruqqa javob doim ovozda; yozilganiga — sozlamaga qarab */
    private fun voiceOn() = lastAskVoice || Prefs.speak(this)

    /** Suhbat tugagach musiqa davom etadi, qulf ustidagi oyna yopiladi */
    private val calm = object : Runnable {
        override fun run() {
            if (listening || busy || speaking || pendingVoice != null || FingerActivity.open || UnlockActivity.open) { main.postDelayed(this, 700); return }
            Sound.release(this@AresService)
        }
    }

    /** ready — uyg'onish iborasidan keyin to'xtamay aytilgan buyruq (bo'lsa, qayta tinglanmaydi) */
    fun listenNow(follow: Boolean = false, fromWake: Boolean = false, ready: Heard? = null, phrase: String? = null, by: String = "tugma") {
        if (fromWake) listening = false // kutish tinglagichning o'zida tugadi
        if (listening || pinning) return // tinglab turibdi; tugagach tinglagich o'zi davom etadi
        if (follow) followCount++ else followCount = 0
        if (!has(android.Manifest.permission.RECORD_AUDIO)) {
            Overlay.reply(this, "Mikrofon ruxsati yo'q. Ilovani ochib ruxsat bering.", false)
            WakeService.resume()
            return
        }
        if (!Owner.ready(this)) {
            Overlay.reply(this, "Avval ilovada ovozingizni o'rgating. Hozircha yozib so'rang.", false)
            return
        }
        tts?.stop()
        pendingVoice = null
        stopVoice()
        // telefon buyruqni gap tugashi bilan tushundi: signalsiz, musiqani to'xtatmasdan darhol bajaradi
        if (fromWake && ready?.cmd != null && ready.mine && !Ijro.waiting()) {
            Hotword.empty = false
            Sound.release(this)
            WakeService.resume()
            WakeService.quiet(this, 1200, false)
            lastAskVoice = true
            curRid = ready.rid
            val end = Recorder.endAt
            Journal.add(this, "gapdan ${android.os.SystemClock.elapsedRealtime() - end} ms keyin boshladi: ${ready.cmd.act}")
            Overlay.remove()
            return runLocal(ready.cmd, ready.said)
        }
        if (!micInFg) {
            // xizmat mikrofonsiz boshlangan — egasi bosgan paytda mikrofon turini qo'shib ko'ramiz
            try {
                fg(buildNotif(status), fgType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                micInFg = true
            } catch (_: Exception) {
            }
        }
        WakeService.pause()
        listening = true
        if (!Hotword.empty) Log.i(TAG, "tinglash boshlandi (uyg'onish: $fromWake, davomi: $follow)")
        Hotword.empty = false
        MainActivity.refresh()
        if (Prefs.holdMusic(this)) Sound.hold(this)
        main.removeCallbacks(calm)
        main.postDelayed(calm, 1500)
        Overlay.listening(this)
        val lock = getSystemService(android.os.PowerManager::class.java).newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "ARES:gap").apply { acquire(45_000) }
        var wavOut: Heard? = null
        var errOut: String? = null
        val f = object : java.util.concurrent.FutureTask<Unit>(Runnable {
            var wav = ready
            var err: String? = null
            if (wav == null) {
                // signal tugashini kutamiz: o'z ovozi yozuvga tushmasin
                try {
                    if (follow) Thread.sleep(150) else if (Prefs.aha(this)) sayAha() else Sound.chime(true)
                    if (!fromWake) send(JSONObject().put("type", "woke").put("by", if (follow) "suhbat" else by).put("locked", ListenActivity.locked(this)))
                    val mic = Mic.Boost(Mic.open(this, headset = !fromWake || Sound.bt(this)), Hotword.gain)
                    wav = try { Recorder.record(this, mic, waitMs = if (follow) 4500 else 5500, wake = if (fromWake) Hotword.last else null) } finally { mic.close() }
                } catch (_: InterruptedException) { // o'chirildi
                } catch (e: Exception) {
                    err = e.message
                }
            }
            if (wav != null && !Thread.currentThread().isInterrupted) Sound.chime(false)
            wavOut = wav
            errOut = err
        }, Unit) {
            // bekor qilinsa ham, boshlanmay qolsa ham chaqiriladi: mikrofon tinglagichga albatta qaytadi
            override fun done() {
                val wav = wavOut
                val err = errOut
                main.post {
                    if (lock.isHeld) lock.release()
                    val stopped = !listening // «To'xtatish» bosildi
                    listening = false
                    WakeService.resume()
                    WakeService.quiet(this@AresService, 1200, false)
                    when {
                        stopped -> Overlay.remove()
                        wav != null && !wav.mine -> { // begona ovoz: hech narsa yuborilmaydi
                            Prefs.bump(this@AresService, "begona")
                            followCount = 0
                            Overlay.reply(this@AresService, if (Owner.ready(this@AresService)) "Ovozingizni tanimadim" else "Avval ilovada ovozingizni o'rgating", false)
                        }
                        wav != null -> askAudio(wav, if (fromWake) phrase ?: "salom" else null)
                        follow -> { followCount = 0; Overlay.remove() } // suhbat tugadi
                        err != null -> Overlay.reply(this@AresService, "Mikrofon band: $err", false)
                        fromWake -> { Prefs.bump(this@AresService, "false"); Overlay.remove() }
                        else -> Overlay.remove() // tugma tasodifan bosilgan bo'lishi mumkin: gapirmaydi
                    }
                    MainActivity.refresh()
                }
            }
        }
        pool.execute(f)
        synchronized(running) { running.add(f) }
    }

    /** Sozlama o'zgardi: «Salom Ares» tinglagichini (alohida xizmat) yoqish yoki o'chirish */
    fun applyWake() = WakeService.sync(this)

    // ------------------------------------------------------------ ovoz (TTS)
    override fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) return
        val t = tts ?: return
        t.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
            // ARES gapirayotganda «Salom Ares» tinglanmaydi — o'z ovozidan uyg'onmasin
            override fun onStart(id: String?) {
                if (id == "ares") { speaking = true; Fx.mode = Fx.Mode.SPEAK; WakeService.pause() }
            }

            override fun onDone(id: String?) {
                if (id == "aha") ahaLatch?.countDown()
                if (id == "ares") { speaking = false; Fx.mode = Fx.Mode.SHOW; Overlay.keep(1800); WakeService.resume(); WakeService.quiet(this@AresService, 1500, true) }
            }

            @Deprecated("Deprecated in Java")
            override fun onError(id: String?) {
                if (id == "aha") ahaLatch?.countDown()
                if (id == "ares") { speaking = false; WakeService.resume() }
            }

            override fun onStop(id: String?, interrupted: Boolean) {
                if (id == "ares") { speaking = false; WakeService.resume() }
            }
        })
        // ayol ovozi bo'lsa — shuni tanlaymiz («Aha» uchun). Ovozlar ro'yxati sekin keladi —
        // asosiy oqimni band qilmaslik uchun fonda va faqat bir marta so'raymiz.
        pool.execute {
            // o'zbekcha ovoz bo'lmasa — turkcha (lotin yozuvini eng yaqin o'qiydi), u ham bo'lmasa — standart
            for (loc in listOf(Locale("uz", "UZ"), Locale("tr", "TR"), Locale.getDefault())) {
                val r = try { t.setLanguage(loc) } catch (_: Exception) { TextToSpeech.LANG_NOT_SUPPORTED }
                if (r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED) break
            }
            try {
                val lang = t.voice?.locale?.language
                t.voices?.filter { it.locale.language == lang && !it.isNetworkConnectionRequired }
                    ?.firstOrNull { it.name.contains("female", true) || it.features?.any { f -> f.contains("female", true) } == true }
                    ?.let { t.voice = it }
            } catch (_: Exception) {
            }
            ttsReady = true
        }
    }

    @Volatile private var pendingVoice: String? = null
    private var player: android.media.MediaPlayer? = null

    /** ElevenLabs mp3 ni ijro etish (o'qib bo'lguncha «ARES» tinglash to'xtatiladi — o'z ovozini eshitmasin) */
    private fun play(b64: String) {
        if (!voiceOn()) return
        try {
            stopVoice()
            val f = java.io.File(cacheDir, "javob.mp3")
            f.writeBytes(Base64.decode(b64, Base64.DEFAULT))
            WakeService.pause()
            player = android.media.MediaPlayer().apply {
                setAudioAttributes(android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_ASSISTANT).setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH).build())
                setDataSource(f.path)
                setOnCompletionListener { stopVoice(); Overlay.keep(1800) }
                setOnErrorListener { _, _, _ -> stopVoice(); true }
                prepare()
                Overlay.keep(duration.toLong() + 1500)
                start()
                speaking = true
                Fx.mode = Fx.Mode.SPEAK
                meter(audioSessionId)
            }
        } catch (e: Exception) {
            Log.w(TAG, "play: ${e.message}")
            stopVoice()
            speak(lastSay)
        }
    }

    private var vis: android.media.audiofx.Visualizer? = null

    /** Animatsiya javob ovozining haqiqiy balandligiga qarab yuradi */
    private fun meter(session: Int) {
        try {
            vis = android.media.audiofx.Visualizer(session).apply {
                captureSize = android.media.audiofx.Visualizer.getCaptureSizeRange()[0]
                setDataCaptureListener(object : android.media.audiofx.Visualizer.OnDataCaptureListener {
                    override fun onWaveFormDataCapture(v: android.media.audiofx.Visualizer?, w: ByteArray?, r: Int) {
                        if (w == null || w.isEmpty()) return
                        var s = 0
                        for (x in w) s += kotlin.math.abs((x.toInt() and 0xff) - 128)
                        Fx.level = (s / w.size / 34f).coerceIn(0f, 1f)
                    }
                    override fun onFftDataCapture(v: android.media.audiofx.Visualizer?, f: ByteArray?, r: Int) {}
                }, android.media.audiofx.Visualizer.getMaxCaptureRate(), true, false)
                enabled = true
            }
        } catch (_: Throwable) {
            vis = null // telefon bermasa — balandlik ko'rsatilmaydi
        }
    }

    private fun stopVoice() {
        try { vis?.enabled = false; vis?.release() } catch (_: Exception) {}
        vis = null
        if (speaking) { speaking = false; Fx.level = 0f; Fx.mode = Fx.Mode.SHOW }
        val p = player
        player = null
        if (p != null) {
            try { p.stop() } catch (_: Exception) {}
            p.release()
            WakeService.resume()
            WakeService.quiet(this, 1500, true)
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
        if (!voiceOn() || !ttsReady) return
        val clean = text.replace(Regex("[*_`#>|\\[\\]]"), " ").replace(Regex("https?://\\S+"), "havola").take(1200)
        tts?.setSpeechRate(0.95f) // biroz sekinroq — o'zbekcha so'zlar aniqroq eshitiladi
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
        /** Egasi oxirgi marta buyruq bergan payt */
        @Volatile var askAt = 0L
        const val TAG = "ARES"
        const val NOTIF_ID = 7
        const val ACTION_LISTEN = "uz.ares.LISTEN"
        const val ACTION_WAKE_CHANGED = "uz.ares.WAKE"
        const val ACTION_RECONNECT = "uz.ares.RECONNECT"
        const val ACTION_CANCEL = "uz.ares.CANCEL"
        @Volatile var instance: AresService? = null
        /** «PIN'ni ayting» deb tinglanyapti */
        @Volatile var pinning = false
            private set
        @Volatile private var pinHint: String? = null
        @Volatile private var pinAt = 0L
        /** Buyruq bilan birga aytilgan PIN: bir marta olinadi, 30 soniyadan keyin yaroqsiz */
        fun takePin(): String? = pinHint?.takeIf { android.os.SystemClock.elapsedRealtime() - pinAt < 30_000 }.also { pinHint = null }
        @Volatile var status: String = "To'xtagan"
        @Volatile var lastReply: String = ""
        /** Ovoz bilan o'qish uchun matn (server «say_local» yuborsa — o'sha) */
        @Volatile var lastSay: String = ""

        /** «Salom Ares» statistikasi: uyg'ondi / rad etildi sabablari bo'yicha */
        fun wakeStats(c: Context): JSONObject {
            val o = JSONObject()
            for (k in Prefs.STATS) o.put(k, Prefs.stat(c, k))
            return o
        }
        @Volatile var busy = false
        @Volatile var listening = false
        /** Javob ovozda o'qilyapti */
        @Volatile var speaking = false
        /** Ovoz o'qilyapti yoki yo'lda */
        val talking: Boolean get() = speaking || instance?.pendingVoice != null
        @Volatile var lastAsk = ""
        @Volatile var serverTts = false
        @Volatile var voiceNote = ""
        val notifQueue = ArrayDeque<JSONObject>()

        fun queueNotif(o: JSONObject) = synchronized(notifQueue) {
            notifQueue.addLast(o)
            while (notifQueue.size > 300) notifQueue.removeFirst()
        }

        /** Fon rejimi o'chirildi — ikkala xizmat ham to'xtaydi */
        fun stopAll(c: Context) {
            c.stopService(Intent(c, WakeService::class.java))
            c.stopService(Intent(c, AresService::class.java))
            status = "To'xtatilgan"
        }

        /** Oyna ko'rinib turganda: mikrofon huquqi bilan */
        fun open(c: Context) = try { c.startForegroundService(Intent(c, AresService::class.java).putExtra("open", true)); Unit } catch (_: Exception) {}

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
