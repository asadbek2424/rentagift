package uz.ares.phone

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView
import kotlin.math.abs

/**
 * Qo'ng'iroqda telefon quloqqa tekkanda yuz va quloq ekranni bosib yubormasin.
 * Redmi Note 11 kabi telefonlarda yaqinlik datchigi alohida qism emas: ultratovush va mikrofon orqali ishlaydi,
 * shuning uchun ba'zan sezmaydi. Bu yerda og'ish datchigi ham ishlatiladi: quloqqa olib borilsa, ekran ustiga
 * hamma teginishni yutadigan qora parda chiqadi. Quloqdan olinsa yoki pastdan tepaga surilsa — ochiladi.
 * Yaqinlik sezilmayotgan bo'lsa, ARES mikrofonni ham bo'shatadi (tizim datchigiga xalaqit bermasin).
 */
object Himoya : SensorEventListener {
    private val main = Handler(Looper.getMainLooper())
    private val pose = Quloqda()
    private var running = false
    private var near = false
    private var far = 5f
    private val g = FloatArray(3)
    private var first = true
    private var veil: View? = null
    private var veilAt = 0L
    private var bar = false
    private var told = false
    /** Tinglagich qo'ng'iroq uchun vaqtincha to'xtatilgan */
    @Volatile var mic = false
        private set

    /** Istalgan oqimdan: qo'ng'iroq bo'lsa yoqiladi (Telegram va WhatsApp qo'ng'irog'i ham) */
    fun check(c: Context) {
        val a = c.applicationContext
        main.post { if (!running && Prefs.shield(a) && !Calls.isRinging() && Calls.isActive(a)) start(a) }
    }

    private fun start(c: Context) {
        val sm = c.getSystemService(SensorManager::class.java)
        val acc = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
        running = true
        first = true
        near = false
        pose.reset()
        sm.registerListener(this, acc, SensorManager.SENSOR_DELAY_UI, main)
        sm.getDefaultSensor(Sensor.TYPE_PROXIMITY)?.let { far = minOf(5f, it.maximumRange); sm.registerListener(this, it, SensorManager.SENSOR_DELAY_UI, main) }
        main.post(tick)
    }

    private fun stop(c: Context) {
        running = false
        main.removeCallbacks(tick)
        c.getSystemService(SensorManager::class.java).unregisterListener(this)
        lift(false)
        pose.reset()
    }

    private val tick = object : Runnable {
        override fun run() {
            val c = AresApp.ctx ?: return
            if (!Calls.isActive(c) || !Prefs.shield(c)) return stop(c)
            // tizim datchigi sezmayapti: mikrofonni bo'shatamiz
            if (veil != null && !near && SystemClock.elapsedRealtime() - veilAt > 1_200 && !AresService.listening && !AresService.busy && (!mic || WakeService.running())) {
                if (!mic) Journal.add(c, "yaqinlik datchigi sezmadi, qo'ng'iroqda mikrofon bo'shatildi")
                mic = true
                WakeService.pause()
            }
            main.postDelayed(this, 1000)
        }
    }

    override fun onAccuracyChanged(s: Sensor?, a: Int) {}

    override fun onSensorChanged(e: SensorEvent) {
        if (!running) return
        if (e.sensor.type == Sensor.TYPE_PROXIMITY) { near = e.values[0] < far; return }
        val v = fake() ?: e.values
        for (i in 0..2) g[i] = if (first) v[i] else g[i] * 0.6f + v[i] * 0.4f
        if (first) Log.i(AresService.TAG, "himoya: kuzatuv, og'ish %.1f %.1f %.1f, yaqin=$near".format(g[0], g[1], g[2]))
        first = false
        val on = pose.push(SystemClock.elapsedRealtime(), g[0], g[1], g[2], near)
        if (on && veil == null) { if (atEar()) cover() } else if (!on && veil != null) lift(true)
    }

    /** Emulyator sinovi: og'ish fayldan olinadi (faqat sinov yig'masida) */
    private fun fake(): FloatArray? {
        val c = AresApp.ctx ?: return null
        if (c.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE == 0) return null
        return try { java.io.File(c.filesDir, "ogish").readText().trim().split(":").map { it.toFloat() }.toFloatArray().takeIf { it.size == 3 } } catch (_: Exception) { null }
    }

    /** Ovoz telefonning quloq karnayidanmi (karnay yoki quloqchin emas) */
    private fun atEar(): Boolean {
        val c = AresApp.ctx ?: return false
        if (fake() != null) return true // emulyatorda quloq karnayi yo'q
        val am = c.getSystemService(AudioManager::class.java)
        @Suppress("DEPRECATION") val loud = am.isSpeakerphoneOn || Build.VERSION.SDK_INT >= 31 && am.communicationDevice?.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
        val head = Sound.headset(c)
        if (loud || head) { if (!told) { told = true; Log.i(AresService.TAG, "himoya: kerak emas (karnay=$loud, quloqchin=$head)") } } else told = false
        return !loud && !head
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun cover() {
        val a = AresAccessibility.instance ?: return
        val d = a.resources.displayMetrics
        val v = FrameLayout(a).apply {
            setBackgroundColor(Color.BLACK)
            addView(TextView(a).apply {
                text = "Ekran himoyada\nOchish: pastdan tepaga suring"
                setTextColor(Color.parseColor("#3d5266"))
                textSize = 14f
                gravity = Gravity.CENTER
            }, FrameLayout.LayoutParams(-1, -2, Gravity.CENTER))
        }
        var x0 = 0f; var y0 = 0f; var t0 = 0L; var clean = false
        v.setOnTouchListener { _, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { x0 = e.rawX; y0 = e.rawY; t0 = e.eventTime; clean = true }
                MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_CANCEL -> clean = false
                // yuz tegishi emas, aniq surish: bitta barmoq, uzun, tik va tez
                MotionEvent.ACTION_UP -> if (clean && y0 - e.rawY > v.height * 0.3f && abs(e.rawX - x0) < v.width * 0.3f && e.eventTime - t0 < 1_200) { pose.open(); lift(true) }
            }
            true
        }
        val p = WindowManager.LayoutParams(-1, -1, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED,
            PixelFormat.OPAQUE).apply {
            screenBrightness = 0.01f
            if (Build.VERSION.SDK_INT >= 28) layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= 30) WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS else WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            if (Build.VERSION.SDK_INT >= 30) fitInsetsTypes = 0
        }
        try {
            a.getSystemService(WindowManager::class.java).addView(v, p)
            veil = v
            veilAt = SystemClock.elapsedRealtime()
            // «Qo'yish» tugmasi quloq tegadigan joyda: parda turganda olib turiladi
            bar = CallBar.shown()
            CallBar.hide()
            Log.i(AresService.TAG, "himoya: ekran yopildi (yaqinlik datchigi ${if (near) "sezdi" else "sezmadi"}) ${d.widthPixels}x${d.heightPixels}")
        } catch (e: Exception) { Log.w(AresService.TAG, "himoya: ${e.message}") }
    }

    private fun lift(call: Boolean) {
        val v = veil
        veil = null
        if (v != null) {
            try { v.context.getSystemService(WindowManager::class.java).removeViewImmediate(v) } catch (_: Exception) {}
            Log.i(AresService.TAG, "himoya: ekran ochildi")
            if (call && bar && Calls.active) CallBar.show()
        }
        if (mic) { mic = false; WakeService.resume() }
    }
}
