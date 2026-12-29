package uz.ares.phone

/**
 * Reklama serverlari ro'yxati va DNS paketlari. Android'siz, alohida sinaladi (android/test/buyruq).
 * Faqat reklama tarmoqlari: kirish, to'lov, bildirishnoma, statistika va ilovaning o'z serverlariga tegilmaydi.
 */
object DnsFiltr {
    private val ADS = """
        doubleclick.net googlesyndication.com googleadservices.com googletagservices.com adservice.google.com admob.com 2mdn.net adsense.com
        unityads.unity3d.com unityads.unitychina.cn ads.prd.ie.internal.unity3d.com
        applovin.com applvn.com ironsrc.com ironsrc.mobi supersonicads.com is.com vungle.com liftoff.io liftoff-creatives.io chartboost.com
        inmobi.com inmobicdn.net mintegral.com mintegral.net mtgglobals.com rayjump.com
        pangle.io pangleglobal.com pangle-ads.com ads-pangle.com pglstatp-toutiao.com
        an.facebook.com startappservice.com startapp.com start.io appodeal.com appodealx.com bidmachine.io adcolony.com tapjoy.com tapjoyads.com
        fyber.com inner-active.mobi digitalturbine.com smaato.net smaato.com moloco.com moloco.net pubmatic.com pubnative.net verve.com
        criteo.com criteo.net amazon-adsystem.com taboola.com outbrain.com ogury.io ogury.co hyprmx.com mopub.com rubiconproject.com openx.net
        adnxs.com smartadserver.com casalemedia.com 33across.com advertising.com adform.net bidswitch.net sharethrough.com
        an.yandex.ru adfox.ru adfox.yandex.ru mobile.yandexadexchange.net yandexadexchange.net adsdk.yandex.ru ads.adfox.ru yabs.yandex.ru yandex-ads.com
        ad.mail.ru target.my.com mytarget.com r.mradx.net trg-net.ru adriver.ru buzzoola.com hybrid.ai between.digital
        propellerads.com popads.net popcash.net adsterra.com adsterratech.com exoclick.com mgid.com adskeeper.com revcontent.com monetag.com
        kidoz.net superawesome.com superawesome.tv adjoe.zone leadbolt.net airpush.com appnext.com appnexus.com mobfox.com
        ads.mobilefuse.com adsrvr.org adsafeprotected.com moatads.com teads.tv unrulymedia.com yahoo-ads.com ads.huawei.com ad.xiaomi.com api.ad.xiaomi.com sdkconfig.ad.xiaomi.com ads.tiktok.com
    """.trim().split(Regex("\\s+")).toHashSet()

    /** Umumiy so'zli kichik domenlar ro'yxatda emas: adashib keraklisini yopib qo'ymaslik uchun faqat aniq moslik (va ichki domenlari) */
    fun blocked(host: String, extra: Set<String> = emptySet()): Boolean {
        var h = host.lowercase().trimEnd('.')
        while (h.contains('.')) {
            if (h in ADS || h in extra) return true
            h = h.substringAfter('.')
        }
        return false
    }

    class Ask(val src: ByteArray, val dst: ByteArray, val port: Int, val dns: ByteArray, val host: String, val type: Int, val end: Int)

    private fun u8(b: ByteArray, i: Int) = b[i].toInt() and 255
    private fun u16(b: ByteArray, i: Int) = (u8(b, i) shl 8) or u8(b, i + 1)

    /** IPv4/UDP paket ichidagi DNS savoli; boshqa har qanday paket — null */
    fun parse(p: ByteArray, n: Int): Ask? {
        if (n < 28 || u8(p, 0) shr 4 != 4 || p[9].toInt() != 17) return null
        val h = (u8(p, 0) and 15) * 4
        if (h < 20 || n < h + 8 + 12 || u16(p, h + 2) != 53 || u16(p, 6) and 0x3fff != 0) return null
        val len = u16(p, h + 4) - 8
        if (len < 12 || h + 8 + len > n) return null
        val d = p.copyOfRange(h + 8, h + 8 + len)
        if (u16(d, 4) < 1 || u8(d, 2) and 0x80 != 0) return null
        val s = StringBuilder()
        var i = 12
        while (true) {
            if (i >= d.size) return null
            val l = u8(d, i++)
            if (l == 0) break
            if (l > 63 || i + l > d.size || s.length > 255) return null
            if (s.isNotEmpty()) s.append('.')
            for (k in 0 until l) s.append((u8(d, i + k)).toChar())
            i += l
        }
        if (i + 4 > d.size) return null
        return Ask(p.copyOfRange(12, 16), p.copyOfRange(16, 20), u16(p, h), d, s.toString(), u16(d, i), i + 4)
    }

    /** Reklama serveri uchun javob: «0.0.0.0» (ilova darhol xato oladi va reklamasiz davom etadi) */
    fun deny(a: Ask): ByteArray {
        val ip = when (a.type) { 1 -> 4; 28 -> 16; else -> 0 }
        val q = a.dns.copyOfRange(0, a.end)
        q[2] = (0x80 or (u8(q, 2) and 0x79)).toByte(); q[3] = 0x80.toByte()
        q[4] = 0; q[5] = 1; q[6] = 0; q[7] = if (ip > 0) 1 else 0
        for (k in 8..11) q[k] = 0
        if (ip == 0) return q
        return q + byteArrayOf(0xC0.toByte(), 12, 0, a.type.toByte(), 0, 1, 0, 0, 0, 60, 0, ip.toByte()) + ByteArray(ip)
    }

    /** Server javob bermadi (SERVFAIL): ilova kutib qolmaydi, o'zi qayta so'raydi */
    fun fail(a: Ask): ByteArray {
        val q = a.dns.copyOfRange(0, a.end)
        q[2] = (0x80 or (u8(q, 2) and 0x79)).toByte(); q[3] = 0x82.toByte()
        q[4] = 0; q[5] = 1
        for (k in 6..11) q[k] = 0
        return q
    }

    /** DNS javobini ilovaga qaytadigan IPv4/UDP paketga o'raydi */
    fun wrap(a: Ask, dns: ByteArray): ByteArray {
        val n = 28 + dns.size
        val o = ByteArray(n)
        o[0] = 0x45; o[2] = (n shr 8).toByte(); o[3] = n.toByte(); o[6] = 0x40; o[8] = 64; o[9] = 17
        a.dst.copyInto(o, 12); a.src.copyInto(o, 16)
        var s = 0
        for (i in 0 until 20 step 2) s += u16(o, i)
        while (s shr 16 != 0) s = (s and 0xffff) + (s shr 16)
        s = s.inv() and 0xffff
        o[10] = (s shr 8).toByte(); o[11] = s.toByte()
        o[21] = 53; o[22] = (a.port shr 8).toByte(); o[23] = a.port.toByte()
        val u = 8 + dns.size
        o[24] = (u shr 8).toByte(); o[25] = u.toByte() // UDP nazorat yig'indisi 0: IPv4'da ruxsat etilgan
        dns.copyInto(o, 28)
        return o
    }
}
