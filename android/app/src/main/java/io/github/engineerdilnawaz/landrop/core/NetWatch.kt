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
 * it settled. `router` says which local network it is (Node's: its router's address and size).
 */
class NetWatch(private val context: Context, private val scope: CoroutineScope, private val router: () -> String) {
    enum class Net { Local, Switching, Data, None }

    private val manager = context.getSystemService(ConnectivityManager::class.java)
    private var last = read()
    private val _state = MutableStateFlow(last.first)
    val state: StateFlow<Net> = _state
    private val _wifi = MutableStateFlow(if (last.first == Net.Local) router() else null)
    /** Which local network this phone settled on ([router]); null off one or while switching. Changes with the router, not only with [state]. */
    val wifi: StateFlow<String?> = _wifi
    private var settling: Job? = null
    /** Where it is was noted once, at start: after that only a change is. */
    private var noted = false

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
            val was = last
            last = now
            when {
                // Off the local network, or onto another one: a moment to settle before saying where it ended up.
                was.first == Net.Local && (now.first != Net.Local || now.second != was.second) -> {
                    settle(Net.Switching)
                    settling?.cancel()
                    settling = scope.launch {
                        delay(SETTLE_MS)
                        last = read()
                        settle(last.first)
                    }
                }
                // While settling, only a local network ends it early; the rest waits for the timer.
                _state.value == Net.Switching && now.first != Net.Local -> Unit
                else -> {
                    settling?.cancel()
                    settle(now.first)
                }
            }
            // Android tells of every small change (the Wi-Fi's signal, every few seconds): noted only when where it is changed.
            if (now != was || !noted) journal("network ${_state.value} ${now.second.orEmpty()} · ${interfaces()}").also { noted = true }
            refreshMode()
        }
    }

    private val _mode = MutableStateFlow(ConnMode())
    /** How this phone is connected (Wi-Fi, VPN, data, hotspot, address): journaled whenever any of it changes. */
    val mode: StateFlow<ConnMode> = _mode

    /** Reads [mode] again; a VPN coming or going isn't a change [callback] hears, so Node calls this then too. */
    fun refreshMode() {
        val m = ConnMode.read(context, wifiName())
        if (m != _mode.value) {
            val was = _mode.value
            _mode.value = m
            journal("mode: ${m.summary()}")
            if (m.vpn && !was.vpn) journal("⚠ VPN on: other devices may not see this phone")
        }
    }

    /** Says where it is now: the kind of network, and which one ([wifi]) when it's a local one. */
    private fun settle(net: Net) {
        _state.value = net
        _wifi.value = if (net == Net.Local) router() else null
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
            if (isLocal(caps)) {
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

    /** A hotspot this phone is giving out: its own access point's interface, with a local address. */
    private fun hotspot(): String? = NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
        .firstOrNull { i -> i.isUp && !i.isLoopback && HOTSPOT.matches(i.name) && i.inetAddresses.toList().any { it is Inet4Address && it.isSiteLocalAddress } }
        ?.let { "hotspot:${it.name}" }

    /** One network Android lists, for [networkId]: whether it's the way out now, whether it's [isLocal], its router and size. */
    data class Link(val active: Boolean, val local: Boolean, val router: String?, val prefix: Int?)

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
            pickLocalIp(NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().filter { it.isUp && !it.isLoopback }.map { it.name to it.inetAddresses.toList() })
        }.getOrNull()

        /** [localIp]'s choice among the interfaces that are up, by name with their addresses. */
        fun pickLocalIp(interfaces: List<Pair<String, List<java.net.InetAddress>>>): Inet4Address? = interfaces
            .filter { (name, _) -> !NOT_LOCAL.containsMatchIn(name) }
            .sortedBy { (name, _) -> if (name == "wlan0") 0 else if (HOTSPOT.matches(name)) 1 else if (name.startsWith("eth")) 2 else 3 }
            .flatMap { it.second }
            .firstOrNull { it is Inet4Address && it.isSiteLocalAddress } as Inet4Address?

        /**
         * A Wi-Fi or wired network, where the devices nearby are. Not a VPN: Android gives a VPN the kinds of the
         * networks under it, so one over Wi-Fi says it's a Wi-Fi too.
         */
        fun isLocal(caps: NetworkCapabilities): Boolean =
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) &&
                !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)

        /**
         * Which local network this is, as its router's address and size: the Wi-Fi or wired one the phone is on, even
         * while mobile data or a VPN is the way out; else a hotspot this phone gives out ([hotspotAddress], as it is
         * that network's router); else the way out, as before; else "unknown".
         */
        fun networkId(links: List<Link>, hotspot: String?): String {
            val routed = links.filter { it.router != null }
            val local = routed.firstOrNull { it.active && it.local } ?: routed.firstOrNull { it.local }
            return local?.let { "${it.router}/${it.prefix}" } ?: hotspot ?: routed.firstOrNull { it.active }?.let { "${it.router}/${it.prefix}" } ?: "unknown"
        }

        /** The hotspot this phone gives out, as its own address there and the network's size; null when it gives none. */
        fun hotspotAddress(): String? = runCatching {
            NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().filter { it.isUp && HOTSPOT.matches(it.name) }
                .flatMap { it.interfaceAddresses }
                .firstOrNull { it.address is Inet4Address && it.address.isSiteLocalAddress }
                ?.let { "${it.address.hostAddress}/${it.networkPrefixLength}" }
        }.getOrNull()

        /** Every interface that's up with its IPv4 addresses, for Developer mode's log when a network won't work. */
        private fun interfaces(): String = runCatching {
            NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().filter { it.isUp && !it.isLoopback }.joinToString(" ") { i ->
                "${i.name}=" + i.inetAddresses.toList().filterIsInstance<Inet4Address>().joinToString(",") { it.hostAddress.orEmpty() }
            } + " · picked ${localIp()?.hostAddress}"
        }.getOrDefault("?")
    }
}
