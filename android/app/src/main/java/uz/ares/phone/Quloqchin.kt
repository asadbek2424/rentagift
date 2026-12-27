package uz.ares.phone

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock

/**
 * AirPods va boshqa quloqchinlar: ulanganda mikrofon o'zi almashadi, uzilganda musiqa karnayda yangrab ketmaydi,
 * «Bosish» usulida quloqchin bosilganini (musiqa to'xtaganini) sezib, 5 soniya tinglaydi.
 */
object Quloqchin {
    private val main = Handler(Looper.getMainLooper())
    private val cbs = HashMap<android.media.session.MediaSession.Token, Pair<MediaController, MediaController.Callback>>()
    private var c: Context? = null
    private var gone = 0L
    private var had = false

    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(x: Context, i: Intent) {
            gone = SystemClock.elapsedRealtime()
            // quloqchin uzildi: suhbat uchun jim turgan musiqa ham karnayda davom etib ketmasin
            val p = Device.controllers(x)?.filter { it.playbackState?.state == PlaybackState.STATE_PLAYING || it.packageName == Sound.held } ?: emptyList()
            p.forEach { it.transportControls.pause() }
            Sound.held = null
            Sound.mark()
        }
    }
    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(a: Array<out AudioDeviceInfo>) = changed()
        override fun onAudioDevicesRemoved(a: Array<out AudioDeviceInfo>) = changed()
    }
    private val sessions = MediaSessionManager.OnActiveSessionsChangedListener { hook(it ?: emptyList()) }

    private fun changed() {
        val x = c ?: return
        val now = Sound.bt(x)
        if (now == had) return
        had = now
        Journal.add(x, if (now) "quloqchin ulandi" else "quloqchin uzildi")
        main.postDelayed({ WakeService.instance?.reloadAudio() }, 800)
    }

    fun start(x: Context) {
        c = x
        had = Sound.bt(x)
        x.registerReceiver(noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
        x.getSystemService(AudioManager::class.java).registerAudioDeviceCallback(devices, main)
        listen()
    }

    /** Bildirishnoma ruxsati keyin berilishi mumkin: berilgach qayta chaqiriladi */
    fun listen() {
        val x = c ?: return
        try {
            val m = x.getSystemService(MediaSessionManager::class.java)
            val me = ComponentName(x, AresNotificationListener::class.java)
            m.removeOnActiveSessionsChangedListener(sessions)
            m.addOnActiveSessionsChangedListener(sessions, me, main)
            hook(m.getActiveSessions(me))
        } catch (_: SecurityException) {
        }
    }

    fun stop(x: Context) {
        try { x.unregisterReceiver(noisy) } catch (_: Exception) {}
        x.getSystemService(AudioManager::class.java).unregisterAudioDeviceCallback(devices)
        try { x.getSystemService(MediaSessionManager::class.java).removeOnActiveSessionsChangedListener(sessions) } catch (_: Exception) {}
        cbs.values.forEach { it.first.unregisterCallback(it.second) }
        cbs.clear()
        c = null
    }

    private fun hook(l: List<MediaController>) {
        val keep = l.map { it.sessionToken }.toSet()
        cbs.keys.filter { it !in keep }.forEach { k -> cbs.remove(k)?.let { it.first.unregisterCallback(it.second) } }
        for (m in l) if (m.sessionToken !in cbs) {
            var was = m.playbackState?.state
            val cb = object : MediaController.Callback() {
                override fun onPlaybackStateChanged(s: PlaybackState?) {
                    val old = was
                    was = s?.state
                    if (old == PlaybackState.STATE_PLAYING && s?.state == PlaybackState.STATE_PAUSED) main.postDelayed({ paused(m) }, 120)
                }
            }
            m.registerCallback(cb, main)
            cbs[m.sessionToken] = m to cb
        }
    }

    /** Musiqa to'xtadi: quloqchin bosildimi? ARES'ning o'zi, qo'ng'iroq, uzilish va ekrandan bosish hisobga olinmaydi */
    private fun paused(m: MediaController) {
        val x = c ?: return
        val now = SystemClock.elapsedRealtime()
        if (Prefs.ear(x) != "b" || !Sound.bt(x) || now - Sound.touched < 2_500 || now - gone < 2_500 || Sound.held != null || Calls.isRinging() || Calls.isActive(x)) return
        if (m.playbackState?.state == PlaybackState.STATE_PLAYING) return
        val seen = x.getSystemService(PowerManager::class.java).isInteractive && AresAccessibility.instance?.rootInActiveWindow?.packageName == m.packageName
        if (seen) return
        Journal.add(x, "quloqchin bosildi: tinglayapman")
        AresService.instance?.listenNow(by = "quloqchin")
    }
}
