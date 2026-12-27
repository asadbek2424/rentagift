package uz.ares.phone

import android.content.Context
import android.os.Build
import android.util.Base64
import org.drinkless.tdlib.Client
import org.drinkless.tdlib.TdApi
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Egasining Telegram hisobi, rasmiy TDLib orqali. Kod va parolni egasining o'zi ilovada kiritadi, ular saqlanmaydi va serverga ketmaydi.
 * Suhbat matni faqat egasi so'raganda o'qiladi. Baza TDLib'ning o'z shifri bilan, kaliti Baza ichida.
 */
object Tg {
    enum class Step { OFF, LOAD, PHONE, CODE, PASSWORD, OTHER, READY }
    @Volatile var step = Step.OFF
        private set
    @Volatile var note = ""
        private set
    private var client: Client? = null
    private var app: Context? = null
    private val sent = ConcurrentHashMap<Long, CountDownLatch>()
    private val bad = ConcurrentHashMap<Long, String>()
    private val chats = ConcurrentHashMap<Long, TdApi.Chat>()

    fun ready() = step == Step.READY
    fun linked(c: Context) = Baza.read(c) { it.optBoolean("tg_ulangan") }

    /** id va hash — serverdagi sozlamadan (bitta marta), telefonda shifrlangan bazada */
    fun hasApi(c: Context) = Baza.read(c) { it.optInt("tg_id") != 0 }
    fun setApi(c: Context, id: Int, hash: String) = Baza.edit(c) { it.put("tg_id", id).put("tg_hash", hash) }

    @Synchronized
    fun start(c: Context) {
        if (client != null || !hasApi(c)) return
        app = c.applicationContext
        step = Step.LOAD
        note = ""
        try {
            Client.execute(TdApi.SetLogVerbosityLevel(1))
            client = Client.create({ update(it) }, { note = "Telegram xatosi: ${it.message}" }, { note = "Telegram xatosi: ${it.message}" })
        } catch (e: Throwable) {
            step = Step.OFF
            note = "Telegram kutubxonasi ochilmadi: ${e.message}"
        }
        MainActivity.refresh()
    }

    private fun update(o: TdApi.Object) {
        when (o) {
            is TdApi.UpdateAuthorizationState -> auth(o.authorizationState)
            is TdApi.UpdateMessageSendSucceeded -> sent.remove(o.oldMessageId)?.countDown()
            is TdApi.UpdateMessageSendFailed -> { bad[o.oldMessageId] = o.error.message; sent.remove(o.oldMessageId)?.countDown() }
            is TdApi.UpdateNewChat -> chats[o.chat.id] = o.chat
            is TdApi.UpdateChatLastMessage -> chats[o.chatId]?.lastMessage = o.lastMessage
        }
    }

