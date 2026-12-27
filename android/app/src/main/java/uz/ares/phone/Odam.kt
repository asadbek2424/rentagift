package uz.ares.phone

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CallLog
import android.provider.ContactsContract
import org.json.JSONArray
import org.json.JSONObject

/** Aytilgan odamni topish: qarindosh so'zlari, kirill va lotin, eslab qolingan tanlov, eng ko'p ishlatilgan raqam */
object Odam {
    class P(val name: String, val phones: List<String>)
    class Ask(val key: String, val list: List<P>) : Exception("Qaysi biri?")

    private fun ok(c: Context, p: String) = c.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
    @Volatile private var cache: List<P> = emptyList()
    @Volatile private var at = 0L

    fun all(c: Context): List<P> {
        if (!ok(c, Manifest.permission.READ_CONTACTS)) throw SecurityException("«Kontaktlar» ruxsati yo'q. Ruxsatlar bo'limida yoqing")
        if (cache.isNotEmpty() && android.os.SystemClock.elapsedRealtime() - at < 60_000) return cache
        val m = LinkedHashMap<String, LinkedHashSet<String>>()
        c.contentResolver.query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER), null, null, ContactsContract.CommonDataKinds.Phone.IS_SUPER_PRIMARY + " DESC")?.use { q ->
            while (q.moveToNext()) { val n = q.getString(0) ?: continue; val p = Messaging.phone(q.getString(1) ?: continue); if (p.length >= 3) m.getOrPut(n) { LinkedHashSet() }.add(p) }
        }
        return m.map { P(it.key, it.value.toList()) }.also { cache = it; at = android.os.SystemClock.elapsedRealtime() }
    }

    fun forget() { cache = emptyList() }

    /** Qo'ng'iroqlar jurnalidan: raqam → necha marta (oxirgi 90 kun) */
    fun calls(c: Context): Map<String, Int> {
        if (!ok(c, Manifest.permission.READ_CALL_LOG)) return emptyMap()
        val m = HashMap<String, Int>()
        try {
            c.contentResolver.query(CallLog.Calls.CONTENT_URI, arrayOf(CallLog.Calls.NUMBER), "${CallLog.Calls.DATE} > ?", arrayOf((System.currentTimeMillis() - 90L * 86400_000).toString()), null)?.use { q ->
                while (q.moveToNext()) { val n = Messaging.phone(q.getString(0) ?: continue); m[n] = (m[n] ?: 0) + 1 }
            }
        } catch (_: Exception) {
        }
        return m
    }

    private fun key(who: String) = Buyruq.kin(who) ?: Messaging.norm(who).split(' ').joinToString(" ") { w -> if (w.length > 4) w.replace(Regex("(ning|ga|ni|dan)$"), "") else w }

    /** Bitta odam; topilmasa null; bir xil mos bir nechta bo'lsa Ask tashlanadi */
    fun find(c: Context, who: String): P? {
        val l = all(c)
        val k = key(who)
        val saved = Baza.read(c) { it.optJSONObject("kim")?.optString(k) ?: "" }
        if (saved.isNotEmpty()) l.firstOrNull { it.name == saved }?.let { return it }
        val kin = Buyruq.kin(who)
        val hit: List<P> = if (kin != null) {
            l.filter { Buyruq.kinName(it.name) == kin }.ifEmpty { l.filter { p -> p.name.split(Regex("\\s+")).any { Buyruq.kin(it) == kin } && Messaging.norm(p.name).split(' ').size <= 3 } }
        } else {
            val s = Messaging.find(c, who)
            val top = s.firstOrNull()?.score ?: 0
            s.filter { it.score == top }.mapNotNull { x -> l.firstOrNull { it.name == x.name } }
        }
        val u = hit.distinctBy { it.phones.toSet() }
        if (u.size > 1) throw Ask(k, u.take(4))
        return u.firstOrNull()
    }

    /** Shu so'z endi shu odam: keyin so'ralmaydi */
    fun bind(c: Context, who: String, p: P) = Baza.edit(c) { Baza.obj(it, "kim").put(key(who), p.name) }
    fun bindKey(c: Context, k: String, p: P) = Baza.edit(c) { Baza.obj(it, "kim").put(k, p.name) }
    fun unbind(c: Context, k: String) = Baza.edit(c) { Baza.obj(it, "kim").remove(k) }

    /** Bir nechta raqamdan eng ko'p ishlatilgani */
    fun phone(c: Context, p: P): String {
        if (p.phones.size == 1) return p.phones[0]
        val m = calls(c)
        return p.phones.maxByOrNull { m[it] ?: 0 }!!
    }

    fun byPhone(c: Context, n: String): String? { val x = Messaging.phone(n); return try { all(c).firstOrNull { p -> p.phones.any { it == x || x.length >= 9 && it.endsWith(x.takeLast(9)) } }?.name } catch (_: Exception) { null } }

    /** «ishdagi», «qo'shni», «birinchisi» → ro'yxatdan bittasi */
    fun choose(text: String, l: List<P>): P? {
        val s = Buyruq.flat(text)
        listOf("birinchi", "ikkinchi", "uchinchi", "tortinchi").forEachIndexed { i, w -> if (w in s) return l.getOrNull(i) }
        val w = Messaging.norm(text).split(' ').map { it.replace(Regex("(dagi|siga|ga|si|ni|sini)$"), "") }.filter { it.length >= 3 && it !in setOf("ali", "aka", "opa") }
        val r = l.map { p -> p to w.count { x -> Messaging.norm(p.name).split(' ').any { it.startsWith(x.take(maxOf(3, x.length - 1))) } } }.sortedByDescending { it.second }
        if ((r.firstOrNull()?.second ?: 0) > 0 && r[0].second > (r.getOrNull(1)?.second ?: 0)) return r[0].first
        val f = l.filter { Messaging.norm(it.name) == Messaging.norm(text) }
        return f.singleOrNull()
    }

    /** Oxirgi yozishgan ilova: bildirishnoma va SMS vaqtlaridan */
    fun chat(c: Context, name: String, app: String) = Baza.edit(c) { b ->
        Baza.obj(b, "chat").put(name, JSONObject().put("app", app).put("at", System.currentTimeMillis()))
    }
    fun lastApp(c: Context, name: String): String? = Baza.read(c) { it.optJSONObject("chat")?.optJSONObject(name)?.optString("app") }?.ifEmpty { null }

    fun json(l: List<P>) = JSONArray().apply { l.forEach { put(JSONObject().put("name", it.name).put("phones", JSONArray(it.phones))) } }
}
