package uz.ares.phone

/**
 * Aytilgan gapni telefonning o'zida tushunish (internetsiz, modelsiz). Sof Kotlin: Android'ga bog'liq emas, sinovi android/test/buyruq.
 * Ishonch bo'lmasa null qaytadi va gap odatdagidek Claude'ga boradi.
 */
object Buyruq {
    /** Hozir telefonda nima ketyapti: «o'chir» shunga qarab tushuniladi */
    enum class Ish { YOQ, JIRINGLAYAPTI, QONGIROQ, MUSIQA, BUDILNIK, YOL }

    data class Cmd(val act: String, val a: Map<String, Any> = emptyMap()) {
        fun s(k: String) = a[k] as? String ?: ""
        fun n(k: String) = (a[k] as? Number)?.toInt() ?: 0
        fun has(k: String) = k in a
    }

    private val CYR = mapOf('а' to "a", 'б' to "b", 'в' to "v", 'г' to "g", 'д' to "d", 'е' to "e", 'ё' to "yo", 'ж' to "j", 'з' to "z", 'и' to "i", 'й' to "y", 'к' to "k", 'л' to "l", 'м' to "m", 'н' to "n", 'о' to "o", 'п' to "p", 'р' to "r", 'с' to "s", 'т' to "t", 'у' to "u", 'ф' to "f", 'х' to "x", 'ц' to "s", 'ч' to "ch", 'ш' to "sh", 'щ' to "sh", 'ъ' to "", 'ы' to "i", 'ь' to "", 'э' to "e", 'ю' to "yu", 'я' to "ya", 'ў' to "o", 'қ' to "q", 'ғ' to "g", 'ҳ' to "h", 'ş' to "sh", 'ç' to "ch", 'ı' to "i", 'ö' to "o", 'ō' to "o", 'ü' to "u", 'ğ' to "g")

    /** Kichik lotin, tutuq belgisiz: «Қўшиқни қўй», «qo‘shiqni qo'y» → «qoshiqni qoy» */
    fun flat(t: String): String {
        val b = StringBuilder()
        for (ch in t.lowercase()) if (ch !in "‘’ʻʼ`´'") b.append(CYR[ch] ?: ch.toString())
        return b.toString()
    }

    private class W(val raw: String, val f: String, val o: String = raw)

    private fun words(t: String): List<W> = t.trim().split(Regex("\\s+")).map { w ->
        W(w.replace(Regex("^[^\\p{L}\\p{N}+]+|[^\\p{L}\\p{N}%]+$"), ""), flat(w).replace(Regex("[^a-z0-9%+:.]"), "").trim('.', ':'), w)
    }.filter { it.f.isNotEmpty() }

    private val ARES = Regex("ar[ei]s|oris|aras|arest|areis")
    private val HI = Regex("(as)?salom\\w*|salam|hey|ey|xey")
    private val FILL = Regex("iltimos|menga|manga|hozir|darrov|tez|tezroq|xop|xo|mayli|endi|qani|qalay|pojalusta|deyman|aytaman|yana|bir|chi")

    private fun strip(l: List<W>): List<W> {
        var x = l
        if (x.isNotEmpty() && ARES.matches(x[0].f)) x = x.drop(1) else if (x.size > 1 && HI.matches(x[0].f) && ARES.matches(x[1].f)) x = x.drop(2)
        if (x.isNotEmpty() && ARES.matches(x.last().f)) x = x.dropLast(1)
        return x
    }

    // ------------------------------------------------------------ sonlar
    private val ONE = mapOf("nol" to 0, "bir" to 1, "ikki" to 2, "uch" to 3, "tort" to 4, "besh" to 5, "olti" to 6, "yetti" to 7, "sakkiz" to 8, "toqqiz" to 9)
    private val TEN = mapOf("on" to 10, "yigirma" to 20, "ottiz" to 30, "qirq" to 40, "ellik" to 50, "oltmish" to 60, "yetmish" to 70, "sakson" to 80, "toqson" to 90)
    private val SUF = Regex("(inchisini|inchisi|inchini|inchi|nchisini|nchisi|nchini|nchi|tasini|tasi|ta|larga|larda|da|ga|dan|ka|lik|ning|ni|%)$")

    private fun num1(w: String): Int? {
        Regex("^(\\d{1,4})(%|\\D{0,7})$").find(w)?.let { return it.groupValues[1].toInt() }
        ONE[w]?.let { return it }; TEN[w]?.let { return it }
        if (w == "yuz") return 100
        val b = w.replace(SUF, "")
        if (b != w) { ONE[b]?.let { return it }; TEN[b]?.let { return it }; if (b == "yuz") return 100 }
        return null
    }

    /** i o'rnidan boshlab son: qiymat va nechta so'z */
    private fun numAt(l: List<String>, i: Int): Pair<Int, Int>? {
        val a = l.getOrNull(i)?.let { num1(it) } ?: return null
        val isTen = TEN.values.contains(a) && !l[i][0].isDigit() && TEN.containsKey(l[i])
        if (isTen) l.getOrNull(i + 1)?.let { n -> if (!n[0].isDigit()) num1(n)?.takeIf { it in 1..9 }?.let { return a + it to 2 } }
        return a to 1
    }

    private fun firstNum(l: List<String>): Int? { for (i in l.indices) numAt(l, i)?.let { return it.first }; return null }

    /** Ketma-ket sonlar (PIN bo'lishi mumkin): jurnalga yozilmaydi */
    fun manyNumbers(t: String) = flat(t).split(Regex("\\s+")).count { it.isNotEmpty() && num1(it) != null } >= 2

    private val ORD = listOf("birinchi", "ikkinchi", "uchinchi", "tortinchi", "beshinchi", "oltinchi", "yettinchi", "sakkizinchi", "toqqizinchi", "oninchi")

    /** «ertaga 7 da», «soat yetti yarimda», «7:30 da», «kechqurun sakkizda» → soat, daqiqa, ertaga */
    private fun clock(l: List<String>): Triple<Int, Int, Boolean>? {
        val tom = "ertaga" in l || "ertangi" in l
        val pm = l.any { Regex("kechqurun|kechki|kechasi|oqshom|tushdan|kunduzi").matches(it) }
        for (i in l.indices) {
            Regex("^(\\d{1,2})[:.](\\d{2})\\D*$").find(l[i])?.let { m ->
                var h = m.groupValues[1].toInt(); val mi = m.groupValues[2].toInt()
                if (h < 24 && mi < 60) { if (pm && h in 1..11) h += 12; return Triple(h, mi, tom) }
            }
        }
        for (i in l.indices) {
            val (v, n) = numAt(l, i) ?: continue
            if (v > 24) continue
            if (l.getOrNull(i + n)?.let { Regex("(daqiqa|minut|soniya|sekund|foiz)\\w*").matches(it) } == true) continue
            var h = v % 24; var mi = 0
            val nx = l.getOrNull(i + n)
            if (nx != null && Regex("yarim\\w*").matches(nx)) mi = 30 else numAt(l, i + n)?.let { if (it.first in 1..59) mi = it.first }
            if (pm && h in 1..11) h += 12
            return Triple(h, mi, tom)
        }
        return null
    }

    private fun secs(l: List<String>): Int? {
        var sum = 0
        var i = 0
        while (i < l.size) {
            val p = numAt(l, i)
            if (p == null) { if (l[i] == "yarim" && l.getOrNull(i + 1)?.startsWith("soat") == true) { sum += 1800; i += 2; continue }; i++; continue }
            var u = l.getOrNull(i + p.second) ?: return null
            var half = false
            if (u == "yarim") { half = true; u = l.getOrNull(i + p.second + 1) ?: return null }
            val k = when { Regex("(soniya|sekund|sek)\\w*").matches(u) -> 1; Regex("(daqiqa|minut|min)\\w*").matches(u) -> 60; Regex("soat\\w*").matches(u) -> 3600; else -> 0 }
            if (k == 0) { i++; continue }
            sum += p.first * k + if (half) k / 2 else 0
            i += p.second + 1
        }
        return sum.takeIf { it in 1..86400 }
    }

