package io.github.engineerdilnawaz.landrop.core

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The phone and the laptops ask and answer in the same words, or they'd never hear each other. */
class BroadcastTest {
    @Test
    fun speaksTheLaptopsWords() {
        val protocol = File("../../packages/protocol/src/index.ts").readText()
        assertEquals(true, protocol.contains("BROADCAST_PORT = ${Broadcast.PORT};"))
        assertEquals(true, protocol.contains("BROADCAST_ASK = \"${Broadcast.ASK}\";"))
        assertEquals(true, protocol.contains("BROADCAST_ANSWER = \"${Broadcast.ANSWER}\";"))
    }

    // An answer is only an address to check, and anything else on the port is ignored, including the other kind of
    // build's packets: a test build ("-test" after each word) and a real AirVite must never hear each other.
    @Test
    fun readsOnlyLanDropsOwnPackets() {
        val own = if (Net.TEST_NETWORK) "-test" else ""
        val other = if (Net.TEST_NETWORK) "" else "-test"
        assertEquals(Broadcast.Ask, Broadcast.read("landrop?1$own"))
        assertEquals(Broadcast.Answer(4545), Broadcast.read("landrop!1:${own}4545"))
        assertNull(Broadcast.read("landrop?1$other"))
        assertNull(Broadcast.read("landrop!1:${other}4545"))
        assertNull(Broadcast.read("landrop!1:${own}99999"))
        assertNull(Broadcast.read("landrop!1:${own}x"))
        assertNull(Broadcast.read("hello"))
    }
}
