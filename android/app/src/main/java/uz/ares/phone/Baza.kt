package uz.ares.phone

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Telefon haqida o'rganilgan narsalar: kontaktlar, kim kimligi, chatlar ro'yxati, ilovalar. Shifrlangan (AES-256-GCM),
 * kaliti telefonning himoyalangan xotirasida. Serverga va Claude'ga butunligicha hech qachon yuborilmaydi.
 */
object Baza {
    private const val KEY = "ares_baza"
    private var mem: JSONObject? = null

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(KEY, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        }.generateKey()
    }

    private fun file(c: Context) = File(c.filesDir, "baza.bin")

    @Synchronized
    private fun all(c: Context): JSONObject = mem ?: (try {
        val b = file(c).readBytes()
        val x = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b, 0, 12)) }
        JSONObject(String(x.doFinal(b, 12, b.size - 12)))
    } catch (_: Exception) {
        JSONObject()
    }).also { mem = it }

    @Synchronized
    fun <T> read(c: Context, f: (JSONObject) -> T): T = f(all(c))

    @Synchronized
    fun edit(c: Context, f: (JSONObject) -> Unit) {
        val o = all(c)
        f(o)
        val x = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val out = x.iv + x.doFinal(o.toString().toByteArray())
        val t = File(c.filesDir, "baza.tmp")
        t.writeBytes(out)
        t.renameTo(file(c))
    }

    fun obj(o: JSONObject, k: String): JSONObject = o.optJSONObject(k) ?: JSONObject().also { o.put(k, it) }
    fun arr(o: JSONObject, k: String): JSONArray = o.optJSONArray(k) ?: JSONArray()

    @Synchronized
    fun clear(c: Context) { file(c).delete(); mem = JSONObject() }
}
