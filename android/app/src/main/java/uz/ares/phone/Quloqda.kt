package uz.ares.phone

import kotlin.math.abs

/** Telefon quloqdami: og'ish va yaqinlik datchigidan. Android'siz, alohida sinaladi (android/test/buyruq). */
class Quloqda {
    companion object {
        /** 1 — quloqda, -1 — qo'lda yoki stolda, 0 — aniq emas (oldingi holat qoladi) */
        fun look(x: Float, y: Float, z: Float, near: Boolean): Int = when {
            z > 5.5f -> -1 // ekran yuqoriga qaragan
            abs(x) < 1.2f && y > 7f && !near -> -1 // yuz oldida tik
            near && z > -7f -> 1
            abs(z) < 4f && abs(x) > 1.8f && y > -4f -> 1
            else -> 0
        }
        const val ON = 450L
        const val OFF = 350L
    }

    var on = false
        private set
    /** Egasi surib ochdi: telefon quloqdan olinmaguncha qayta yopilmaydi */
    private var opened = false
    private var want = 0
    private var since = 0L

    fun push(t: Long, x: Float, y: Float, z: Float, near: Boolean): Boolean {
        val l = look(x, y, z, near)
        if (l != want) { want = l; since = t }
        if (want == 1 && !on && !opened && t - since >= ON) on = true
        if (want == -1 && t - since >= OFF) { on = false; opened = false }
        return on
    }

    fun open() { on = false; opened = true }
    fun reset() { on = false; opened = false; want = 0; since = 0 }
}
