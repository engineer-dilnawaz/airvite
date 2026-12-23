package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.net.wifi.WifiManager
import android.os.PowerManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * While any file is moving, the phone's processor and Wi-Fi are kept awake (Android's wake and Wi-Fi locks), so a
 * transfer doesn't stall when the screen goes off; let go the moment none is. From Android 14 the Wi-Fi lock only
 * holds while the app is on screen; the processor's holds always.
 */
class TransferLocks(context: Context) {
    private val wake = (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AirVite:transfer").apply { setReferenceCounted(false) }

    @Suppress("DEPRECATION") // Android 14 turns it into WIFI_MODE_FULL_LOW_LATENCY itself
    private val wifi = (context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
        .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "AirVite:transfer").apply { setReferenceCounted(false) }

    /** Held while `moving` (what's moving, by message) isn't empty. */
    fun follow(scope: CoroutineScope, moving: StateFlow<Map<String, Float>>) = scope.launch {
        moving.map { it.isNotEmpty() }.distinctUntilChanged().collect { on ->
            runCatching {
                if (on) { wake.acquire(MAX_HOLD_MS); wifi.acquire() } else { if (wake.isHeld) wake.release(); if (wifi.isHeld) wifi.release() }
            }
        }
    }

    private companion object {
        /** A ceiling, should a transfer never say it ended. */
        const val MAX_HOLD_MS = 6 * 60 * 60 * 1000L
    }
}
