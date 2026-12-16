package io.github.engineerdilnawaz.landrop.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * "Who viewed my message" travels between phones and laptops as the laptops' LoungeSeenSchema says. If the names drifted
 * from packages/protocol, a laptop would refuse the phone's notes and the phone would drop the laptop's, and nobody's
 * Message info would ever list who saw their Lounge message.
 */
class LoungeSeenWireTest {
    @Test fun aPhonesNoteHasTheLaptopsFields() {
        val body = wire.encodeToString(LoungeSeen.serializer(), LoungeSeen(listOf(LoungeSeenNote("m-1", "phone-1", "Ana's phone", 1_700_000_000_000))))
        val note = Json.parseToJsonElement(body).jsonObject["seen"]!!.jsonArray.single().jsonObject
        assertEquals(setOf("messageId", "viewerId", "viewerName", "at"), note.keys)
    }

    // What a laptop passes on to a phone following it (event: seen), with a field a later laptop might add.
    @Test fun aLaptopsNoteIsRead() {
        val data = """{"seen":[{"messageId":"m-1","viewerId":"mac-1","viewerName":"John's MacBook","at":1700000000000,"via":"later"}]}"""
        assertEquals(LoungeSeenNote("m-1", "mac-1", "John's MacBook", 1_700_000_000_000), wire.decodeFromString(LoungeSeen.serializer(), data).seen.single())
    }
}
