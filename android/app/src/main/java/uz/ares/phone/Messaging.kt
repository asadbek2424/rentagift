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
    private val TG = listOf("org.telegram.messenger", "org.telegram.messenger.web", "org.telegram.plus", "org.thunderdog.challegram", "tw.nekomimi.nekogram")
    private val WA = listOf("com.whatsapp", "com.whatsapp.w4b")

    private fun installed(c: Context, pkgs: List<String>) = pkgs.firstOrNull {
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
            who = a.optString("to").ifBlank { "+$number" }
        } else {
            val list = find(c, a.getString("to"))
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

        // chat ochilishini kutamiz: yozish maydoni paydo bo'lsin
        val input = waitInput(acc, pkg, 9000) ?: run {
            val why = if (app.startsWith("t")) "Telegram'da bu raqam ($who) bilan chat ochilmadi — u Telegram'da bo'lmasligi yoki raqamini yashirgan bo'lishi mumkin"
            else "Chat ochilmadi"
            return JSONObject().put("sent", false).put("error", why).put("screen", acc.dump())
        }
        val chatPkg = acc.rootInActiveWindow?.packageName?.toString() ?: pkg
        // matn (WhatsApp/SMS'da oldindan qo'yilgan bo'lishi mumkin)
        val cur = input.text?.toString()?.trim() ?: ""
        if (cur != text) {
            Halt.check()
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
        val clicked = btn.performAction(AccessibilityNodeInfo.ACTION_CLICK) || acc.gestureTap(btn, false)
        if (!clicked) throw IllegalStateException("Yuborish tugmasini bosib bo'lmadi")
        SystemClock.sleep(1200)
        // tekshiruv: yozish maydoni bo'shadimi
        val left = waitInput(acc, chatPkg, 1500)?.text?.toString()?.trim() ?: ""
        val sent = left != text
        return JSONObject().put("sent", sent).put("to", who).put("app", appName).put("phone", "+$number")
            .apply { if (!sent) put("note", "Bosildi, lekin matn maydonda qoldi — ekranni tekshiring") }
    }

    private fun confirm(c: Context, title: String, body: String): Boolean =
        FingerActivity.ask(c, title, body).also { if (it) SystemClock.sleep(700) }

    private fun waitInput(acc: AresAccessibility, pkg: String, ms: Long): AccessibilityNodeInfo? {
        val end = SystemClock.uptimeMillis() + ms
        while (SystemClock.uptimeMillis() < end) {
            val root = acc.rootInActiveWindow
            if (root != null && (pkg.isEmpty() || root.packageName?.toString() == pkg || pkg == "")) {
                editable(root)?.let { return it }
            }
            SystemClock.sleep(300)
            Halt.check()
        }
        return null
    }

    private fun editable(n: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (n.isEditable && n.isVisibleToUser && !n.isPassword) return n
        for (i in 0 until n.childCount) n.getChild(i)?.let { c -> editable(c)?.let { return it } }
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