    // ------------------------------------------------------------ gaplar
    private const val Q = "(qil|qiling|qilib ber|qilib qoy|qilgin|qilsin|qilvor|qilib yubor)"
    private const val PUT = "(qoy|qoyib ber|qoying|qoygin|qoyib yubor|qoyvor|chal|chalib ber|ijro et|eshittir|yoq|yoqib ber|top|topib qoy|topib ber)"
    private const val OFF = "(ochir|ochirib qoy|ochirib tashla|ochiring|ochirgin|ochirvor|ochirib ber|sondir|tugat|tugating)"
    private const val ON = "(yoq|yoqib qoy|yoqib ber|yoqing|yoqgin|yoqvor|och|ochib ber|ishga tushir)"
    private const val STOP = "(toxtat|toxtating|toxtatib qoy|toxtatib tur|toxta|toxtasin|pauza|pauza qil|pauzaga qoy|stop|jim)"
    private fun r(p: String) = Regex("^(?:$p)$")

    private val NEXT = r("(musiqani |qoshiqni )?(keyingisi|keyingisini|keyingi|keyingisiga|keyingisiga ot|otkaz|otkazib yubor|otkazvor|boshqasini|boshqasi)( $PUT| ot)?|(keyingi|boshqa) (qoshiq|qoshiqni|qoshiqqa|musiqa|musiqani|musiqaga|trek|trekni|video|videoni)( $PUT| ot)?|(qoshiq|musiqa|qoshiqni|musiqani) (almashtir|otkaz|ozgartir|almashtirib ber|ozgartirib ber|ozgartirvor|almashtirvor|ozgartirgin|almashtirgin|ozgartirib yubor)|(musiqani |qoshiqni )?(boshqasiga|keyingisiga) (ol|ot|otkaz|almashtir|ozgartir)|(boshqa|keyingi) (qoshiqqa|musiqaga|trekka|videoga) (ol|ot|otkaz|almashtir)")
    private val PREV = r("(oldingisi|oldingisini|avvalgisi|avvalgisini|oldingi|avvalgi)( (qoshiq|qoshiqni|musiqa|musiqani|trek|video|videoni))?( $PUT| qaytar| qayt)?")
    private val GO = r("(musiqani |qoshiqni |videoni )?(davom et|davom ettir|davom etsin|davom ettirib yubor|davom|davomini qoy|qaytadan qoy|play|qoyib yubor)")
    private val BEGIN = r("(qoshiqni |musiqani |videoni )?(boshidan|boshiga|boshidan boshla)( $PUT| boshla| qaytar| qayt)?")
    private val WHAT = r("(bu |hozir |hozirgi )?(qaysi|qanaqa|qanday|nima|kimning) (qoshiq|qoshigi|musiqa|musiqasi|ashula)( bu| ekan| chalinyapti| qoyilgan| ketyapti)?|(bu )?(qoshiq|qoshiqning|musiqaning) nomi( nima)?|(bu |buni )?kim (aytyapti|kuylayapti)( buni)?|nima (chalinyapti|qoyilgan)")
    private val LIKE = r("(buni|shuni|bu qoshiqni|qoshiqni) (yoqtirdim|yoqtiraman|sevimlilarga qosh|sevimliga qosh|saqla)|layk( bos| qoy| bosib qoy)?|(bu )?(qoshiq )?yoqdi|sevimlilarga qosh")
    private val LOOP = r("(shuni|buni|shu qoshiqni|bu qoshiqni|qoshiqni|bittasini) (takrorla|takrorlab tur|takrorlasin|qaytar|qaytarib tur|aylantir)|takrorla|takrorlasin|takrorlab tur")
    private val UNLOOP = r("(takrorlashni|takrorlanishni) $OFF|takrorlama|(takrorlashni )?bas qil")
    private val SIM = r("(shunga|bunga|shunaqa|shunaqasini|shunga ozi|bunga ozi) ?(oxshash|oxshashini|oxshagan|oxshaganini)?( (qoshiq|musiqa|musiqani))?( $PUT)|(oxshash|oxshashini) $PUT")
    private val UP = r("(musiqani |ovozni |ovozini |ovozi )?(biroz |sal |ozgina |yanayam )?(balandroq|balandlat|balandroq qil|balandlatib ber|baland qil|kotar|ovozni oshir|oshir|kuchaytir|gromche)( qil| ber)?")
    private val DOWN = r("(musiqani |ovozni |ovozini |ovozi )?(biroz |sal |ozgina |yanayam )?(pastroq|pasaytir|pastroq qil|pasaytirib ber|past qil|sekinroq|sekinlat|kamaytir|tishe|tinchroq qil)( qil| ber)?")
    private val HANG = r("(goshakni|trubkani|telefonni|qongiroqni|suhbatni) (qoy|qoyib yubor|qoyvor|tashla|tugat|tugating|yop|bekor qil)|(boldi|boldi boldi|xayr) $OFF|qongiroqni $OFF|goshakni $OFF")
    private val TAKE = r("(goshakni|trubkani|telefonni|qongiroqni) (ol|kotar|olgin|kotargin|oling|qabul qil)|(qongiroqqa )?javob ber")
    private val DENY = r("(goshakni|trubkani|telefonni|qongiroqni) (olma|kotarma|rad et|ochir|ochirib qoy|tashla|qoy)|olma|kotarma|rad et|rad qil|kerak emas|kerakmas|tashla|qoy|$OFF")
    private val SPK = r("karnay(ga|ni|da)?( (ol|yoq|qil|otkaz|och|chiqar|gapir|qoy))?|(ovozni|ovozini) (karnayga|tashqariga) (ol|chiqar|qil|otkaz)|gromkiy( ga ol| yoq| svyaz)?")
    private val SPKOFF = r("karnayni $OFF|karnaydan (ol|chiqar|chiq)|(quloqqa|goshakka) (ol|otkaz|qaytar)")
    private val READ = r("(yangi |kelgan |oxirgi )?(xabarlarni|xabarlarimni|xabarlar|xabarni|smslarni|smsni|bildirishnomalarni|bildirishnomalar|xabarini|xabar)( menga)? (oqi|oqib ber|oqigin|oqing|oqichi|ayt|aytib ber)|(oqi|oqib ber|oqing|oqigin)|(yangi )?(xabar|xabarlar) (bormi|keldimi|kelganmi)|kim (yozdi|yozibdi|yozgan)")
    private val HOME = r("bosh ekran(ga|ni)?( (qayt|chiq|och|ot|oching))?|(uy|asosiy) ekran(ga|ni)?( (qayt|chiq|och))?|hammasini yop|ekranni tozala")
    private val BACK = r("orqaga( (qayt|qaytar|chiq|qaytgin))?|ortga( qayt)?")
    private val DW = r("(ekranni )?(pastga|pastroqqa|pasga)( (tush|tushir|sur|surib ber|tushgin|aylantir))?")
    private val UPW = r("(ekranni )?(tepaga|yuqoriga|teparoqqa|yuqoriroqqa)( (chiq|chiqar|sur|kotar|kotaril|aylantir))?")
    private val SHOT = r("(ekranni |ekrandan )?(skrinshot|skrin|skrinshotni|skrinshod|screenshot)( (ol|qil|olib ber|oling|olgin))?|ekranni (rasmga|suratga) (ol|olib ber)|ekranni saqla")
    private val PHOTO = r("(meni )?(rasmga|suratga) (ol|olib ber|oling|olgin|olvor)|(rasm|surat) (ol|olib ber)|(selfi|selfie)( (ol|qil))?|(old kamera bilan|old kamerada) (rasmga|suratga) ol")
    private val LOCK = r("(telefonni|ekranni|telefon|ekran)? ?(qulfla|qulflab qoy|qulflagin|qulflang|qulfga qoy|blokla|bloklab qoy|qulf qil)|ekranni $OFF")
    private val PW = r("(telefonni|tilifonni|telefon|smartfonni) (butunlay |umuman |toliq |polniy )?$OFF")
    private val RB = r("(telefonni|telefon) (qayta|qaytadan) (yoq|yukla|ishga tushir|yoqib ber)|(telefonni|telefon) (ochirib yoq|restart qil|perezagruzka qil)")
    private val QUIET = r("(telefonni )?(ovozsiz|jim|bezovta qilma|bezovta qilmaslik|sukut)( rejim\\w*)?( (qil|qilib qoy|yoq|yoqib qoy|qoy|otkaz|ot))?|telefonni (jim|ovozsiz) $Q")
    private val LOUD = r("(ovozsizni|ovozsiz rejimni|jim rejimni|bezovta qilma rejimini|bezovta qilmaslikni|bezovta qilmaslik rejimini|sukutni) $OFF|(telefon |telefonni )?ovozini (yoq|och|chiqar)|ovozli (qil|rejim)")
    private val BAT = r("(batareya|batareyam|batareyka|zaryad|zaryadim|quvvat|telefon zaryadi|batareyasi)( (qancha|nechchi|necha|necha foiz|nechi foiz|qancha qoldi|qancha qolgan|foizi|foizi qancha|bormi))")
    private val TIME = r("soat (necha|nechi|nechchi|necha boldi|nechi boldi|nechchi boldi)( boldi)?|hozir soat (necha|nechi|nechchi)")
    private val MUTE = r("tinglama|tinglashni toxtat|eshitma|quloq solma|jim tur|bizni tinglama")
    private val STOPALL = r("toxta|toxtagin|bas|bas qil|bekor qil|hammasini toxtat|boldi toxta|boldi|kerak emas|kerakmas")
    private val SLEEP = r("(men )?(uxlayman|uxlamoqchiman|uxlagani yotdim|yotaman|uxlashga ketdim)|xayrli tun")
    private val ROAD = r("(men )?(yolga chiqdim|yolga chiqyapman|haydayapman|mashinadaman|rulga otirdim)")
    private val CAME = r("(men )?(yetib keldim|yetib bordim|yetdim|manzildaman)")
    private val MYHOME = r("(bu|shu) (mening |meni )?(uyim|manzilim)|(mening )?uyim (shu|shu yer|shu yerda)|shu yerni uy(im)? deb saqla|uyimni saqla")
    private val MAPOFF = r("(xaritani|navigatorni|navigatsiyani|yolni|yol korsatishni) (yop|yopib qoy|ochir|toxtat|ochirib qoy)")
    private val LEFT = r("(yolga |manzilga |uyga )?(qancha|necha daqiqa|necha kilometr|yana qancha) (qoldi|qolgan|yol qoldi|bor)|(qachon|nechada) (yetaman|yetib boraman|boraman)")
    private val AGAIN = r("(keyinroq|kechroq|biroz keyin|yana ozgina|yana uxlay|yana biroz)( (jiringla|uygot|chal))?")
    private val YES = r("ha|xa|xop|mayli|albatta|ha ha|ha qil|ha yubor|ha ochir|tasdiqlayman|ha tasdiqlayman|rozi|roziman|da")
    private val NO = r("yoq|yoq kerak emas|kerak emas|bekor qil|qilma|yoq qilma|net")
    val yes = { t: String -> YES.matches(join(t)) }
    val no = { t: String -> NO.matches(join(t)) }

