package uz.ares.phone

import android.app.Activity
import android.app.KeyguardManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Notification
import android.content.Context
import android.content.Intent
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import java.lang.ref.WeakReference
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Xavfli amal (yuborish, o'chirish, o'rnatish, to'lov): barmoq izi yoki telefon qulfi. Ovoz bilan tasdiqlab bo'lmaydi. */
class FingerActivity : Activity() {
    private var id: String? = null
    private val stop = CancellationSignal()
    private var asked = false
    private var retry = 0
    private var born = 0L

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        current = WeakReference(this)
        id = intent.getStringExtra("id")
        if (waits[id] == null) return finish()
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
    }

    override fun onResume() {
        super.onResume()
        if (asked) return
        asked = true
        prompt()
    }

    private fun prompt() {
        born = android.os.SystemClock.elapsedRealtime()
        val title = intent.getStringExtra("title") ?: "ARES"
        val body = intent.getStringExtra("body") ?: ""
        if (Build.VERSION.SDK_INT < 28) {
            @Suppress("DEPRECATION")
            val i = getSystemService(KeyguardManager::class.java).createConfirmDeviceCredentialIntent(title, body)
            if (i == null) answer(false) else startActivityForResult(i, 1)
            return
        }
        val p = BiometricPrompt.Builder(this).setTitle(title.take(120)).setDescription(body.take(400))
        when {
            Build.VERSION.SDK_INT >= 30 -> p.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL)
            Build.VERSION.SDK_INT == 29 -> @Suppress("DEPRECATION") p.setDeviceCredentialAllowed(true)
            else -> p.setNegativeButton("Yo'q", mainExecutor) { _, _ -> answer(false) }
        }
        p.build().authenticate(stop, mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult?) = answer(true)
            override fun onAuthenticationError(code: Int, s: CharSequence?) {
                android.util.Log.i(AresService.TAG, "barmoq izi: $code $s, ${android.os.SystemClock.elapsedRealtime() - born} ms")
                // oldingi oyna hali yopilib ulgurmagan bo'lsa tizim darhol bekor qiladi: bu egasining javobi emas, qayta so'raymiz
                val early = android.os.SystemClock.elapsedRealtime() - born < 900 && !stop.isCanceled
                if (early && retry++ < 3 && !isFinishing) window.decorView.postDelayed({ if (!isFinishing && id != null) prompt() }, 700)
                else answer(false)
            }
        })
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(rq: Int, rc: Int, data: Intent?) = answer(rc == RESULT_OK)

    private fun answer(ok: Boolean) {
        waits[id ?: return]?.let { it.second[0] = ok; it.first.countDown() }
        android.util.Log.i(AresService.TAG, "barmoq izi javobi: $ok")
        id = null
        finish()
    }

    override fun onDestroy() {
        if (isFinishing) {
            if (!stop.isCanceled) stop.cancel()
            answer(false)
        }
        if (current?.get() === this) current = null
        super.onDestroy()
    }

    companion object {
        private val waits = ConcurrentHashMap<String, Pair<CountDownLatch, BooleanArray>>()
        @Volatile private var current: WeakReference<FingerActivity>? = null

        val open: Boolean get() = current?.get() != null

        fun ready(c: Context) = c.getSystemService(KeyguardManager::class.java).isDeviceSecure

        /** «To'xtat»: ochiq savol yopiladi, javob «Yo'q» */
        fun dismiss() {
            current?.get()?.let { a -> a.runOnUiThread { a.answer(false) } }
        }

        /** Fon oqimidan chaqiriladi. 60 s javob bo'lmasa — rad. */
        fun ask(c: Context, title: String, body: String): Boolean {
            Halt.check()
            if (!ready(c)) throw SecurityException("Telefonda barmoq izi yoki qulf (PIN) yo'q. Avval telefon sozlamalarida yoqing: xavfli amal shunsiz bajarilmaydi")
            val id = UUID.randomUUID().toString()
            val w = CountDownLatch(1) to booleanArrayOf(false)
            waits[id] = w
            val nm = c.getSystemService(NotificationManager::class.java)
            val i = Intent(c, FingerActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
                .putExtra("id", id).putExtra("title", title).putExtra("body", body)
            try {
                val from: Context = AresAccessibility.instance ?: c
                try {
                    from.startActivity(i)
                } catch (_: Exception) {
                }
                // tizim fonda oyna ochmasa — bildirishnomadan
                try {
                    val pi = PendingIntent.getActivity(c, id.hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                    nm.notify(id.hashCode(), Notification.Builder(c, AresApp.CH_ALERT).setSmallIcon(R.drawable.ic_ares).setContentTitle(title)
                        .setContentText("Barmoq izi bilan tasdiqlash uchun bosing").setContentIntent(pi).setFullScreenIntent(pi, true).setAutoCancel(true).build())
                } catch (_: SecurityException) {
                }
                return w.first.await(60, TimeUnit.SECONDS) && w.second[0]
            } finally {
                waits.remove(id)
                nm.cancel(id.hashCode())
                dismiss()
            }
        }
    }
}
