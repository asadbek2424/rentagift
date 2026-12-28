package uz.ares.phone

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.MediaStore
import org.json.JSONObject
import java.util.Calendar

/** Tushunilgan buyruqni telefonning o'zida, savolsiz bajarish */
object Ijro {
    /** say — ovozda aytilsinmi (aks holda faqat ekranda) */
    class Res(val text: String, val ok: Boolean = true, val say: Boolean = false, val silent: Boolean = false, val fix: Boolean = false)

    /** Aniq odam kerak: javobdan keyin davom etadi */
    @Volatile var pending: Pair<Odam.Ask, Buyruq.Cmd>? = null
    @Volatile private var pendAt = 0L
    fun waiting() = pending != null && SystemClock.elapsedRealtime() - pendAt < 45_000

    /** Ekranda ish qiladigan buyruqlar: qulf ochiq bo'lishi kerak */
    private val SCREEN = setOf("photo", "open", "close", "scroll", "nav", "tap", "tap_nth", "type", "toggle", "route", "near", "send_file", "similar")
    /** Shaxsiy matn ovozda: qulfda faqat quloqchin bilan */
    private val PRIVATE = setOf("read", "find_file")

    fun answerPending(c: Context, text: String): Res? {
        val (ask, cmd) = pending?.takeIf { waiting() } ?: return null
        if (Buyruq.no(text)) { pending = null; return Res("Xo'p, bekor qildim.", say = true) }
        val p = Odam.choose(text, ask.list) ?: return null
        pending = null
        Odam.bindKey(c, ask.key, p)
        return run(c, cmd)
    }

    fun run(c: Context, x: Buyruq.Cmd): Res {
        val t0 = SystemClock.elapsedRealtime()
        val all = Buyruq.list(x)
        var at = 0
        val r = try {
            var last = q()
            while (at < all.size) {
                val y = all[at]
                Halt.check()
                if (y.act in SCREEN || y.act in PRIVATE && !Sound.headset(c)) UnlockActivity.need(c, if (y.act == "read") "screen" else "tap")
                // qo'ng'iroq ulangach karnay
                if (y.act == "speaker" && at > 0) { val e = SystemClock.elapsedRealtime() + 4_000; while (SystemClock.elapsedRealtime() < e && !Calls.isActive(c)) Thread.sleep(150) }
                last = act(c, y)
                if (!last.ok) break
                at++
            }
            last
        } catch (e: Odam.Ask) {
            pending = e to (if (all.size - at == 1) all[at] else Buyruq.Cmd("chain", mapOf("list" to all.drop(at))))
            pendAt = SystemClock.elapsedRealtime()
            Res("Qaysi biri: " + e.list.joinToString(", ") { it.name }.replace(Regex(", ([^,]*)$"), " yoki $1") + "?", say = true)
        } catch (e: InterruptedException) {
            throw e
        } catch (e: Exception) {
            // ruxsat, qulf va qo'ng'iroq holati — egasi kerak; qolganini AI boshqa yo'l bilan bajarib ko'radi
            val y = all.getOrNull(at) ?: x
            val own = e is SecurityException || y.act in OWN || Regex("qulf|ochilmadi|ruxsat|To'xtat|rad etdi").containsMatchIn(e.message ?: "")
            Res((if (at > 0) "Oldingi $at ta ish bajarildi. " else "") + (e.message ?: "Bajarilmadi"), ok = false, say = true, fix = !own)
        }
        Jadval.add(c, x.act, r.ok, SystemClock.elapsedRealtime() - t0, if (r.ok) "" else r.text)
        return r
    }

    private val OWN = setOf("unlock", "answer", "hangup", "reject", "lock", "power", "battery", "clean", "time", "ring_off", "ring_later", "mute", "stop", "map_left", "set_home")
    private const val DONE = "Bo'ldi"
    private fun q(t: String = DONE) = Res(t, silent = true)

