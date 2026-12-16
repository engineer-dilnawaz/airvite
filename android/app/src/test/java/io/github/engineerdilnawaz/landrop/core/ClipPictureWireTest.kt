package io.github.engineerdilnawaz.landrop.core

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A shared clipboard picture goes between phones and laptops as the laptops' PeerEventSchema "clip:picture" says. If
 * this drifted from packages/protocol, a laptop would refuse a phone's picture (or the other way round) and it would
 * silently never arrive.
 */
class ClipPictureWireTest {
    private val sha = "ab".repeat(32)

    // What a laptop sends, field for field as paired.ts writes it.
    @Test fun readsALaptopsSharedPicture() {
        val event = wire.decodeFromString<PeerEvent>(
            """{"type":"clip:picture","clip":{"id":"7d5bd2c3-58a4-4e4e-9b0f-5b5c7a1c2d3e","at":5,"image":{"mimeType":"image/png","size":2048,"sha256":"$sha"}}}""",
        )
        assertEquals(PeerEvent.ClipPicture(WirePictureClip("7d5bd2c3-58a4-4e4e-9b0f-5b5c7a1c2d3e", 5, WireClipImage("image/png", 2048, sha))), event)
    }

    // What this phone sends: the type and every field the laptops check, nothing else needed.
    @Test fun writesWhatALaptopTakes() {
        val sent = Json.parseToJsonElement(wire.encodeToString<PeerEvent>(PeerEvent.ClipPicture(WirePictureClip("id", 9, WireClipImage("image/jpeg", 10, sha))))).jsonObject
        assertEquals("clip:picture", sent.getValue("type").jsonPrimitive.content)
        val image = sent.getValue("clip").jsonObject.getValue("image").jsonObject
        assertEquals("image/jpeg", image.getValue("mimeType").jsonPrimitive.content)
        assertEquals(10L, image.getValue("size").jsonPrimitive.content.toLong())
        assertEquals(sha, image.getValue("sha256").jsonPrimitive.content)
    }

    // The same limit on both sides: a phone must not send what a laptop refuses as too big.
    @Test fun theSizeLimitMatchesTheLaptops() = assertEquals(10L * 1024 * 1024, MAX_CLIP_PICTURE_BYTES)
}
