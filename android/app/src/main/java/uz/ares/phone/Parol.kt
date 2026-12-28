package uz.ares.phone

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Ekran paroli: egasi ilovada qo'lda kiritadi. Shifrlangan (AES-256-GCM, kaliti telefonning himoyalangan xotirasida).
 * Serverga, AI'ga va jurnalga hech qachon chiqmaydi. Faqat egasining ovozi bilan aytilgan buyruqda, tizimning qulf oynasida ishlatiladi.
 * Bir marta to'g'ri kelmasa, o'chiriladi: telefon bloklanib qolmasin.
 */
object Parol {
    private const val KEY = "ares_parol"
    private fun file(c: Context) = File(c.filesDir, "parol.bin")

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(KEY, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        }.generateKey()
    }

    fun has(c: Context) = file(c).exists()

    fun set(c: Context, v: String) {
        val x = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        file(c).writeBytes(x.iv + x.doFinal(v.toByteArray()))
    }

    fun get(c: Context): String? = try {
        val b = file(c).readBytes()
        String(Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b, 0, 12)) }.doFinal(b, 12, b.size - 12))
    } catch (_: Exception) { null }

    fun clear(c: Context) { file(c).delete() }
}