    private fun person(c: Context, who: String) = Odam.find(c, who) ?: throw IllegalStateException("«$who» kontaktlarda topilmadi")
    private fun gate(c: Context) { if (!Prefs.tune(c)) throw SecurityException("Sozlamalarni o'zgartirish ilovada o'chirib qo'yilgan") }

    private fun act(c: Context, x: Buyruq.Cmd): Res = when (x.act) {
        "call" -> {
            if (x.s("app").isNotEmpty()) { val p = person(c, x.s("who")); UnlockActivity.need(c, "tap"); Calls.via(c, p.name, x.s("app")); q("${p.name}ga qo'ng'iroq, ${if (x.s("app") == "telegram") "Telegram" else "WhatsApp"}") }
            else if (x.has("phone")) { Calls.dial(c, Messaging.phone(x.s("phone"))); q("Teryapman: ${x.s("phone")}") }
            else { val p = person(c, x.s("who")); Calls.dial(c, Odam.phone(c, p)); q("${p.name}ga qo'ng'iroq") }
        }
        "answer" -> { Calls.answer(c); q() }
        "hangup" -> { Calls.end(c); q() }
        "reject" -> { Calls.end(c); q() }
        "reject_text" -> {
            val n = Calls.number()
            val name = Calls.who(c)
            Calls.end(c)
            if (n.isEmpty()) throw IllegalStateException("Rad etdim, lekin raqami ko'rinmadi, xabar yozolmadim")
            Xat.sms(c, Messaging.phone(n), x.s("text"))
            q("$name ga yozdim")
        }
        "speaker" -> { Calls.speaker(c, x.a["on"] == true); q() }
        "mic" -> { if (AresAccessibility.need().press(Regex("^(mute|unmute|mikrofon|без звука|выкл.*микрофон|вкл.*микрофон|откл.*микрофон|ovozsiz).*", RegexOption.IGNORE_CASE))) q() else throw IllegalStateException("Mikrofon tugmasi topilmadi") }
        "message" -> message(c, x)
        "reply" -> {
            val m = Xat.unread(c).let { l -> l.firstOrNull { it.sbn.key == Xat.last } ?: l.firstOrNull { Xat.canReply(it) } } ?: throw IllegalStateException("Javob yoziladigan xabar yo'q")
            Xat.reply(c, m, x.s("text"))
            Odam.chat(c, m.from, m.sbn.packageName)
            q("${m.from}ga yubordim")
        }
        "read" -> read(c, x.s("who"))
        "media" -> media(c, x)
        "play" -> play(c, x.s("query"), x.s("app"))
        "similar" -> {
            val s = Device.song(c) ?: throw IllegalStateException("Hozir musiqa chalinmayapti")
            Music.similar(c, s)
            q()
        }
        "mood" -> play(c, mapOf("t" to "tinchlantiruvchi sokin musiqa", "s" to "tinchlantiruvchi sokin musiqa", "m" to "mayin sokin musiqa", "g" to "g'amgin qo'shiqlar o'zbekcha", "r" to "romantik qo'shiqlar o'zbekcha").getOrElse(x.s("mood").take(1)) { "quvnoq raqsbop qo'shiqlar o'zbekcha" }, "")
        "volume" -> {
            val a = JSONObject().put("stream", x.s("stream").ifEmpty { "music" })
            if (x.has("level")) a.put("level", x.n("level")) else a.put("change", x.s("change")).put("by", 2)
            val r = Device.volume(c, a)
            q("Ovoz ${r.getInt("level")}%")
        }
        "sleep" -> { Ring.sleep(c, x.n("sec")); q("${span(x.n("sec"))}dan keyin o'chiraman") }
        "flash" -> { Device.flashlight(c, x.a["on"] == true); q() }
        "bright" -> {
            gate(c)
            if (x.a["auto"] == true) Device.brightness(c, JSONObject().put("auto", true))
            else Device.brightness(c, JSONObject().put("level", if (x.has("level")) x.n("level") else (Device.brightNow(c) + x.n("change") * 25).coerceIn(3, 100)))
            q()
        }
        "quiet" -> { gate(c); quiet(c, x.a["on"] == true); q() }
        "battery" -> { val b = c.getSystemService(android.os.BatteryManager::class.java); Res("${b.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY)} foiz" + if (b.isCharging) ", quvvat olyapti" else "", say = true) }
        "time" -> { val t = Calendar.getInstance(); Res("Soat ${t.get(Calendar.HOUR_OF_DAY)} dan ${t.get(Calendar.MINUTE)} daqiqa o'tdi", say = true) }
        "clean" -> { Stt.free(); val mb = Xotira.clean(c, 0); val r = Xotira.ram(c); Res((if (mb >= 50) "$mb megabayt bo'shatdim. " else "Yopadigan ortiqcha ilova qolmagan. ") + "Bo'sh joy: ${Xotira.gb(r.free)} gigabayt, jami ${Xotira.gb(r.total)}", say = true) }
        "toggle" -> { gate(c); val r = AresAccessibility.need().toggle(x.s("what"), x.a["on"] == true); q(if (r.optBoolean("changed", true)) DONE else "Allaqachon shunday") }
        "shot" -> { AresAccessibility.need().shot(); q("Saqladim") }
        "photo" -> { photo(c, x.a["front"] == true); q("Oldim") }
        "open" -> {
            val names = when (x.s("app")) {
                "Telefon" -> listOfNotNull(c.getSystemService(android.telecom.TelecomManager::class.java).defaultDialerPackage)
                "Xabarlar" -> listOfNotNull(android.provider.Telephony.Sms.getDefaultSmsPackage(c))
                else -> ALIAS[x.s("app")] ?: listOf(x.s("app"))
            }.ifEmpty { throw IllegalStateException("«${x.s("app")}» ilovasi topilmadi") }
            var got: JSONObject? = null
            for (n in names) try { got = Commands.run(c, "open_app", JSONObject().put("query", n).put("fast", true)) as JSONObject; break } catch (e: IllegalArgumentException) { if (n == names.last()) throw IllegalStateException("«${x.s("app")}» ilovasi topilmadi") }
            q(got!!.optString("opened"))
        }
        "unlock" -> { UnlockActivity.need(c, "unlock"); q("Ochildi") }
        "close" -> { AresAccessibility.need().nav("home"); q() }
        "scroll" -> { AresAccessibility.need().scroll(x.s("dir")); q() }
        "nav" -> { AresAccessibility.need().nav(x.s("key")); q() }
        "tap_nth" -> { AresAccessibility.need().tapNth(x.n("n")); q() }
        "tap" -> { AresAccessibility.need().tap(null, x.s("text"), false, setOf("send"), null); q() }
        "type" -> { AresAccessibility.need().type(null, x.s("text")); q() }
        "lock" -> { AresAccessibility.need().lockNow(); q() }
        "power" -> { Commands.run(c, "power", JSONObject().put("action", x.s("action"))); q() }
        "alarm" -> alarm(c, x)
        "timer" -> { Device.timer(c, JSONObject().put("seconds", x.n("sec"))); q("${span(x.n("sec"))}lik taymer") }
        "ring_off" -> { Holat.ringOff(c); q() }
        "ring_later" -> { Holat.ringLater(c, x.n("min")); q("${x.n("min")} daqiqadan keyin") }
        "map_off" -> { Holat.mapOff(c); q() }
        "map_left" -> Res(Holat.left(), say = true)
        "route" -> {
            val to = if (x.a["home"] == true) Baza.read(c) { it.optString("uy") }.ifEmpty { throw IllegalStateException("Uyingiz qayerdaligini bilmayman. Uyda turib «bu mening uyim» deng") } else x.s("to")
            go(c, listOf("google.navigation:q=" + Uri.encode(to), "geo:0,0?q=" + Uri.encode(to)))
            q()
        }
        "near" -> { go(c, listOf("geo:0,0?q=" + Uri.encode(x.s("q")))); q() }
        "set_home" -> {
            val l = Commands.run(c, "location", JSONObject()) as JSONObject
            Baza.edit(c) { it.put("uy", "${l.getDouble("lat")},${l.getDouble("lon")}") }
            Res("Eslab qoldim, bu uyingiz", say = true)
        }
        "find_file" -> {
            val r = Commands.run(c, "files", JSONObject().put("query", x.s("q"))) as JSONObject
            val l = r.getJSONArray("items")
            if (l.length() == 0) throw IllegalStateException("«${x.s("q")}» nomli fayl topilmadi")
            files = (0 until l.length()).map { l.getJSONObject(it) }.filter { !it.optBoolean("dir") }.map { it.getString("path") }
            Res("${r.getInt("count")} ta topdim: " + (0 until minOf(3, l.length())).joinToString(", ") { l.getJSONObject(it).getString("name") }, say = true)
        }
        "send_file" -> {
            val f = files.firstOrNull() ?: throw IllegalStateException("Avval faylni toping: «shartnoma faylni top»")
            val p = person(c, x.s("who"))
            if (Tg.ready()) Tg.file(c, p, f) else Messaging.sendFile(c, p.name, f)
            q("${java.io.File(f).name} → ${p.name}")
        }
        "scene" -> scene(c, x.s("name"))
        "bind" -> {
            val p = Odam.find(c, x.s("to")) ?: throw IllegalStateException("«${x.s("to")}» kontaktlarda topilmadi")
            Odam.bind(c, x.s("who"), p)
            Res("Eslab qoldim: ${x.s("who")}, ${p.name}", say = true)
        }
        "mute" -> { Prefs.setHush(c, true); WakeService.instance?.reloadAudio(); q("Xo'p. «Salom Ares» deb chaqirasiz") }
        "stop" -> { AresService.instance?.haltAll(); q() }
        else -> throw IllegalArgumentException("Bu buyruqni telefon o'zi bajarolmaydi")
    }