    private val TOG = listOf(
        "wifi" to Regex("wifi|vayfay|wayfay|wi fi|vay fay|wi-fi|vay-fay"), "bluetooth" to Regex("bluetooth|blutuz|blyutuz|blutus|bluetus|blyutus|blutut"),
        "airplane" to Regex("samolyot( rejimi)?|aviarejim|parvoz rejimi"), "data" to Regex("mobil (internet|aloqa|data)|internet"), "location" to Regex("joylashuv|lokatsiya|geolokatsiya|gps"),
        "saver" to Regex("(batareya|quvvat|zaryad) tejash( rejimi)?|batareyani tejash( rejimi)?"), "hotspot" to Regex("xotspot|hotspot|modem rejimi|tarqatish"), "dark" to Regex("(qorongi|tungi|qora) (rejim|mavzu)"), "nfc" to Regex("nfc"),
    )
    private val APPS = listOf(
        "YouTube Music" to "yutub muzik|youtube music|yutub music", "YouTube" to "youtube|yutub|yutup|yutyub|yutube", "Telegram" to "telegram|telegra|telegiram|teleqram|tg", "Instagram" to "instagram|insta|instagramm", "WhatsApp" to "vatsap|whatsapp|votsap|vatsapp|watsap",
        "Chrome" to "chrome|xrom|xrome|krom|brauzer|brauzir", "Kamera" to "kamera|camera", "Sozlamalar" to "sozlama|sozlamalar|nastroyka|nastroyki", "Galereya" to "galereya|galereyya|rasmlar", "TikTok" to "tiktok|tik tok",
        "Maps" to "xarita|xaritalar|maps|karta|google maps", "Kalkulyator" to "kalkulyator|kalkulator", "Spotify" to "spotify|spotifay", "Yandex" to "yandeks|yandex", "Kontaktlar" to "kontakt|kontaktlar", "Soat" to "soat|budilnik", "Taqvim" to "taqvim|kalendar",
    ).map { it.first to Regex(it.second) }
    private val NOAPP = Regex("(eshik|xabar|fayl|papka|sayt|sahifa|oyna|chat|kanal|guruh|profil|video|havola|link|qulf|telefon|ekran|chiroq|fonar|musiqa|qoshiq|kompyuter|noutbuk|loyiha|hamma|ozi|xat|pochta|suhbat|ovoz|dars|uy|koz|deraza|darvoza|kitob|mashina|kran|joy|yol|parol|pin)\\w*")
    private val FAR = Regex("kompyuter\\w*|noutbuk\\w*|botda|botga|saytda|saytga|google\\w*|gugl\\w*|internetdan")

    private fun join(t: String) = strip(words(t)).joinToString(" ") { it.f }
    private fun bare(w: String) = w.replace(Regex("(ning|ni|ga|da|dan|ka|qa)$"), "").ifEmpty { w }

    fun app(name: String): String? { val f = flat(name).trim(); return APPS.firstOrNull { it.second.matches(f) || it.second.matches(bare(f)) }?.first }

