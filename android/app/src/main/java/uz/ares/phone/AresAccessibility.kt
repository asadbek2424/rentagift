package uz.ares.phone

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Ekranni o'qish va boshqarish (Maxsus imkoniyatlar). Faqat ARES buyrug'i bilan ishlaydi.
 * Parol maydonlari o'qilmaydi va ularga yozilmaydi; «yuborish» turidagi tugmalar egasi tasdiqlagandan keyin bosiladi.
 */
class AresAccessibility : AccessibilityService() {
    override fun onServiceConnected() {
        instance = this
        MainActivity.refresh()
    }

    private var lastCheck = 0L

    /**
     * Telefon ishlatilayotganini shu yerda bilamiz: ARES xizmati yoki «ARES» tinglagichi o'lib qolgan bo'lsa — tiklaymiz.
     * (Maxsus imkoniyatlar xizmatini tizim o'zi doim ushlab turadi.)
     */
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val now = android.os.SystemClock.elapsedRealtime()
        if (now - lastCheck < 15_000) return
        lastCheck = now
        if (!Prefs.paired(this)) return
        if (!Prefs.background(this)) return
        try {
            Alive.check(this, "tinglagich o'chib qolgan")
        } catch (_: Exception) {
        }
    }
    override fun onInterrupt() {}

    /** Faqat qo'ng'iroq paytida: ovoz pasaytirish tugmasi ikki marta tez bosilsa, go'shak qo'yiladi (telefon cho'ntakda bo'lsa ham) */
    fun keys(on: Boolean) = try {
        val f = android.accessibilityservice.AccessibilityServiceInfo.FLAG_REQUEST_FILTER_KEY_EVENTS
        serviceInfo?.let { i -> i.flags = if (on) i.flags or f else i.flags and f.inv(); serviceInfo = i }
        Unit
    } catch (_: Exception) {
    }
    private var downAt = 0L
    override fun onKeyEvent(e: android.view.KeyEvent): Boolean {
        if (e.action == android.view.KeyEvent.ACTION_DOWN) android.util.Log.i(AresService.TAG, "tugma ${e.keyCode}")
        if (e.keyCode != android.view.KeyEvent.KEYCODE_VOLUME_DOWN || e.action != android.view.KeyEvent.ACTION_DOWN || e.repeatCount > 0) return false
        val now = android.os.SystemClock.elapsedRealtime()
        if (now - downAt < 600 && Calls.isActive(this)) { downAt = 0; CallBar.hang("ovoz tugmasi"); return true }
        downAt = now
        return false
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    // ------------------------------------------------------------ ekranni matnga aylantirish
    private val refs = ArrayList<AccessibilityNodeInfo>()

    /** Ochiq ilova bank/to'lov/parol ilovasi bo'lsa — to'xtaymiz. Har bir o'qish va bosishdan oldin chaqiriladi. */
    private fun open(): AccessibilityNodeInfo {
        Halt.check()
        val root = rootInActiveWindow ?: throw IllegalStateException("Ekran o'qilmadi (ekran qulflangan bo'lishi mumkin)")
        val pkg = root.packageName?.toString() ?: ""
        val name = appName(pkg)
        if (Maxfiy.app(pkg, name)) throw SecurityException("«$name» bank yoki parol ilovasi. ARES uni o'qimaydi va bosmaydi")
        return root
    }

    @Synchronized
    fun dump(): JSONObject {
        refs.clear()
        val root = open()
        val rows = ArrayList<Pair<String, String>>() // (chekinish va turi, yozuv)
        walk(root, 0, rows)
        val pkg = root.packageName?.toString() ?: ""
        val app = appName(pkg)
        val hide = Maxfiy.hide(rows.map { it.second }, Maxfiy.messages(this, pkg))
        val sb = StringBuilder()
        rows.forEachIndexed { i, r -> sb.append(r.first).append(if (i in hide) Maxfiy.HIDDEN else r.second).append('\n') }
        var text = sb.toString()
        if (text.length > 14_000) text = text.take(14_000) + "\n… (qisqartirildi — phone_scroll bilan davomini ko'ring)"
        return JSONObject().put("app", app).put("pkg", pkg).put("text", text.ifBlank { "(ekranda o'qiladigan matn yo'q)" })
    }

    private fun walk(n: AccessibilityNodeInfo, depth: Int, rows: ArrayList<Pair<String, String>>) {
        val sb = StringBuilder()
        if (!n.isVisibleToUser) return
        if (depth > 40 || refs.size > 400) return
        val label = when {
            n.isPassword -> "••• (parol maydoni)"
            else -> listOfNotNull(n.text?.toString(), n.contentDescription?.toString(), if (n.isEditable) n.hintText?.toString() else null)
                .map { it.trim().replace('\n', ' ') }.filter { it.isNotEmpty() }.distinct().joinToString(" · ").take(300)
        }
        val act = n.isClickable || n.isLongClickable || n.isEditable || n.isCheckable || n.isScrollable
        if (label.isNotEmpty() || act) {
            val kind = when {
                n.isEditable -> "maydon"
                n.isCheckable -> if (n.isChecked) "☑" else "☐"
                n.isScrollable -> "ro'yxat"
                n.isClickable -> "tugma"
                else -> ""
            }
            if (act) {
                refs.add(n)
                sb.append("  ".repeat(depth.coerceAtMost(8))).append('[').append(refs.size - 1).append("] ")
            } else sb.append("  ".repeat(depth.coerceAtMost(8)))
            if (kind.isNotEmpty()) sb.append('(').append(kind).append(") ")
            rows.add(sb.toString() to label.ifEmpty { n.viewIdResourceName?.substringAfter('/') ?: "" })
        }
        for (i in 0 until n.childCount) n.getChild(i)?.let { walk(it, depth + 1, rows) }
    }

    @Synchronized
    private fun node(ref: Int?, text: String?): AccessibilityNodeInfo {
        val root = open()
        if (ref != null) return refs.getOrNull(ref) ?: throw IllegalArgumentException("[$ref] topilmadi — avval phone_screen chaqiring")
        val found = root.findAccessibilityNodeInfosByText(text ?: "").filter { it.isVisibleToUser }
        return found.firstOrNull { clickableOf(it) != null } ?: found.firstOrNull() ?: throw IllegalArgumentException("«$text» ekranda topilmadi")
    }

    private fun clickableOf(n: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var c: AccessibilityNodeInfo? = n
        var i = 0
        while (c != null && i < 6) {
            if (c.isClickable) return c
            c = c.parent
            i++
        }
        return null
    }

    private fun labelOf(n: AccessibilityNodeInfo): String {
        val own = listOfNotNull(n.text, n.contentDescription, n.viewIdResourceName?.substringAfterLast('/')).joinToString(" ")
        if (own.isNotBlank()) return own
        val sb = StringBuilder()
        for (i in 0 until n.childCount) n.getChild(i)?.let { sb.append(' ').append(it.text ?: "").append(' ').append(it.contentDescription ?: "") }
        return sb.toString()
    }

    // ------------------------------------------------------------ amallar
    fun tap(ref: Int?, text: String?, long: Boolean, free: Set<String> = emptySet()): JSONObject {
        val n = node(ref, text)
        val target = clickableOf(n) ?: n
        val label = labelOf(target).trim()
        val pkg = rootInActiveWindow?.packageName?.toString() ?: ""
        if (SEND.containsMatchIn(label.lowercase()) && !allowed(label.lowercase(), free)) {
            val ok = FingerActivity.ask(this, "ARES «${label.take(60)}» tugmasini bosmoqchi", "Ilova: ${appName(pkg)}")
            if (!ok) throw SecurityException("Egasi rad etdi — bosilmadi")
            Thread.sleep(500) // barmoq izi oynasi yopilsin
        }
        Halt.check()
        val done = target.performAction(if (long) AccessibilityNodeInfo.ACTION_LONG_CLICK else AccessibilityNodeInfo.ACTION_CLICK) || gestureTap(target, long)
        if (!done) throw IllegalStateException("Bosib bo'lmadi")
        return settle()
    }

    // ------------------------------------------------------------ qulf: egasi ovoz chiqarib aytgan PIN (faqat tizimning qulf oynasida)
    private fun keyguard(): AccessibilityNodeInfo? = windows.mapNotNull { it.root }.firstOrNull { it.packageName?.toString()?.contains("systemui") == true && pad(it).isNotEmpty() }

    private fun each(n: AccessibilityNodeInfo, f: (AccessibilityNodeInfo) -> Unit, d: Int = 0) {
        if (d > 40) return
        f(n)
        for (i in 0 until n.childCount) n.getChild(i)?.let { each(it, f, d + 1) }
    }

    /** Raqam → tugma. Parol maydoni bo'lsa kaliti -1 */
    private fun pad(root: AccessibilityNodeInfo): Map<Int, AccessibilityNodeInfo> {
        val m = HashMap<Int, AccessibilityNodeInfo>()
        each(root, { n ->
            if (n.isEditable && n.isPassword) m[-1] = n
            val t = (n.text ?: n.contentDescription)?.toString()?.trim() ?: ""
            val k = if (t.length == 1 && t[0].isDigit()) t[0] - '0' else Regex("key_?(\\d)$").find(n.viewIdResourceName ?: "")?.groupValues?.get(1)?.toInt()
            if (k != null && (n.isClickable || m[k] == null)) m[k] = n
        })
        return if (m.containsKey(-1) || m.keys.count { it >= 0 } == 10) m else emptyMap()
    }

    /** true — terildi (to'g'riligini tizim tekshiradi). Raqamlar hech qayerga yozilmaydi. */
    fun enterPin(pin: String): Boolean {
        val end = android.os.SystemClock.elapsedRealtime() + 5_000
        var root = keyguard()
        while (root == null && android.os.SystemClock.elapsedRealtime() < end) { Thread.sleep(200); Halt.check(); root = keyguard() }
        val r = root ?: return false
        val p = pad(r)
        val keys = p.keys.count { it >= 0 } == 10
        if (keys) for (ch in pin) {
            val n = p[ch - '0'] ?: return false
            val b = clickableOf(n) ?: n
            if (!b.performAction(AccessibilityNodeInfo.ACTION_CLICK) && !gestureTap(b, false)) return false
            Thread.sleep(70)
        } else {
            val f = p[-1] ?: return false
            f.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, pin) })
            if (Build.VERSION.SDK_INT >= 30) f.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
        }
        // ba'zi telefonlar (Xiaomi) o'zi tekshiradi, ba'zisida «OK» kerak
        Thread.sleep(350)
        if (!ListenActivity.locked(this)) return true
        keyguard()?.let { k ->
            var ok: AccessibilityNodeInfo? = null
            each(k, { n -> if (Regex("key_enter|btn_?ok|enter_?key$").containsMatchIn(n.viewIdResourceName ?: "") || Regex("^(enter|ok|готово|ввод|kirish|tayyor|done)$", RegexOption.IGNORE_CASE).matches((n.contentDescription ?: n.text)?.toString()?.trim() ?: "")) ok = n })
            ok?.let { b -> b.performAction(AccessibilityNodeInfo.ACTION_CLICK) || gestureTap(b, false) }
        }
        return true
    }

    // ------------------------------------------------------------ qulflash, o'chirish, tezkor tugmalar
    /** Nomi yoki ID'si mos tugmani bosish (qaysi oynada bo'lsa ham). false — topilmadi */
    fun press(re: Regex, ids: Regex? = null): Boolean {
        for (r in windows.mapNotNull { it.root } + listOfNotNull(rootInActiveWindow)) {
            if (Maxfiy.app(r.packageName?.toString() ?: "", "")) continue
            var hit: AccessibilityNodeInfo? = null
            each(r, { n -> if (hit == null && n.isVisibleToUser && (listOfNotNull(n.contentDescription, n.text).any { re.containsMatchIn(it.toString().trim()) } || ids != null && ids.containsMatchIn(n.viewIdResourceName ?: ""))) hit = n })
            val h = hit ?: continue
            val b = clickableOf(h) ?: h
            if (b.performAction(AccessibilityNodeInfo.ACTION_CLICK) || gestureTap(b, false)) return true
        }
        return false
    }

    /** Tizimning o'z skrinshoti: galereyaga saqlanadi */
    fun shot() {
        if (Build.VERSION.SDK_INT < 28) throw UnsupportedOperationException("Skrinshot Android 9 dan ishlaydi")
        Overlay.remove()
        Thread.sleep(350)
        if (!performGlobalAction(GLOBAL_ACTION_TAKE_SCREENSHOT)) throw IllegalStateException("Skrinshot olinmadi")
    }

    /** Ro'yxatdagi n-qator (1 dan; -1 — oxirgisi; 0 — tanlab turilgani) */
    fun tapNth(n: Int) {
        val root = open()
        if (n == 0) {
            val f = root.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY) ?: root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            throw if (f != null && (clickableOf(f) ?: f).performAction(AccessibilityNodeInfo.ACTION_CLICK)) return else IllegalStateException("Qaysi birini? «Ikkinchisini bos» deb ayting")
        }
        var best: List<AccessibilityNodeInfo> = emptyList()
        // eng ko'p bir xil bosiladigan qatori bor ro'yxat
        each(root, { p ->
            if (p.isVisibleToUser && (p.isScrollable || p.collectionInfo != null || Regex("RecyclerView|ListView|GridView").containsMatchIn(p.className ?: ""))) {
                val rows = (0 until p.childCount).mapNotNull { p.getChild(it) }.filter { it.isVisibleToUser }.mapNotNull { k -> if (k.isClickable) k else { var h: AccessibilityNodeInfo? = null; each(k, { x -> if (h == null && x.isClickable) h = x }); h } }
                if (rows.size > best.size) best = rows
            }
        })
        if (best.isEmpty()) { val l = ArrayList<AccessibilityNodeInfo>(); each(root, { x -> if (x.isClickable && x.isVisibleToUser) l += x }); best = l }
        val r = Rect()
        val l = best.sortedWith(compareBy({ it.getBoundsInScreen(r); r.top / 20 }, { it.getBoundsInScreen(r); r.left }))
        val t = (if (n < 0) l.lastOrNull() else l.getOrNull(n - 1)) ?: throw IllegalStateException("Ro'yxatda ${l.size} ta bor")
        if (SEND.containsMatchIn(labelOf(t).lowercase()) && !allowed(labelOf(t).lowercase(), emptySet())) return tap(null, labelOf(t).trim(), false).let {}
        if (!t.performAction(AccessibilityNodeInfo.ACTION_CLICK) && !gestureTap(t, false)) throw IllegalStateException("Bosib bo'lmadi")
    }

    fun lockNow(): JSONObject {
        if (Build.VERSION.SDK_INT < 28) throw UnsupportedOperationException("Qulflash Android 9 dan ishlaydi")
        if (!performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)) throw IllegalStateException("Telefon qulflanmadi")
        return JSONObject().put("locked", true)
    }

    private fun systemui() = windows.mapNotNull { it.root }.filter { it.packageName?.toString()?.let { p -> p.contains("systemui") || p == "android" || p.contains("miui") } == true }

    private fun find(re: Regex, ms: Long): AccessibilityNodeInfo? {
        val end = android.os.SystemClock.elapsedRealtime() + ms
        do {
            Halt.check()
            var hit: AccessibilityNodeInfo? = null
            for (r in systemui()) each(r, { n -> if (hit == null && n.isVisibleToUser && listOfNotNull(n.text, n.contentDescription).any { re.containsMatchIn(it.toString().trim().lowercase()) }) hit = n })
            if (hit != null) return hit
            Thread.sleep(120)
        } while (android.os.SystemClock.elapsedRealtime() < end)
        return null
    }

    /**
     * Android ilovaga telefonni o'zi o'chirishga ruxsat bermaydi: tizimning quvvat oynasi ochiladi va kerakli tugma bosiladi.
     * Ba'zi telefonlarda (Xiaomi) tugma o'rniga surgich bor: bosish yordam bermasa, pastga (o'chirish) yoki tepaga (qayta yoqish) suriladi.
     */
    fun power(action: String): JSONObject {
        val off = action != "restart"
        if (!performGlobalAction(GLOBAL_ACTION_POWER_DIALOG)) throw IllegalStateException("Quvvat oynasi ochilmadi")
        val re = if (off) OFF else REBOOT
        var n = find(re, 3_000)
        if (n == null) {
            val x = find(if (off) REBOOT else OFF, 200)
            if (x == null) { drag(null, off); if (find(ANY, 700) != null) throw IllegalStateException("Quvvat oynasida tugma topilmadi, o'zingiz bosing") }
        }
        var tries = 0
        while (n != null && tries++ < 3) { // ayrimlari ikkinchi marta tasdiqlashni so'raydi
            val b = clickableOf(n)
            if (tries == 1 && b != null) b.performAction(AccessibilityNodeInfo.ACTION_CLICK) else if (tries == 2) { if (!gestureTap(n, false)) drag(n, off) } else drag(n, off)
            Thread.sleep(900)
            n = find(re, 300)
        }
        return JSONObject().put("power", if (off) "off" else "restart")
    }

    private fun drag(n: AccessibilityNodeInfo?, down: Boolean) {
        val dm = resources.displayMetrics
        val x = dm.widthPixels / 2f
        val r = Rect()
        n?.getBoundsInScreen(r)
        val y0 = dm.heightPixels / 2f
        val y1 = if (n != null && !r.isEmpty) r.exactCenterY() + (if (down) 60 else -60) else y0 + dm.heightPixels * (if (down) 0.3f else -0.3f)
        gesture(GestureDescription.StrokeDescription(Path().apply { moveTo(if (r.isEmpty) x else r.exactCenterX(), y0); lineTo(if (r.isEmpty) x else r.exactCenterX(), y1) }, 0, 450))
    }

    /** Tezkor sozlamalar pardasidagi tugma: hozirgi holati o'qiladi, kerak bo'lsa bosiladi va natija qayta tekshiriladi */
    fun toggle(what: String, on: Boolean): JSONObject {
        val re = TILES[what] ?: throw IllegalArgumentException("Noma'lum sozlama: $what")
        return try {
            tile(what, re, on)
        } catch (e: IllegalStateException) {
            Halt.check()
            page(what, on) ?: throw e
        }
    }

    /** Tugma pardada bo'lmasa: sozlama oynasidagi asosiy kalit */
    private fun page(what: String, on: Boolean): JSONObject? {
        val i = when (what) {
            "wifi" -> if (Build.VERSION.SDK_INT >= 29) android.provider.Settings.Panel.ACTION_WIFI else android.provider.Settings.ACTION_WIFI_SETTINGS
            "bluetooth" -> android.provider.Settings.ACTION_BLUETOOTH_SETTINGS
            "location" -> android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS
            "airplane" -> android.provider.Settings.ACTION_AIRPLANE_MODE_SETTINGS
            "nfc" -> android.provider.Settings.ACTION_NFC_SETTINGS
            "saver" -> android.provider.Settings.ACTION_BATTERY_SAVER_SETTINGS
            else -> return null
        }
        // parda ochiq qolsa, sozlama uning ostida qoladi
        if (Build.VERSION.SDK_INT >= 31) performGlobalAction(GLOBAL_ACTION_DISMISS_NOTIFICATION_SHADE)
        else if (rootInActiveWindow?.packageName == "com.android.systemui") performGlobalAction(GLOBAL_ACTION_HOME)
        Thread.sleep(500)
        launch(Intent(i))
        fun key(): AccessibilityNodeInfo? {
            var hit: AccessibilityNodeInfo? = null
            (listOfNotNull(rootInActiveWindow) + windows.mapNotNull { it.root }).firstOrNull { it.packageName?.toString()?.contains("settings") == true }?.let { r -> each(r, { n -> if (n.isCheckable && n.isVisibleToUser && (hit == null || (n.className?.contains("Switch") == true && hit?.className?.contains("Switch") != true))) hit = n }) }
            return hit
        }
        fun wait(ms: Long, ok: (AccessibilityNodeInfo) -> Boolean): AccessibilityNodeInfo? {
            val end = android.os.SystemClock.elapsedRealtime() + ms
            while (android.os.SystemClock.elapsedRealtime() < end) { Halt.check(); key()?.let { if (ok(it)) return it }; Thread.sleep(200) }
            return null
        }
        try {
            val k = wait(5_000) { true } ?: throw IllegalStateException("Sozlama oynasida kalit topilmadi (${windows.mapNotNull { it.root?.packageName }.joinToString()})")
            if (k.isChecked == on) return JSONObject().put("what", what).put("on", on).put("changed", false)
            val b = clickableOf(k) ?: k
            if (!b.performAction(AccessibilityNodeInfo.ACTION_CLICK)) gestureTap(k, false)
            wait(5_000) { it.isChecked == on } ?: throw IllegalStateException("Bosildi, lekin holati o'zgarmadi")
            return JSONObject().put("what", what).put("on", on).put("changed", true).put("checked", true)
        } finally {
            performGlobalAction(GLOBAL_ACTION_BACK)
        }
    }

    private fun tile(what: String, re: Regex, on: Boolean): JSONObject {
        if (!performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)) throw IllegalStateException("Tezkor sozlamalar ochilmadi")
        try {
            var t = find(re, 2_500)
            var page = 0
            while (t == null && page++ < 3) { side(); t = find(re, 600) }
            if (t == null) throw IllegalStateException("Bu tugma tezkor sozlamalarda yo'q")
            val was = state(t)
            if (was == on) return JSONObject().put("what", what).put("on", on).put("changed", false)
            val b = clickableOf(t) ?: t
            if (!b.performAction(AccessibilityNodeInfo.ACTION_CLICK) && !gestureTap(b, false)) throw IllegalStateException("Tugma bosilmadi")
            var now: Boolean? = null
            val end = android.os.SystemClock.elapsedRealtime() + 4_000
            while (android.os.SystemClock.elapsedRealtime() < end) { Thread.sleep(250); now = find(re, 300)?.let { state(it) }; if (now == on) break }
            if (now != null && now != on) throw IllegalStateException("Bosildi, lekin holati o'zgarmadi")
            return JSONObject().put("what", what).put("on", on).put("changed", true).put("checked", now != null)
        } finally {
            performGlobalAction(GLOBAL_ACTION_BACK)
            Thread.sleep(150)
            if (systemui().any { r -> var q = false; each(r, { n -> if (re.containsMatchIn((n.contentDescription ?: n.text ?: "").toString().lowercase())) q = true }); q }) performGlobalAction(GLOBAL_ACTION_BACK)
        }
    }

    /** Tugma yoqilganmi. null — bilib bo'lmadi */
    private fun state(n: AccessibilityNodeInfo): Boolean? {
        var x: AccessibilityNodeInfo? = n
        repeat(4) {
            val m = x ?: return null
            if (m.isCheckable) return m.isChecked
            val s = listOfNotNull(if (Build.VERSION.SDK_INT >= 30) m.stateDescription else null, m.contentDescription, m.text).joinToString(" ").lowercase()
            if (Regex("(^|[\\s,.])(off|выкл\\w*|отключен\\w*|o.chiq|o.chirilgan|disabled)([\\s,.]|$)").containsMatchIn(s)) return false
            if (Regex("(^|[\\s,.])(on|вкл\\w*|включен\\w*|yoqilgan|yoniq|connected|подключен\\w*|ulangan)([\\s,.]|$)").containsMatchIn(s)) return true
            x = m.parent
        }
        return null
    }

    private fun side() {
        val dm = resources.displayMetrics
        gesture(GestureDescription.StrokeDescription(Path().apply { moveTo(dm.widthPixels * 0.85f, dm.heightPixels * 0.35f); lineTo(dm.widthPixels * 0.15f, dm.heightPixels * 0.35f) }, 0, 250))
        Thread.sleep(500)
    }

    fun type(ref: Int?, text: String): JSONObject {
        val n = if (ref != null) node(ref, null) else open().findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: throw IllegalArgumentException("Fokusdagi maydon yo'q — ref bering")
        if (n.isPassword) throw SecurityException("Parol maydoniga ARES yozmaydi")
        if (!n.isEditable) throw IllegalArgumentException("Bu matn maydoni emas")
        n.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        val b = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        if (!n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b)) throw IllegalStateException("Yozib bo'lmadi")
        return settle(400)
    }

    fun scroll(dir: String): JSONObject {
        val root = open()
        val s = findScrollable(root)
        val act = if (dir == "up") AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD else AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
        if (s == null || !s.performAction(act)) swipe(dir)
        return settle(700)
    }

    private fun findScrollable(n: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (n.isScrollable && n.isVisibleToUser) return n
        for (i in 0 until n.childCount) n.getChild(i)?.let { c -> findScrollable(c)?.let { return it } }
        return null
    }

    fun nav(key: String): JSONObject {
        Halt.check()
        val a = when (key) {
            "back" -> GLOBAL_ACTION_BACK
            "home" -> GLOBAL_ACTION_HOME
            "recents" -> GLOBAL_ACTION_RECENTS
            "notifications" -> GLOBAL_ACTION_NOTIFICATIONS
            else -> throw IllegalArgumentException("Noma'lum tugma: $key")
        }
        performGlobalAction(a)
        return try {
            settle(900)
        } catch (e: SecurityException) {
            JSONObject().put("ok", true).put("note", e.message)
        }
    }

    /** Ilovani ochish — maxsus imkoniyat xizmati fondan ilova ochishi mumkin */
    fun launch(i: Intent) {
        Halt.check()
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        startActivity(i)
    }

    private fun settle(ms: Long = 1200): JSONObject {
        Thread.sleep(ms)
        return dump()
    }

    private fun appName(pkg: String) = try {
        packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (e: Exception) {
        pkg
    }

    fun gestureTap(n: AccessibilityNodeInfo, long: Boolean): Boolean {
        val r = Rect()
        n.getBoundsInScreen(r)
        if (r.isEmpty) return false
        val p = Path().apply { moveTo(r.exactCenterX(), r.exactCenterY()) }
        return gesture(GestureDescription.StrokeDescription(p, 0, if (long) 800 else 60))
    }

    private fun swipe(dir: String) {
        val dm = resources.displayMetrics
        val x = dm.widthPixels / 2f
        val (y1, y2) = if (dir == "up") dm.heightPixels * 0.3f to dm.heightPixels * 0.75f else dm.heightPixels * 0.75f to dm.heightPixels * 0.3f
        val p = Path().apply { moveTo(x, y1); lineTo(x, y2) }
        gesture(GestureDescription.StrokeDescription(p, 0, 350))
    }

    private fun gesture(s: GestureDescription.StrokeDescription): Boolean {
        val latch = CountDownLatch(1)
        var ok = false
        gestureAt = android.os.SystemClock.uptimeMillis()
        dispatchGesture(GestureDescription.Builder().addStroke(s).build(), object : GestureResultCallback() {
            override fun onCompleted(g: GestureDescription?) {
                ok = true
                latch.countDown()
            }

            override fun onCancelled(g: GestureDescription?) = latch.countDown()
        }, null)
        latch.await(3, TimeUnit.SECONDS)
        return ok
    }

    fun screenshot(): JSONObject {
        if (Build.VERSION.SDK_INT < 30) throw UnsupportedOperationException("Skrinshot Android 11+ da ishlaydi")
        // rasmdagi kodni yashirib bo'lmaydi — ekranda kod yoki karta ko'rinsa, rasm olinmaydi
        if (dump().optString("text").contains(Maxfiy.HIDDEN)) throw SecurityException("Ekranda kod yoki karta raqami bor. Skrinshot olinmadi")
        val latch = CountDownLatch(1)
        var out: JSONObject? = null
        var err: String? = null
        takeScreenshot(Display.DEFAULT_DISPLAY, mainExecutor, object : TakeScreenshotCallback {
            override fun onSuccess(r: ScreenshotResult) {
                try {
                    val hw = Bitmap.wrapHardwareBuffer(r.hardwareBuffer, r.colorSpace) ?: throw IllegalStateException("rasm yo'q")
                    var bmp = hw.copy(Bitmap.Config.ARGB_8888, false)
                    r.hardwareBuffer.close()
                    val maxSide = 1600
                    if (maxOf(bmp.width, bmp.height) > maxSide) {
                        val k = maxSide.toFloat() / maxOf(bmp.width, bmp.height)
                        bmp = Bitmap.createScaledBitmap(bmp, (bmp.width * k).toInt(), (bmp.height * k).toInt(), true)
                    }
                    val bo = ByteArrayOutputStream()
                    bmp.compress(Bitmap.CompressFormat.JPEG, 80, bo)
                    out = JSONObject().put("mime", "image/jpeg").put("data", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP)).put("width", bmp.width).put("height", bmp.height)
                } catch (e: Exception) {
                    err = e.message
                }
                latch.countDown()
            }

            override fun onFailure(code: Int) {
                err = "Skrinshot olinmadi (kod $code)"
                latch.countDown()
            }
        })
        latch.await(10, TimeUnit.SECONDS)
        return out ?: throw IllegalStateException(err ?: "Skrinshot vaqti tugadi")
    }

    companion object {
        /** ARES o'zi ekranga bosgan payt (egasining teginishi bilan adashmasin) */
        @Volatile var gestureAt = 0L

        @Volatile var instance: AresAccessibility? = null

        private val OFF = Regex("^(power ?off|shut ?down|turn off|выключ\\w*|выключить питание|отключить питание|o.chirish|ochirish|quvvatni o.chirish|завершение работы)")
        private val REBOOT = Regex("^(restart|reboot|перезагруз\\w*|перезапус\\w*|qayta (yoqish|yuklash|ishga)|o.chirib yoqish)")
        private val ANY = Regex("(power|restart|reboot|выключ|перезагруз|o.chirish|qayta yuklash)")
        private val TILES = mapOf(
            "wifi" to Regex("^(wi-?fi|wlan)"),
            "bluetooth" to Regex("^(bluetooth|блютуз)"),
            "airplane" to Regex("^(airplane|flight|aeroplane|авиа|самол[её]т|в самол[её]те|parvoz|samolyot)"),
            "data" to Regex("^(mobile data|cellular|мобильн\\w* (данн|интернет|передача)|mobil (internet|ma.lumot|aloqa))"),
            "location" to Regex("^(location|gps|геолокац|местоположен|геоданн|joylashuv)"),
            "dnd" to Regex("^(do not disturb|не беспокоить|bezovta)"),
            "saver" to Regex("^(battery saver|power saving|экономия|энергосбереж|quvvat(ni)? tejash|batareya(ni)? tejash)"),
            "hotspot" to Regex("^(hotspot|mobile hotspot|точка доступа|ulanish nuqtasi|kirish nuqtasi)"),
            "dark" to Regex("^(dark (theme|mode)|т[её]мн\\w* (тем|режим)|qorong|tungi (mavzu|rejim))"),
            "nfc" to Regex("^nfc"),
        )

        private val PAY = Regex("\\bpay|buy|order|transfer|checkout|to'la|tola|sotib|xarid|оплат|купить|заказ|перевест|заплат")
        private val DEL = Regex("delete|remove|erase|uninstall|o'chir|ochir|удал|стереть")
        private val INS = Regex("install|o'rnat|установ")

        /** To'lov — har doim so'raladi; qolgani egasi shu ishda buyurgan bo'lsa so'ralmaydi */
        fun allowed(label: String, free: Set<String>) = !PAY.containsMatchIn(label) && when {
            DEL.containsMatchIn(label) -> "delete" in free
            INS.containsMatchIn(label) -> "install" in free
            else -> "send" in free || (Regex("confirm|tasdiq|подтверд|submit").containsMatchIn(label) && free.isNotEmpty())
        }

        /** Bularni bosish xabar/pul/post yuboradi — har safar egasidan so'raladi */
        private val SEND = Regex("send|post|publish|submit|share|pay|buy|order|confirm|transfer|reply|tweet|yubor|jo'nat|jonat|delete|remove|erase|uninstall|install|o'chir|ochir|o'rnat|удал|стереть|установ|tasdiq|to'la|tola|sotib|ulash|joyla|e'lon|отправ|опубликов|подтверд|оплат|купить|заказ|перевест|поделит|ответ")

        fun need(): AresAccessibility = instance ?: throw IllegalStateException("«Maxsus imkoniyatlar»da ARES yoqilmagan — ilovani ochib yoqing")
    }
}