    private fun auth(s: TdApi.AuthorizationState) {
        val c = app ?: return
        when (s) {
            is TdApi.AuthorizationStateWaitTdlibParameters -> {
                val key = Baza.read(c) { it.optString("tg_kalit") }.ifEmpty {
                    val b = ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }
                    Base64.encodeToString(b, Base64.NO_WRAP).also { k -> Baza.edit(c) { it.put("tg_kalit", k) } }
                }
                client?.send(TdApi.SetTdlibParameters().apply {
                    databaseDirectory = File(c.filesDir, "tg").path
                    filesDirectory = File(c.filesDir, "tg/fayl").path
                    databaseEncryptionKey = Base64.decode(key, Base64.NO_WRAP)
                    useFileDatabase = false
                    useChatInfoDatabase = true
                    useMessageDatabase = false
                    useSecretChats = false
                    apiId = Baza.read(c) { it.optInt("tg_id") }
                    apiHash = Baza.read(c) { it.optString("tg_hash") }
                    systemLanguageCode = "uz"
                    deviceModel = "${Build.MANUFACTURER} ${Build.MODEL}"
                    systemVersion = Build.VERSION.RELEASE
                    applicationVersion = BuildConfigInfo.versionName(c)
                }) { fail(it) }
            }
            is TdApi.AuthorizationStateWaitPhoneNumber -> step = Step.PHONE
            is TdApi.AuthorizationStateWaitCode -> step = Step.CODE
            is TdApi.AuthorizationStateWaitPassword -> step = Step.PASSWORD
            is TdApi.AuthorizationStateReady -> {
                step = Step.READY
                note = ""
                Baza.edit(c) { it.put("tg_ulangan", true) }
                client?.send(TdApi.LoadChats(TdApi.ChatListMain(), 200)) { }
            }
            is TdApi.AuthorizationStateLoggingOut, is TdApi.AuthorizationStateClosing -> step = Step.LOAD
            is TdApi.AuthorizationStateClosed -> { step = Step.OFF; client = null; chats.clear() }
            else -> step = Step.OTHER
        }
        MainActivity.refresh()
    }

    private fun fail(o: TdApi.Object) {
        if (o is TdApi.Error) note = when {
            "PHONE_NUMBER_INVALID" in o.message -> "Raqam noto'g'ri"
            "PHONE_CODE_INVALID" in o.message -> "Kod noto'g'ri"
            "PHONE_CODE_EXPIRED" in o.message -> "Kod eskirgan"
            "PASSWORD_HASH_INVALID" in o.message -> "Parol noto'g'ri"
            "Too Many" in o.message || "FLOOD" in o.message -> "Ko'p urinildi, keyinroq urinib ko'ring"
            else -> "Telegram: ${o.message}"
        } else note = ""
        MainActivity.refresh()
    }

    /** Egasi kiritgan raqam, kod yoki parol: faqat TDLib'ga beriladi */
    fun enter(v: String) {
        note = ""
        val f: TdApi.Function<*> = when (step) {
            Step.PHONE -> TdApi.SetAuthenticationPhoneNumber(v.filter { it.isDigit() || it == '+' }, null)
            Step.CODE -> TdApi.CheckAuthenticationCode(v.filter { it.isDigit() })
            Step.PASSWORD -> TdApi.CheckAuthenticationPassword(v)
            else -> return
        }
        client?.send(f) { fail(it) }
    }

    fun logout(c: Context) { client?.send(TdApi.LogOut()) { }; Baza.edit(c) { it.put("tg_ulangan", false) } }

    @Suppress("UNCHECKED_CAST")
    private fun <T : TdApi.Object> call(f: TdApi.Function<T>, sec: Long = 15): T {
        val l = CountDownLatch(1)
        var r: TdApi.Object? = null
        (client ?: throw IllegalStateException("Telegram ulanmagan")).send(f) { r = it; l.countDown() }
        if (!l.await(sec, TimeUnit.SECONDS)) throw IllegalStateException("Telegram javob bermadi")
        (r as? TdApi.Error)?.let { throw IllegalStateException("Telegram: ${it.message}") }
        return r as T
    }

    private fun chat(c: Context, p: Odam.P): TdApi.Chat {
        val first = Odam.phone(c, p)
        for (n in listOf(first) + p.phones.filter { it != first }) {
            val u = try { call(TdApi.SearchUserByPhoneNumber(n, false)) } catch (_: IllegalStateException) { null } ?: continue
            return call(TdApi.CreatePrivateChat(u.id, false))
        }
        throw IllegalStateException("${p.name} Telegram'da topilmadi")
    }

    private fun put(chat: Long, x: TdApi.InputMessageContent, sec: Long) {
        val m = call(TdApi.SendMessage().apply { chatId = chat; inputMessageContent = x })
        if (m.sendingState == null) return
        val l = CountDownLatch(1)
        sent[m.id] = l
        // haqiqatan yetib borganini kutamiz
        if (!l.await(sec, TimeUnit.SECONDS)) { sent.remove(m.id); throw IllegalStateException("Yuborilyapti, lekin internet sekin, hali tasdiqlanmadi") }
        bad.remove(m.id)?.let { throw IllegalStateException("Yuborilmadi: $it") }
    }

    fun text(c: Context, p: Odam.P, t: String) = put(chat(c, p).id, TdApi.InputMessageText().apply { text = TdApi.FormattedText(t, emptyArray()); clearDraft = true }, 12)

    fun file(c: Context, p: Odam.P, path: String) = put(chat(c, p).id, TdApi.InputMessageDocument().apply { document = TdApi.InputDocument().apply { document = TdApi.InputFileLocal(path) } }, 90)

    /** Egasi so'raganda: shu odam bilan suhbatning oxirgi xabarlari */
    fun last(c: Context, p: Odam.P, n: Int = 5): List<Pair<Boolean, String>> {
        val h = call(TdApi.GetChatHistory(chat(c, p).id, 0, 0, n, false))
        return h.messages.filterNotNull().map { m -> m.isOutgoing to ((m.content as? TdApi.MessageText)?.text?.text ?: "(rasm, ovoz yoki fayl)") }
    }

    /** Suhbatlar ro'yxati: nomi, turi, oxirgi vaqti. Matni olinmaydi */
    fun list(): List<JSONObject> = chats.values.map { x ->
        val t = x.type
        JSONObject().put("nom", x.title).put("ilova", "Telegram").put("at", (x.lastMessage?.date ?: 0) * 1000L)
            .put("tur", when { t is TdApi.ChatTypeSupergroup && t.isChannel -> "kanal"; t is TdApi.ChatTypeSupergroup || t is TdApi.ChatTypeBasicGroup -> "guruh"; else -> "odam" })
    }
}