    /** Hozirgi ishga oid qisqa buyruqlar: chaqirmasdan ham bajariladi (ovoz egasiniki bo'lsa) */
    fun short(text: String, now: Ish): Cmd? {
        val l = strip(words(text))
        if (l.isEmpty() || l.size > 7) return null
        val f = l.map { it.f }
        val s = f.joinToString(" ")
        val boldi = s.removePrefix("boldi ")
        if (MUTE.matches(s)) return Cmd("mute")
        val vol = if (UP.matches(s)) Cmd("volume", mapOf("change" to "up")) else if (DOWN.matches(s)) Cmd("volume", mapOf("change" to "down")) else null
        when (now) {
            Ish.JIRINGLAYAPTI -> {
                if (TAKE.matches(s) || r("ol|kotar|olgin|kotargin|gaplashaman").matches(s)) return Cmd("answer")
                if (r("(keyin|keyinroq|hozir bandman keyin) (qongiroq|telefon) qilaman( deb( yoz| ayt| yozib yubor)?)?|bandman( deb yoz)?").matches(s)) return Cmd("reject_text", mapOf("text" to if (s.startsWith("bandman")) "Hozir bandman, keyin yozaman." else "Hozir gaplasholmayman, keyin qo'ng'iroq qilaman."))
                if (DENY.matches(boldi) || DENY.matches(s)) return Cmd("reject")
            }
            Ish.QONGIROQ -> {
                if (SPK.matches(s)) return Cmd("speaker", mapOf("on" to true))
                if (SPKOFF.matches(s)) return Cmd("speaker", mapOf("on" to false))
                if (HANG.matches(s) || PW.matches(s) || r("$OFF|goshakni qoy|telefonni $OFF|qoy|tugat").matches(boldi)) return Cmd("hangup")
                if (vol != null) return vol.copy(a = vol.a + ("stream" to "call"))
                if (r("mikrofonni $OFF").matches(s)) return Cmd("mic", mapOf("on" to false))
                if (r("mikrofonni $ON").matches(s)) return Cmd("mic", mapOf("on" to true))
            }
            Ish.BUDILNIK -> {
                if (r("$OFF|$STOP|boldi|(budilnikni|taymerni|signalni) ($OFF|$STOP)|turdim|uygondim|uyg.?ondim").matches(s) || r("$OFF|$STOP").matches(boldi)) return Cmd("ring_off")
                if (AGAIN.matches(s)) return Cmd("ring_later", mapOf("min" to 5))
                if (Regex("keyin|keyinroq").containsMatchIn(s)) secs(f)?.let { return Cmd("ring_later", mapOf("min" to maxOf(1, it / 60))) }
                if (vol != null) return vol.copy(a = vol.a + ("stream" to "alarm"))
            }
            Ish.YOL -> {
                if (MAPOFF.matches(s)) return Cmd("map_off")
                if (LEFT.matches(s)) return Cmd("map_left")
            }
            else -> {}
        }
        if (now == Ish.MUSIQA || now == Ish.YOL) {
            if (r("$STOP|$OFF|(musiqani|qoshiqni|videoni) ($STOP|$OFF)").matches(s) || r("$STOP|$OFF").matches(boldi)) return Cmd("media", mapOf("action" to "pause"))
        }
        if (now != Ish.QONGIROQ && now != Ish.JIRINGLAYAPTI && now != Ish.BUDILNIK) music(s, f)?.let { return it }
        if (vol != null) return vol
        // ekran
        if (DW.matches(s)) return Cmd("scroll", mapOf("dir" to "down"))
        if (UPW.matches(s)) return Cmd("scroll", mapOf("dir" to "up"))
        if (BACK.matches(s)) return Cmd("nav", mapOf("key" to "back"))
        if (HOME.matches(s)) return Cmd("nav", mapOf("key" to "home"))
        nth(s, f)?.let { return it }
        return null
    }

    private fun nth(s: String, f: List<String>): Cmd? {
        if (r("(shuni|buni|shunga|shu yerni) (bos|bosgin|tanla|och)").matches(s)) return Cmd("tap_nth", mapOf("n" to 0))
        val v = f.lastOrNull() ?: return null
        if (f.size > 4 || !Regex("bos|bosgin|bosing|och|ochgin|tanla|qoy|kir").matches(v)) return null
        for (w in f.dropLast(1)) {
            val b = w.replace(Regex("(si|sini|ni|siga|ga|tasini)$"), "").replace(Regex("si$"), "")
            val i = ORD.indexOf(b)
            if (i >= 0) return Cmd("tap_nth", mapOf("n" to i + 1))
            Regex("^(\\d{1,2})-?(inchi|nchi)?\\w*$").find(w)?.let { m -> if (f.size == 2) return Cmd("tap_nth", mapOf("n" to m.groupValues[1].toInt())) }
            if (b == "oxirgi") return Cmd("tap_nth", mapOf("n" to -1))
        }
        return null
    }

    private fun music(s: String, f: List<String>): Cmd? {
        if (NEXT.matches(s)) return Cmd("media", mapOf("action" to "next"))
        if (PREV.matches(s)) return Cmd("media", mapOf("action" to "prev"))
        if (BEGIN.matches(s)) return Cmd("media", mapOf("action" to "restart"))
        if (GO.matches(s)) return Cmd("media", mapOf("action" to "play"))
        if (WHAT.matches(s)) return Cmd("media", mapOf("action" to "status"))
        if (LIKE.matches(s)) return Cmd("media", mapOf("action" to "like"))
        if (LOOP.matches(s)) return Cmd("media", mapOf("action" to "loop"))
        if (UNLOOP.matches(s)) return Cmd("media", mapOf("action" to "unloop"))
        if (f.size <= 5) {
            val dir = if (f.any { it == "oldinga" || it == "oldinroqqa" }) 1 else if (f.any { it == "orqaga" || it == "ortga" }) -1 else 0
            if (dir != 0) secs(f)?.let { return Cmd("media", mapOf("action" to "seek", "by" to it * dir)) }
        }
        return null
    }

    /** Bitta gap — bitta yoki bir nechta ish: «telefonni och, YouTube'ga kir, musiqa qo'y» → Cmd("chain") */
    fun parse(text: String, now: Ish = Ish.YOQ): Cmd? {
        if (text.length > 400) return null
        val l = strip(words(text))
        val raw = if (l.size in 3..30) steps(l, now, null)?.takeIf { it.isNotEmpty() } else null
        val c = raw?.let { fold(it) }
        if (c != null && raw.first().act in FIRST) return pack(c)
        one(text, now)?.let { return it }
        return if (c != null && c.size > 1) pack(c) else null
    }

    private fun pack(l: List<Cmd>) = if (l.size == 1) l[0] else Cmd("chain", mapOf("list" to l))
    @Suppress("UNCHECKED_CAST") fun list(x: Cmd): List<Cmd> = if (x.act == "chain") x.a["list"] as List<Cmd> else listOf(x)

    private val FIRST = setOf("open", "unlock")
    /** Ortidan yana ish kelishi mumkin bo'lganlar. Xabar matni esa gapning oxirigacha ketadi */
    private val HEAD = setOf("open", "unlock", "volume", "media", "quiet", "toggle", "flash", "bright", "nav", "scroll", "tap_nth", "speaker", "play", "call", "hangup", "shot", "timer", "alarm", "close", "clean")
    private val GLUE = Regex("va|keyin|song|undan|shundan|hamda|yana|endi|keyn")

    private fun steps(l0: List<W>, now: Ish, app: String?): List<Cmd>? {
        val l = l0.dropWhile { GLUE.matches(it.f) }
        if (l.isEmpty() || l.all { FILL.matches(it.f) || it.f == "ber" }) return emptyList()
        for (n in 1..l.size) {
            val t = l.take(n).joinToString(" ") { it.o }
            val c = one(t, now, true) ?: (if (n == l.size && app in PLAYERS) later(l, app!!) else null) ?: continue
            if (n == l.size) return listOf(c)
            if (c.act !in HEAD) continue
            steps(l.drop(n), now, if (c.act == "open") c.s("app") else app)?.let { return listOf(c) + it }
        }
        return null
    }

    private val PLAYERS = mapOf("YouTube" to "youtube", "YouTube Music" to "ytmusic", "Spotify" to "spotify")
    /** «YouTube'ga kirib, Yulduz Usmonova qo'y»: ilova oldinroq aytilgan */
    private fun later(l: List<W>, app: String): Cmd? {
        val m = Regex("^(.{2,60}?) $PUT$").find(l.joinToString(" ") { it.f }) ?: return null
        return Cmd("play", mapOf("query" to l.take(m.groupValues[1].split(" ").size).joinToString(" ") { it.raw }.replace(Regex("(ning|ni)$"), ""), "app" to PLAYERS[app]!!))
    }

