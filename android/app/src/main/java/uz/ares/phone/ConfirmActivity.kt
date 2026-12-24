package uz.ares.phone

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.app.Notification
import android.app.NotificationManager
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** «ARES yuborsinmi?» — egasi har safar o'zi tasdiqlaydi. 60 s javob bo'lmasa — rad. */
class ConfirmActivity : Activity() {
    private var id: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = java.lang.ref.WeakReference(this)
        setFinishOnTouchOutside(true) // tashqariga bosilsa — «Yo'q»
        id = intent.getStringExtra("id")
        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt() }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(20), dp(22), dp(14))
            setBackgroundColor(Color.parseColor("#0d1220"))
        }
        box.addView(TextView(this).apply {
            text = intent.getStringExtra("title")
            textSize = 18f
            setTextColor(Color.parseColor("#ffb547"))
        })
        box.addView(TextView(this).apply {
            text = intent.getStringExtra("body")
            textSize = 15f
            setTextColor(Color.WHITE)
            setPadding(0, dp(10), 0, dp(16))
        })
        val row = LinearLayout(this).apply { gravity = Gravity.END }
        row.addView(Button(this).apply {
            text = "Yo'q"
            setOnClickListener { answer(false) }
        })
        row.addView(Button(this).apply {
            text = "Ha, bajar"
            setOnClickListener { answer(true) }
        })
        box.addView(row)
        setContentView(box)
    }

    private fun answer(ok: Boolean) {
        id?.let { done(this, it, ok) }
        id = null
        finish()
    }

    override fun onDestroy() {
        id?.let { done(this, it, false) }
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() = answer(false)

    companion object {
        @Volatile private var current: java.lang.ref.WeakReference<ConfirmActivity>? = null

        /** «To'xtat»: ochiq savol yopiladi, javob «Yo'q» */
        fun dismiss() {
            current?.get()?.let { a -> a.runOnUiThread { a.answer(false) } }
        }

        private val waits = ConcurrentHashMap<String, Pair<CountDownLatch, BooleanArray>>()

        private fun done(c: Context, id: String, ok: Boolean) {
            c.getSystemService(NotificationManager::class.java).cancel(id.hashCode())
            waits[id]?.let {
                it.second[0] = ok
                it.first.countDown()
            }
        }

        /** Fon oqimidan chaqiriladi: oyna ochib, javobni kutadi */
        fun ask(c: Context, title: String, body: String): Boolean {
            Halt.check()
            // avval ARES panelida (har qanday ekran ustida, Xiaomi'da ham chiqadi)
            run {
                val latch = CountDownLatch(1)
                val res = booleanArrayOf(false)
                if (Overlay.confirm(title, body) { v -> res[0] = v; latch.countDown() }) {
                    latch.await(65, TimeUnit.SECONDS)
                    return res[0]
                }
            }
            val id = UUID.randomUUID().toString()
            val latch = CountDownLatch(1)
            val res = booleanArrayOf(false)
            waits[id] = latch to res
            val i = Intent(c, ConfirmActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK)
                .putExtra("id", id).putExtra("title", title).putExtra("body", body)
            try {
                c.startActivity(i)
            } catch (_: Exception) {
            }
            // oyna ochilmasa (fon cheklovi) — bildirishnoma orqali ham ochish mumkin
            try {
                val pi = PendingIntent.getActivity(c, id.hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                c.getSystemService(NotificationManager::class.java).notify(
                    id.hashCode(),
                    Notification.Builder(c, AresApp.CH_ALERT).setSmallIcon(R.drawable.ic_ares)
                        .setContentTitle(title).setContentText("Tasdiqlash uchun bosing").setContentIntent(pi)
                        .setFullScreenIntent(pi, true).setAutoCancel(true).build()
                )
            } catch (_: SecurityException) {
            }
            val answered = try {
                latch.await(60, TimeUnit.SECONDS)
            } finally {
                waits.remove(id)
                c.getSystemService(NotificationManager::class.java).cancel(id.hashCode())
            }
            return answered && res[0]
        }
    }
}
