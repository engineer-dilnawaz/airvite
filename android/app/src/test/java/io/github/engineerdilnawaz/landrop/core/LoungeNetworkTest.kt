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

    @Test fun aPickWithNothingLeftFallsBackToAll() {
        // Auto-clean or Clear chat took that Wi-Fi's last message: showing an empty Lounge would look like it broke.
        assertNull(loungeFilter("192.168.0.1/24", listOf("10.0.0.1/16"), null))
        assertNull(loungeFilter(null, listOf("10.0.0.1/16"), null))
    }
}