    /** «Telegramga kir, Aliga yoz…»: ilovani alohida ochish shart emas, ish o'sha ilovada bajariladi */
    private fun fold(l: List<Cmd>): List<Cmd> {
        val out = ArrayList<Cmd>()
        for (x in l) {
            val p = out.lastOrNull()
            val w = if (p?.act == "open") p.s("app") else ""
            val into = when {
                x.act == "message" -> when (w) { "Telegram" -> "telegram"; "WhatsApp" -> "whatsapp"; "Xabarlar" -> "sms"; "Telefon", "Kontaktlar" -> ""; else -> null }
                x.act == "call" -> when (w) { "Telegram" -> "telegram"; "WhatsApp" -> "whatsapp"; "Telefon", "Kontaktlar", "Xabarlar" -> ""; else -> null }
                x.act == "play" -> PLAYERS[w]
                else -> null
            }
            if (into != null) { out.removeAt(out.size - 1); out += if (into.isEmpty() || x.has("app")) x else x.copy(a = x.a + ("app" to into)) } else out += x
        }
        return out
    }

    private fun one(text: String, now: Ish = Ish.YOQ, mid: Boolean = false): Cmd? {
        if (text.length > 400) return null
        val l0 = strip(words(text))
        if (l0.isEmpty()) return null
        short(text, now)?.let { return it }
        val l = l0.filterIndexed { i, w -> !(FILL.matches(w.f) && !(w.f == "bir" && num1(l0.getOrNull(i + 1)?.f ?: "") != null) && !(w.f == "bir" && l0.getOrNull(i + 1)?.f?.let { Regex("(daqiqa|soat|minut)\\w*").matches(it) } == true)) }.ifEmpty { l0 }
        val f = l.map { it.f }
        val s = f.joinToString(" ")
        if (f.any { FAR.matches(it) }) return null

        // odam bilan bog'lanish (matn ichidagi so'zlar boshqa buyruqqa o'xshab qolmasin deb birinchi)
        if (CLEAN.matches(s)) return Cmd("clean")
        write(l0)?.let { return it }
        call(l)?.let { return it }
        if (f.size > 12) return null

        if (TAKE.matches(s)) return Cmd("answer")
        if (HANG.matches(s)) return Cmd("hangup")
        if (SPK.matches(s)) return Cmd("speaker", mapOf("on" to true))
        if (SPKOFF.matches(s)) return Cmd("speaker", mapOf("on" to false))
        if (READ.matches(s)) return Cmd("read")
        Regex("^(.{2,40}?)(ning|dan kelgan|dan) (xabarini|xabarlarini|yozganini|xabarni|smsini|xabarlarni) (oqi|oqib ber|oqigin|ayt)$").find(s)?.let { return Cmd("read", mapOf("who" to it.groupValues[1].trim())) }
        Regex("^(.{2,40}?) (nima|nma) (yozdi|yozibdi|yozgan|debdi)$").find(s)?.let { if (it.groupValues[1] != "kim") return Cmd("read", mapOf("who" to it.groupValues[1].trim())) }

        if (LOCK.matches(s)) return Cmd("lock")
        if (RB.matches(s)) return Cmd("power", mapOf("action" to "restart"))
        if (PW.matches(s)) return Cmd("power", mapOf("action" to "off"))
        if (LOUD.matches(s)) return Cmd("quiet", mapOf("on" to false))
        if (QUIET.matches(s)) return Cmd("quiet", mapOf("on" to true))
        if (BAT.matches(s)) return Cmd("battery")
        if (TIME.matches(s)) return Cmd("time")
        if (SHOT.matches(s)) return Cmd("shot")
        if (PHOTO.matches(s)) return Cmd("photo", mapOf("front" to (s.contains("selfi") || s.contains("old kamera") || s.startsWith("meni "))))
        if (SLEEP.matches(s)) return Cmd("scene", mapOf("name" to "uyqu"))
        if (ROAD.matches(s)) return Cmd("scene", mapOf("name" to "yol"))
        if (CAME.matches(s)) return Cmd("scene", mapOf("name" to "yetdim"))
        if (MYHOME.matches(s)) return Cmd("set_home")
        if (MAPOFF.matches(s)) return Cmd("map_off")

        // chiroq, yorug'lik
        if (r("(chiroqni|fonarni|fonar|chiroq|fonarikni|fanarni|fanorni) $ON").matches(s)) return Cmd("flash", mapOf("on" to true))
        if (r("(chiroqni|fonarni|fonar|chiroq|fonarikni|fanarni|fanorni) $OFF").matches(s)) return Cmd("flash", mapOf("on" to false))
        if (Regex("^(ekran(ni|ning)? )?(yoruglik|yorqinlik|yorugligi|yorqinligi|yarkost)\\w*").containsMatchIn(s)) {
            firstNum(f)?.let { if (it in 1..100) return Cmd("bright", mapOf("level" to it)) }
            if (Regex("(pasaytir|kamaytir|past|xira|tushir)").containsMatchIn(s)) return Cmd("bright", mapOf("change" to -1))
            if (Regex("(oshir|kotar|baland|kuchaytir|kopaytir|yorug qil|maksimal)").containsMatchIn(s)) return Cmd("bright", if (s.contains("maksimal")) mapOf("level" to 100) else mapOf("change" to 1))
            if (s.contains("avto")) return Cmd("bright", mapOf("auto" to true))
        }
        // Wi-Fi va boshqa kalitlar
        Regex("^(.+?)(ni|ini)? ($ON|$OFF)$").find(s)?.let { m ->
            val w = m.groupValues[1] + m.groupValues[2]
            TOG.firstOrNull { t -> t.second.matches(w) || listOf("ini", "ni", "i").any { w.endsWith(it) && t.second.matches(w.removeSuffix(it).trim()) } }?.let { t -> return Cmd("toggle", mapOf("what" to t.first, "on" to !Regex(OFF).matches(m.groupValues[3]))) }
        }

        // ovoz balandligi
        if (Regex("^(ovoz|ovozi|ovozni|ovozini|tovush|tovushni|musiqani|musiqa|qoshiqni)\\b").containsMatchIn(s) || (f.size <= 3 && f.any { it.startsWith("foiz") || it.endsWith("%") })) {
            val n = firstNum(f)
            if (n != null && n in 0..100 && (f.any { it.startsWith("foiz") || it.endsWith("%") } || f.size <= 4 && s.startsWith("ovoz")) && !Regex("keyin|soniya|daqiqa").containsMatchIn(s)) return Cmd("volume", mapOf("level" to n))
            if (r("(ovoz|ovozni|ovozini|musiqani) (maksimal|toliq|oxirigacha|eng baland)( $Q| kotar| qoy| oshir)?").matches(s)) return Cmd("volume", mapOf("level" to 100))
            if (r("(ovozni|ovozini) $OFF").matches(s)) return Cmd("volume", mapOf("change" to "mute"))
        }

        // vaqt: musiqa taymeri, taymer, budilnik
        if (Regex("keyin").containsMatchIn(s) && Regex("($OFF|$STOP)$").containsMatchIn(s) && !Regex("wifi|bluetooth|telefon|kompyuter").containsMatchIn(s)) secs(f)?.let { return Cmd("sleep", mapOf("sec" to it)) }
        if (Regex("taymer\\w*").containsMatchIn(s)) secs(f)?.let { return Cmd("timer", mapOf("sec" to it)) }
        if (Regex("(uygot\\w*|budilnik\\w*|turgiz\\w*)").containsMatchIn(s) && !Regex("$OFF$|bekor|ochirib|qaysi|necha").containsMatchIn(s)) {
            if (Regex("keyin").containsMatchIn(s)) secs(f)?.let { return Cmd("alarm", mapOf("in" to it)) }
            clock(f)?.let { return Cmd("alarm", mapOf("h" to it.first, "m" to it.second, "tom" to it.third)) }
        }

        // xarita
        Regex("^(.{1,60}?)(ga|ka|qa|gacha) (olib boradigan )?(yolni|yol) (korsat|korsatib ber|topib ber|top|och|qur)$").find(s)?.let { m ->
            val k = f.indexOfLast { it.startsWith("yol") }
            return if (Regex("uy|uyim").matches(m.groupValues[1])) Cmd("route", mapOf("home" to true)) else Cmd("route", mapOf("to" to l.take(k).joinToString(" ") { it.raw }.replace(Regex("(ga|ка|ka|qa|gacha|га)$"), "")))
        }
        Regex("^(eng yaqin|yaqin atrofdagi|yaqindagi|yaqin orada|atrofdagi)( joylashgan)? (.{2,40}?)( (qayerda|qayerda bor|top|topib ber|korsat|bormi|qani))?$").find(s)?.let { return Cmd("near", mapOf("q" to it.groupValues[3].replace(Regex("(ni|ga)$"), ""))) }

        // musiqa qo'yish
        music(s, f)?.let { return it }
        if (r("(musiqani|qoshiqni|videoni|ashulani) ($STOP|$OFF)|pauza( qil| qoy)?").matches(s)) return Cmd("media", mapOf("action" to "pause"))
        if (SIM.matches(s)) return Cmd("similar")
        Regex("^(biror |biron |bitta )?(tinchroq|tinch|sokin|mayin|quvnoqroq|quvnoq|xursand|shoxroq|shox|raqsbop|gamgin|romantik|motivatsiya|sport uchun) ?(musiqa|qoshiq|musiqani|qoshiqni|narsa|ashula)? ?$PUT$").find(s)?.let { return Cmd("mood", mapOf("mood" to it.groupValues[2])) }
        play(l, s, f)?.let { return it }

        // ekran va ilovalar
        if (r("(qongiroqlar|qongiroqlarim|telefon kitobi)(ga|ni)? (kir|kirib|kirgin|och)").matches(s)) return Cmd("open", mapOf("app" to "Telefon"))
        if (r("(xabarlar|xabarlarim|smslar|sms)(ga|ni)? (kir|kirib|kirgin|och)").matches(s)) return Cmd("open", mapOf("app" to "Xabarlar"))
        // «Telegramga kir»: faqat tanish ilova nomi
        Regex("^(.+?)(ga|ka|qa|ni)? (ilovasiga |ilovasini )?(kir|kirgin|kiring|kirib|ot" + (if (mid) "|ochib|ochgin" else "") + ")$").find(s)?.let { m -> if (f.size <= 4) app(m.groupValues[1])?.let { return Cmd("open", mapOf("app" to it)) } }
        Regex("^(bu yerga|shu yerga|maydonga|bu joyga|shu joyga) (yoz|yozib ber|yozgin|yozib qoy)( deb)? (.+)$").find(s)?.let { val k = l0.indexOfFirst { it.f.startsWith("yoz") }; return Cmd("type", mapOf("text" to l0.drop(k + 1).joinToString(" ") { it.o })) }
        Regex("^(.+?)( ilovasi| ilova| programma\\w*)?(dan|ni|ini)? (yop|yopib qoy|yopgin|chiq|chiqib ket)$").find(s)?.let { m ->
            val w = m.groupValues[1]
            if (f.size <= 4 && !NOAPP.matches(w)) return Cmd("close", mapOf("app" to (app(w) ?: l.first().raw)))
            if (w.startsWith("ilova") || w == "buni" || w == "shu") return Cmd("close")
        }
        if (r("ilovani (yop|yopib qoy)|buni yop|shuni yop|yop").matches(s)) return Cmd("close")
        Regex("^(.+?) (ilovasini |ilovani )?(och|ochib ber|ochgin|oching|ochvor|ishga tushir)$").find(s)?.let { m ->
            val w = m.groupValues[1].replace(Regex("(ni|ga)$"), "")
            if (f.size <= 5 && !NOAPP.matches(w) && !w.contains(" va ") && w.length > 1) {
                app(w)?.let { return Cmd("open", mapOf("app" to it)) }
                val c = w.split(" ").size
                if (c <= 2) return Cmd("open", mapOf("app" to l.take(c).joinToString(" ") { it.raw }.replace(Regex("['’]?(ni|ga|ни)$"), "").trim()))
            }
        }
        // fayl
        Regex("^(.{2,60}?) (faylni|faylini|degan faylni|nomli faylni|hujjatni|hujjatini|fayl) (top|topib ber|izla|qidir|topgin)$").find(s)?.let { val k = f.indexOfFirst { w -> w.startsWith("fayl") || w.startsWith("hujjat") }; return Cmd("find_file", mapOf("q" to l.take(k).joinToString(" ") { it.raw }.replace(Regex(" (degan|nomli)$"), ""))) }
        Regex("^(shu |topilgan |oxirgi |bu )?(faylni|hujjatni|rasmni|skrinshotni) (.{2,40}?)(ga|ka|qa) (yubor|jonat|tashla|yuborib ber)$").find(s)?.let { return Cmd("send_file", mapOf("who" to it.groupValues[3])) }
        if (Regex("^(.+?)(ni) (bos|bosgin|bosing)$").matches(s) && f.size <= 5) return Cmd("tap", mapOf("text" to l.dropLast(1).joinToString(" ") { it.raw }.replace(Regex("['’]?ni$"), "")))
        if (r("(telefonni|qulfni|ekranni|ekran qulfini|telefon qulfini|telefon) (och|ochib ber|yech|ochgin|ochib)").matches(s)) return Cmd("unlock")
        Regex("^(.{2,30}?) (bu|degani|deganim) (.{2,40})$").find(s)?.let { m -> if (kin(m.groupValues[1]) != null || m.groupValues[2] != "bu") return Cmd("bind", mapOf("who" to m.groupValues[1], "to" to m.groupValues[3])) }
        if (STOPALL.matches(s) || r(STOP).matches(s)) return Cmd("stop")
        return null
    }

