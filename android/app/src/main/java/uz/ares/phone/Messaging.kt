package uz.ares.phone

import android.content.Context
import android.content.Intent
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.provider.ContactsContract
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Kontakt nomi bilan xabar yuborish: kontakt telefonda topiladi (ro'yxat serverga ketmaydi),
 * chat raqam orqali to'g'ridan-to'g'ri ochiladi, matn yoziladi, egasi «Ha, yubor» desa — yuboriladi.
 */
object Messaging {
    data class Contact(val name: String, val phones: List<String>, val score: Int)

    // ------------------------------------------------------------ kontakt qidirish
    private val CYR = mapOf(
        'а' to "a", 'б' to "b", 'в' to "v", 'г' to "g", 'ғ' to "g", 'д' to "d", 'е' to "e", 'ё' to "yo", 'ж' to "j", 'з' to "z", 'и' to "i", 'й' to "y",
        'к' to "k", 'қ' to "q", 'л' to "l", 'м' to "m", 'н' to "n", 'о' to "o", 'ў' to "o", 'п' to "p", 'р' to "r", 'с' to "s", 'т' to "t", 'у' to "u",
        'ф' to "f", 'х' to "x", 'ҳ' to "h", 'ц' to "s", 'ч' to "ch", 'ш' to "sh", 'щ' to "sh", 'ъ' to "", 'ь' to "", 'ы' to "i", 'э' to "e", 'ю' to "yu", 'я' to "ya"
    )
    private val HONOR = setOf("aka", "akam", "akajon", "opa", "opam", "opajon", "brat", "uka", "ukam", "singlim", "domla", "ustoz", "aka.", "opa.")

    fun norm(s: String): String {
        val sb = StringBuilder()
        for (ch in s.lowercase()) sb.append(CYR[ch] ?: ch.toString())
        return sb.toString().replace(Regex("[ʻʼ'`’‘]"), "").replace(Regex("[^a-z0-9 ]"), " ").replace(Regex("\\s+"), " ").trim()
    }

    /** Unlilarsiz «skelet»: Doniyor ≈ Daniyor ≈ Doniyar */
    private fun skel(s: String) = s.replace(Regex("[aeiouy ]"), "").replace("x", "h").replace("q", "k")

    private fun lev(a: String, b: String): Int {
        val d = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            var prev = d[0]
            d[0] = i
            for (j in 1..b.length) {
                val t = d[j]
                d[j] = minOf(d[j] + 1, d[j - 1] + 1, prev + if (a[i - 1] == b[j - 1]) 0 else 1)
                prev = t
            }
        }
        return d[b.length]
    }

    private fun score(q: String, name: String): Int {
        val n = norm(name)
        if (n.isEmpty()) return 0
        if (n == q) return 100
        if (n == q.split(' ').joinToString(" ") { w -> if (w.length > 4) w.replace(Regex("(ning|ga|ka|qa|ni|dan|lar)$"), "") else w }) return 100
        // o'zbekcha qo'shimchalar: «Doniyor akaga» → «doniyor aka»
        val qt = q.split(' ').filter { it.isNotEmpty() }.map { w -> if (w.length > 4) w.replace(Regex("(ning|ga|ka|qa|ni|dan|lar)$"), "") else w }
        val nt = n.split(' ').filter { it.isNotEmpty() }
        if (qt.all { w -> nt.any { it.startsWith(w) } }) return 85
        if (n.contains(q)) return 75
        val qCore = qt.filter { it !in HONOR }
        if (qCore.isNotEmpty() && qCore.all { w -> nt.any { it.startsWith(w) } }) return 70
        if (qCore.isNotEmpty() && qCore.all { w -> nt.any { skel(it) == skel(w) && skel(w).length >= 2 } }) return 60
        if (qCore.isNotEmpty() && qCore.all { w -> nt.any { t -> w.length >= 4 && lev(w, t) <= (if (w.length >= 7) 2 else 1) } }) return 50
        return 0
    }

    fun find(c: Context, query: String): List<Contact> {
        if (c.checkSelfPermission(android.Manifest.permission.READ_CONTACTS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
            throw SecurityException("Kontaktlarga ruxsat berilmagan — ARES ilovasida «Kontaktlar»ni yoqing")
        val q = norm(query)
        if (q.isEmpty()) throw IllegalArgumentException("Kim ekanini ayting")
        val byName = LinkedHashMap<String, MutableSet<String>>()
        c.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER),
            null, null, null
        )?.use { cur ->
            while (cur.moveToNext()) {
                val name = cur.getString(0) ?: continue
                val num = cur.getString(1) ?: continue
                byName.getOrPut(name) { LinkedHashSet() }.add(phone(num))
            }
        }
        return byName.map { (name, phones) -> Contact(name, phones.filter { it.length >= 7 }.toList(), score(q, name)) }
            .filter { it.score > 0 && it.phones.isNotEmpty() }
            .sortedWith(compareByDescending<Contact> { it.score }.thenBy { it.name.length })
            .take(8)
    }

    /** +998 90 123-45-67 → 998901234567; 90 123 45 67 → 998901234567 */
    fun phone(raw: String): String {
        var d = raw.filter { it.isDigit() }
        if (d.length == 9) d = "998$d"
        if (d.startsWith("8") && d.length == 12 && d.startsWith("8998")) d = d.substring(1)
        return d
    }

    fun contactsJson(list: List<Contact>) = JSONArray().apply {
        list.forEach { put(JSONObject().put("name", it.name).put("phones", JSONArray(it.phones))) }
    }

    /** Aniq bitta odamni tanlash: aniq moslik yoki boshqalardan ancha yuqori ball */
    private fun pick(list: List<Contact>): Contact? {
        if (list.isEmpty()) return null
        val top = list[0]
        val same = list.filter { it.score == top.score }
        if (same.size == 1 && (top.score >= 70 || list.size == 1)) return top
        if (same.size > 1 && same.all { it.phones == top.phones }) return top
        return null
    }

    // ------------------------------------------------------------ xabar yuborish
    private val TEST = "uz.sinov.xabar" // faqat emulyator sinovi
    private val TG = listOf("org.telegram.messenger", "org.telegram.messenger.web", "org.telegram.plus", "org.thunderdog.challegram", "tw.nekomimi.nekogram")
    private val WA = listOf("com.whatsapp", "com.whatsapp.w4b")

    private fun installed(c: Context, pkgs: List<String>) = (if (pkgs === TG && c.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0) listOf(TEST) + pkgs else pkgs).firstOrNull {
        try {
            c.packageManager.getPackageInfo(it, 0); true
        } catch (e: Exception) {
            false
        }
    }

    fun hasTelegram(c: Context) = installed(c, TG) != null

    /** Faylni Telegram'ning «ulashish» oynasi orqali yuborish */
    fun sendFile(c: Context, name: String, path: String) {
        val acc = AresAccessibility.need()
        val p = installed(c, TG) ?: throw IllegalStateException("Telegram o'rnatilmagan")
        val uri = c.contentResolver.query(android.provider.MediaStore.Files.getContentUri("external"), arrayOf("_id"), "_data=?", arrayOf(path), null)?.use { if (it.moveToFirst()) android.content.ContentUris.withAppendedId(android.provider.MediaStore.Files.getContentUri("external"), it.getLong(0)) else null } ?: throw IllegalStateException("Faylni ulashib bo'lmadi")
        val ext = path.substringAfterLast('.', "").lowercase()
        acc.launch(Intent(Intent.ACTION_SEND).setType(android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION).setPackage(p))
        SystemClock.sleep(1800)
        if (!acc.press(Regex("^(search|поиск|qidir).*", RegexOption.IGNORE_CASE))) throw IllegalStateException("Telegram'da odamni qidirib bo'lmadi, o'zingiz tanlang")
        val f = waitInput(acc, p, 3000) ?: throw IllegalStateException("Qidiruv maydoni ochilmadi")
        f.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, name) })
        SystemClock.sleep(1500)
        if (!acc.press(Regex("^" + Regex.escape(name), RegexOption.IGNORE_CASE))) throw IllegalStateException("Telegram'da $name topilmadi")
        SystemClock.sleep(1000)
        findSend(acc, p)?.let { it.performAction(AccessibilityNodeInfo.ACTION_CLICK) || acc.gestureTap(it, false) } ?: throw IllegalStateException("Yuborish tugmasi topilmadi, o'zingiz bosing")
        SystemClock.sleep(800)
    }

    fun send(c: Context, a: JSONObject): JSONObject {
        val app = a.optString("app", "telegram").lowercase()
        val text = a.getString("text").trim()
        if (text.isEmpty()) throw IllegalArgumentException("Matn bo'sh")
        val acc = AresAccessibility.need()

        // kim?
        val explicit = a.optString("phone").filter { it.isDigit() }
        val who: String
        val number: String
        if (explicit.length >= 7) {
            number = phone(explicit)
            who = Odam.byPhone(c, number) ?: a.optString("to").ifBlank { "+$number" }
        } else {
            // «ukam», «onam» va eslab qolingan odamlar ham
            val one = try { Odam.find(c, a.getString("to"))?.let { Contact(it.name, listOf(Odam.phone(c, it)), 100) } } catch (_: Exception) { null }
            val list = if (one != null) listOf(one) else find(c, a.getString("to"))
            if (list.isEmpty()) return JSONObject().put("sent", false).put("error", "«${a.getString("to")}» kontaktlarda topilmadi")
            val p = pick(list) ?: return JSONObject().put("sent", false).put("need_choice", contactsJson(list))
                .put("note", "Bir nechta mos kontakt — egasidan qaysi biri ekanini so'rang, keyin phone bilan qayta chaqiring")
            if (p.phones.size > 1 && !a.optBoolean("any_phone")) {
                // bir odamda bir nechta raqam — birinchisini olamiz (odatda asosiysi)
            }
            number = p.phones[0]
            who = p.name
        }

        // chatni ochish
        val (pkg, intent) = when (app) {
            "telegram", "tg" -> {
                val p = installed(c, TG) ?: throw IllegalStateException("Telegram o'rnatilmagan")
                p to Intent(Intent.ACTION_VIEW, Uri.parse("tg://resolve?phone=$number")).setPackage(p)
            }
            "whatsapp", "wa" -> {
                val p = installed(c, WA) ?: throw IllegalStateException("WhatsApp o'rnatilmagan")
                p to Intent(Intent.ACTION_VIEW, Uri.parse("https://api.whatsapp.com/send?phone=$number&text=" + Uri.encode(text))).setPackage(p)
            }
            "sms" -> "" to Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:+$number")).putExtra("sms_body", text)
            else -> throw IllegalArgumentException("Ilova: telegram, whatsapp yoki sms")
        }
        acc.launch(intent)

        // Ilova ochilganda ekranda hali ESKI chat turgan bo'lishi mumkin. Shu odamning chati ochilganini
        // sarlavhasidan bilmaguncha hech narsa yozilmaydi va yuborilmaydi.
        val alias = Baza.read(c) { it.optJSONObject("chat_nomi")?.optString(number) ?: "" }
        val names = listOf(who, alias, number).filter { it.isNotEmpty() }
        var asked: String? = null
        if (app != "sms") {
            val end = SystemClock.uptimeMillis() + 9_000
            var seen = ""
            var same = 0L
            while (true) {
                Halt.check()
                val h = header(acc, pkg)
                if (h != null && isOpen(h, names)) break
                val now = SystemClock.uptimeMillis()
                val t = h?.joinToString(" · ")?.take(80) ?: ""
                if (t != seen) { seen = t; same = now }
                if (now > end) {
                    // guruh yoki kanal ochiq turibdi, yoki chat umuman ochilmadi
                    if (h == null || h.isEmpty() || h.any { GROUP.containsMatchIn(it) } || now - same < 2_500) return JSONObject().put("sent", false).put("error", "$who bilan chat ochilganiga ishonch yo'q, xabar yuborilmadi")
                    if (!confirm(c, "Chat nomi: «${h.first().take(40)}». Bu $who mi?", "«${text.take(200)}» yuborilsinmi?")) return JSONObject().put("sent", false).put("cancelled", true).put("error", "Egasi rad etdi, yuborilmadi")
                    asked = h.first()
                    Baza.edit(c) { Baza.obj(it, "chat_nomi").put(number, h.first()) }
                    break
                }
                SystemClock.sleep(150)
            }
        }
        val okNames = names + listOfNotNull(asked)
        val input = waitInput(acc, pkg, if (app == "sms") 9000 else 4000, app != "sms") ?: run {
            val why = if (app.startsWith("t")) "Telegram'da bu raqam ($who) bilan chat ochilmadi — u Telegram'da bo'lmasligi yoki raqamini yashirgan bo'lishi mumkin"
            else "Chat ochilmadi"
            return JSONObject().put("sent", false).put("error", why).put("screen", acc.dump())
        }
        val chatPkg = acc.rootInActiveWindow?.packageName?.toString() ?: pkg
        // matn (WhatsApp/SMS'da oldindan qo'yilgan bo'lishi mumkin)
        val cur = input.text?.toString()?.trim() ?: ""
        if (cur != text) {
            Halt.check()
            if (app != "sms" && header(acc, pkg)?.let { isOpen(it, okNames) } != true) return JSONObject().put("sent", false).put("error", "Boshqa chat ochilib qoldi, xabar yozilmadi")
            input.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            val b = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
            if (!input.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b)) throw IllegalStateException("Matnni yozib bo'lmadi")
            SystemClock.sleep(500)
        }

        // tasdiq — kimga va nima
        val appName = when {
            app.startsWith("t") -> "Telegram"
            app.startsWith("w") -> "WhatsApp"
            else -> "SMS"
        }
        val ok = "send" in Commands.kinds(a) || confirm(c, "$appName: $who ga yuborilsinmi?", "«${text.take(300)}»")
        if (!ok) return JSONObject().put("sent", false).put("cancelled", true).put("note", "Egasi rad etdi — matn chat maydonida qoldi, yuborilmadi")

        val btn = findSend(acc, chatPkg) ?: return JSONObject().put("sent", false).put("error", "«Yuborish» tugmasi topilmadi — matn yozib qo'yildi, egasi o'zi bossin").put("screen", acc.dump())
        Halt.check() // «To'xtat» bosilgan bo'lsa, yuborilmaydi
        if (app != "sms" && header(acc, chatPkg)?.let { isOpen(it, okNames) } != true) return JSONObject().put("sent", false).put("error", "Boshqa chat ochilib qoldi, xabar yuborilmadi")
        val clicked = btn.performAction(AccessibilityNodeInfo.ACTION_CLICK) || acc.gestureTap(btn, false)
        if (!clicked) throw IllegalStateException("Yuborish tugmasini bosib bo'lmadi")
        SystemClock.sleep(1200)
        // tekshiruv: yozish maydoni bo'shadimi
        val left = waitInput(acc, chatPkg, 1500, app != "sms")?.text?.toString()?.trim() ?: ""
        val sent = left != text
        return JSONObject().put("sent", sent).put("to", who).put("app", appName).put("phone", "+$number")
            .apply { if (!sent) put("note", "Bosildi, lekin matn maydonda qoldi — ekranni tekshiring") }
    }

    private val GROUP = Regex("\\d[\\d\\s.,]*[km]? ?(members?|subscribers?|участник\\w*|подписчик\\w*|a.zo\\w*|obunachi\\w*|ishtirokchi\\w*)", RegexOption.IGNORE_CASE)

    /** Ochiq chatning sarlavhasi: ekranning eng tepasidagi yozuvlar. null — bu ilova ochiq emas yoki yozish maydoni yo'q */
    fun header(acc: AresAccessibility, pkg: String): List<String>? {
        val root = acc.rootInActiveWindow ?: return null
        if (pkg.isNotEmpty() && root.packageName?.toString() != pkg) return null
        val h = acc.resources.displayMetrics.heightPixels
        if (editable(root, h * 0.4f) == null) return null // chat emas: pastda yozish maydoni yo'q
        val out = ArrayList<String>()
        fun go(n: AccessibilityNodeInfo) {
            if (!n.isVisibleToUser) return
            val r = Rect(); n.getBoundsInScreen(r)
            if (r.top > h * 0.17) return
            if (r.centerY() < h * 0.17 && !n.isEditable) (n.text ?: n.contentDescription)?.toString()?.trim()?.takeIf { it.isNotEmpty() }?.let { out += it }
            for (i in 0 until n.childCount) n.getChild(i)?.let { go(it) }
        }
        go(root)
        return out
    }

    /** Sarlavhada aynan shu odamning nomi yoki raqami bormi. Guruh va kanal hech qachon mos kelmaydi */
    fun isOpen(h: List<String>, names: List<String>): Boolean {
        if (h.any { GROUP.containsMatchIn(it) }) return false
        val parts = h.flatMap { it.split(',', '\n', '·', '•') + it }
        return names.any { w ->
            val k = norm(w)
            val d = w.filter { it.isDigit() }
            parts.any { p -> k.isNotEmpty() && norm(p) == k || k.isEmpty() && p.trim() == w.trim() || d.length >= 9 && p.filter { it.isDigit() } == d }
        }
    }

    /** AI chatda «Yuborish»ni bosmoqchi: ochiq chat egasi aytgan odam (yoki guruh)nikimi. null — mumkin */
    fun wrongChat(c: Context, acc: AresAccessibility, pkg: String, to: String): String? {
        val h = header(acc, pkg) ?: return null
        val now = h.firstOrNull { norm(it).length > 1 } ?: return null
        if (to.isBlank()) return "Hozir ochiq chat: «${now.take(50)}». Yuborishdan oldin «to»da egasi aytgan odam yoki guruh nomini bering"
        val real = try { Odam.find(c, to)?.name } catch (_: Exception) { null }
        val ok = isOpen(h, listOfNotNull(to, real)) || h.any { p -> p.split(',', '\n').any { norm(it) == norm(to) } }
        return if (ok) null else "Yuborilmadi: hozir «${now.take(50)}» chati ochiq, «${to.take(40)}» emas. Avval to'g'ri chatni oching"
    }

    private fun confirm(c: Context, title: String, body: String): Boolean =
        FingerActivity.ask(c, title, body).also { if (it) SystemClock.sleep(700) }

    private fun waitInput(acc: AresAccessibility, pkg: String, ms: Long, low: Boolean = false): AccessibilityNodeInfo? {
        val end = SystemClock.uptimeMillis() + ms
        while (SystemClock.uptimeMillis() < end) {
            val root = acc.rootInActiveWindow
            if (root != null && (pkg.isEmpty() || root.packageName?.toString() == pkg || pkg == "")) {
                editable(root, if (low) acc.resources.displayMetrics.heightPixels * 0.4f else 0f)?.let { return it }
            }
            SystemClock.sleep(300)
            Halt.check()
        }
        return null
    }

    private fun editable(n: AccessibilityNodeInfo, minY: Float = 0f): AccessibilityNodeInfo? {
        if (n.isEditable && n.isVisibleToUser && !n.isPassword && (minY == 0f || Rect().also { n.getBoundsInScreen(it) }.centerY() > minY)) return n
        for (i in 0 until n.childCount) n.getChild(i)?.let { c -> editable(c, minY)?.let { return it } }
        return null
    }

    private val SEND = Regex("^(send|send message|отправить|отправить сообщение|yuborish|jo'natish|gönder|senden|envoyer|enviar)$", RegexOption.IGNORE_CASE)
    private val SEND_ID = Regex("(^|[:/_])(send|send_button|send_btn|sendbutton|send_message_btn)$", RegexOption.IGNORE_CASE)

    /** «Yuborish» tugmasi: nomi/ID'si bo'yicha, ekranning pastki qismida, eng o'ngdagi */
    private fun findSend(acc: AresAccessibility, pkg: String): AccessibilityNodeInfo? {
        val end = SystemClock.uptimeMillis() + 3000
        while (SystemClock.uptimeMillis() < end) {
            val root = acc.rootInActiveWindow ?: run { SystemClock.sleep(200); null } ?: continue
            val found = ArrayList<AccessibilityNodeInfo>()
            collect(root, found)
            val h = acc.resources.displayMetrics.heightPixels
            val best = found.filter {
                val r = Rect(); it.getBoundsInScreen(r); r.centerY() > h * 0.45
            }.maxByOrNull { val r = Rect(); it.getBoundsInScreen(r); r.right + r.bottom }
            if (best != null) return best
            SystemClock.sleep(300)
            Halt.check()
        }
        return null
    }

    private fun collect(n: AccessibilityNodeInfo, out: MutableList<AccessibilityNodeInfo>) {
        if (!n.isVisibleToUser) return
        val label = (n.contentDescription ?: n.text)?.toString()?.trim() ?: ""
        val id = n.viewIdResourceName ?: ""
        if ((SEND.matches(label) || SEND_ID.containsMatchIn(id)) && !n.isEditable) out.add(n)
        for (i in 0 until n.childCount) n.getChild(i)?.let { collect(it, out) }
    }

    // ------------------------------------------------------------ qo'ng'iroq (egasi buyurgan)
    fun dial(c: Context, a: JSONObject): JSONObject {
        val explicit = a.optString("phone").filter { it.isDigit() }
        val (who, number) = if (explicit.length >= 7) a.optString("to") to phone(explicit) else {
            val list = find(c, a.getString("to"))
            if (list.isEmpty()) return JSONObject().put("ok", false).put("error", "«${a.getString("to")}» kontaktlarda topilmadi")
            val p = pick(list) ?: return JSONObject().put("ok", false).put("need_choice", contactsJson(list))
            p.name to p.phones[0]
        }
        Calls.dial(c, number)
        return JSONObject().put("ok", true).put("to", who).put("note", "Qo'ng'iroq boshlandi")
    }
}
