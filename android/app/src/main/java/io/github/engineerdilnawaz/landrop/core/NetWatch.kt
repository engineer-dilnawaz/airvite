package io.github.engineerdilnawaz.landrop.core

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import java.net.Inet4Address
import java.net.NetworkInterface

/**
 * Whether this phone is on a local network LANDrop can work over, for the banner at the top of the app: a Wi-Fi, a
 * wired one, or a hotspot this phone is giving out itself (which Android doesn't count as being on Wi-Fi). A change
 * of network or a drop shows as Switching for a moment, since Wi-Fi often hands over to another, before saying where
 * it settled.
 */
class NetWatch(private val context: Context, private val scope: CoroutineScope) {
    enum class Net { Local, Switching, Data, None }

    private val manager = context.getSystemService(ConnectivityManager::class.java)
    private var last = read()
    private val _state = MutableStateFlow(last.first)
    val state: StateFlow<Net> = _state
    private val _dataFirst = MutableStateFlow(dataFirst())
    /**
     * On a Wi-Fi with no internet (a hotspot whose phone has no data, say) while mobile data is on, Android sends
     * everything over mobile data, the devices on that Wi-Fi included, so they can't be reached.
     */
    val dataFirst: StateFlow<Boolean> = _dataFirst
    private var settling: Job? = null

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = changed()
        override fun onLost(network: Network) = changed()
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = changed()
    }

    // Starting or stopping a hotspot isn't a network change to Android, but it is to LANDrop.
    private val hotspot = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = changed()
    }

    fun start() {
        runCatching { manager?.registerNetworkCallback(NetworkRequest.Builder().build(), callback) }
        runCatching { androidx.core.content.ContextCompat.registerReceiver(context, hotspot, IntentFilter("android.net.wifi.WIFI_AP_STATE_CHANGED"), androidx.core.content.ContextCompat.RECEIVER_EXPORTED) }
        changed()
    }

    private fun changed() {
        scope.launch {
            val now = read()
            _dataFirst.value = dataFirst()
            val was = last
            last = now
            when {
                // Off the local network, or onto another one: a moment to settle before saying where it ended up.
                was.first == Net.Local && (now.first != Net.Local || now.second != was.second) -> {
                    _state.value = Net.Switching
                    settling?.cancel()
                    settling = scope.launch {
                        delay(SETTLE_MS)
                        last = read()
                        _state.value = last.first
                    }
                }
                // While settling, only a local network ends it early; the rest waits for the timer.
                _state.value == Net.Switching && now.first != Net.Local -> Unit
                else -> {
                    settling?.cancel()
                    _state.value = now.first
                }
            }
            DevLog.note("network ${_state.value} ${now.second.orEmpty()} · ${interfaces()}")
        }
    }

    /** This phone is giving out a hotspot, not on someone's Wi-Fi. */
    fun onHotspot(): Boolean = last.first == Net.Local && last.second?.startsWith("hotspot:") == true

    /**
     * The Wi-Fi's name, as people know it, or null. Android hides it without the location permission and with Location
     * turned off: a Wi-Fi's name can tell where someone is.
     */
    fun wifiName(): String? = runCatching {
        @Suppress("DEPRECATION")
        context.applicationContext.getSystemService(android.net.wifi.WifiManager::class.java)?.connectionInfo?.ssid
            ?.removeSurrounding("\"")?.takeIf { it.isNotBlank() && it != "<unknown ssid>" }
    }.getOrNull()

    /** What the phone is on now, and for a local network which one (so a move between two shows). */
    private fun read(): Pair<Net, String?> = runCatching {
        var local: String? = null
        var data = false
        @Suppress("DEPRECATION")
        for (network in manager?.allNetworks.orEmpty()) {
            val caps = manager?.getNetworkCapabilities(network) ?: continue
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) {
                val link = manager.getLinkProperties(network)
                local = "${link?.interfaceName}:${link?.linkAddresses?.firstOrNull { it.address is Inet4Address }}"
            }
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) data = true
        }
        local = local ?: hotspot()
        when {
            local != null -> Net.Local to local
            data -> Net.Data to null
            else -> Net.None to null
        }
    }.getOrDefault(Net.Local to null)

    /** The phone's way out is mobile data while it's on a Wi-Fi or wired network (not a hotspot it gives out, which is reached all the same). */
    private fun dataFirst(): Boolean = runCatching {
        val active = manager?.activeNetwork?.let { manager.getNetworkCapabilities(it) } ?: return false
        if (!active.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return false
        @Suppress("DEPRECATION")
        manager.allNetworks.any { n ->
            manager.getNetworkCapabilities(n)?.let { it.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || it.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) } == true
        }
    }.getOrDefault(false)

    /** A hotspot this phone is giving out: its own access point's interface, with a local address. */
    private fun hotspot(): String? = NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
        .firstOrNull { i -> i.isUp && !i.isLoopback && HOTSPOT.matches(i.name) && i.inetAddresses.toList().any { it is Inet4Address && it.isSiteLocalAddress } }
        ?.let { "hotspot:${it.name}" }

    companion object {
        private const val SETTLE_MS = 4_000L
        // Not wlan0: that's the Wi-Fi this phone joins, and it can keep its address for a moment after leaving.
        private val HOTSPOT = Regex("^(ap\\d+|swlan\\d+|softap\\d+|wlan[1-9]\\d*)$")
        // The mobile network, VPNs and other virtual links. Carriers hand out private 10.x addresses too, so on a
        // hotspot this phone gives out, those would otherwise pass for its local address.
        private val NOT_LOCAL = Regex("^(rmnet|ccmni|v4-|clat|tun|ppp|ipsec|dummy|pdp|seth|radio|ifb|sit|ip6tnl|rev_rmnet|wwan)")

        /**
         * This phone's address on the local network, for other devices to reach it at: the Wi-Fi it joined first, then
         * a hotspot it gives out, then a wired one.
         */
        fun localIp(): Inet4Address? = runCatching {
            NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
                .filter { it.isUp && !it.isLoopback && !NOT_LOCAL.containsMatchIn(it.name) }
                .sortedBy { i -> if (i.name == "wlan0") 0 else if (HOTSPOT.matches(i.name)) 1 else if (i.name.startsWith("eth")) 2 else 3 }
                .flatMap { it.inetAddresses.toList() }
                .firstOrNull { it is Inet4Address && it.isSiteLocalAddress } as Inet4Address?
        }.getOrNull()

        /** Every interface that's up with its IPv4 addresses, for Developer mode's log when a network won't work. */
        private fun interfaces(): String = runCatching {
            NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().filter { it.isUp && !it.isLoopback }.joinToString(" ") { i ->
                "${i.name}=" + i.inetAddresses.toList().filterIsInstance<Inet4Address>().joinToString(",") { it.hostAddress.orEmpty() }
            } + " · picked ${localIp()?.hostAddress}"
        }.getOrDefault("?")
    }
}
