package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/**
 * Rings for a call coming in: the phone's own ringtone and a vibration, as its ringer is set (silent: nothing; vibrate:
 * only the vibration). Stops the moment the call stops ringing, whichever way.
 */
class CallRinger(context: Context) {
    private val app = context.applicationContext
    private var ringtone: Ringtone? = null
    private var vibrator: Vibrator? = null

    /** Each change of [Calls.state], in order, from one thread. */
    fun follow(s: CallState) {
        if (s is CallState.Incoming) { if (ringtone == null && vibrator == null) start() } else stop()
    }

    private fun start() {
        val mode = runCatching { app.getSystemService(AudioManager::class.java).ringerMode }.getOrDefault(AudioManager.RINGER_MODE_NORMAL)
        if (mode == AudioManager.RINGER_MODE_SILENT) return
        val ringing = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        if (mode == AudioManager.RINGER_MODE_NORMAL) runCatching {
            val uri = RingtoneManager.getActualDefaultRingtoneUri(app, RingtoneManager.TYPE_RINGTONE)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            ringtone = RingtoneManager.getRingtone(app, uri)?.apply { audioAttributes = ringing; isLooping = true; play() }
        }
        runCatching {
            val v = if (Build.VERSION.SDK_INT >= 31) app.getSystemService(VibratorManager::class.java).defaultVibrator
            else @Suppress("DEPRECATION") app.getSystemService(Vibrator::class.java)
            if (!v.hasVibrator()) return@runCatching
            @Suppress("DEPRECATION")
            v.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 800, 1_200), 0), ringing)
            vibrator = v
        }
    }

    private fun stop() {
        ringtone?.let { runCatching { it.stop() } }
        vibrator?.let { runCatching { it.cancel() } }
        ringtone = null; vibrator = null
    }
}