    private val CALLW = Regex("(qongiroq|qongiroqni|telefon|zvonok|tel|sim|qongir|pozvoni)")
    private fun call(l00: List<W>): Cmd? {
        // «Aliga vatsapdan telefon qil»
        val via = VIA.firstOrNull { v -> v.first != "sms" && l00.any { v.second.matches(it.f) } }
        val l = if (via == null) l00 else l00.filter { !via.second.matches(it.f) }
        return dial(l)?.let { if (via == null) it else it.copy(a = it.a + ("app" to via.first)) }
    }
    private fun dial(l: List<W>): Cmd? {
        val f = l.map { it.f }
        val s = f.joinToString(" ")
        if (f.size > 8) return null
        val k = f.indexOfFirst { CALLW.matches(it) }
        if (k < 0) return null
        val tail = f.drop(k + 1).joinToString(" ")
        if (!(tail.isEmpty() || r("$Q|qilaman|qilvor|qilib yubor|ur|och|qil qil").matches(tail) || Regex("^qil\\w* .+(ga|ka|qa)$").matches(tail))) return null
        val who = if (k > 0) l.take(k) else l.drop(k + 1).dropWhile { it.f.startsWith("qil") }
        if (who.isEmpty() || !Regex("\\w*(ga|ka|qa)").matches(who.last().f) && !who.last().f.any { it.isDigit() }) return null
        val digits = s.filter { it.isDigit() }
        if (digits.length in 3..13 && who.all { w -> w.f.any { it.isDigit() } || w.f == "ga" }) return Cmd("call", mapOf("phone" to digits))
        return Cmd("call", mapOf("who" to name(who)))
    }

