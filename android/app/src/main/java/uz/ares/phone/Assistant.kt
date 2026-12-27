package uz.ares.phone

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.SpeechRecognizer

/**
 * ARES — telefonning asosiy yordamchisi. Tizim bu xizmatni o'zi ushlab turadi: telefon qayta yonganda ham,
 * ekran o'chiq bo'lganda ham tinglagich ishlaydi (mikrofonni fonda ochishga yordamchi ilovaga ruxsat beriladi).
 */
class AresAssistant : VoiceInteractionService() {
    override fun onReady() {
        super.onReady()
        instance = this
        if (Prefs.paired(this) && Prefs.background(this)) try {
            AresService.start(this)
            WakeService.sync(this)
            Alive.pulse(this)
        } catch (_: Exception) {
        }
    }

    override fun onLaunchVoiceAssistFromKeyguard() = talk(this)

    override fun onShutdown() {
        instance = null
        super.onShutdown()
    }

    companion object {
        @Volatile var instance: AresAssistant? = null

        fun chosen(c: Context): Boolean = try {
            isActiveService(c, ComponentName(c, AresAssistant::class.java)) ||
                Settings.Secure.getString(c.contentResolver, "voice_interaction_service")?.startsWith(c.packageName + "/") == true
        } catch (_: Exception) {
            false
        }

        fun talk(c: Context) {
            if (Prefs.paired(c)) AresService.instance?.listenNow(by = "yordamchi tugmasi") ?: AresService.start(c, AresService.ACTION_LISTEN)
            else c.startActivity(Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
}

/** «Uy» tugmasini bosib turish yoki burchakdan surish: ARES tinglay boshlaydi (o'z panelida) */
class AresSessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession = object : VoiceInteractionSession(this) {
        override fun onPrepareShow(args: Bundle?, showFlags: Int) {
            super.onPrepareShow(args, showFlags)
            setUiEnabled(false)
        }

        override fun onShow(args: Bundle?, showFlags: Int) {
            super.onShow(args, showFlags)
            AresAssistant.talk(context)
            hide()
        }
    }
}

/**
 * Android yordamchidan nutqni matnga aylantirish xizmatini ham talab qiladi. ARES buni o'ziga olib,
 * klaviaturadagi 🎤 ni buzib qo'ymaydi: so'rovni telefondagi boshqa tanigichga (Google) uzatadi.
 */
class AresRecognition : RecognitionService() {
    private var sr: SpeechRecognizer? = null

    override fun onStartListening(i: Intent, cb: Callback) {
        val other = packageManager.queryIntentServices(Intent(SERVICE_INTERFACE), 0).map { it.serviceInfo }.firstOrNull { it.packageName != packageName }
        if (other == null) return err(cb, SpeechRecognizer.ERROR_CLIENT)
        sr?.destroy()
        sr = SpeechRecognizer.createSpeechRecognizer(this, ComponentName(other.packageName, other.name)).apply {
            setRecognitionListener(object : RecognitionListener {
                private fun t(f: () -> Unit) { try { f() } catch (_: Exception) {} }
                override fun onReadyForSpeech(p: Bundle?) = t { cb.readyForSpeech(p) }
                override fun onBeginningOfSpeech() = t { cb.beginningOfSpeech() }
                override fun onRmsChanged(v: Float) = t { cb.rmsChanged(v) }
                override fun onBufferReceived(b: ByteArray?) = t { cb.bufferReceived(b) }
                override fun onEndOfSpeech() = t { cb.endOfSpeech() }
                override fun onError(e: Int) = err(cb, e)
                override fun onResults(r: Bundle?) = t { cb.results(r) }
                override fun onPartialResults(r: Bundle?) = t { cb.partialResults(r) }
                override fun onEvent(e: Int, p: Bundle?) {}
            })
            startListening(i)
        }
    }

    private fun err(cb: Callback, e: Int) { try { cb.error(e) } catch (_: Exception) {} }
    override fun onCancel(cb: Callback) { sr?.cancel() }
    override fun onStopListening(cb: Callback) { sr?.stopListening() }
    override fun onDestroy() { sr?.destroy(); sr = null; super.onDestroy() }
}