    /** Ilova nomi telefon tiliga qarab boshqacha bo'ladi */
    private val ALIAS = mapOf("Sozlamalar" to listOf("Sozlamalar", "Settings", "Настройки"), "Kamera" to listOf("Kamera", "Camera", "Камера"), "Galereya" to listOf("Galereya", "Gallery", "Галерея", "Photos"), "Maps" to listOf("Maps", "Xaritalar", "Карты"), "Kalkulyator" to listOf("Kalkulyator", "Calculator", "Калькулятор"), "Kontaktlar" to listOf("Kontaktlar", "Contacts", "Контакты"), "Soat" to listOf("Soat", "Clock", "Часы"), "Taqvim" to listOf("Taqvim", "Calendar", "Календарь"))
    @Volatile private var files: List<String> = emptyList()

    fun span(s: Int) = if (s % 3600 == 0) "${s / 3600} soat" else if (s % 60 == 0) "${s / 60} daqiqa" else "$s soniya"

    private fun go(c: Context, urls: List<String>) {
        for (u in urls) {
            val i = Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (i.resolveActivity(c.packageManager) == null) continue
            (AresAccessibility.instance ?: c).startActivity(i)
            return
        }
        throw IllegalStateException("Xarita ilovasi topilmadi")
    }

    fun quiet(c: Context, on: Boolean) {
        val nm = c.getSystemService(NotificationManager::class.java)
        if (!nm.isNotificationPolicyAccessGranted) throw SecurityException("«Bezovta qilmaslik» ruxsati yo'q. Ruxsatlar bo'limida yoqing")
        nm.setInterruptionFilter(if (on) NotificationManager.INTERRUPTION_FILTER_ALARMS else NotificationManager.INTERRUPTION_FILTER_ALL)
    }

