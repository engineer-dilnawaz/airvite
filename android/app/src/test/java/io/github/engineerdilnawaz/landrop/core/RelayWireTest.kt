package io.github.engineerdilnawaz.landrop.core

import kotlinx.serialization.encodeToString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * A chat with a laptop's guest has one id on the phone, the laptop and the guest's browser, and its news goes as the
 * laptops' PeerEventSchema says: if either drifted from apps/lan-server, messages would land in no chat, or be refused.
 */
class RelayWireTest {
    private val guest = "0f".repeat(16)
    private val phone = "a1".repeat(16)

    // The laptops sort the two ids, so the guest's browser and this phone name the chat alike, whichever asks.
    @Test fun aChatWithAGuestHasTheSameIdOnEverySide() {
        assertEquals("dm:$guest:$phone", privateChatId(phone, guest))
        assertEquals(privateChatId(guest, phone), privateChatId(phone, guest))
        assertEquals(guest to phone, chatMembers("dm:$guest:$phone"))
    }

    // As the laptops' chatMembers: unsorted or malformed ids are no chat at all.
    @Test fun onlyWellFormedTwoMemberChatsCount() {
        assertNull(chatMembers("dm:$phone:$guest"))
        assertNull(chatMembers("pair:$guest"))
        assertNull(chatMembers("dm:$guest:${phone.uppercase()}"))
    }

    // What a laptop sends, field for field as relay.ts writes it; unknown fields are ignored, as for every event.
    @Test fun readsALaptopsRelayAndGuestsNews() {
        val relay = wire.decodeFromString<PeerEvent>(
            """{"type":"relay","message":{"id":"7d5bd2c3-58a4-4e4e-9b0f-5b5c7a1c2d3e","chatId":"dm:$guest:$phone","createdAt":5,""" +
                """"senderName":"Ana's iPhone","text":"Hi","replyTo":{"id":"1","senderId":"$phone","senderName":"S25","preview":"Yo"},"later":1}}""",
        )
        assertEquals(
            PeerEvent.Relay(RelayMessage("7d5bd2c3-58a4-4e4e-9b0f-5b5c7a1c2d3e", "dm:$guest:$phone", 5, text = "Hi", replyTo = ReplyTo("1", phone, "S25", "Yo"), senderName = "Ana's iPhone")),
            relay,
        )
        val guests = wire.decodeFromString<PeerEvent>("""{"type":"guests","guests":[{"id":"$guest","name":"Ana's iPhone","online":true,"lastSeen":9}]}""")
        assertEquals(PeerEvent.Guests(listOf(Guest(guest, "Ana's iPhone", true, 9))), guests)
        assertEquals(PeerEvent.RelayRead("dm:$guest:$phone", 7), wire.decodeFromString<PeerEvent>("""{"type":"relay:read","chatId":"dm:$guest:$phone","upTo":7}"""))
    }

    // What this phone sends: the type the laptops switch on, and nothing set to null, which their schema refuses.
    @Test fun writesRelayNewsTheLaptopsAccept() {
        val sent = wire.encodeToString<PeerEvent>(PeerEvent.Relay(RelayMessage("id", "dm:$guest:$phone", 5, text = "Hi")))
        assertEquals("""{"type":"relay","message":{"id":"id","chatId":"dm:$guest:$phone","createdAt":5,"text":"Hi"}}""", sent)
    }
}
