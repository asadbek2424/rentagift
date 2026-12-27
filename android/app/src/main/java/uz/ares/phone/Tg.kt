package uz.ares.phone

import android.content.Context

/** Telegram hisobi (rasmiy TDLib). Ulanmagan bo'lsa, xabar Telegram ilovasining o'zi orqali yuboriladi. */
object Tg {
    fun ready() = false
    fun text(c: Context, p: Odam.P, t: String) { throw IllegalStateException("Telegram ulanmagan") }
    fun file(c: Context, p: Odam.P, path: String) { throw IllegalStateException("Telegram ulanmagan") }
}