    private fun message(c: Context, x: Buyruq.Cmd): Res {
        val p = person(c, x.s("who"))
        val text = x.s("text")
        val want = x.s("app").ifEmpty { null }
        val lastPkg = Odam.lastApp(c, p.name)
        val tg = "telegram|nekogram|challegram|plus"
        val app = want ?: when { lastPkg == null -> if (Tg.ready() || Messaging.hasTelegram(c)) "telegram" else "sms"; Regex(tg).containsMatchIn(lastPkg) -> "telegram"; "whatsapp" in lastPkg -> "whatsapp"; Regex("messaging|mms|sms").containsMatchIn(lastPkg) -> "sms"; else -> "telegram" }
        val names = mapOf("telegram" to "Telegram", "whatsapp" to "WhatsApp", "sms" to "SMS")
        fun ok(): Res { Odam.chat(c, p.name, app); return q("${p.name}ga yubordim, ${names[app]}") }
        // o'sha odamning ochiq turgan bildirishnomasi bo'lsa: ekran ochilmaydi
        if (app != "sms") Xat.unread(c).firstOrNull { !it.group && it.from == p.name && Regex(if (app == "telegram") tg else "whatsapp").containsMatchIn(it.sbn.packageName) && Xat.canReply(it) }?.let { Xat.reply(c, it, text); return ok() }
        if (app == "sms") { Xat.sms(c, Odam.phone(c, p), text); return ok() }
        if (app == "telegram" && Tg.ready()) { Tg.text(c, p, text); return ok() }
        UnlockActivity.need(c, "message")
        val r = Messaging.send(c, JSONObject().put("to", p.name).put("phone", Odam.phone(c, p)).put("text", text).put("app", app).put("free", org.json.JSONArray(listOf("send"))))
        if (!r.optBoolean("sent")) throw IllegalStateException(r.optString("error").ifEmpty { r.optString("note", "Yuborilmadi") })
        AresAccessibility.instance?.nav("home")
        return ok()
    }

