package io.github.engineerdilnawaz.landrop.core

import java.net.InetAddress
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Which address and which network the phone says it's on: what others reach it at, and how routes are ranked. */
class NetPickTest {
    private fun ip(a: String) = InetAddress.getByName(a)

    // The QR code and Bluetooth give out this address: a carrier's private 10.x on mobile data, or a VPN's, would be one
    // no device nearby can reach.
    @Test
    fun givesOutTheWifiOrHotspotAddressNeverTheMobileNetworksOrAVpns() {
        assertEquals(ip("192.168.1.20"), NetWatch.pickLocalIp(listOf("rmnet_data0" to listOf(ip("10.12.0.5")), "tun0" to listOf(ip("10.8.0.2")), "wlan0" to listOf(ip("192.168.1.20")))))
        // A phone giving out a hotspot: its access point's address, not the carrier's.
        assertEquals(ip("192.168.43.1"), NetWatch.pickLocalIp(listOf("rmnet_data1" to listOf(ip("10.40.1.9")), "swlan0" to listOf(ip("192.168.43.1")))))
        assertEquals(ip("10.112.7.1"), NetWatch.pickLocalIp(listOf("ccmni1" to listOf(ip("10.1.1.1")), "ap0" to listOf(ip("10.112.7.1")))))
        // On a Wi-Fi and giving out a hotspot: the Wi-Fi's first.
        assertEquals(ip("192.168.1.20"), NetWatch.pickLocalIp(listOf("wlan1" to listOf(ip("192.168.43.1")), "wlan0" to listOf(ip("192.168.1.20")))))
        assertNull(NetWatch.pickLocalIp(listOf("rmnet_data0" to listOf(ip("10.12.0.5")))))
    }

    // Routes are ranked by the network they worked on. With a Wi-Fi without internet (a phone's hotspot with no data),
    // or a VPN, as the way out, naming the way out tagged them with the carrier's or the VPN's network instead.
    @Test
    fun namesTheWifiEvenWhenMobileDataOrAVpnIsTheWayOut() {
        val data = NetWatch.Link(active = true, local = false, router = "10.64.0.1", prefix = 30)
        val wifi = NetWatch.Link(active = false, local = true, router = "192.168.43.1", prefix = 24)
        assertEquals("192.168.43.1/24", NetWatch.networkId(listOf(data, wifi), hotspot = null))
        assertEquals("192.168.1.1/24", NetWatch.networkId(listOf(NetWatch.Link(true, true, "192.168.1.1", 24)), hotspot = null))
    }

    // Giving out a hotspot, this phone is that network's router: the hotspot names it, not the mobile data it shares.
    @Test
    fun namesItsOwnHotspotRatherThanTheMobileDataItShares() {
        val data = NetWatch.Link(active = true, local = false, router = "10.64.0.1", prefix = 30)
        assertEquals("192.168.43.1/24", NetWatch.networkId(listOf(data), hotspot = "192.168.43.1/24"))
        // Only mobile data: named as before; nothing at all: unknown.
        assertEquals("10.64.0.1/30", NetWatch.networkId(listOf(data), hotspot = null))
        assertEquals("unknown", NetWatch.networkId(emptyList(), hotspot = null))
    }

    // A collector of the network's news that throws once must still follow the next change: before, one failure ended
    // it and the app stopped reacting to Wi-Fi changes until it was restarted.
    @Test
    fun aFailingStepDoesNotStopTheNextOne() = runBlocking {
        val changes = MutableSharedFlow<Int>()
        val followed = mutableListOf<Int>()
        val job = launch {
            changes.take(3).collect { n -> keepGoing { if (n == 1) error("network gone mid-way"); followed += n } }
        }
        yield()
        for (n in 0..2) changes.emit(n)
        job.join()
        assertEquals(listOf(0, 2), followed)
    }
}