    private fun name(w: List<W>) = w.joinToString(" ") { it.raw }.replace(Regex("['’-]?(ga|ka|qa|га|ка|қа)$", RegexOption.IGNORE_CASE), "").trim()
    private val VIA = listOf("telegram" to Regex("telegram\\w*|tg(da|dan)?"), "whatsapp" to Regex("(vatsap|whatsapp|votsap)\\w*"), "sms" to Regex("sms\\w*|esemes\\w*"))
    private val WRITE = Regex("yoz|yozgin|yozing|yozvor|yozib")

    /** «Aliga yoz: …», «Aliga … deb yoz», «Aliga xabar yubor …», «Javob yoz: …» */
    private fun write(l: List<W>): Cmd? {
        val f = l.map { it.f }
        if (f.size < 3) return null
        fun text(x: List<W>) = x.joinToString(" ") { it.o }.trim().trimEnd('»', '"').trimStart('«', '"').trim(':', '-', ',').trim().let { t -> t.replaceFirstChar { it.uppercase() } }
        val s = f.joinToString(" ")
        Regex("^((oxirgisiga|oxirgi xabarga|unga|shunga) )?javob (yoz|ber|yubor|yozib yubor)( deb)? (.+)$").find(s)?.let { m -> val k = f.indexOf("javob"); var d = k + 2; if (f.getOrNull(d) == "yubor" && f[k + 1] == "yozib") d++; val t = l.drop(d); if (t.isNotEmpty()) return Cmd("reply", mapOf("text" to text(t))) }
        Regex("^((oxirgisiga|oxirgi xabarga) )(.+) deb (javob )?(yoz|javob ber|yubor)$").find(s)?.let { val e = f.lastIndexOf("deb"); val st = if (f[0] == "oxirgisiga") 1 else 2; return Cmd("reply", mapOf("text" to text(l.subList(st, e)))) }
        // kimga: 4 so'z ichida «…ga» bilan tugagani
        val k = (0..minOf(3, f.size - 2)).firstOrNull { Regex("\\w{2,}(ga|ka|qa)").matches(f[it]) && app(f[it]) == null && !Regex("(bu|shu|ertaga|yerga|kompyuterga|saytga|botga|soatga|menga|eslatmaga|xotiraga|orqaga|pastga|tepaga|uyga|ishga|maktabga)").matches(f[it]) } ?: return null
        val to = l.take(k + 1)
        var i = k + 1
        var via: String? = null
        fun skipVia() { while (i < f.size) { val v = VIA.firstOrNull { it.second.matches(f[i]) }; if (v == null) return; via = v.first; i++ } }
        skipVia()
        if (f.getOrNull(i) == "shunday" || f.getOrNull(i) == "bunday") i++
        if (f.getOrNull(i) == "xabar" || f.getOrNull(i) == "xat") i++
        skipVia()
        val res = fun(t: List<W>): Cmd? { val x = text(t); if (x.isEmpty()) return null; return Cmd("message", mapOf("who" to name(to), "text" to x) + (via?.let { mapOf("app" to it) } ?: emptyMap())) }
        // «… deb yoz»
        val e = f.lastIndexOf("deb")
        if (e > i && Regex("(yoz|yozgin|yozib yubor|yozib qoy|yozvor|xabar yubor|xabar yoz|sms yoz|sms yubor|ayt|aytib qoy|yubor|jonat|telegramdan yoz|telegramda yoz|smsdan yoz)").matches(f.drop(e + 1).joinToString(" "))) {
            VIA.firstOrNull { v -> f.drop(e + 1).any { v.second.matches(it) } }?.let { via = it.first }
            return res(l.subList(i, e))
        }
        if (i < f.size && (WRITE.matches(f[i]) || (f[i] == "yubor" || f[i] == "jonat") && f[i - 1] in setOf("xabar", "sms", "xat"))) {
            i++
            if (f.getOrNull(i) == "yubor" || f.getOrNull(i) == "ber" || f.getOrNull(i) == "qoy") i++
            if (i < f.size) return res(l.drop(i))
        }
        return null
    }

    private val MUS = Regex("(musiqa|muzika|qoshiq|qoshig|ashula|trek|klip|video|kino|multfilm)\\w*")
    private val SITE = listOf("ytmusic" to Regex("(yutub|youtube) (muzik|music)\\w*"), "youtube" to Regex("(youtube|yutub|yutup|yutyub)\\w*"), "spotify" to Regex("spotif\\w*"), "yandex" to Regex("yande(ks|x)\\w*"), "telegram" to Regex("telegram\\w*"))
    private fun play(l: List<W>, s: String, f: List<String>): Cmd? {
        val m = Regex("^(.*?) ?$PUT$").find(s) ?: return null
        val body = m.groupValues[1]
        val n = body.split(" ").count { it.isNotEmpty() }
        val x = l.take(n)
        var app: String? = null
        val site = SITE.firstOrNull { it.second.containsMatchIn(body) }
        if (site != null) app = site.first
        val mus = x.any { MUS.matches(it.f) }
        if (!mus && site == null || x.any { WRITE.matches(it.f) }) return null
        if (Regex("\\b(top|topib ber)$").containsMatchIn(s) && site == null && !mus) return null
        val q = x.filterIndexed { i, w -> !MUS.matches(w.f) && !(site != null && SITE.any { it.second.matches(w.f) } || w.f == "muzik" || w.f == "music") && !Regex("kirib|kir|dan|ichidan|orqali|degan|nomli|biror|biron|bitta|boshqa|qandaydir|birorta").matches(w.f) && i >= 0 }
            .joinToString(" ") { it.raw }.replace(Regex("(ning|ни|нинг|ni)$"), "").trim()
        return Cmd("play", mapOf("query" to q) + (app?.let { mapOf("app" to it) } ?: emptyMap()))
    }

    // ------------------------------------------------------------ telefon ichidagi tanigich adashganda: eng yaqin buyruq
    private val ALWAYS = listOf("karnayga ol", "xabarlarni oqi", "keyingisi", "oldingisi", "toxtat", "davom et", "balandroq", "pastroq", "fonarni yoq", "fonarni ochir", "yoruglikni pasaytir", "yoruglikni kotar", "ovozsiz qil", "ovozini yoq", "batareya qancha", "skrinshot ol", "rasmga ol", "telegramni och", "yutubni och", "kamerani och", "instagramni och", "pastga", "tepaga", "orqaga", "bosh ekran", "birinchisini bos", "ikkinchisini bos", "uchinchisini bos", "tortinchisini bos", "beshinchisini bos", "telefonni qulfla", "telefonni ochirib qoy", "uyga yol korsat", "bu qaysi qoshiq", "shuni takrorla", "buni yoqtirdim", "tinglama", "xaritani yop", "shuni bos", "boshidan qoy", "musiqa qoy", "soat necha", "uxlayman", "yolga chiqdim", "yetib keldim", "wifini yoq", "wifini ochir", "bluetoothni yoq", "bluetoothni ochir", "onamga telefon qil", "dadamga telefon qil", "onamga qongiroq qil", "dadamga qongiroq qil", "eng yaqin dorixona", "telefonni och")
    private val CTX = mapOf(
        Ish.JIRINGLAYAPTI to listOf("goshakni ol", "ol", "kotar", "olma", "rad et", "keyin qongiroq qilaman deb yoz", "telefonni ol"),
        Ish.QONGIROQ to listOf("goshakni qoy", "telefonni ochir", "boldi ochir", "ochir", "karnayga ol", "balandroq", "pastroq", "karnayni ochir"),
        Ish.MUSIQA to listOf("toxtat", "ochir", "keyingisi", "oldingisi", "balandroq", "pastroq", "davom et", "boshidan qoy", "shuni takrorla", "buni yoqtirdim", "bu qaysi qoshiq", "musiqani toxtat"),
        Ish.BUDILNIK to listOf("ochir", "toxtat", "turdim", "besh daqiqadan keyin", "on daqiqadan keyin", "keyinroq"),
        Ish.YOL to listOf("xaritani yop", "qancha qoldi", "toxtat", "keyingisi", "balandroq", "pastroq"),
    )
    /** Chaqirmasdan bajariladigan qisqa ro'yxat (ekran buyruqlari ham) */
    private val SCREEN = listOf("pastga", "tepaga", "orqaga", "shuni bos", "birinchisini bos", "ikkinchisini bos", "uchinchisini bos", "bosh ekran", "tinglama")

