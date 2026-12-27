package uz.ares.phone

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.Telephony
import org.json.JSONArray
import org.json.JSONObject

/**
 * Telefonni o'rganish: kim kimligi, kim bilan ko'p gaplashishi, chatlar ro'yxati, ilovalar nima qila olishi.
 * Natija faqat shifrlangan bazada (Baza). Chat matni saqlanmaydi, faqat nomi, turi va oxirgi vaqti.
 */
object Organish {
    val KIN = listOf("ona" to "onam", "dada" to "dadam", "aka" to "akam", "uka" to "ukam", "opa" to "opam", "singil" to "singlim", "xotin" to "xotinim", "er" to "erim", "buvi" to "buvim", "bobo" to "bobom")
    private val CAN = listOf("telegram|whatsapp|viber" to "xabar yozish, o'qish", "youtube|spotify|music|yandex.*music|vk" to "musiqa va video", "maps|navi|2gis" to "yo'l ko'rsatish", "camera" to "suratga olish", "clock" to "budilnik, taymer", "calendar" to "reja", "browser|chrome|firefox|opera" to "internet", "messaging|mms" to "SMS", "mail|gmail" to "pochta", "gallery|photos" to "rasmlar", "file" to "fayllar")
    @Volatile var running = false

    fun due(c: Context) = System.currentTimeMillis() - Baza.read(c) { it.optLong("organildi") } > 20 * 3600_000L
    fun done(c: Context) = Baza.read(c) { it.optLong("organildi") } > 0

    fun run(c: Context) {
        if (running) return
        running = true
        try {
            Odam.forget()
            val people = Odam.all(c)
            val calls = Odam.calls(c)
            val list = people.map { p -> p to p.phones.sumOf { calls[it] ?: 0 } }.sortedByDescending { it.second }
            val sms = LinkedHashMap<String, Long>()
            if (c.checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED) try {
                c.contentResolver.query(Telephony.Sms.CONTENT_URI, arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.DATE), null, null, Telephony.Sms.DATE + " DESC LIMIT 3000")?.use { q ->
                    while (q.moveToNext()) { val a = q.getString(0) ?: continue; if (a !in sms) sms[a] = q.getLong(1) }
                }
            } catch (_: Exception) {}
            val pm = c.packageManager
            val apps = pm.queryIntentActivities(android.content.Intent(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_LAUNCHER), 0).map { it.activityInfo.packageName to it.loadLabel(pm).toString() }.distinctBy { it.first }
            Baza.edit(c) { b ->
                b.put("kontakt", JSONArray().apply { list.forEach { (p, n) -> put(JSONObject().put("n", p.name).put("t", JSONArray(p.phones)).put("q", n)) } })
                val kim = Baza.obj(b, "kim")
                // o'chirilgan kontaktga bog'langani tozalanadi, yangilari qo'shiladi; egasi tuzatgani saqlanadi
                kim.keys().asSequence().toList().forEach { k -> if (people.none { it.name == kim.optString(k) }) kim.remove(k) }
                for ((k, _) in KIN) if (!kim.has(k)) people.filter { Buyruq.kinName(it.name) == k }.let { l -> if (l.distinctBy { it.phones.toSet() }.size == 1) kim.put(k, l[0].name) }
                val chats = Baza.obj(b, "suhbat")
                for ((a, at) in sms) { val n = Odam.byPhone(c, a) ?: a; val o = chats.optJSONObject("$n|SMS"); if (o == null || o.optLong("at") < at) chats.put("$n|SMS", JSONObject().put("nom", n).put("ilova", "SMS").put("tur", if (a.any { it.isLetter() }) "xizmat" else "odam").put("at", at)) }
                for (t in Tg.list()) chats.put(t.optString("nom") + "|Telegram", t)
                b.put("ilovalar", JSONArray().apply { apps.forEach { (p, l) -> put(JSONObject().put("n", l).put("p", p).put("qila", CAN.firstOrNull { Regex(it.first).containsMatchIn(p) }?.second ?: "ochish, ekranini boshqarish")) } })
                b.put("organildi", System.currentTimeMillis())
            }
            Journal.add(c, "telefon o'rganildi: ${people.size} kontakt, ${apps.size} ilova, ${sms.size} SMS suhbat")
        } finally {
            running = false
        }
    }

    /** Kelgan xabardan: faqat suhbat nomi, ilovasi, turi va vaqti */
    fun chat(c: Context, m: Xat.Msg) = Baza.edit(c) { b -> Baza.obj(b, "suhbat").put("${m.from}|${m.app}", JSONObject().put("nom", m.from).put("ilova", m.app).put("tur", if (m.group) "guruh" else "odam").put("at", m.at)) }

    /** «onam» → «Onajonim» */
    fun map(c: Context): List<Pair<String, String>> = Baza.read(c) { b -> b.optJSONObject("kim")?.let { k -> k.keys().asSequence().map { x -> (KIN.firstOrNull { it.first == x }?.second ?: x) to k.optString(x) }.toList() } ?: emptyList() }
}
