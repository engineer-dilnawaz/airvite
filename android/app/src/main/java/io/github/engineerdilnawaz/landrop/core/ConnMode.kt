package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import java.net.NetworkInterface

/**
 * How this phone is connected, for the connection journal, for what it tells paired devices (Health.mode), and for
 * what Restore connection checks first: Wi-Fi (its name only when Android already lets the app read it), wired, a VPN,
 * a hotspot it gives out, a Wi-Fi that's metered (often another phone's hotspot), mobile data, and its local address.
 */
data class ConnMode(
    val wifi: Boolean = false,
    val ssid: String? = null,
    val ethernet: Boolean = false,
    val vpn: Boolean = false,
    /** Mobile data is up, and whether it's the way out now. */
    val data: Boolean = false,
    val dataInUse: Boolean = false,
    /** This phone gives out a hotspot. */
    val sharing: Boolean = false,
    /** The Wi-Fi it's on is metered: Android marks another phone's hotspot so. */
    val metered: Boolean = false,
    val ip: String? = null,
    val prefix: Int? = null,
    val iface: String? = null,
) {
    /** One line: `Wi-Fi "Home" · VPN off · data on · hotspot off · 192.168.100.9/24 (wlan0)`. */
    fun summary(): String = listOf(
        when {
            wifi -> "Wi-Fi" + (ssid?.let { " \"$it\"" } ?: "") + if (metered) " (metered, maybe a hotspot)" else ""
            ethernet -> "Ethernet"
            else -> "no Wi-Fi"
        },
        "VPN ${if (vpn) "on" else "off"}",
        "data ${if (dataInUse) "in use" else if (data) "on" else "off"}",
        "hotspot ${if (sharing) "on" else "off"}",
        ip?.let { "$it${prefix?.let { p -> "/$p" }.orEmpty()} (${iface ?: "?"})" } ?: "no local address",
    ).joinToString(" · ")

    companion object {
        /** Read now from Android. Never throws: what can't be read is left out. */
        fun read(context: Context, ssid: String?): ConnMode = runCatching {
            val cm = context.getSystemService(ConnectivityManager::class.java)
            var wifi = false; var ethernet = false; var vpn = false; var data = false; var metered = false
            val active = cm?.activeNetwork
            var dataInUse = false
            @Suppress("DEPRECATION")
            for (n in cm?.allNetworks.orEmpty()) {
                val caps = cm?.getNetworkCapabilities(n) ?: continue
                val isVpn = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                if (isVpn) vpn = true
                else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                    wifi = true
                    if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)) metered = true
                } else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) ethernet = true
                else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                    data = true
                    if (n == active) dataInUse = true
                }
            }
            val ip = NetWatch.localIp()
            val iface = ip?.let { a -> runCatching { NetworkInterface.getByInetAddress(a) }.getOrNull() }
            val prefix = iface?.interfaceAddresses?.firstOrNull { it.address == ip }?.networkPrefixLength?.toInt()
            ConnMode(wifi, ssid.takeIf { wifi }, ethernet, vpn, data, dataInUse, NetWatch.hotspotAddress() != null, metered && wifi, ip?.hostAddress, prefix, iface?.name)
        }.getOrDefault(ConnMode())
    }
}

/** Something on this phone (or between it and the other device) that likely stops Restore connection from working. */
data class Blocker(val kind: Kind, val text: String) {
    enum class Kind { Vpn, NotOnWifi, NoAddress, DifferentNetworks }
}

/**
 * What to fix before restoring: a VPN; not on a Wi-Fi (or wired network, or a hotspot this phone gives out); on one
 * without a local address; or `peer` (its name and last known address) on another network than this phone's.
 */
fun blockers(self: ConnMode, peer: Pair<String, String?>? = null): List<Blocker> = buildList {
    if (self.vpn) add(Blocker(Blocker.Kind.Vpn, "A VPN is on. It can hide this phone from others on the Wi-Fi."))
    val local = self.wifi || self.ethernet || self.sharing
    if (!local) add(Blocker(Blocker.Kind.NotOnWifi, if (self.data) "This phone isn't on Wi-Fi. It's using mobile data." else "This phone isn't on Wi-Fi."))
    else if (self.ip == null) add(Blocker(Blocker.Kind.NoAddress, "Wi-Fi is on, but this phone has no local address yet."))
    val (name, url) = peer ?: return@buildList
    val theirs = url?.let { runCatching { java.net.URI(it).host }.getOrNull() } ?: return@buildList
    if (self.ip != null && !sameSubnet(self.ip, self.prefix ?: 24, theirs)) {
        add(Blocker(Blocker.Kind.DifferentNetworks, "This phone and $name are on different networks (here ${self.ip}, $name last at $theirs)."))
    }
}

/** Whether IPv4 address `other` is on the network `ip`/`prefix`; anything that isn't IPv4 counts as the same. */
fun sameSubnet(ip: String, prefix: Int, other: String): Boolean {
    fun bits(a: String): Long? = a.split('.').takeIf { it.size == 4 }?.map { it.toIntOrNull()?.takeIf { n -> n in 0..255 } ?: return null }
        ?.fold(0L) { acc, n -> (acc shl 8) or n.toLong() }
    val a = bits(ip) ?: return true
    val b = bits(other) ?: return true
    val p = prefix.coerceIn(0, 32)
    val mask = if (p == 0) 0L else (0xFFFFFFFFL shl (32 - p)) and 0xFFFFFFFFL
    return (a and mask) == (b and mask)
}


/** How long messages may wait for a device that looks reachable before Restore runs by itself, and how often it may. */
const val AUTO_RESTORE_AFTER_MS = 60_000L
const val AUTO_RESTORE_EVERY_MS = 5 * 60_000L

/**
 * Whether to run Restore quietly for a paired device: something has waited for it over a minute while it looks
 * reachable (here, or nearby over Bluetooth), and the last automatic run for it was over five minutes ago. Waiting
 * for one that's plainly away is normal; restoring over and over would cut guests and streams for nothing.
 */
fun autoRestoreDue(waitingSince: Long?, reachable: Boolean, lastRun: Long?, now: Long): Boolean =
    waitingSince != null && reachable && now - waitingSince > AUTO_RESTORE_AFTER_MS && (lastRun == null || now - lastRun >= AUTO_RESTORE_EVERY_MS)