    private fun lev(a: String, b: String): Int {
        val d = IntArray(b.length + 1) { it }
        for (i in 1..a.length) { var p = d[0]; d[0] = i; for (j in 1..b.length) { val t = d[j]; d[j] = minOf(d[j] + 1, d[j - 1] + 1, p + if (a[i - 1] == b[j - 1]) 0 else 1); p = t } }
        return d[b.length]
    }

    /** Tovushi yaqin harflar bir xil sanaladi: «to'xtab» ≈ «to'xtat», «tenglama» ≈ «tinglama» */
    private fun key(t: String) = t.replace(" ", "").replace("sh", "s").replace("ch", "c").replace("q", "k").replace("x", "h").replace("d", "t").replace("b", "p").replace("g", "k").replace("z", "s").replace("e", "i").replace("a", "o")

    /**
     * Telefon ichidagi (internetsiz) tanigich natijasidan buyruq: avval aynan, keyin eng yaqini.
     * free — chaqirilmagan: faqat hozirgi ishga oid qisqa ro'yxat va qattiqroq moslik.
     */
    fun near(text: String, now: Ish, free: Boolean, strict: Boolean = free): Cmd? {
        val s = join(text)
        if (s.isEmpty()) return null
        if (free) short(text, now)?.let { return it } else parse(text, now)?.let { return it }
        if (s.split(" ").size > 6) return null
        val list = (CTX[now] ?: emptyList()) + if (free) (if (now == Ish.QONGIROQ || now == Ish.JIRINGLAYAPTI) emptyList() else SCREEN) else ALWAYS
        val k = key(s)
        val best = list.distinct().map { it to lev(k, key(it)).toDouble() / maxOf(k.length, key(it).length) }.sortedBy { it.second }
        val top = best.firstOrNull() ?: return null
        fun run(t: String) = if (free) short(t, now) else parse(t, now)
        val cmd = run(top.first)
        val gap = (best.drop(1).firstOrNull { run(it.first) != cmd }?.second ?: 1.0) - top.second
        // juda qisqa so'z adashishga moyil: aynan bo'lmasa olinmaydi
        if (key(top.first).length <= 3) return null
        if (top.second > (if (strict) 0.2 else 0.3) || gap < 0.06) return null
        return cmd
    }

    private val VERB = Regex("(qil|qiling|qilib|och|ochib|yoz|yozib|top|topib|korsat|ayt|aytib|qoy|qoyib|ber|bergin|ochir|yoq|yubor|tashla|qidir|izla|oqi|tarjima|kir|chiq|almashtir|ozgartir|sozla|yukla|ornat|bos|sur|tekshir|kor|korib|eslat|saqla|yop|hisobla|tushuntir|jonat|boshla|qosh|olib|kel)")
    /** Buyruqqa o'xshaydimi: oxirgi ikki so'zdan biri buyruq fe'li (suhbatdagi oddiy gap serverga ketmasin) */
    fun wish(t: String): Boolean { val l = flat(t).replace(Regex("[^a-z ]"), " ").trim().split(Regex("\\s+")); return l.size >= 2 && l.takeLast(2).any { VERB.matches(it) } }

    private val PLAIN = setOf("answer", "hangup", "reject", "reject_text", "speaker", "mic", "read", "media", "volume", "sleep", "flash", "bright", "quiet", "battery", "time", "toggle", "shot", "photo", "close", "scroll", "nav", "tap_nth", "lock", "alarm", "timer", "ring_off", "ring_later", "map_off", "map_left", "scene", "mute", "stop", "similar", "mood", "set_home", "clean")
    private val CLEAN = Regex("^(telefon(im)?(ni|imni)? (tezlat|tezlashtir|tezroq qil|yengillat|yengillashtir)|telefon(im)? (qotyapti|qotib qoldi|qotayapti|sekin ishlayapti|sekinlashdi)|(telefon xotirasini|operativ xotirani|ramni|operativkani) (tozala|boshat)|(ortiqcha|keraksiz|fondagi) ilovalarni (yop|ochir|tozala))( ber)?$")
    /** Gap shu joyda tugamagan bo'lishi mumkin («telefonni och, …»): davomini biroz kutamiz (ms) */
    fun more(x: Cmd): Int = if (list(x).last().act in FIRST) 800 else 0
    /** Telefon ichidagi tanigich natijasi bilan darhol bajarsa bo'ladimi. Ism, matn va nomlar aniqroq (server) tanigichni kutadi. */
    fun sure(x: Cmd): Boolean = if (x.act == "chain") list(x).all { sure(it) } else x.act == "unlock" || x.act in PLAIN || x.act == "call" && kin(x.s("who")) != null || x.act == "open" && APPS.any { it.first == x.s("app") } || x.act == "route" && x.a["home"] == true || x.act == "play" && x.s("query").isEmpty()

    // ------------------------------------------------------------ odamlar
    private val KIN = mapOf(
        "ona" to "ona|onam|onajon|onajonim|onam|oyi|oyim|oyijon|oyijonim|aya|ayam|ayajon|mama|mamam|mam|mamulya|mamochka|opoq|onalarim|volida|volidam|bibi ona",
        "dada" to "dada|dadam|dadajon|dadajonim|ota|otam|otajon|otajonim|ada|adam|adajon|papa|papam|papochka|dadamlar",
        "aka" to "aka|akam|akajon|akajonim", "uka" to "uka|ukam|ukajon|ukajonim|ukaginam", "opa" to "opa|opam|opajon|opajonim", "singil" to "singil|singlim|singiljon|sis",
        "xotin" to "xotin|xotinim|ayolim|rafiqam|umr yoldoshim|jonim|asalim|kelinim|zhena|jena", "er" to "er|erim|xojayinim|turmush ortogim|adasi|dadasi|muj",
        "buvi" to "buvi|buvim|buvijon|buvijonim|bibi|momo|momom|babushka", "bobo" to "bobo|bobom|bobojon|bobojonim|dedushka",
        "ogil" to "ogil|oglim|ogilcham", "qiz" to "qiz|qizim|qizcham", "amaki" to "amaki|amakim", "toga" to "toga|togam", "amma" to "amma|ammam", "xola" to "xola|xolam",
    ).mapValues { it.value.split("|").toSet() }

    /** «onam», «oyijon», «Мама» → «ona»; boshqa so'z — null */
    fun kin(word: String): String? { val f = flat(word).replace(Regex("[^a-z ]"), "").trim().replace(Regex("(lar)$"), ""); return KIN.entries.firstOrNull { f in it.value }?.key }

    /** Ism qarindosh so'zidan iboratmi: «Onajonim ❤️», «Мама» — ha; «Akmal aka» — yo'q */
    fun kinName(name: String): String? {
        val w = flat(name).replace(Regex("[^a-z ]"), " ").trim().split(Regex("\\s+")).filter { it.isNotEmpty() && it !in setOf("mening", "uy", "uyi", "yangi", "tel", "mts", "beeline", "ucell") }
        if (w.isEmpty() || w.size > 3) return null
        return w.map { kin(it) ?: return null }.first()
    }
}
