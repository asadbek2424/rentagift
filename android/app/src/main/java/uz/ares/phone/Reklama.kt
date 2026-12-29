package uz.ares.phone

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.provider.Settings
import android.system.Os
import android.system.OsConstants
import android.system.StructPollfd
import android.util.Log
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Tanlangan ilovalarda reklamani yopish. Android'ning VPN imkoniyati, lekin hech qayerga ulanmaydi: telefonning o'zida turadi.
 * Faqat tanlangan ilovalarning «bu nom qaysi serverda?» savollari shu yerdan o'tadi; reklama serveri bo'lsa yopiladi,
 * qolgani tarmoqning odatdagi serveridan so'raladi. Ilovaning o'z trafigi, boshqa ilovalar va ARES'ning o'zi o'tmaydi.
 * Hech narsa jurnalga yozilmaydi va serverga yuborilmaydi.
 */
class Reklama : VpnService() {
    private var tun: ParcelFileDescriptor? = null
    private var stopPipe: Array<ParcelFileDescriptor>? = null
    private var cb: ConnectivityManager.NetworkCallback? = null
    @Volatile private var net: Network? = null
    @Volatile private var servers: List<InetAddress> = emptyList()
    private val pool = ThreadPoolExecutor(1, 24, 20, TimeUnit.SECONDS, SynchronousQueue()) { r -> Thread(r, "ares-dns").apply { isDaemon = true } }

    override fun onStartCommand(i: Intent?, f: Int, id: Int): Int {
        if (!isOn(this) || prepare(this) != null) { down(); stopSelf(); return START_NOT_STICKY }
        try { up() } catch (e: Exception) { Log.w(AresService.TAG, "reklama: ${e.message}"); note = "Yoqilmadi: ${e.message}"; down() }
        return START_STICKY
    }

    @Synchronized
    private fun up() {
        down()
        strict(this)?.let { note = it; return }
        val b = Builder().setSession("ARES: reklamasiz").setMtu(4096).addAddress("10.111.222.1", 32).addRoute(DNS, 32).addDnsServer(DNS)
            .allowFamily(OsConstants.AF_INET6).allowBypass().setBlocking(false)
            .setConfigureIntent(PendingIntent.getActivity(this, 51, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
        if (Build.VERSION.SDK_INT >= 29) b.setMetered(false)
        var n = 0
        for (p in apps(this)) try { b.addAllowedApplication(p); n++ } catch (_: Exception) {}
        // ro'yxat bo'sh bo'lsa Android HAMMA ilovani o'tkazadi: bunday yoqilmaydi
        if (n == 0) { note = "Ilova tanlanmagan"; return }
        watch()
        val t = b.establish() ?: run { note = "Android ruxsat bermadi"; return }
        val pipe = ParcelFileDescriptor.createPipe()
        tun = t
        stopPipe = pipe
        running = true
        note = ""
        kotlin.concurrent.thread(name = "ares-reklama") { loop(t, pipe[0]) }
        Log.i(AresService.TAG, "reklama: yoqildi, $n ilova")
    }

    /** Hozirgi tarmoq (Wi-Fi yoki mobil) va uning DNS serverlari; o'zgarsa yangilanadi */
    private fun watch() {
        val cm = getSystemService(ConnectivityManager::class.java)
        val c = object : ConnectivityManager.NetworkCallback() {
            override fun onLinkPropertiesChanged(n: Network, l: LinkProperties) {
                net = n
                servers = l.dnsServers
                if (strict(this@Reklama) != null) { note = strict(this@Reklama)!!; down() }
            }
            override fun onLost(n: Network) { if (net == n) { net = null; servers = emptyList() } }
        }
        cm.registerDefaultNetworkCallback(c)
        cb = c
        cm.activeNetwork?.let { n -> net = n; servers = cm.getLinkProperties(n)?.dnsServers ?: emptyList() }
    }

    private fun loop(t: ParcelFileDescriptor, stop: ParcelFileDescriptor) {
        val buf = ByteArray(4096)
        val a = StructPollfd().apply { fd = t.fileDescriptor; events = OsConstants.POLLIN.toShort() }
        val s = StructPollfd().apply { fd = stop.fileDescriptor; events = OsConstants.POLLIN.toShort() }
        try {
            while (tun === t) {
                Os.poll(arrayOf(a, s), -1)
                if (s.revents.toInt() != 0) break
                if (a.revents.toInt() and OsConstants.POLLIN == 0) break
                val n = Os.read(t.fileDescriptor, buf, 0, buf.size)
                if (n <= 0) continue
                val q = DnsFiltr.parse(buf, n) ?: continue
                val no = DnsFiltr.blocked(q.host, extra(this))
                saw(q.host, no)
                if (no) { stopped.incrementAndGet(); put(t, DnsFiltr.wrap(q, DnsFiltr.deny(q))) }
                else try { pool.execute { put(t, DnsFiltr.wrap(q, forward(q))) } } catch (_: Exception) {}
            }
        } catch (e: Exception) { if (tun === t) Log.w(AresService.TAG, "reklama: ${e.message}") }
        finally { try { stop.close() } catch (_: Exception) {} }
        // o'zi uzilgan bo'lsa — qayta yoqiladi
        if (tun === t) { running = false; AresApp.ctx?.let { c -> android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ start(c) }, 3000) } }
    }

