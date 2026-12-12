package io.github.engineerdilnawaz.landrop.core

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.net.wifi.p2p.WifiP2pConfig
import android.net.wifi.p2p.WifiP2pInfo
import android.net.wifi.p2p.WifiP2pManager
import android.os.Build
import android.os.Looper
import android.util.Log
import java.security.SecureRandom
import kotlin.coroutines.resume
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine

/**
 * A Wi-Fi link straight between two paired phones, for when there's no Wi-Fi they share, or the Wi-Fi keeps its
 * devices from reaching each other: the last way left, so it's only opened when nothing else reaches the other phone,
 * and closed as soon as the Wi-Fi does again (Node). Messages go over it like over any Wi-Fi: signed and sealed.
 *
 * One phone opens a Wi-Fi Direct group with a fresh name and passphrase, and tells them to the other over Bluetooth,
 * sealed for it (Handshake); the other joins with them, so neither phone asks its person to accept anything. Phones
 * stay on their own Wi-Fi meanwhile. Android 13 and later, with "Nearby devices" allowed.
 */
@SuppressLint("MissingPermission")
class DirectLink(private val context: Context) {
    private val manager = context.getSystemService(WifiP2pManager::class.java)
    private var channel: WifiP2pManager.Channel? = null
    private val random = SecureRandom()

    /** The link open now: for which paired phone, whether this phone hosts it, and since when. */
    data class Open(val peerId: String, val hosting: Boolean, val since: Long)
    @Volatile var open: Open? = null
        private set

    fun available(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && manager != null &&
            context.packageManager.hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT) &&
            context.checkSelfPermission(Manifest.permission.NEARBY_WIFI_DEVICES) == PackageManager.PERMISSION_GRANTED

    private fun channel(): WifiP2pManager.Channel? = channel ?: manager?.initialize(context, Looper.getMainLooper(), null)?.also { channel = it }

    /** Opens a link for `peerId`: its name and passphrase come back at once, and the group is up a moment later. */
    fun host(peerId: String): LinkInfo? {
        if (!available() || open != null) return null
        val ch = channel() ?: return null
        val info = LinkInfo("DIRECT-${letters(2)}-LANDrop${letters(6)}", letters(20))
        val config = WifiP2pConfig.Builder().setNetworkName(info.name).setPassphrase(info.pass).build()
        open = Open(peerId, true, System.currentTimeMillis())
        val p2p = manager!!
        // A group left from before (this app's or another's) would stand in the way.
        p2p.removeGroup(ch, object : WifiP2pManager.ActionListener {
            override fun onSuccess() = create()
            override fun onFailure(reason: Int) = create()
            fun create() = p2p.createGroup(ch, config, logged("open a link"))
        })
        return info
    }

    /** Joins the link a paired phone opened, and gives the address that phone has on it; null if it can't. */
    suspend fun join(peerId: String, link: LinkInfo): String? {
        if (!available() || open != null) return null
        val ch = channel() ?: return null
        val config = WifiP2pConfig.Builder().setNetworkName(link.name).setPassphrase(link.pass).build()
        open = Open(peerId, false, System.currentTimeMillis())
        // The other phone may still be opening it: tried a few times, a moment apart.
        repeat(JOIN_TRIES) {
            if (asked { manager!!.connect(ch, config, it) }) {
                repeat(10) {
                    delay(1_500)
                    val info = connectionInfo(ch)
                    if (info?.groupFormed == true && !info.isGroupOwner) return info.groupOwnerAddress?.hostAddress
                }
            }
            delay(2_000)
        }
        close()
        return null
    }

    /** Closes the link, whichever side opened it. */
    fun close() {
        if (open == null) return
        open = null
        channel()?.let { manager?.removeGroup(it, logged("close the link")) }
    }

    private fun letters(n: Int) = String(CharArray(n) { ALPHABET[random.nextInt(ALPHABET.length)] })

    private suspend fun asked(call: (WifiP2pManager.ActionListener) -> Unit): Boolean = suspendCancellableCoroutine { done ->
        call(object : WifiP2pManager.ActionListener {
            override fun onSuccess() = done.resume(true)
            override fun onFailure(reason: Int) = done.resume(false).also { Log.w(TAG, "direct link: refused ($reason)") }
        })
    }

    private suspend fun connectionInfo(ch: WifiP2pManager.Channel): WifiP2pInfo? = suspendCancellableCoroutine { done ->
        manager!!.requestConnectionInfo(ch) { done.resume(it) }
    }

    private fun logged(what: String) = object : WifiP2pManager.ActionListener {
        override fun onSuccess() {}
        override fun onFailure(reason: Int) { Log.w(TAG, "direct link: couldn't $what ($reason)") }
    }

    companion object {
        private const val TAG = "LANDrop"
        private const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
        private const val JOIN_TRIES = 3
        /** Android's Wi-Fi Direct group always hands out addresses here: how a route over a link is told apart. */
        const val SUBNET = "192.168.49."
    }
}
