package uz.ares.phone

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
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
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** Asosiy oyna: Bosh sahifa, Tarix, Sozlamalar, Ruxsatlar. Matnlar — o'zbekcha. */
class MainActivity : Activity() {
    private lateinit var col: LinearLayout
    private lateinit var scroll: ScrollView
    private lateinit var nav: LinearLayout
    private val main = Handler(Looper.getMainLooper())
    private val BLUE = Color.parseColor("#2f8bff")
    private val CYAN = Color.parseColor("#5fc4ff")
    private val GOLD = Color.parseColor("#8fd3ff")
    private val GREEN = Color.parseColor("#3ddc84")
    private val BG = Color.parseColor("#050a18")
    private val CARD = Color.parseColor("#0b1430")
    private val STROKE = Color.parseColor("#1d3370")
    private val DIM = Color.parseColor("#93a3c4")
    private var tab = 0
    private var focusInput = false

    override fun onCreate(savedInstanceState: Bundle?) {
        restored = savedInstanceState != null
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        window.statusBarColor = BG
        window.navigationBarColor = BG
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(18), dp(18), dp(24))
        }
        scroll = ScrollView(this).apply {
            addView(col)
            layoutParams = LinearLayout.LayoutParams(-1, 0, 1f)
        }
        nav = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(6), dp(6), dp(6), dp(6))
            background = GradientDrawable().apply {
                cornerRadius = dp(28).toFloat()
                setColor(CARD)
                setStroke(dp(1), STROKE)
            }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { setMargins(dp(14), dp(4), dp(14), dp(12)) }
        }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(Color.parseColor("#07122e"), BG, BG))
            addView(scroll)
            addView(nav)
        })
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(i: Intent?) {
        // QR yoki havola: ares://ulash?kod=ARES-…@manzil
        val d = i?.data
        // ilova qayta tiklanganda eski havola yana so'ramasin
        val old = restored || (i?.flags ?: 0) and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        restored = false
        if (!old && i?.action == Intent.ACTION_VIEW && d?.scheme == "ares" && d.host == "ulash") {
            i.data = null // oyna qayta yaralsa, ikkinchi marta so'ralmasin
            val key = (d.getQueryParameter("kod") ?: "").trim()
            main.post { askPair(key) }
        }
        // «Yordamchi» sifatida chaqirildi — darhol tinglaymiz
        if (i?.action == Intent.ACTION_ASSIST || i?.action == Intent.ACTION_VOICE_COMMAND) {
            if (Prefs.paired(this)) {
                val by = if (i.action == Intent.ACTION_VOICE_COMMAND) "naushnik tugmasi" else "telefon tugmasi"
                val s = AresService.instance
                if (s != null) {
                    s.listenNow(by = by)
                    moveTaskToBack(true) // musiqa yoki boshqa ilova ustini yopmasin
                } else AresService.start(this, AresService.ACTION_LISTEN)
            }
        }
        // paneldagi ⌨ tugmasi — yozish maydoni ochiladi
        if (i?.getBooleanExtra(EXTRA_TYPE, false) == true) {
            tab = 0
            focusInput = true
            if (::col.isInitialized) render()
        }
    }

    override fun onStart() {
        super.onStart()
        if (Prefs.paired(this)) AresService.start(this)
    }

    override fun onResume() {
        super.onResume()
        // ilova ochiq — Android mikrofon xizmatini boshlashga ruxsat beradigan payt
        AresService.open(this)
        WakeService.sync(this, true)
        Stt.prepare(applicationContext)
        Quloqchin.listen()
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

    private var touchedAt = 0L
    override fun dispatchTouchEvent(e: android.view.MotionEvent): Boolean { touchedAt = android.os.SystemClock.uptimeMillis(); return super.dispatchTouchEvent(e) }

    /** Sozlamalar sahifasida batareya raqamlarini har 5 s yangilash */
    private val ticker = object : Runnable {
        override fun run() {
            // barmoq ekranda turganda qayta chizilsa, bosish yo'qolib ketadi
            if (tab == 2 && currentFocus !is EditText && android.os.SystemClock.uptimeMillis() - touchedAt > 1500) render()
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
    private var renders = 0
    private var restored = false

    private fun render() {
        renders++
        if (renders % 20 == 0) android.util.Log.i(AresService.TAG, "chizildi: $renders")
        val y = scroll.scrollY
        col.removeAllViews()
        header()
        when (tab) {
            0 -> if (!Prefs.paired(this)) pairCard() else home()
            1 -> history()
            2 -> settingsTab()
            else -> {
                permsCard()
                updateCard()
            }
        }
        buildNav()
        scroll.post { scroll.scrollTo(0, y) }
    }

    private fun go(t: Int) {
        if (tab == t) return
        tab = t
        render()
        scroll.post { scroll.scrollTo(0, 0) }
    }

    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(14), dp(16), dp(14))
        background = GradientDrawable().apply {
            cornerRadius = dp(22).toFloat()
            setColor(CARD)
            setStroke(dp(1), STROKE)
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
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                cornerRadius = dp(18).toFloat()
                if (primary) colors = intArrayOf(Color.parseColor("#3a9bff"), Color.parseColor("#1550d6"))
                else {
                    setColor(Color.parseColor("#0e1a3a"))
                    setStroke(dp(1), STROKE)
                }
            }
            setOnClickListener { onClick() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) }
            parent.addView(this)
        }

    private fun icon(res: Int, size: Int, tint: Int = Color.WHITE) = ImageView(this).apply {
        setImageResource(res)
        setColorFilter(tint)
        layoutParams = LinearLayout.LayoutParams(dp(size), dp(size))
    }

    private fun dot(color: Int) = View(this).apply {
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(color) }
        layoutParams = LinearLayout.LayoutParams(dp(9), dp(9)).apply { marginEnd = dp(7) }
    }

    private fun squareBtn(res: Int, onClick: () -> Unit) = ImageView(this).apply {
        setImageResource(res)
        setColorFilter(Color.WHITE)
        setPadding(dp(12), dp(12), dp(12), dp(12))
        background = GradientDrawable().apply {
            cornerRadius = dp(16).toFloat()
            setColor(Color.parseColor("#0e1a3a"))
            setStroke(dp(1), STROKE)
        }
        layoutParams = LinearLayout.LayoutParams(dp(50), dp(50)).apply { marginStart = dp(10) }
        setOnClickListener { onClick() }
    }

    private fun listen() {
        if (!Prefs.paired(this)) return
        val s = AresService.instance
        if (s != null) s.listenNow() else AresService.start(this, AresService.ACTION_LISTEN)
    }

    private fun connected() = AresService.status.contains("✓")

    private fun header() {
        val row = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        row.addView(OrbView(this).apply {
            mode = OrbView.Mode.LOGO
            layoutParams = LinearLayout.LayoutParams(dp(50), dp(50)).apply { marginEnd = dp(10) }
        })
        val t = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        }
        text(t, "ARES", 26f, Color.WHITE, true).apply { letterSpacing = 0.06f; setPadding(0, 0, 0, 0) }
        val st = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        val ok = connected()
        st.addView(dot(if (ok) GREEN else Color.parseColor("#ffab40")))
        text(st, if (ok || !Prefs.paired(this)) "AI Yordamching" else AresService.status, 13f, DIM).apply { maxLines = 1; setPadding(0, 0, 0, 0) }
        t.addView(st)
        row.addView(t)
        if (Prefs.paired(this)) row.addView(squareBtn(R.drawable.ic_sparkle) { listen() })
        row.addView(squareBtn(R.drawable.ic_gear) { go(2) })
        col.addView(row)
    }

    private fun buildNav() {
        nav.removeAllViews()
        val items = listOf(Triple(R.drawable.ic_home, "Bosh sahifa", 0), Triple(R.drawable.ic_clock, "Tarix", 1), Triple(R.drawable.ic_gear, "Sozlamalar", 2), Triple(R.drawable.ic_shield, "Ruxsatlar", 3))
        for ((ic, label, i) in items) {
            val sel = tab == i
            val b = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setPadding(0, dp(8), 0, dp(8))
                layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                if (sel) background = GradientDrawable().apply {
                    cornerRadius = dp(22).toFloat()
                    colors = intArrayOf(Color.parseColor("#163a8a"), Color.parseColor("#0d2560"))
                    setStroke(dp(1), Color.parseColor("#3d8bff"))
                }
                setOnClickListener { go(i) }
            }
            b.addView(icon(ic, 24, if (sel) CYAN else Color.parseColor("#c9d3ea")))
            b.addView(TextView(this).apply {
                text = label
                textSize = 12f
                setTextColor(if (sel) CYAN else Color.parseColor("#c9d3ea"))
                gravity = Gravity.CENTER
                setPadding(0, dp(3), 0, 0)
            })
            nav.addView(b)
        }
    }

    // ------------------------------------------------------------ bosh sahifa
    private fun home() {
        // orb — bosilsa tinglaydi
        col.addView(OrbView(this).apply {
            mode = when {
                AresService.listening -> OrbView.Mode.LISTEN
                AresService.busy -> OrbView.Mode.THINK
                else -> OrbView.Mode.IDLE
            }
            layoutParams = LinearLayout.LayoutParams(-1, dp(190)).apply { topMargin = dp(6) }
            setOnClickListener { listen() }
        })
        col.addView(TextView(this).apply {
            text = "Salom ARES"
            textSize = 32f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
        })
        val wakeOn = WakeService.state == WakeService.State.RUNNING && WakeService.running()
        val (st, color) = when {
            AresService.listening -> "Eshityapman…" to GREEN
            AresService.busy -> "O'ylayapman…" to CYAN
            !Owner.ready(this) -> "Avval ovozingizni o'rgating" to Color.parseColor("#ffab40")
            wakeOn -> "Men tinglayapman…" to GREEN
            Prefs.wake(this) && WakeService.state == WakeService.State.RUNNING -> Hotword.state to CYAN
            !Prefs.wake(this) -> "Ovozli uyg'otish o'chiq — orbni bosing" to DIM
            else -> "Tinglash to'xtatilgan — Sozlamalarni oching" to Color.parseColor("#ffab40")
        }
        val sr = LinearLayout(this).apply { gravity = Gravity.CENTER; setPadding(0, dp(2), 0, dp(4)) }
        sr.addView(dot(color))
        text(sr, st, 16f, Color.parseColor("#c9d3ea"))
        col.addView(sr)
        if (!Owner.ready(this)) button(col, "Ovozimni o'rgatish (2 daqiqa)", true) { go2(EnrollActivity::class.java) }
        if (Owner.ready(this) && Prefs.wake(this)) sleepCard()
        if (AresService.busy) button(col, "⏹  To'xtatish") { AresService.instance?.cancel() }
        inputPill()
        replyCard()
        quickSettings()
        actionsRow()
    }

    /** Tinglash uxlab qolmasligi uchun yetishmayotgan ruxsatlar (hammasi yoqilgan bo'lsa ko'rinmaydi) */
    private fun sleepCard() {
        val pm = getSystemService(PowerManager::class.java)
        val auto = if (Alive.xiaomi()) Alive.autostart(this) else true
        val l = listOf(
            Perm("Asosiy yordamchi", "ekran o'chiq turganda ham mikrofon ishlaydi", AresAssistant.chosen(this)) { open(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS)) },
            Perm("Maxsus imkoniyatlar", "telefon ARES'ni o'chirib qo'ysa, o'zi tiklanadi", AresAccessibility.instance != null) { open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) },
            Perm("Batareya cheklovsiz", "telefon ARES'ni uxlatmaydi", pm.isIgnoringBatteryOptimizations(packageName)) { open(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))) },
            Perm("Avtozapusk", if (auto == null) "yoqilganini tekshirib qo'ying" else "o'chirilsa, o'zi qayta yonadi", auto == true) { open(Intent().setClassName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")) },
        ).filter { !it.ok }
        if (l.isEmpty()) return
        val c = card()
        text(c, "Uxlab qolmasligi uchun yoqing", 16f, GOLD, true)
        for (p in l) row(c, p.title, p.why, false, "Yoqish") { p.fix() }
    }

    private fun inputPill() {
        val row = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(6), dp(6), dp(6))
            background = GradientDrawable().apply {
                cornerRadius = dp(32).toFloat()
                setColor(Color.parseColor("#0e1938"))
                setStroke(dp(1), Color.parseColor("#2a4a9a"))
            }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) }
        }
        row.addView(icon(R.drawable.ic_mic, 26, Color.parseColor("#c9d3ea")).apply {
            (layoutParams as LinearLayout.LayoutParams).marginEnd = dp(10)
            setOnClickListener { listen() }
        })
        val input = EditText(this).apply {
            hint = "Yoki yozing…"
            textSize = 17f
            setHintTextColor(Color.parseColor("#7083ad"))
            setTextColor(Color.WHITE)
            background = null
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
        row.addView(ImageView(this).apply {
            setImageResource(R.drawable.ic_send)
            setColorFilter(Color.WHITE)
            setPadding(dp(14), dp(14), dp(14), dp(14))
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                colors = intArrayOf(Color.parseColor("#3a9bff"), Color.parseColor("#1550d6"))
            }
            layoutParams = LinearLayout.LayoutParams(dp(54), dp(54))
            setOnClickListener { send() }
        })
        col.addView(row)
        if (focusInput) {
            focusInput = false
            input.post {
                input.requestFocus()
                getSystemService(InputMethodManager::class.java).showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
            }
        }
    }

    private fun timeLabel(t: Long): String {
        val ago = System.currentTimeMillis() - t
        return if (ago < 60_000) "Hozir" else SimpleDateFormat(if (ago < 86_400_000) "HH:mm" else "dd.MM HH:mm", Locale.US).format(Date(t))
    }

    private fun replyCard() {
        if (AresService.lastReply.isBlank()) return
        val c = card()
        val top = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        top.addView(OrbView(this).apply {
            mode = OrbView.Mode.LOGO
            layoutParams = LinearLayout.LayoutParams(dp(30), dp(30)).apply { marginEnd = dp(10) }
        })
        text(top, "ARES", 18f, Color.WHITE, true).layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        top.addView(icon(R.drawable.ic_clock, 16, DIM).apply { (layoutParams as LinearLayout.LayoutParams).marginEnd = dp(5) })
        text(top, History.all(this).lastOrNull()?.let { timeLabel(it.time) } ?: "Hozir", 14f, DIM)
        c.addView(top)
        text(c, AresService.lastReply.take(1500), 16f).setLineSpacing(0f, 1.15f)
    }

    private fun iconBox(res: Int) = LinearLayout(this).apply {
        gravity = Gravity.CENTER
        background = GradientDrawable().apply {
            cornerRadius = dp(12).toFloat()
            setColor(Color.parseColor("#14204a"))
        }
        layoutParams = LinearLayout.LayoutParams(dp(40), dp(40)).apply { marginEnd = dp(12) }
        addView(icon(res, 22, Color.parseColor("#dbe4ff")))
    }

    /** Ikonka + matn (+ izoh) + o'ng tomonda ixtiyoriy kalit */
    private fun switchRow(c: LinearLayout, res: Int, label: String, note: String?, on: Boolean, cb: (Boolean) -> Unit) {
        val r = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(9), 0, dp(9))
        }
        r.addView(iconBox(res))
        val t = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        }
        text(t, label, 16f).setPadding(0, 0, 0, 0)
        if (note != null) text(t, note, 12f, DIM).setPadding(0, dp(1), 0, 0)
        r.addView(t)
        r.addView(Switch(this).apply {
            isChecked = on
            thumbTintList = ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(Color.WHITE, Color.parseColor("#8090b0")))
            trackTintList = ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(BLUE, Color.parseColor("#2a3550")))
            setOnCheckedChangeListener { _, v -> cb(v) }
            r.setOnClickListener { toggle() } // yozuvi bosilsa ham o'zgaradi
        })
        c.addView(r)
    }

    private fun divider(c: LinearLayout) = c.addView(View(this).apply {
        setBackgroundColor(Color.parseColor("#16244d"))
        layoutParams = LinearLayout.LayoutParams(-1, dp(1))
    })

    private fun quickSettings() {
        val c = card()
        val top = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(2), 0, dp(10))
            setOnClickListener { go(2) }
        }
        top.addView(icon(R.drawable.ic_tune, 26, CYAN).apply { (layoutParams as LinearLayout.LayoutParams).marginEnd = dp(12) })
        text(top, "Asosiy sozlamalar", 18f, Color.WHITE, true).layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        top.addView(icon(R.drawable.ic_chevron, 24, Color.WHITE))
        c.addView(top)
        divider(c)
        switchRow(c, R.drawable.ic_mic, "«Ares» deganda yonish", null, Prefs.wake(this)) { on ->
            Prefs.setWake(this, on)
            if (on && !has(Manifest.permission.RECORD_AUDIO)) askBasics()
            WakeService.sync(this)
        }
        divider(c)
        switchRow(c, R.drawable.ic_speaker, "Yozganimga ham ovozda javob", "Ovozli buyruqqa doim ovozda javob beradi", Prefs.speak(this)) { on -> Prefs.setSpeak(this, on) }
    }

    private fun outlineBtn(res: Int, label: String, onClick: () -> Unit) = LinearLayout(this).apply {
        gravity = Gravity.CENTER
        setPadding(dp(10), dp(16), dp(10), dp(16))
        background = GradientDrawable().apply {
            cornerRadius = dp(20).toFloat()
            setColor(Color.parseColor("#0b1430"))
            setStroke(dp(1), Color.parseColor("#24407f"))
        }
        addView(icon(res, 22, Color.WHITE).apply { (layoutParams as LinearLayout.LayoutParams).marginEnd = dp(10) })
        addView(TextView(this@MainActivity).apply {
            text = label
            textSize = 14f
            setTextColor(Color.WHITE)
        })
        setOnClickListener { onClick() }
    }

    private fun actionsRow() {
        val r = LinearLayout(this).apply { layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) } }
        r.addView(outlineBtn(R.drawable.ic_refresh, "Qayta ulanish") { AresService.start(this, AresService.ACTION_RECONNECT) }.apply {
            layoutParams = LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(6) }
        })
        r.addView(outlineBtn(R.drawable.ic_phone, "Telefonni ARES'dan uzish") { unpair() }.apply {
            layoutParams = LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = dp(6) }
        })
        col.addView(r)
    }

    private fun unpair() {
        AlertDialog.Builder(this).setTitle("Uzilsinmi?").setMessage("ARES bu telefonni boshqara olmaydi. Qayta ulash uchun yangi kalit kerak bo'ladi.")
            .setPositiveButton("Uzish") { _, _ ->
                Prefs.clear(this)
                AresService.stopAll(this)
                AresService.status = "Ulanmagan"
                render()
            }.setNegativeButton("Bekor", null).show()
    }

    // ------------------------------------------------------------ tarix
    private fun history() {
        val items = History.all(this)
        if (items.isEmpty()) {
            val c = card()
            text(c, "Tarix", 18f, Color.WHITE, true)
            text(c, "Hali suhbat yo'q. Savol-javoblar shu yerda saqlanadi (faqat telefonda, oxirgi 50 ta).", 14f, DIM)
            return
        }
        for (i in items.asReversed()) {
            val c = card()
            val top = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
            text(top, if (i.q.isBlank() || i.q == "🎤") "🎤 Ovozli buyruq" else "Siz: ${i.q}", 14f, DIM).apply {
                layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                maxLines = 3
            }
            text(top, timeLabel(i.time), 12f, DIM)
            c.addView(top)
            text(c, (if (i.ok) "" else "⚠ ") + i.a.take(1500), 15f, if (i.ok) Color.WHITE else Color.parseColor("#ff8a8a"))
        }
        button(col, "Tarixni tozalash") {
            AlertDialog.Builder(this).setTitle("Tarix o'chirilsinmi?").setMessage("Telefondagi barcha savol-javoblar o'chiriladi.")
                .setPositiveButton("O'chirish") { _, _ -> History.clear(this); render() }
                .setNegativeButton("Bekor", null).show()
        }
    }

    // ------------------------------------------------------------ sozlamalar
    private fun chip(parent: LinearLayout, res: Int?, dotColor: Int?, label: String) {
        val ch = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(9), dp(16), dp(9))
            background = GradientDrawable().apply {
                cornerRadius = dp(22).toFloat()
                setColor(Color.parseColor("#0b1430"))
                setStroke(dp(1), STROKE)
            }
            layoutParams = LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(10) }
        }
        if (dotColor != null) ch.addView(dot(dotColor))
        if (res != null) ch.addView(icon(res, 18, GREEN).apply { (layoutParams as LinearLayout.LayoutParams).marginEnd = dp(6) })
        text(ch, label, 14f).setPadding(0, 0, 0, 0)
        parent.addView(ch)
    }

    private fun settingsTab() {
        val chips = LinearLayout(this).apply { layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) } }
        val active = AresService.instance != null && connected()
        chip(chips, null, if (active) GREEN else Color.parseColor("#ff8a65"), if (active) "Faol" else "Faol emas")
        val b = WakeService.Stats.battery(this)
        if (b >= 0) chip(chips, R.drawable.ic_battery, null, "$b%" + if (WakeService.Stats.charging(this)) " ⚡" else "")
        col.addView(chips)
        if (Prefs.paired(this)) {
            wakeCard()
            lockCard()
            earCard()
            knowCard()
            tgCard()
            powersCard()
            speedCard()
            adsCard()
            backgroundCard()
        }
        otherCard()
    }

    private fun go2(c: Class<*>) = startActivity(Intent(this, c))

    private fun wakeCard() {
        val c = card()
        text(c, "«Ares» bilan yoqish", 16f, GOLD, true)
        text(c, "Faqat sizning ovozingizga yonadi. Boshqa odam «Ares» desa ham, siz yoqqandan keyin gapirsa ham, bajarmaydi.", 13f, DIM)
        if (!Owner.ready(this)) {
            text(c, "Ovozingiz hali o'rgatilmagan, shuning uchun hozir tinglamayapti.", 14f, Color.parseColor("#ff8a65")).setPadding(0, dp(8), 0, 0)
            button(c, "Ovozimni o'rgatish (2 daqiqa)", true) { go2(EnrollActivity::class.java) }
        }
        text(c, "Qaysi iboralarga yonsin", 14f, Color.WHITE).setPadding(0, dp(10), 0, 0)
        val on = Prefs.phrases(this)
        for ((id, name) in Prefs.ALL) switchRow(c, R.drawable.ic_mic, name, null, id in on) { v ->
            val l = if (v) Prefs.phrases(this) + id else Prefs.phrases(this) - id
            if (l.isEmpty()) toastLike("Kamida bitta ibora qolishi kerak")
            else { Prefs.setPhrases(this, l.distinct()); WakeService.instance?.reloadAudio() }
            render()
        }
        divider(c)
        val sens = Prefs.sens(this)
        val names = listOf("Juda qattiq", "Qattiq", "O'rtacha", "Yumshoq", "Juda yumshoq")
        val lab = text(c, "Sezgirlik: ${names[sens]}", 14f, Color.WHITE)
        lab.setPadding(0, dp(10), 0, 0)
        c.addView(android.widget.SeekBar(this).apply {
            max = 4
            progress = sens
            progressTintList = ColorStateList.valueOf(BLUE)
            thumbTintList = ColorStateList.valueOf(CYAN)
            setPadding(dp(12), dp(12), dp(12), dp(12))
            setOnSeekBarChangeListener(object : android.widget.SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(s: android.widget.SeekBar?, v: Int, u: Boolean) { lab.text = "Sezgirlik: ${names[v]}" }
                override fun onStartTrackingTouch(s: android.widget.SeekBar?) {}
                override fun onStopTrackingTouch(s: android.widget.SeekBar?) { Prefs.setSens(this@MainActivity, progress) }
            })
        })
        text(c, "Yonmay qolsa, yumshoqroq qiling. O'zi yonib ketsa, qattiqroq.", 12f, DIM)
        divider(c)
        switchRow(c, R.drawable.ic_phone, "Qulf va o'chiq ekranda ham", "Batareyani ko'proq oladi", Prefs.screenOffListen(this)) { v -> Prefs.setScreenOffListen(this, v); WakeService.instance?.applyScreen() }
        switchRow(c, R.drawable.ic_phone, "PIN'ni aytib qulfni ochish", "Qulfda «telefonni och» deb PIN'ni aytasiz. PIN saqlanmaydi, lekin yoningizdagilar eshitadi", Prefs.voicePin(this)) { v -> Prefs.setVoicePin(this, v) }
        switchRow(c, R.drawable.ic_sparkle, "Ekran chetida nur", null, Prefs.glow(this)) { v -> Prefs.setGlow(this, v) }
        switchRow(c, R.drawable.ic_video, "Musiqani vaqtincha to'xtatish", "Gaplashib bo'lgach, o'zi davom etadi", Prefs.holdMusic(this)) { v -> Prefs.setHoldMusic(this, v) }
        switchRow(c, R.drawable.ic_mic, "Signal o'rniga «Aha»", null, Prefs.aha(this)) { v -> Prefs.setAha(this, v) }
        switchRow(c, R.drawable.ic_refresh, "«Ares»siz tinglash", "Chaqirgandan keyin 60 soniya, shuningdek musiqa, qo'ng'iroq, budilnik va yo'l paytida qisqa buyruqlar. Faqat sizning ovozingiz", Prefs.free(this)) { v -> Prefs.setFree(this, v) }
        row(c, "Internetsiz tanish", if (Stt.ready()) "Tayyor" else Stt.note.ifEmpty { "Tayyorlanmoqda" }, Stt.ready(), if (Stt.ready() || Stt.note.startsWith("Yuklanmoqda")) null else "Yuklash") { Stt.prepare(this); render() }
        val fx = listOfNotNull(if (NoiseSuppressor.isAvailable()) "shovqin pasaytirish" else null, if (AcousticEchoCanceler.isAvailable()) "aks-sado o'chirish" else null)
        switchRow(c, R.drawable.ic_ear, "Shovqindan tozalash", if (fx.isEmpty()) "Bu telefonda yo'q" else fx.joinToString(", "), Prefs.echoGuard(this)) { v ->
            Prefs.setEchoGuard(this, v)
            WakeService.instance?.reloadAudio()
        }
        divider(c)
        val w = Prefs.stat(this, "wake")
        text(c, "Yondi: $w. Buyruqsiz: ${Prefs.stat(this, "false")}." + " Begona ovoz rad etildi: ${Prefs.stat(this, "begona")}.", 13f, DIM)
        button(c, "Sinov: necha marta to'g'ri yonadi") { go2(TestActivity::class.java) }
        button(c, "Buyruqlar jadvali: nechtasi to'g'ri") {
            AlertDialog.Builder(this).setTitle("Buyruqlar jadvali").setMessage(Jadval.text(this).ifEmpty { "Hali buyruq berilmagan" })
                .setPositiveButton("Botga yuborish") { _, _ -> toastLike(if (AresService.instance?.report("📊 Buyruqlar jadvali (bajarildi/jami, o'rtacha soniya, oxirgi xato)\n" + Jadval.text(this).take(3600)) == true) "Yuborildi" else "Server bilan aloqa yo'q") }
                .setNeutralButton("Tozalash") { _, _ -> Jadval.clear(this) }.setNegativeButton("Yopish", null).show()
        }
        button(c, "Jurnal: nega yondi yoki yonmadi") {
            val l = Journal.last(this, 80)
            AlertDialog.Builder(this).setTitle("Jurnal").setMessage(l.reversed().joinToString("\n\n").ifEmpty { "Hali yozuv yo'q" })
                .setPositiveButton("Botga yuborish") { _, _ -> toastLike(if (AresService.instance?.report("📋 Tinglash jurnali\n" + Journal.last(this, 45).joinToString("\n").takeLast(3700)) == true) "Yuborildi" else "Server bilan aloqa yo'q") }
                .setNegativeButton("Yopish", null).show()
        }
        if (Owner.ready(this)) {
            button(c, "Ovozimni qayta o'rgatish") { go2(EnrollActivity::class.java) }
            button(c, "O'rgatilgan ovozni o'chirish") {
                AlertDialog.Builder(this).setTitle("O'chirilsinmi?").setMessage("Qayta o'rgatguningizcha ovozga umuman yonmaydi.")
                    .setPositiveButton("O'chirish") { _, _ -> Owner.clear(this); WakeService.sync(this); render() }.setNegativeButton("Yo'q", null).show()
            }
        }
    }

    /** Quloqchin bilan chaqirish usuli */
    private fun earCard() {
        val c = card()
        text(c, "Quloqchin (AirPods)", 16f, GOLD, true)
        val now = Prefs.ear(this)
        val l = listOf(
            Triple("a", "Telefon mikrofoni", "«Ares»ni telefon eshitadi, buyruqni quloqchin mikrofonidan oladi. Telefon cho'ntakda bo'lsa, yomonroq eshitishi mumkin"),
            Triple("b", "Quloqchinni bosish", "Oyoqchasini bir marta bosasiz: musiqa to'xtaydi va 5 soniya tinglaydi. Telefon mikrofoni ham ishlaydi"),
            Triple("c", "Quloqchin doim ochiq", "Eng yaxshi eshitadi. Lekin musiqa sifati pasayadi va batareya tez tugaydi"),
        )
        for ((k, n, d) in l) switchRow(c, R.drawable.ic_ear, n, d, now == k) { v ->
            fun set() { Prefs.setEar(this, if (v) k else "a"); WakeService.instance?.reloadAudio(); render() }
            if (v && k == "c") AlertDialog.Builder(this).setTitle("Yoqilsinmi?").setMessage("Musiqa sifati pasayadi, telefon va quloqchin batareyasi tez tugaydi.").setPositiveButton("Yoqish") { _, _ -> set() }.setNegativeButton("Yo'q") { _, _ -> render() }.show() else set()
        }
        text(c, if (Sound.bt(this)) "Hozir quloqchin ulangan" else "Hozir quloqchin ulanmagan", 12f, DIM)
    }

    /** Telefonni o'rganish natijasi: kim kimligi. Bosib tuzatiladi */
    private fun knowCard() {
        val c = card()
        text(c, "Telefonimni bilish", 16f, GOLD, true)
        text(c, "Kontaktlar, suhbat nomlari va ilovalar. Shifrlangan holda shu telefonda turadi, serverga yuborilmaydi.", 13f, DIM)
        for ((k, v) in Organish.map(this).take(20)) row(c, k, v, true, "Tuzatish") { fixWho(k) }
        button(c, if (Organish.running) "O'rganilyapti…" else if (Organish.done(this)) "Qayta o'rganish" else "Telefonimni o'rganish", !Organish.done(this)) {
            val p = arrayOf(Manifest.permission.READ_CONTACTS, Manifest.permission.READ_CALL_LOG, Manifest.permission.READ_SMS).filter { !has(it) }
            if (p.isNotEmpty() && !has(Manifest.permission.READ_CONTACTS)) requestPermissions(p.toTypedArray(), 6)
            else if (!Organish.running) { Thread { val e = try { Organish.run(applicationContext); null } catch (e: Exception) { e.message }; runOnUiThread { if (!isFinishing) { if (e != null) toastLike(e); render() } } }.start(); main.postDelayed({ render() }, 300) }
        }
        if (Organish.done(this)) {
            button(c, "Kim qo'shish yoki tuzatish") {
                val names = Organish.KIN.map { it.second }
                AlertDialog.Builder(this).setTitle("Kim?").setItems(names.toTypedArray()) { _, i -> fixWho(names[i]) }.show()
            }
            val (n, m, a) = Baza.read(this) { Triple(it.optJSONArray("kontakt")?.length() ?: 0, it.optJSONObject("suhbat")?.length() ?: 0, it.optJSONArray("ilovalar")?.length() ?: 0) }
            text(c, "$n kontakt, $m suhbat, $a ilova. Ovozda ham tuzatsa bo'ladi: «onam bu Onajonim».", 12f, DIM)
        }
    }

    /** Telegram hisobi (rasmiy TDLib). Kod va parolni egasi shu yerda kiritadi */
    private fun tgCard() {
        val c = card()
        text(c, "Telegram hisobim", 16f, GOLD, true)
        text(c, "Ulansa, xabar va fayllar ekranni ochmasdan, qulfda ham yuboriladi. Kod va parol hech qayerda saqlanmaydi.", 13f, DIM)
        if (Tg.note.isNotEmpty()) text(c, Tg.note, 13f, Color.parseColor("#ff8a65"))
        fun ask(title: String, hint: String, type: Int) = button(c, title, true) {
            val e = EditText(this).apply { this.hint = hint; inputType = type }
            AlertDialog.Builder(this).setTitle(title).setView(e).setPositiveButton("Yuborish") { _, _ -> if (e.text.isNotBlank()) Tg.enter(e.text.toString().trim()); e.text.clear() }.setNegativeButton("Bekor", null).show()
        }
        when (Tg.step) {
            Tg.Step.READY -> { row(c, "Holati", "Ulangan", true); button(c, "Uzish") { Tg.logout(this); render() } }
            Tg.Step.PHONE -> ask("Telefon raqamim", "+998901234567", android.text.InputType.TYPE_CLASS_PHONE)
            Tg.Step.CODE -> ask("Telegram'ga kelgan kod", "12345", android.text.InputType.TYPE_CLASS_NUMBER)
            Tg.Step.PASSWORD -> ask("Ikki bosqichli parol", "", android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD)
            Tg.Step.LOAD -> text(c, "Ulanmoqda…", 14f, CYAN)
            Tg.Step.OTHER -> text(c, "Telegram qo'shimcha tasdiq so'rayapti, rasmiy ilovada tasdiqlang", 14f, CYAN)
            Tg.Step.OFF -> button(c, "Telegram'ni ulash", true) { if (Tg.hasApi(this)) Tg.start(this) else if (AresService.instance?.askTgApi() != true) toastLike("Server bilan aloqa yo'q") }
        }
    }

    private fun fixWho(k: String) {
        val l = try { Odam.all(this) } catch (e: Exception) { toastLike(e.message ?: ""); return }.sortedBy { it.name.lowercase() }
        AlertDialog.Builder(this).setTitle("«$k» kim?").setItems(l.map { it.name }.toTypedArray()) { _, i -> Odam.bind(this, k, l[i]); render() }
            .setNeutralButton("O'chirish") { _, _ -> Odam.unbind(this, Buyruq.kin(k) ?: k); render() }.setNegativeButton("Yopish", null).show()
    }

    /** ARES nimalarga ega: har birini egasi yoqadi va o'chiradi */
    private fun powersCard() {
        val c = card()
        text(c, "ARES nima qila oladi", 16f, GOLD, true)
        val all = Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager()
        switchRow(c, R.drawable.ic_shield, "Fayllarni o'qish", if (Prefs.files(this) && !all) "Android ruxsati ham kerak, bosing" else "Ichki xotiradagi hamma fayl. Bank va parol ilovalari yopiq", Prefs.files(this) && all) { v ->
            Prefs.setFiles(this, v)
            if (v && !all) open(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName")))
            render()
        }
        switchRow(c, R.drawable.ic_gear, "Telefon sozlamalarini o'zgartirish", "Wi-Fi, Bluetooth, yorqinlik, samolyot rejimi va boshqalar", Prefs.tune(this)) { v ->
            Prefs.setTune(this, v)
            if (v && AresAccessibility.instance == null) open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            else if (v && !Settings.System.canWrite(this)) open(Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:$packageName")))
            render()
        }
        switchRow(c, R.drawable.ic_phone, "Telefonni o'chirish va qayta yoqish", "«Ares, telefonni o'chirib qo'y»", Prefs.power(this)) { v -> Prefs.setPower(this, v) }
        if (AresAccessibility.instance == null) text(c, "Qulflash, o'chirish va sozlamalar uchun Ruxsatlar bo'limida «Maxsus imkoniyatlar»ni yoqing.", 13f, Color.parseColor("#ff8a65")).setPadding(0, dp(8), 0, 0)
    }

    private fun lockCard() {
        val c = card()
        text(c, "Ekran paroli", 16f, GOLD, true)
        val on = Parol.has(this)
        text(c, if (on) "Saqlangan. «Ares, telefonni och» desangiz, o'zi ochadi" else "Kiritib qo'ysangiz, «Ares, telefonni och, YouTube'ga kir» deganda qulfni o'zi ochadi", 14f, if (on) CYAN else DIM)
        text(c, "Shifrlangan holda faqat shu telefonda turadi, serverga va AI'ga bormaydi. Faqat sizning ovozingizda ishlaydi, lekin ovozingiz yozuvi yoki juda o'xshash ovoz ham ochib yuborishi mumkin. PIN yoki harfli parol bo'ladi, chizma (naqsh) emas.", 12f, DIM)
        if (AresAccessibility.instance == null) text(c, "Ishlashi uchun «Maxsus imkoniyatlar»ni yoqing.", 13f, Color.parseColor("#ff8a65"))
        button(c, if (on) "Parolni o'zgartirish" else "Parolni kiritish") { askLock() }
        if (on) button(c, "O'chirish") { Parol.clear(this); render() }
    }

    private fun askLock() {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(22), dp(10), dp(22), 0) }
        fun field(h: String) = EditText(this).apply { hint = h; inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD; importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO; box.addView(this) }
        val a = field("Ekran paroli")
        val b = field("Yana bir marta")
        val d = android.app.AlertDialog.Builder(this).setTitle("Ekran paroli").setView(box).setPositiveButton("Saqlash", null).setNegativeButton("Bekor", null).create()
        d.window?.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        d.setOnShowListener {
            d.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val x = a.text.toString()
                if (x.length < 4) toastLike("Kamida 4 belgi") else if (x != b.text.toString()) toastLike("Ikkalasi bir xil emas")
                else { Parol.set(this, x); a.text.clear(); b.text.clear(); d.dismiss(); toastLike("Saqlandi"); render() }
            }
        }
        d.show()
    }

    private fun speedCard() {
        val c = card()
        text(c, "Telefon tezligi va qo'ng'iroq", 16f, GOLD, true)
        switchRow(c, R.drawable.ic_phone, "Qo'ng'iroqda ekranni himoyalash", "Telefon quloqda bo'lsa, ekran bosilmaydi", Prefs.shield(this)) { v -> Prefs.setShield(this, v) }
        if (AresAccessibility.instance == null) text(c, "Himoya uchun Ruxsatlar bo'limida «Maxsus imkoniyatlar»ni yoqing.", 13f, Color.parseColor("#ff8a65"))
        switchRow(c, R.drawable.ic_tune, "Xotira kam qolsa, o'zi bo'shatsin", "30 daqiqadan beri ochilmagan ilovalar fondan yopiladi", Prefs.tidy(this)) { v -> Prefs.setTidy(this, v) }
        val r = Xotira.ram(this)
        row(c, "Tezkor xotira", "${Xotira.gb(r.free)} GB bo'sh, jami ${Xotira.gb(r.total)} GB", !r.tight)
        val mine = text(c, "ARES'ning o'zi: …", 12f, DIM)
        kotlin.concurrent.thread { val m = Xotira.own(); main.post { mine.text = "ARES'ning o'zi: $m MB" } }
        val d = Xotira.disk()
        if (d.first * 10 < d.second) row(c, "Ichki xotira", "${Xotira.gb(d.first)} GB qoldi. Joy kam bo'lsa telefon qotadi", false)
        if (Xotira.killsAll(this)) row(c, "Sabab topildi", "«Amallarni saqlamaslik» yoqilgan: ilovalar chiqilgan zahoti yopiladi", false, "O'chirish") { open(Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)) }
        button(c, "Hozir bo'shatish") {
            toastLike("Bo'shatyapman…")
            kotlin.concurrent.thread { val mb = Xotira.clean(applicationContext, 0); main.post { toastLike(if (mb >= 50) "$mb MB bo'shadi" else "Yopadigan ortiqcha ilova yo'q"); render() } }
        }
        if (Build.MANUFACTURER.lowercase() in setOf("xiaomi", "redmi", "poco")) text(c, "Instagram qayta boshidan ochilmasligi uchun: oxirgi ilovalar oynasini oching, Instagram ustiga bosib turing va qulf belgisini bosing. Yana: Sozlamalar → Qo'shimcha sozlamalar → Xotirani kengaytirish.", 13f, DIM).setPadding(0, dp(8), 0, 0)
    }

    private fun adsCard() {
        val c = card()
        text(c, "Reklamasiz ilovalar", 16f, GOLD, true)
        val pick = Reklama.apps(this)
        val names = Commands.menu(this).filter { it.second in pick }.map { it.first }
        switchRow(c, R.drawable.ic_shield, "Reklamani yopish", if (names.isEmpty()) "Avval ilovalarni tanlang" else names.joinToString(", ").take(120), Reklama.isOn(this)) { v -> if (v) adsOn() else { Reklama.setOn(this, false); Reklama.start(this); render() } }
        if (Reklama.isOn(this)) {
            if (Reklama.running) text(c, "Ishlayapti. To'xtatilgan reklama so'rovlari: ${Reklama.stopped.get()}", 13f, CYAN)
            else text(c, Reklama.note.ifEmpty { "Yoqilyapti…" }, 13f, Color.parseColor("#ff8a65"))
        }
        text(c, "Faqat tanlangan ilovalarda ishlaydi, faqat shu telefonda. Tepada kalit (VPN) belgisi turadi, lekin internetingiz hech qayerga burilmaydi. YouTube, Instagram, Telegram o'z reklamasini video va postlar bilan bitta serverdan beradi, ularniki yopilmaydi.", 12f, DIM)
        button(c, if (pick.isEmpty()) "Ilovalarni tanlash" else "Ilovalarni o'zgartirish") { adsPick() }
        if (Reklama.running) button(c, "Reklama hali chiqyaptimi?") { adsMore() }
    }

    private fun adsPick() {
        val old = Reklama.apps(this)
        val l = Commands.menu(this).filter { it.second != packageName }.sortedBy { it.second !in old }
        val on = BooleanArray(l.size) { l[it].second in old }
        android.app.AlertDialog.Builder(this).setTitle("Qaysi ilovalarda yopilsin?")
            .setMultiChoiceItems(l.map { it.first }.toTypedArray(), on) { _, i, v -> on[i] = v }
            .setPositiveButton("Saqlash") { _, _ ->
                val s = l.filterIndexed { i, _ -> on[i] }.map { it.second }.toSet()
                Reklama.setApps(this, s)
                if (s.isEmpty()) { Reklama.setOn(this, false); Reklama.start(this); render() } else adsOn()
            }.setNegativeButton("Bekor", null).show()
    }

    /** Android bir marta VPN ruxsatini so'raydi */
    private fun adsOn() {
        if (Reklama.apps(this).isEmpty()) { render(); return adsPick() }
        Reklama.strict(this)?.let { toastLike(it); open(Intent(Settings.ACTION_WIRELESS_SETTINGS)); render(); return }
        val i = android.net.VpnService.prepare(this)
        if (i != null) { @Suppress("DEPRECATION") try { startActivityForResult(i, 61) } catch (_: Exception) { toastLike("Telefon VPN ruxsatini ocholmadi") }; return }
        Reklama.setOn(this, true)
        Reklama.start(this)
        toastLike("Yoqildi. Ilovani yopib, qayta oching")
        main.postDelayed({ render() }, 900)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(rq: Int, rc: Int, data: Intent?) {
        @Suppress("DEPRECATION") super.onActivityResult(rq, rc, data)
        if (rq == 61) { if (rc == RESULT_OK) adsOn() else { toastLike("Ruxsatsiz ishlamaydi"); render() } }
    }

    /** Yangi reklama tarmog'i: tanlangan ilovalar so'ragan serverlar, bosilsa yopiladi yoki ochiladi */
    private fun adsMore() {
        val l = Reklama.recent()
        if (l.isEmpty()) return toastLike("Avval o'sha ilovani ochib, reklama chiqqanda shu yerga qayting")
        val x = Reklama.extra(this)
        android.app.AlertDialog.Builder(this).setTitle("Oxirgi serverlar (bossangiz yopiladi)")
            .setItems(l.map { (h, no) -> (if (h in x) "🚫 " else if (no) "✓ yopilgan: " else "") + h }.toTypedArray()) { _, i ->
                val h = l[i].first
                if (l[i].second && h !in x) toastLike("Bu allaqachon yopilgan") else { Reklama.toggle(this, h); toastLike(if (h in Reklama.extra(this)) "Yopildi: $h" else "Ochildi: $h") }
            }.setNegativeButton("Yopish", null).show()
    }

    private fun otherCard() {
        if (!Prefs.paired(this)) return
        val c = card()
        text(c, "Ovoz va aloqa", 16f, GOLD, true)
        text(c, when {
            AresService.voiceNote.isNotBlank() -> "Ovoz: telefon ovozi — ${AresService.voiceNote}"
            AresService.serverTts -> "Ovoz: ElevenLabs (o'zbekcha)"
            else -> "Ovoz: telefon ovozi (serverda ElevenLabs kaliti yo'q)"
        }, 13f, DIM)
        text(c, AresService.status, 13f, if (connected()) CYAN else DIM)
        button(c, "Qayta ulanish") { AresService.start(this, AresService.ACTION_RECONNECT) }
        button(c, "Telefonni ARES'dan uzish") { unpair() }
    }

    private fun pairCard() {
        val c = card()
        text(c, "Telefonni ARES'ga ulash", 17f, GOLD, true)
        text(c, "Botga /ulash yozing va «Android»ni tanlang. Chiqqan kodni shu yerga qo'ying (5 daqiqa ishlaydi). Keyin botda «Ha, meniki»ni bosing.", 14f, DIM)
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

    /** Havola o'zi ulab qo'ymaydi: qaysi server ekanini egasi ko'rib tasdiqlaydi */
    private fun askPair(key: String) {
        val host = key.substringAfterLast('@', "").removePrefix("https://").removeSuffix("/")
        if (!key.uppercase().startsWith("ARES-") || host.isEmpty()) {
            AlertDialog.Builder(this).setMessage("Havoladagi kod noto'g'ri. Botda /ulash bilan yangisini oling.").setPositiveButton("Yopish", null).show()
            return
        }
        val note = TextView(this).apply {
            text = "Server: $host\n\nShu server telefoningizda siz ruxsat bergan ishlarni bajara oladi." + (if (Prefs.paired(this@MainActivity)) "\nHozirgi ulanish almashtiriladi." else "")
            textSize = 15f
            setPadding(dp(24), dp(12), dp(24), dp(4))
        }
        val dlg = AlertDialog.Builder(this).setTitle("ARES'ga ulansinmi?").setView(note)
            .setPositiveButton("Ulash", null).setNegativeButton("Yo'q", null).create()
        dlg.setOnShowListener {
            dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener { pair(key, note) { dlg.dismiss() } }
        }
        dlg.show()
    }

    private fun pair(key: String, err: TextView, ok: () -> Unit = {}) {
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
                    ok()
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


    // ------------------------------------------------------------ fon rejimi
    private fun switch(c: LinearLayout, label: String, on: Boolean, cb: (Boolean) -> Unit) {
        c.addView(Switch(this).apply {
            text = label
            setTextColor(Color.WHITE)
            isChecked = on
            textSize = 15f
            setPadding(0, dp(6), 0, dp(6))
            thumbTintList = ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(Color.WHITE, Color.parseColor("#8090b0")))
            trackTintList = ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(BLUE, Color.parseColor("#2a3550")))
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
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                cornerRadius = dp(14).toFloat()
                colors = intArrayOf(Color.parseColor("#3a9bff"), Color.parseColor("#1550d6"))
            }
            setPadding(dp(16), 0, dp(16), 0)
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
        switch(c, "«Ares» deganda yonish", Prefs.wake(this)) { on ->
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
        row(c, "«Ares» tinglash", wakeText, wakeOk,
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
        Odam.forget()
        render()
        WakeService.sync(this)
    }

    private fun permsCard() {
        val c = card()
        text(c, "Ruxsatlar", 16f, GOLD, true)
        text(c, "Yashil — berilgan, qizil — yetishmaydi. Biror buyruq ishlamasa, ARES aynan qaysi ruxsat kerakligini aytadi.", 13f, DIM)
        val mediaOk = if (Build.VERSION.SDK_INT >= 33) has(Manifest.permission.READ_MEDIA_IMAGES) else has(Manifest.permission.READ_EXTERNAL_STORAGE)
        val fileOk = Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager()
        val locOk = has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION)
        val pm = getSystemService(PowerManager::class.java)
        val rows = listOf(
            Perm("Asosiy yordamchi", "ekran o'chiq va telefon qayta yonganda ham tinglaydi", AresAssistant.chosen(this)) {
                open(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS))
            },
            Perm("Barmoq izi yoki qulf", "to'lov va siz aytmagan ishni tasdiqlash", FingerActivity.ready(this)) { open(Intent(Settings.ACTION_SECURITY_SETTINGS)) },
            Perm("Mikrofon va bildirishnoma", "ovozli buyruq, «Ares»", has(Manifest.permission.RECORD_AUDIO) && (Build.VERSION.SDK_INT < 33 || has(Manifest.permission.POST_NOTIFICATIONS))) { askBasics() },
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
            Perm("Telefon", "qo'ng'iroq qilish, ko'tarish, tugatish", has(Manifest.permission.CALL_PHONE) && has(Manifest.permission.ANSWER_PHONE_CALLS) && has(Manifest.permission.READ_PHONE_STATE) && has(Manifest.permission.READ_CALL_LOG)) {
                requestPermissions(arrayOf(Manifest.permission.CALL_PHONE, Manifest.permission.ANSWER_PHONE_CALLS, Manifest.permission.READ_PHONE_STATE, Manifest.permission.READ_CALL_LOG), 7)
            },
            Perm("SMS", "SMS yozish, suhbatlar ro'yxati", has(Manifest.permission.SEND_SMS) && has(Manifest.permission.READ_SMS)) { requestPermissions(arrayOf(Manifest.permission.SEND_SMS, Manifest.permission.READ_SMS), 8) },
            Perm("Bezovta qilmaslik", "«ovozsiz qil»", getSystemService(android.app.NotificationManager::class.java).isNotificationPolicyAccessGranted) { open(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)) },
            Perm("Aniq budilnik", "taymer va kechiktirilgan budilnik o'z vaqtida", Build.VERSION.SDK_INT < 31 || getSystemService(android.app.AlarmManager::class.java).canScheduleExactAlarms()) { if (Build.VERSION.SDK_INT >= 31) open(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$packageName"))) },
            Perm("Joylashuv", "qayerdaligingiz (so'ralganda)", locOk) {
                requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 3)
            },
            Perm("Joylashuv — har doim", "ilova yopiq bo'lsa ham", has(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) {
                if (!locOk) toastLike("Avval «Joylashuv»ni yoqing") else requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), 4)
            },
            Perm("Tizim sozlamalari", "yorqinlik, ekran o'chish vaqti, aylanish", Settings.System.canWrite(this)) {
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
            text(t, (if (p.ok) "🟢  " else "🔴  ") + p.title, 15f, Color.WHITE)
            text(t, p.why, 12f, DIM)
            r.addView(t)
            if (!p.ok) r.addView(Button(this).apply {
                text = "Yoqish"
                isAllCaps = false
                setTextColor(Color.WHITE)
                background = GradientDrawable().apply {
                    cornerRadius = dp(14).toFloat()
                    colors = intArrayOf(Color.parseColor("#3a9bff"), Color.parseColor("#1550d6"))
                }
                setPadding(dp(16), 0, dp(16), 0)
                setOnClickListener { p.fix() }
            })
            c.addView(r)
        }
        if (Build.MANUFACTURER.lowercase() in setOf("xiaomi", "redmi", "poco")) {
            text(c, "Xiaomi: «Boshqa ruxsatlar» ichida ikkitasini yoqing: «Qulf ekranida ko'rsatish» va «Fonda ishlaganda qalqib chiquvchi oynalar». Shunda qulf turganda ham ekran yonadi.", 13f, GOLD).setPadding(0, dp(10), 0, 0)
            val auto = Alive.autostart(this)
            text(c, (if (auto == true) "🟢  " else "🔴  ") + "Avtozapusk", 15f, Color.WHITE).setPadding(0, dp(8), 0, 0)
            if (auto != true) button(c, "Avtozapuskni ochish") { open(Intent().setClassName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")) }
            button(c, "Boshqa ruxsatlarni ochish") {
                open(Intent("miui.intent.action.APP_PERM_EDITOR").setClassName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity").putExtra("extra_pkgname", packageName))
            }
        }
        text(c, "Qo'ng'iroq paytida ekranda «Qo'yish» tugmasi chiqadi (Maxsus imkoniyatlar yoqilgan bo'lsa). Yana bir yo'l: Maxsus imkoniyatlar ichida «Quvvat tugmasi qo'ng'iroqni tugatadi»ni yoqing. Quloqchin tugmasini bosish ham qo'ng'iroqni tugatadi. Bu ovoz eshitilmay qolgan payt uchun zaxira.", 12f, DIM).setPadding(0, dp(10), 0, 0)
        // bank ilovalari (Click, Payme …) ekranni boshqaruvchi xizmat yoqiq bo'lsa ishlamaydi —
        // ularni aldamaymiz, xizmatni haqiqatan o'chiramiz; qayta yoqish — tizim tugmasi bilan
        text(c, "Bank ilovalari (Click, Payme…) «Maxsus imkoniyatlar» yoqiq bo'lsa ochilmaydi — bu ularning firibgarlikdan himoyasi. Bank ilovasidan oldin o'chiring, keyin qayta yoqing. Ovozli uyg'otish, xabar, qo'ng'iroq, musiqa bunsiz ham ishlaydi.", 12f, DIM).setPadding(0, dp(10), 0, dp(2))
        val a11y = AresAccessibility.instance
        if (a11y != null) button(c, "Bank uchun vaqtincha o'chirish", true) {
            a11y.disableSelf()
            main.postDelayed({ render() }, 500)
        } else button(c, "Maxsus imkoniyatlarni qayta yoqish") { open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        text(c, "Tezroq: Sozlamalar → Maxsus imkoniyatlar → ARES → «Tezkor ishga tushirish»ni yoqing. Shunda ikkala ovoz tugmasini 3 s bosib turib ARES'ni yoqib-o'chirasiz.", 12f, DIM)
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
        const val EXTRA_TYPE = "uz.ares.TYPE"
        @Volatile private var current: WeakReference<MainActivity>? = null

        /** Holat o'zgarganda (xizmat, tinglash, yangilanish) oynani yangilash — istalgan oqimdan */
        fun refresh() {
            val a = current?.get() ?: return
            a.main.post {
                if (a.isDestroyed || a.isFinishing) return@post
                if (android.os.SystemClock.uptimeMillis() - a.touchedAt < 600) { a.main.postDelayed({ refresh() }, 700); return@post }
                // yozish maydoni fokusda bo'lsa qayta chizmaymiz — matn o'chib ketmasin
                val sig = AresService.status + WakeService.state + WakeService.running() + AresService.busy + AresService.listening + AresService.voiceNote + Hotword.state + Stt.note + Tg.step + Tg.note + Updater.state + AresService.lastReply + (AresAccessibility.instance != null)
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