    private fun read(c: Context, who: String): Res {
        if (!AresNotificationListener.enabled(c)) throw SecurityException("«Bildirishnomalarni o'qish» ruxsati yo'q. Ruxsatlar bo'limida yoqing")
        var l = Xat.unread(c)
        if (who.isNotEmpty()) {
            val name = try { Odam.find(c, who)?.name } catch (_: Odam.Ask) { null }
            l = l.filter { it.from == name || Messaging.norm(it.from).contains(Messaging.norm(who)) }
        }
        if (l.isEmpty() && who.isNotEmpty() && Tg.ready()) {
            val p = Odam.find(c, who)
            if (p != null) return Res("${p.name} bilan oxirgi xabarlar:\n" + Tg.last(c, p).reversed().joinToString("\n") { (me, t) -> (if (me) "Siz: " else "${p.name}: ") + t.take(300) }, say = true)
        }
        if (l.isEmpty()) return Res(if (who.isEmpty()) "Yangi xabar yo'q" else "Undan yangi xabar yo'q", say = true)
        Xat.last = l.first().sbn.key
        return Res(l.take(5).joinToString("\n") { "${it.from}: ${it.text.take(400)}" } + if (l.size > 5) "\nYana ${l.size - 5} ta" else "", say = true)
    }

    private fun media(c: Context, x: Buyruq.Cmd): Res {
        val a = x.s("action")
        when (a) {
            "status" -> return Res(Device.song(c)?.let { (t, s) -> if (s.isNullOrBlank()) t else "$t, $s" } ?: "Hozir musiqa chalinmayapti", say = true)
            "restart", "seek", "like", "loop", "unloop" -> { Device.extra(c, a, x.n("by")); return q() }
        }
        if (Device.controllers(c) == null) throw SecurityException("«Bildirishnomalarni o'qish» ruxsati yo'q, musiqa ilovasini ko'rolmayman")
        val r = Device.media(c, a)
        if ((a == "next" || a == "prev") && !r.optBoolean("changed", true)) throw IllegalStateException("Bu ilova qo'shiqni almashtirmadi")
        return q(if (a == "next" || a == "prev") Device.song(c)?.first ?: DONE else DONE)
    }

