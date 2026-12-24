package uz.ares.phone

import android.content.Context
import android.provider.Telephony

/**
 * Parol, bank va SMS kodlar telefondan CHIQMAYDI: serverga yuborishdan oldin shu yerda to'xtatiladi.
 * Server tomonida ham xuddi shunday filtr bor (src/life/private.ts) — ikkalasini birga o'zgartiring.
 */
object Maxfiy {
    private val I = setOf(RegexOption.IGNORE_CASE)
    private val APP = Regex("(bank|\\bclick\\b|clickuz|com\\.ssdsoftwaresolutions|payme|uzum\\.?(bank|nasiya)|\\bhumo\\b|uzcard|paynet|apelsin|\\banor\\b|hamkor|ipoteka|\\balif\\b|\\btbc\\b|zoomrad|tinkoff|\\bqiwi\\b|paypal|\\bwallet\\b|walletnfcrel|authenticator|1password|bitwarden|lastpass|keepass)", I)
    private val WORD = Regex("(\\bkod\\w*|\\bcode\\b|код\\w*|parol\\w*|парол\\w*|password|passcode|\\botp\\b|\\bpin\\b|tasdiq\\w*|подтвержд\\w*|verif\\w*|kirish\\w* uchun)", I)
    private val NUM = Regex("(^|[^\\d.,:/])\\d{3}[\\s-]?\\d{3}(?![\\d.,:/]\\d)|(^|[^\\d.,:/])\\d{4,8}(?!\\d|[.,:/]\\d)")
    private val CARD = Regex("\\b(?:\\d[ -]?){15,18}\\d\\b|(^|\\s)\\*+\\s?\\d{4}\\b")
    const val HIDDEN = "[maxfiy: kod yoki bank ma'lumoti yashirildi]"

    /** Bank, to'lov va parol ilovalari: ARES ochmaydi, o'qimaydi, bosmaydi */
    fun app(pkg: String, label: String) = pkg != "uz.ares.phone" && (APP.containsMatchIn(pkg) || APP.containsMatchIn(label))

    fun secret(s: String) = CARD.containsMatchIn(s) || (WORD.containsMatchIn(s) && NUM.containsMatchIn(s))
    private fun num(s: String) = NUM.containsMatchIn(s)
    private fun word(s: String) = WORD.containsMatchIn(s)

    /** Bildirishnoma: null — umuman yuborilmaydi; aks holda (sarlavha, matn) maxfiy joyi yashirilgan */
    fun notif(pkg: String, app: String, title: String, text: String): Pair<String, String>? {
        if (app(pkg, app)) return null
        if (secret("$title\n$text")) return (if (num(title)) HIDDEN else title) to HIDDEN
        return title to text
    }

    /** Xabarlar ro'yxati (SMS ilovasi, bildirishnomalar pardasi): kod so'zi va raqam alohida qatorda ham bo'lishi mumkin */
    fun messages(c: Context, pkg: String) = pkg == "com.android.systemui" || pkg.contains("messaging") || pkg.contains(".mms") || try {
        pkg == Telephony.Sms.getDefaultSmsPackage(c)
    } catch (_: Exception) {
        false
    }

    /** Ekrandagi yozuvlardan qaysilari yashiriladi (indekslar) */
    fun hide(labels: List<String>, messages: Boolean): Set<Int> = labels.indices.filterTo(HashSet()) { i ->
        secret(labels[i]) || (messages && num(labels[i]) && (maxOf(0, i - 3)..minOf(labels.size - 1, i + 3)).any { word(labels[it]) })
    }
}

/** Egasi /stop bosgan: oqim to'xtatilgan bo'lsa, keyingi amal bajarilmaydi */
object Halt {
    const val MSG = "To'xtatildi"
    fun check() {
        if (Thread.currentThread().isInterrupted) throw InterruptedException(MSG)
    }
}