    private fun put(t: ParcelFileDescriptor, p: ByteArray) { if (tun === t && p.size <= 4096) try { Os.write(t.fileDescriptor, p, 0, p.size) } catch (_: Exception) {} }

    /** Yo'llanmagan savol: sababi bir marta jurnalga (server nomi yozilmaydi) */
    private var told = 0
    private fun lost(e: Throwable) { if (told++ < 3) Log.w(AresService.TAG, "reklama: javob olinmadi: ${e.javaClass.simpleName} ${e.message?.take(120)}") }

    private fun forward(q: DnsFiltr.Ask): ByteArray {
        val n = net
        // Android 10+: tizimning o'z yo'li (keshi va himoyalangan DNS bilan)
        if (Build.VERSION.SDK_INT >= 29) try {
            val f = java.util.concurrent.CompletableFuture<ByteArray>()
            android.net.DnsResolver.getInstance().rawQuery(n, q.dns, android.net.DnsResolver.FLAG_EMPTY, { it.run() }, null, object : android.net.DnsResolver.Callback<ByteArray> {
                override fun onAnswer(a: ByteArray, rc: Int) { f.complete(a) }
                override fun onError(e: android.net.DnsResolver.DnsException) { f.completeExceptionally(e) }
            })
            val a = f.get(6, TimeUnit.SECONDS)
            if (a.size in 12..4060) { a[0] = q.dns[0]; a[1] = q.dns[1]; return a }
        } catch (e: Exception) { lost(e.cause ?: e) }
        val l = servers.ifEmpty { listOf(InetAddress.getByAddress(byteArrayOf(8, 8, 8, 8))) }
        val r = ByteArray(4060)
        for (k in 0 until maxOf(2, l.size).coerceAtMost(4)) try {
            DatagramSocket().use { s ->
                protect(s)
                n?.bindSocket(s)
                s.soTimeout = 2500
                s.connect(l[k % l.size], 53)
                s.send(DatagramPacket(q.dns, q.dns.size))
                val p = DatagramPacket(r, r.size)
                while (true) {
                    s.receive(p)
                    if (p.length >= 12 && r[0] == q.dns[0] && r[1] == q.dns[1]) return r.copyOf(p.length)
                }
            }
        } catch (e: Exception) { lost(e) }
        return DnsFiltr.fail(q)
    }

    @Synchronized
    private fun down() {
        val t = tun
        tun = null
        running = false
        cb?.let { try { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(it) } catch (_: Exception) {} }
        cb = null
        stopPipe?.let { try { it[1].close() } catch (_: Exception) {} }
        stopPipe = null
        try { t?.close() } catch (_: Exception) {}
    }

    /** Boshqa VPN yoqildi yoki egasi sozlamadan uzdi */
    override fun onRevoke() { note = "Boshqa VPN yoqilgani uchun to'xtadi"; down(); stopSelf() }
    override fun onDestroy() { down(); pool.shutdownNow(); super.onDestroy() }

    companion object {
        private const val DNS = "10.111.222.2"
        @Volatile var running = false
            private set
        @Volatile var note = ""
            private set
        /** ARES ishga tushgandan beri to'xtatilgan so'rovlar */
        val stopped = AtomicInteger()
        private val recent = LinkedHashMap<String, Boolean>()

        private fun p(c: Context) = c.getSharedPreferences("reklama", Context.MODE_PRIVATE)
        fun isOn(c: Context) = p(c).getBoolean("on", false) && apps(c).isNotEmpty()
        fun apps(c: Context): Set<String> = p(c).getStringSet("apps", emptySet())!!
        fun extra(c: Context): Set<String> = p(c).getStringSet("extra", emptySet())!!
        fun setApps(c: Context, s: Set<String>) = p(c).edit().putStringSet("apps", HashSet(s)).apply()
        fun setOn(c: Context, on: Boolean) = p(c).edit().putBoolean("on", on).apply()
        fun toggle(c: Context, host: String) { val s = HashSet(extra(c)); if (!s.remove(host)) s += host; p(c).edit().putStringSet("extra", s).apply() }

        private fun saw(h: String, no: Boolean) = synchronized(recent) { recent.remove(h); recent[h] = no; if (recent.size > 60) recent.remove(recent.keys.first()); Unit }
        /** Oxirgi so'ralgan serverlar, yangisi birinchi (faqat xotirada, telefondan chiqmaydi) */
        fun recent(): List<Pair<String, Boolean>> = synchronized(recent) { recent.entries.map { it.key to it.value }.reversed() }

        /** Androidning «Shaxsiy DNS» sozlamasida server nomi yozilgan bo'lsa, tanlangan ilovalar internetsiz qolardi */
        fun strict(c: Context): String? = if (Settings.Global.getString(c.contentResolver, "private_dns_mode") == "hostname") "Telefonda «Shaxsiy DNS» yoqilgan. Uni «Avtomatik» qiling" else null

        /** Yoqish, o'chirish yoki ro'yxat o'zgarganda. Ruxsat oldin olingan bo'lishi kerak */
        fun start(c: Context) { try { c.startService(Intent(c, Reklama::class.java)) } catch (e: Exception) { Log.w(AresService.TAG, "reklama: ${e.message}") } }
        /** ARES yoqilganda: egasi yoqib qo'ygan bo'lsa tiklanadi */
        fun restore(c: Context) { if (isOn(c) && !running && VpnService.prepare(c) == null) start(c) }
    }
}
