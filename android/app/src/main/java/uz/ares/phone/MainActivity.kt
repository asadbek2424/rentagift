package uz.ares.phone

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** Asosiy oyna: ulash, ruxsatlar, gapirish/yozish, sozlamalar. Matnlar — o'zbekcha. */
class MainActivity : Activity() {
    private lateinit var col: LinearLayout
    private val main = Handler(Looper.getMainLooper())
    private val GOLD = Color.parseColor("#ffb547")
    private val CYAN = Color.parseColor("#38c6ff")
    private val BG = Color.parseColor("#070a12")
    private val CARD = Color.parseColor("#101624")
    private val DIM = Color.parseColor("#9aa4b2")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        window.statusBarColor = BG
        window.navigationBarColor = BG
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(22), dp(18), dp(40))
        }
        setContentView(ScrollView(this).apply {
            setBackgroundColor(BG)
            addView(col)
        })
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(i: Intent?) {
        // «Yordamchi» sifatida chaqirildi — darhol tinglaymiz
        if (i?.action == Intent.ACTION_ASSIST || i?.action == Intent.ACTION_VOICE_COMMAND) {
            if (Prefs.paired(this)) AresService.start(this, AresService.ACTION_LISTEN)
        }
    }

    override fun onStart() {
        super.onStart()
        if (Prefs.paired(this)) AresService.start(this)
    }

    override fun onResume() {
        super.onResume()
        // ilova ochiq — Android mikrofon xizmatini boshlashga ruxsat beradigan payt
        WakeService.sync(this)
        render()
        main.removeCallbacks(ticker)
        main.postDelayed(ticker, 5000)
    }

    override fun onPause() {
        main.removeCallbacks(ticker)
        super.onPause()
    }

    override fun onStop() {
        // fon rejimi o'chiq — ilova yopilganda ARES ham to'xtaydi
        if (!Prefs.background(this) && !isChangingConfigurations) AresService.stopAll(this)
        super.onStop()
    }

    /** Batareya va holat raqamlarini ochiq paytda har 5 s yangilash */
    private val ticker = object : Runnable {
        override fun run() {
            if (currentFocus !is EditText) render()
            main.postDelayed(this, 5000)
        }
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        super.onDestroy()
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    // ------------------------------------------------------------ ko'rinish
    private var lastSig = ""

    private fun render() {
        col.removeAllViews()
        header()
        if (!Prefs.paired(this)) pairCard() else {
            talkCard()
            backgroundCard()
            settingsCard()
        }
        permsCard()
        updateCard()
    }

    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(14), dp(16), dp(14))
        background = GradientDrawable().apply {
            cornerRadius = dp(18).toFloat()
            setColor(CARD)
            setStroke(dp(1), Color.parseColor("#1e2840"))
        }
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) }
        col.addView(this)
    }

    private fun text(parent: LinearLayout, s: String, size: Float = 15f, color: Int = Color.WHITE, bold: Boolean = false): TextView =
        TextView(this).apply {
            text = s
            textSize = size
            setTextColor(color)
            if (bold) typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(3), 0, dp(3))
            parent.addView(this)
        }

    private fun button(parent: LinearLayout, s: String, primary: Boolean = false, onClick: () -> Unit): Button =
        Button(this).apply {
            text = s
            isAllCaps = false
            setTextColor(if (primary) Color.BLACK else Color.WHITE)
            background = GradientDrawable().apply {
                cornerRadius = dp(14).toFloat()
                setColor(if (primary) GOLD else Color.parseColor("#1b2336"))
            }
            setOnClickListener { onClick() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) }
            parent.addView(this)
        }

    private fun header() {
        val row = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        row.addView(android.widget.ImageView(this).apply {
            setImageResource(R.drawable.ares_logo)
            scaleType = android.widget.ImageView.ScaleType.CENTER_CROP
            clipToOutline = true
            outlineProvider = object : android.view.ViewOutlineProvider() {
                override fun getOutline(v: View, o: android.graphics.Outline) = o.setRoundRect(0, 0, v.width, v.height, dp(12).toFloat())
            }
            layoutParams = LinearLayout.LayoutParams(dp(48), dp(48)).apply { marginEnd = dp(12) }
        })
        val t = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        text(t, "ARES", 24f, GOLD, true).letterSpacing = 0.2f
        text(t, AresService.status, 13f, if (AresService.status.contains("✓")) CYAN else DIM)
        row.addView(t)
        col.addView(row)
    }

    private fun pairCard() {
        val c = card()
        text(c, "Telefonni ARES'ga ulash", 17f, GOLD, true)
        text(c, "Telegram'da botga /telefon yozing → «Ulash kaliti» → kalitni shu yerga qo'ying (10 daqiqa amal qiladi).", 14f, DIM)
        val input = EditText(this).apply {
            hint = "ARES-XXXXXXXX@manzil"
            setHintTextColor(Color.parseColor("#55607a"))
            setTextColor(Color.WHITE)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            isSingleLine = true
        }
        c.addView(input)
        val err = text(c, "", 13f, Color.parseColor("#ff6b6b"))
        button(c, "Ulash", true) { pair(input.text.toString().trim(), err) }
    }

    private fun pair(key: String, err: TextView) {
        val at = key.lastIndexOf('@')
        if (!key.uppercase().startsWith("ARES-") || at < 6) {
            err.text = "Kalit «ARES-…@…» ko'rinishida bo'lishi kerak"
            return
        }
        val code = key.substring(0, at)
        val host = key.substring(at + 1).trim().removePrefix("https://").removeSuffix("/")
        if (!Regex("^[a-zA-Z0-9.-]+(:\\d+)?$").matches(host)) {
            err.text = "Manzil noto'g'ri"
            return
        }
        err.setTextColor(DIM)
        err.text = "Ulanmoqda…"
        thread {
            val msg = try {
                val body = JSONObject().put("code", code).put("name", "${Build.MANUFACTURER} ${Build.MODEL}")
                    .put("info", JSONObject().put("android", Build.VERSION.RELEASE).put("app", BuildConfigInfo.versionName(this)))
                val req = Request.Builder().url("https://$host/phone/pair").post(body.toString().toRequestBody("application/json".toMediaType())).build()
                OkHttpClient.Builder().callTimeout(30, TimeUnit.SECONDS).build().newCall(req).execute().use { r ->
                    val j = try { JSONObject(r.body?.string() ?: "{}") } catch (e: Exception) { JSONObject() }
                    if (r.isSuccessful && j.optString("token").length > 20) {
                        Prefs.save(this, host, j.getString("token"))
                        null
                    } else j.optString("error", "Xato (${r.code})")
                }
            } catch (e: Exception) {
                "Server bilan aloqa yo'q: ${e.message}"
            }
            main.post {
                if (msg == null) {
                    AresService.instance?.reconnect() ?: AresService.start(this)
                    askBasics()
                    render()
                } else {
                    err.setTextColor(Color.parseColor("#ff6b6b"))
                    err.text = msg
                }
            }
        }
    }

    private fun talkCard() {
        val c = card()
        val mic = button(c, "🎤  Gapirish", true) { AresService.start(this, AresService.ACTION_LISTEN) }
        mic.textSize = 18f
        mic.minHeight = dp(58)
        if (AresService.busy) button(c, "⏹  To'xtatish") { AresService.instance?.cancel() }
        val row = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) }
        }
        val input = EditText(this).apply {
            hint = "Yoki yozing…"
            setHintTextColor(Color.parseColor("#55607a"))
            setTextColor(Color.WHITE)
            imeOptions = EditorInfo.IME_ACTION_SEND
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        }
        val send = {
            val t = input.text.toString().trim()
            if (t.isNotEmpty()) {
                val s = AresService.instance
                if (s == null) AresService.start(this) else s.askText(t)
                input.setText("")
            }
        }
        input.setOnEditorActionListener { _, id, _ -> if (id == EditorInfo.IME_ACTION_SEND) { send(); true } else false }
        row.addView(input)
        row.addView(Button(this).apply {
            text = "➤"
            setOnClickListener { send() }
        })
        c.addView(row)
        if (AresService.lastReply.isNotBlank()) {
            text(c, "Oxirgi javob:", 12f, DIM)
            text(c, AresService.lastReply.take(1500), 15f)
        }
    }

    private fun settingsCard() {
        val c = card()
        text(c, "Sozlamalar", 16f, GOLD, true)
        text(c, when {
            AresService.voiceNote.isNotBlank() -> "Ovoz: telefon ovozi — ${AresService.voiceNote}"
            AresService.serverTts -> "Ovoz: ElevenLabs (o'zbekcha)"
            else -> "Ovoz: telefon ovozi (serverda ElevenLabs kaliti yo'q)"
        }, 12f, DIM)
        c.addView(Switch(this).apply {
            text = "Suhbat rejimi (javobdan keyin «ARES»siz tinglash)"
            setTextColor(Color.WHITE)
            isChecked = Prefs.follow(this@MainActivity)
            setOnCheckedChangeListener { _, on -> Prefs.setFollow(this@MainActivity, on) }
        })
        c.addView(Switch(this).apply {
            text = "«ARES» deganda «Aha» deyish"
            setTextColor(Color.WHITE)
            isChecked = Prefs.aha(this@MainActivity)
            setOnCheckedChangeListener { _, on -> Prefs.setAha(this@MainActivity, on) }
        })
        c.addView(Switch(this).apply {
            text = "Javobni ovoz bilan o'qish (o'chiq — faqat ekranda)"
            setTextColor(Color.WHITE)
            isChecked = Prefs.speak(this@MainActivity)
            setOnCheckedChangeListener { _, on -> Prefs.setSpeak(this@MainActivity, on) }
        })
        button(c, "Qayta ulanish") { AresService.start(this, AresService.ACTION_RECONNECT) }
        button(c, "Telefonni ARES'dan uzish") {
            AlertDialog.Builder(this).setTitle("Uzilsinmi?").setMessage("ARES bu telefonni boshqara olmaydi. Qayta ulash uchun yangi kalit kerak bo'ladi.")
                .setPositiveButton("Uzish") { _, _ ->
                    Prefs.clear(this)
                    AresService.stopAll(this)
                    AresService.status = "Ulanmagan"
                    render()
                }.setNegativeButton("Bekor", null).show()
        }
    }

    // ------------------------------------------------------------ fon rejimi
    private fun switch(c: LinearLayout, label: String, on: Boolean, cb: (Boolean) -> Unit) {
        c.addView(Switch(this).apply {
            text = label
            setTextColor(Color.WHITE)
            isChecked = on
            setPadding(0, dp(6), 0, dp(6))
            setOnCheckedChangeListener { _, v -> cb(v) }
        })
    }

    private fun row(c: LinearLayout, label: String, value: String, ok: Boolean?, fixLabel: String? = null, fix: (() -> Unit)? = null) {
        val r = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(4), 0, dp(2))
        }
        val t = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        }
        text(t, label, 12f, DIM)
        text(t, value, 15f, when (ok) { true -> CYAN; false -> Color.parseColor("#ff8a65"); null -> Color.WHITE })
        r.addView(t)
        if (fixLabel != null && fix != null) r.addView(Button(this).apply {
            text = fixLabel
            isAllCaps = false
            setOnClickListener { fix() }
        })
        c.addView(r)
    }

    private fun dur(ms: Long): String {
        val m = ms / 60_000
        return if (m < 60) "$m daq" else "${m / 60} soat ${m % 60} daq"
    }

    private fun backgroundCard() {
        val c = card()
        text(c, "Fon rejimi", 16f, GOLD, true)
        switch(c, "Fon rejimi (ilova yopiq bo'lsa ham ishlaydi)", Prefs.background(this)) { on ->
            Prefs.setBackground(this, on)
            if (on) AresService.start(this)
            WakeService.sync(this)
            render()
        }
        switch(c, "Ovozli uyg'otish — «Hey ARES»", Prefs.wake(this)) { on ->
            Prefs.setWake(this, on)
            if (on && !has(Manifest.permission.RECORD_AUDIO)) askBasics()
            WakeService.sync(this)
            render()
        }
        switch(c, "Ekran o'chiq paytda ham tinglash (o'chirsangiz — batareya tejaladi)", Prefs.screenOffListen(this)) { on ->
            Prefs.setScreenOffListen(this, on)
            WakeService.instance?.applyScreen()
            render()
        }

        val micOk = has(Manifest.permission.RECORD_AUDIO)
        row(c, "Mikrofon ruxsati", if (micOk) "Berilgan" else "Berilmagan", micOk, if (micOk) null else "Ruxsat") { askBasics() }
        val pm = getSystemService(PowerManager::class.java)
        val battOk = pm.isIgnoringBatteryOptimizations(packageName)
        row(c, "Batareya optimallashtirish", if (battOk) "ARES uchun o'chirilgan ✓" else "Yoqilgan — tizim ARES'ni uxlatishi mumkin", battOk, if (battOk) null else "O'chirish") {
            open(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        }

        val svcOn = AresService.instance != null
        row(c, "Aloqa xizmati", if (svcOn) "Ishlayapti" else "To'xtatilgan", svcOn)
        val (wakeText, wakeOk) = when {
            !Prefs.wake(this) || !Prefs.background(this) -> "To'xtatilgan (o'chirilgan)" to null
            !micOk -> "To'xtatilgan — mikrofon ruxsati kerak" to false
            WakeService.state == WakeService.State.RUNNING && WakeService.running() -> "Ishlayapti 🎤" to true
            WakeService.state == WakeService.State.RUNNING -> Hotword.state to null
            WakeService.state == WakeService.State.BLOCKED -> "To'xtatilgan — Android fonda ruxsat bermadi" to false
            else -> "To'xtatilgan" to false
        }
        row(c, "«Hey ARES» tinglash", wakeText, wakeOk,
            if (WakeService.want(this) && WakeService.instance == null) "Yoqish" else null) { WakeService.sync(this); render() }

        // batareya sarfi — faqat o'lchangan raqamlar
        text(c, "Batareya sarfi", 14f, GOLD, true).setPadding(0, dp(10), 0, dp(2))
        val st = WakeService.Stats
        val now = android.os.SystemClock.elapsedRealtime()
        if (st.since > 0) {
            val up = now - st.since
            val cpu = android.os.Process.getElapsedCpuTime() - st.cpuAtStart
            val pct = if (up > 0) cpu * 100.0 / up else 0.0
            text(c, "Tinglash davomiyligi: ${dur(up)}  •  uyg'otishlar: ${st.wakes}", 13f)
            text(c, "ARES protsessor vaqti: ${cpu / 1000} s (${String.format(java.util.Locale.US, "%.1f", pct)}% vaqt)", 13f)
            val b = WakeService.Stats.battery(this)
            if (b >= 0 && st.batteryAtStart >= 0) {
                val charging = WakeService.Stats.charging(this)
                text(c, "Batareya: ${st.batteryAtStart}% → $b%" + (if (charging) " (zaryadlanmoqda)" else "") + " — bu butun telefon sarfi, faqat ARES emas", 12f, DIM)
            }
        } else {
            text(c, if (st.lastDuration > 0) "Tinglash o'chiq. Oxirgi seans: ${dur(st.lastDuration)}" else "Tinglash o'chiq — sarf yo'q", 13f, DIM)
        }
        text(c, "Ilovalar bo'yicha aniq foizni Android o'zi hisoblaydi:", 12f, DIM)
        button(c, "Tizimdagi batareya sarfini ochish") { open(Intent(Intent.ACTION_POWER_USAGE_SUMMARY)) }
    }

    // ------------------------------------------------------------ ruxsatlar
    private fun has(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    private fun askBasics() {
        val want = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33) want += Manifest.permission.POST_NOTIFICATIONS
        val need = want.filter { !has(it) }
        if (need.isNotEmpty()) requestPermissions(need.toTypedArray(), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        render()
        WakeService.sync(this)
    }

    private fun permsCard() {
        val c = card()
        text(c, "Ruxsatlar", 16f, GOLD, true)
        text(c, "Har biri ARES nimadir qila olishi uchun. Hech biri majburiy emas.", 13f, DIM)
        val mediaOk = if (Build.VERSION.SDK_INT >= 33) has(Manifest.permission.READ_MEDIA_IMAGES) else has(Manifest.permission.READ_EXTERNAL_STORAGE)
        val fileOk = Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager()
        val locOk = has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION)
        val pm = getSystemService(PowerManager::class.java)
        val rows = listOf(
            Perm("Mikrofon va bildirishnoma", "ovozli buyruq, «ARES» so'zi", has(Manifest.permission.RECORD_AUDIO) && (Build.VERSION.SDK_INT < 33 || has(Manifest.permission.POST_NOTIFICATIONS))) { askBasics() },
            Perm("Maxsus imkoniyatlar", "ekranni o'qish, bosish, yozish, ilova ochish, skrinshot", AresAccessibility.instance != null) {
                open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            },
            Perm("Bildirishnomalarga kirish", "kelgan xabarlarni o'qish", AresNotificationListener.enabled(this)) {
                open(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            },
            Perm("Barcha fayllar", "fayllarni ko'rish va ARES'ga olish", fileOk) {
                if (Build.VERSION.SDK_INT >= 30) open(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName")))
            },
            Perm("Rasm va videolar", "oxirgi suratlar", mediaOk) {
                requestPermissions(if (Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO) else arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE), 2)
            },
            Perm("Kontaktlar", "«Doniyor akaga yoz» — ismi bo'yicha topish (ro'yxat telefondan chiqmaydi)", has(Manifest.permission.READ_CONTACTS)) {
                requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS), 5)
            },
            Perm("Joylashuv", "qayerdaligingiz (so'ralganda)", locOk) {
                requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 3)
            },
            Perm("Joylashuv — har doim", "ilova yopiq bo'lsa ham", has(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) {
                if (!locOk) toastLike("Avval «Joylashuv»ni yoqing") else requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), 4)
            },
            Perm("Tizim sozlamalari", "ekran yorqinligini o'zgartirish", Settings.System.canWrite(this)) {
                open(Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:$packageName")))
            },
            Perm("Boshqa ilovalar ustida", "ARES paneli (Maxsus imkoniyatlar yoqilsa shart emas)", Settings.canDrawOverlays(this)) {
                open(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
            },
            Perm("Batareya tejashdan chiqarish", "fonda uzilib qolmasligi uchun", pm.isIgnoringBatteryOptimizations(packageName)) {
                open(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            },
            Perm("Yangilanishlarni o'rnatish", "avto-yangilanish uchun", packageManager.canRequestPackageInstalls()) {
                open(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            },
        )
        for (p in rows) {
            val r = LinearLayout(this).apply {
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(8), 0, dp(4))
            }
            val t = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
            }
            text(t, (if (p.ok) "✓  " else "○  ") + p.title, 15f, if (p.ok) CYAN else Color.WHITE)
            text(t, p.why, 12f, DIM)
            r.addView(t)
            if (!p.ok) r.addView(Button(this).apply {
                text = "Yoqish"
                isAllCaps = false
                setOnClickListener { p.fix() }
            })
            c.addView(r)
        }
        if (Build.VERSION.SDK_INT >= 33 && (AresAccessibility.instance == null || !AresNotificationListener.enabled(this))) {
            text(c, "Android 13+: «Maxsus imkoniyatlar» yoki «Bildirishnomalarga kirish» kulrang bo'lsa — «Ilova haqida» → ⋮ (yuqori o'ng burchak) → «Cheklangan sozlamalarga ruxsat berish», keyin qayta urining.", 13f, GOLD)
            button(c, "Ilova haqida") { open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))) }
        }
    }

    private class Perm(val title: String, val why: String, val ok: Boolean, val fix: () -> Unit)

    private fun open(i: Intent) {
        try {
            startActivity(i)
        } catch (e: Exception) {
            try {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            } catch (_: Exception) {
            }
        }
    }

    private fun toastLike(s: String) = android.widget.Toast.makeText(this, s, android.widget.Toast.LENGTH_SHORT).show()

    private fun updateCard() {
        val c = card()
        text(c, "Versiya ${BuildConfigInfo.versionName(this)}", 14f, DIM)
        if (Updater.state.isNotBlank()) text(c, Updater.state, 13f, CYAN)
        button(c, "Yangilanishni tekshirish") { Updater.check(this, true) }
    }

    companion object {
        @Volatile private var current: WeakReference<MainActivity>? = null

        /** Holat o'zgarganda (xizmat, tinglash, yangilanish) oynani yangilash — istalgan oqimdan */
        fun refresh() {
            val a = current?.get() ?: return
            a.main.post {
                if (a.isDestroyed || a.isFinishing) return@post
                // yozish maydoni fokusda bo'lsa qayta chizmaymiz — matn o'chib ketmasin
                val sig = AresService.status + WakeService.state + WakeService.running() + AresService.busy + AresService.voiceNote + Hotword.state + Updater.state + AresService.lastReply + (AresAccessibility.instance != null)
                if (sig == a.lastSig) return@post
                a.lastSig = sig
                if (a.currentFocus is EditText && (a.currentFocus as EditText).text.isNotEmpty()) return@post
                a.render()
            }
        }

        @Suppress("unused")
        fun ctx(): Context? = current?.get()
    }
}
