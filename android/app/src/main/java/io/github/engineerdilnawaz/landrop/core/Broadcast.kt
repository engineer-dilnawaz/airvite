package io.github.engineerdilnawaz.landrop.core

import android.util.Log
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import kotlin.concurrent.thread

/**
 * Asking the Wi-Fi who runs LANDrop, where Bonjour isn't heard, as the laptops do (apps/lan-server/src/broadcast.ts):
 * one UDP broadcast, and every LANDrop that hears it answers with only the port it listens on, nothing about who it
 * is. Each answer is only an address to check: what's there is kept as a paired device's route once it proves it.
 */
class Broadcast(private val port: () -> Int, private val found: (url: String) -> Unit) {
    @Volatile private var socket: DatagramSocket? = null
    @Volatile private var lastAsked = 0L

    /** Listens for others' asks and answers to this phone's own. */
    fun start() {
        if (socket != null) return
        val s = try {
            DatagramSocket(null).apply { reuseAddress = true; broadcast = true; bind(InetSocketAddress(PORT)) }
        } catch (e: Exception) {
            Log.w(TAG, "can't listen for LANDrop broadcasts: ${e.message}")
            return
        }
        socket = s
        thread(isDaemon = true, name = "landrop-broadcast") {
            val buffer = ByteArray(64)
            while (!s.isClosed) {
                val packet = DatagramPacket(buffer, buffer.size)
                try { s.receive(packet) } catch (_: Exception) { break }
                when (val said = read(String(packet.data, 0, packet.length))) {
                    is Ask -> port().takeIf { it > 0 }?.let { send("$ANSWERING$it", packet.address) }
                    is Answer -> found("http://${packet.address.hostAddress}:${said.port}")
                    null -> Unit
                }
            }
        }
    }

    /** Asks now, unless it was asked less than ASK_EVERY_MS ago: one packet, answered once by each LANDrop. */
    fun ask() {
        val now = System.currentTimeMillis()
        if (socket == null || now - lastAsked < ASK_EVERY_MS) return
        lastAsked = now
        thread(isDaemon = true) { for (to in addresses()) send(ASKING, to) }
    }

    private fun send(text: String, to: InetAddress) {
        val bytes = text.toByteArray()
        val packet = DatagramPacket(bytes, bytes.size, to, PORT)
        try {
            // To an address on the Wi-Fi, from a socket put on the Wi-Fi, in case the phone's way out is mobile data.
            // Answers come back to PORT whichever socket sent it.
            LocalRoute.network(to)?.let { wifi -> DatagramSocket().use { s -> s.broadcast = true; wifi.bindSocket(s); s.send(packet) } }
                ?: socket?.send(packet)
        } catch (e: Exception) { Log.w(TAG, "broadcast to $to: ${e.message}") }
    }

    /** Everywhere a broadcast reaches every device on this phone's networks. */
    private fun addresses(): List<InetAddress> = (listOf(InetAddress.getByName("255.255.255.255")) +
        NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().filter { it.isUp && !it.isLoopback }
            .flatMap { it.interfaceAddresses }.mapNotNull { it.broadcast }).distinct()

    sealed interface Said
    data object Ask : Said
    data class Answer(val port: Int) : Said

    companion object {
        private const val TAG = "LANDrop"
        /** The same as the laptops' (packages/protocol). */
        const val PORT = 45454
        const val ASK = "landrop?1"
        const val ANSWER = "landrop!1:"
        const val ASK_EVERY_MS = 15_000L
        /** A test build asks and answers in its own words ("-test" after each), so it and real AirVites never hear each other. */
        private val SUFFIX = if (io.github.engineerdilnawaz.landrop.BuildConfig.TEST_APP) "-test" else ""
        private val ASKING = ASK + SUFFIX
        private val ANSWERING = ANSWER + SUFFIX

        /** What a packet says: an ask, an answer with the port to try, or nothing this kind of build sent. */
        fun read(text: String): Said? = when {
            text == ASKING -> Ask
            text.startsWith(ANSWERING) -> text.removePrefix(ANSWERING).toIntOrNull()?.takeIf { it in 1..65535 }?.let(::Answer)
            else -> null
        }
    }
}