    private fun play(c: Context, query: String, app: String): Res {
        val text = query.ifEmpty { "eng yaxshi o'zbek qo'shiqlari" }
        // hozir chalinayotgan ilova o'zi qidira olsa, ekran ham yoqilmaydi
        if (Music.inPlace(c, text, app)) return q(Device.song(c)?.first ?: DONE)
        UnlockActivity.need(c, "play")
        val r = Music.play(c, JSONObject().put("query", text).put("app", app.ifEmpty { "youtube" }))
        if (!r.optBoolean("playing", true)) throw IllegalStateException("${r.optString("title", text)} ochildi, lekin o'zi boshlanmadi")
        return q(r.optString("title", DONE))
    }

    private val DAYS = listOf("yakshanba", "dushanba", "seshanba", "chorshanba", "payshanba", "juma", "shanba")
    private fun alarm(c: Context, x: Buyruq.Cmd): Res {
        val now = Calendar.getInstance()
        val at = now.clone() as Calendar
        if (x.has("in")) at.add(Calendar.SECOND, x.n("in")) else {
            at.set(Calendar.HOUR_OF_DAY, x.n("h")); at.set(Calendar.MINUTE, x.n("m")); at.set(Calendar.SECOND, 0)
            if (x.a["tom"] == true) at.add(Calendar.DAY_OF_YEAR, 1) else if (!at.after(now)) {
                // «yettida uyg'ot»: kechqurun aytilsa, eng yaqin yetti
                at.add(Calendar.DAY_OF_YEAR, 1)
            }
        }
        val hm = "%02d:%02d".format(at.get(Calendar.HOUR_OF_DAY), at.get(Calendar.MINUTE))
        // soat ilovasi eng yaqin shu vaqtni oladi; ertangi vaqt bugun ham kelsa, ARES o'zi uyg'otadi
        if (at.timeInMillis - now.timeInMillis > 86400_000L) Ring.set(c, at.timeInMillis, "Budilnik $hm")
        else Device.alarm(c, JSONObject().put("hour", at.get(Calendar.HOUR_OF_DAY)).put("minute", at.get(Calendar.MINUTE)))
        if (!x.has("in")) Baza.edit(c) { it.put("budilnik", hm) }
        return Res("Budilnik: ${if (at.get(Calendar.DAY_OF_YEAR) != now.get(Calendar.DAY_OF_YEAR)) DAYS[at.get(Calendar.DAY_OF_WEEK) - 1] + " " else ""}$hm", say = true)
    }

    private fun scene(c: Context, name: String): Res {
        val said = ArrayList<String>()
        fun step(what: String, f: () -> Unit) { try { f(); said += what } catch (e: Exception) { said += "$what bo'lmadi: ${e.message}" } }
        when (name) {
            "uyqu" -> {
                step("Ovozsiz") { gate(c); quiet(c, true) }
                step("yorug'lik past") { gate(c); Device.brightness(c, JSONObject().put("level", 4)) }
                val b = Baza.read(c) { it.optString("budilnik") }
                if (b.isNotEmpty()) step("budilnik $b") { Device.alarm(c, JSONObject().put("hour", b.substringBefore(':').toInt()).put("minute", b.substringAfter(':').toInt())) }
                else said += "budilnik vaqtini hali aytmagansiz"
                try { Device.media(c, "pause") } catch (_: Exception) {}
            }
            "yol" -> {
                Prefs.setDrive(c, true)
                said += "Xabarlarni o'qib turaman"
                step("musiqa") { if (Device.playing(c) == null) { if (Device.controllers(c).isNullOrEmpty()) play(c, "", "") else Device.media(c, "play") } }
                step("xarita") { UnlockActivity.need(c, "tap"); go(c, listOf("geo:0,0")) }
            }
            else -> { Prefs.setDrive(c, false); said += DONE }
        }
        return Res(said.joinToString(", "), say = true)
    }

