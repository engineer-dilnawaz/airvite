package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketAddress
import javax.net.SocketFactory

/**
 * Which network reaches a device nearby. When the phone's way out is mobile data (a Wi-Fi without internet, or
 * Samsung's switch to mobile data), a connection left to Android goes out over mobile data and never reaches the
 * Wi-Fi's devices. So a private address on a Wi-Fi or wired network this phone is on is reached over that network;
 * the internet, and a hotspot this phone gives out (which Android reaches directly), go the usual way.
 */
object LocalRoute {
    @Volatile private var manager: ConnectivityManager? = null

    fun start(context: Context) {
        manager = context.applicationContext.getSystemService(ConnectivityManager::class.java)
    }

    /** The Wi-Fi or wired network `to` sits on, read fresh each time since the phone can move at any moment; or null. */
    fun network(to: InetAddress): Network? = runCatching {
        if (!isPrivate(to)) return null
        val cm = manager ?: return null
        @Suppress("DEPRECATION")
        cm.allNetworks.firstOrNull { n ->
            val caps = cm.getNetworkCapabilities(n)
            val link = cm.getLinkProperties(n)
            caps != null && link != null &&
                // Not a VPN, which says it's a Wi-Fi when it runs over one and can carry private ranges of its own.
                NetWatch.isLocal(caps) &&
                // An fe80:: address names its interface: only that one reaches it.
                ((to as? Inet6Address)?.scopedInterface?.name?.let { it == link.interfaceName } ?: true) &&
                link.routes.any { !it.isDefaultRoute && it.matches(to) }
        }
    }.getOrNull()

    /**
     * Puts `socket` on the network that reaches `to`, before it connects. If that can't be done (the network just
     * went, or a VPN doesn't allow it), the socket goes the usual way, as before.
     */
    fun bind(socket: Socket, to: InetAddress?) {
        to?.let(::network)?.let { runCatching { it.bindSocket(socket) } }
    }

    /** For the HTTP client: each socket picks its network when it connects, by where it's going. */
    val sockets: SocketFactory = object : SocketFactory() {
        override fun createSocket(): Socket = object : Socket() {
            override fun connect(endpoint: SocketAddress, timeout: Int) {
                LocalRoute.bind(this, (endpoint as? InetSocketAddress)?.address)
                super.connect(endpoint, timeout)
            }
        }
        override fun createSocket(host: String, port: Int) = createSocket().apply { connect(InetSocketAddress(host, port)) }
        override fun createSocket(host: String, port: Int, local: InetAddress, localPort: Int) =
            createSocket().apply { bind(InetSocketAddress(local, localPort)); connect(InetSocketAddress(host, port)) }
        override fun createSocket(host: InetAddress, port: Int) = createSocket().apply { connect(InetSocketAddress(host, port)) }
        override fun createSocket(host: InetAddress, port: Int, local: InetAddress, localPort: Int) =
            createSocket().apply { bind(InetSocketAddress(local, localPort)); connect(InetSocketAddress(host, port)) }
    }

    /** A private address: 10/8, 172.16/12, 192.168/16, link-local, or IPv6's own private range (fc00::/7). */
    private fun isPrivate(a: InetAddress): Boolean =
        a.isSiteLocalAddress || a.isLinkLocalAddress || (a is Inet6Address && (a.address[0].toInt() and 0xfe) == 0xfc)
}
