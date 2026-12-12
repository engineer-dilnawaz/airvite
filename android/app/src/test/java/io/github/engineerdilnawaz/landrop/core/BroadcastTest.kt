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

    // An answer is only an address to check, and anything else on the port is ignored.
    @Test
    fun readsOnlyLanDropsOwnPackets() {
        assertEquals(Broadcast.Ask, Broadcast.read("landrop?1"))
        assertEquals(Broadcast.Answer(4545), Broadcast.read("landrop!1:4545"))
        assertNull(Broadcast.read("landrop!1:99999"))
        assertNull(Broadcast.read("landrop!1:x"))
        assertNull(Broadcast.read("hello"))
    }
}