    private fun photo(c: Context, front: Boolean) {
        val a = AresAccessibility.need()
        fun newest(): Long = try { c.contentResolver.query(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, arrayOf(MediaStore.Images.Media._ID), null, null, MediaStore.Images.Media._ID + " DESC")?.use { if (it.moveToFirst()) it.getLong(0) else 0 } ?: 0 } catch (_: Exception) { -1 }
        val before = newest()
        a.launch(Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA).putExtra("android.intent.extras.CAMERA_FACING", if (front) 1 else 0).putExtra("android.intent.extra.USE_FRONT_CAMERA", front))
        SystemClock.sleep(1300)
        val end = SystemClock.elapsedRealtime() + 5_000
        var done = false
        while (!done && SystemClock.elapsedRealtime() < end) { done = a.press(Regex("(shutter|take (a )?(photo|picture)|capture|затвор|снять|сфотограф|сделать (фото|снимок)|suratga|rasmga)", RegexOption.IGNORE_CASE), ids = Regex("shutter|capture_button")); if (!done) SystemClock.sleep(250) }
        if (!done) throw IllegalStateException("Kamera ochildi, lekin suratga olish tugmasini topolmadim")
        if (before >= 0) { val e2 = SystemClock.elapsedRealtime() + 5_000; while (newest() <= before) { if (SystemClock.elapsedRealtime() > e2) throw IllegalStateException("Tugma bosildi, lekin yangi rasm ko'rinmadi"); SystemClock.sleep(250) } }
    }
}

/** Har buyruqning haqiqiy natijasi: nechtasi bajarildi, necha soniya, xato sababi (faqat telefonda; tugma bilan botga) */
object Jadval {
    private fun p(c: Context) = c.getSharedPreferences("ares_jadval", Context.MODE_PRIVATE)
    @Synchronized
    fun add(c: Context, act: String, ok: Boolean, ms: Long, err: String) {
        val o = try { JSONObject(p(c).getString(act, "{}")!!) } catch (_: Exception) { JSONObject() }
        o.put("n", o.optInt("n") + 1).put("ok", o.optInt("ok") + if (ok) 1 else 0).put("ms", o.optLong("ms") + ms)
        if (!ok) o.put("err", err.take(80))
        p(c).edit().putString(act, o.toString()).apply()
    }
    fun text(c: Context): String = p(c).all.entries.sortedBy { it.key }.joinToString("\n") { (k, v) ->
        val o = JSONObject(v as String)
        "${NAMES[k] ?: k}: ${o.optInt("ok")}/${o.optInt("n")}, ${"%.1f".format(o.optLong("ms") / 1000.0 / maxOf(1, o.optInt("n")))} s" + (o.optString("err").takeIf { it.isNotEmpty() }?.let { " ($it)" } ?: "")
    }
    fun clear(c: Context) = p(c).edit().clear().apply()
    private val NAMES = mapOf("call" to "Qo'ng'iroq", "answer" to "Go'shakni olish", "hangup" to "Go'shakni qo'yish", "reject" to "Rad etish", "speaker" to "Karnay", "message" to "Xabar yozish", "reply" to "Javob yozish", "read" to "Xabar o'qish", "media" to "Musiqa boshqaruvi", "play" to "Musiqa qo'yish", "volume" to "Ovoz", "flash" to "Fonar", "bright" to "Yorug'lik", "quiet" to "Ovozsiz", "toggle" to "Wi-Fi, Bluetooth", "shot" to "Skrinshot", "photo" to "Rasm", "open" to "Ilova ochish", "scroll" to "Surish", "tap_nth" to "Ro'yxatdan bosish", "alarm" to "Budilnik", "timer" to "Taymer", "route" to "Yo'l", "near" to "Yaqin joy", "lock" to "Qulflash", "battery" to "Batareya", "find_file" to "Fayl topish")
}
