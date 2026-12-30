package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * One Lounge, filtered by Wi-Fi: people tell "home" from "office" by the chips, so each must name a Wi-Fi they'd
 * recognise, and a remembered pick must never leave the Lounge looking empty.
 */
class LoungeNetworkTest {
    @Test fun aKnownWifiShowsByItsName() {
        // Android told the Wi-Fi's name (location allowed): that's what people know it by.
        assertEquals("Tp-Link_4D9C", loungeNetworkLabel("192.168.0.1/24", "Tp-Link_4D9C"))
    }

    @Test fun anUnnamedWifiShowsItsRouter() {
        // Without the location permission there's no name: the router's address still tells two Wi-Fis apart, without
        // the network size, which means nothing to people.
        assertEquals("Wi-Fi 192.168.0.1", loungeNetworkLabel("192.168.0.1/24", null))
        assertEquals("Wi-Fi 10.0.0.1", loungeNetworkLabel("10.0.0.1/16", " "))
    }

    @Test fun thisPhonesHotspotIsSaidSo() {
        assertEquals("Your hotspot", loungeNetworkLabel(LOUNGE_HOTSPOT, "AndroidAP"))
    }

    @Test fun aRememberedPickHoldsWhileItHasMessages() {
        assertEquals("192.168.0.1/24", loungeFilter("192.168.0.1/24", listOf("10.0.0.1/16", "192.168.0.1/24"), null))
    }

    @Test fun aPickLastsOnlyOnTheWifiItWasMadeOn() {
        // Owner's S25 (30 Dec): a Wi-Fi picked days ago kept showing on another Wi-Fi, so its words waited with a clock
        // and the Mac's messages, kept under the Wi-Fi it was really on, never showed. The laptop shows the Lounge of
        // the network it's on; the phone must too once it's elsewhere.
        val nets = listOf("10.0.0.1/16", "192.168.0.1/24")
        assertEquals("192.168.0.1/24", loungeFilter("10.0.0.1/16", nets, "192.168.0.1/24", pickedOn = "10.0.0.1/16"))
        assertEquals("192.168.0.1/24", loungeFilter(LOUNGE_ALL_NETWORKS, nets, "192.168.0.1/24", pickedOn = "10.0.0.1/16"))
        // A pick saved before this was known carries no Wi-Fi: it gives way too.
        assertEquals("192.168.0.1/24", loungeFilter("10.0.0.1/16", nets, "192.168.0.1/24", pickedOn = null))
        // Still on the Wi-Fi it was picked on, it holds, All included.
        assertEquals("10.0.0.1/16", loungeFilter("10.0.0.1/16", nets, "192.168.0.1/24", pickedOn = "192.168.0.1/24"))
        assertNull(loungeFilter(LOUNGE_ALL_NETWORKS, nets, "192.168.0.1/24", pickedOn = "192.168.0.1/24"))
    }

    @Test fun aPickWithNothingLeftFallsBackToAll() {
        // Auto-clean or Clear chat took that Wi-Fi's last message: showing an empty Lounge would look like it broke.
        assertNull(loungeFilter("192.168.0.1/24", listOf("10.0.0.1/16"), null))
        assertNull(loungeFilter(null, listOf("10.0.0.1/16"), null))
    }
}
