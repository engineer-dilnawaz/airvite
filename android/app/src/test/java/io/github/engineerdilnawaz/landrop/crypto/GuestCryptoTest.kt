package io.github.engineerdilnawaz.landrop.crypto

import io.github.engineerdilnawaz.landrop.crypto.GuestCrypto as G
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A browser guest talks to this phone only if both seal and open exactly alike: these values come from the guest page's
 * own code (packages/protocol/scripts/guest-vectors.mts), and the web tests check the file still matches it.
 */
class GuestCryptoTest {
    private val v = Json.parseToJsonElement(File("../../packages/protocol/fixtures/guest-vectors.json").readText()).jsonObject
    private fun JsonObject.s(key: String) = this[key]!!.jsonPrimitive.content
    private fun bytes(hex: String) = ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    private fun hex(b: ByteArray) = PairCrypto.hex(b)
    private val keys = G.sessionKeys(bytes(v.s("inviteKey")), bytes(v.s("serverRandom")), bytes(v.s("clientRandom")), bytes(v.s("hostPub")), bytes(v.s("guestPub")), bytes(v.s("shared")))

    @Test
    fun ecdhMatchesThePageFromEitherSide() {
        // The phone's platform P-256 ECDH and the page's pure-JS one must agree, or no guest can join (wire v2).
        assertEquals(v.s("shared"), hex(G.agree(G.secretOf(bytes(v.s("hostSecret"))), bytes(v.s("guestPub")))))
        assertEquals(v.s("shared"), hex(G.agree(G.secretOf(bytes(v.s("guestSecret"))), bytes(v.s("hostPub")))))
        // A fresh pair agrees with the page's fixed one both ways.
        val mine = G.ephemeral()
        assertEquals(65, mine.pub.size)
        assertArrayEquals(G.agree(mine.secret, bytes(v.s("guestPub"))), G.agree(G.secretOf(bytes(v.s("guestSecret"))), mine.pub))
    }

    @Test
    fun anEphemeralKeyOffTheCurveIsRefused() {
        val bad = bytes(v.s("guestPub")).also { it[64] = (it[64].toInt() xor 1).toByte() }
        assertThrows(Exception::class.java) { G.agree(G.secretOf(bytes(v.s("hostSecret"))), bad) }
        assertThrows(Exception::class.java) { G.agree(G.secretOf(bytes(v.s("hostSecret"))), bytes(v.s("guestPub")).copyOf(33)) }
    }

    @Test
    fun sessionKeysAndNoncesMatchThePage() {
        assertEquals(v.s("g2hKey"), hex(keys.first))
        assertEquals(v.s("h2gKey"), hex(keys.second))
        for (n in v["nonces"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(n.s("nonce"), hex(G.nonce(n["counter"]!!.jsonPrimitive.long, n["last"]!!.jsonPrimitive.boolean)))
        }
    }

    @Test
    fun framesSealAndOpenAsThePageDoes() {
        // What the page sealed opens here, in order: the hello's box, a pong, a pull answer.
        val g2h = G.Frames(keys.first)
        assertEquals(v.s("helloBoxPlain").substring(1), (g2h.open(bytes(v.s("helloBox"))) as G.Json).text)
        assertEquals("""{"t":"pong"}""", (g2h.open(bytes(v.s("pong"))) as G.Json).text)
        val pull = v["pull"]!!.jsonObject
        val opened = g2h.open(bytes(pull.s("sealed"))) as G.Pull
        assertEquals(pull["req"]!!.jsonPrimitive.long.toInt(), opened.req)
        assertEquals(pull.s("payloadPlain"), String(opened.payload))
        // And what this phone seals is byte for byte what the page expects.
        assertEquals(v.s("welcome"), hex(G.Frames(keys.second).sealJson(v.s("welcomePlain").substring(1))))
        val again = G.Frames(keys.first)
        again.sealJson("x"); again.sealJson("y")
        assertEquals(pull.s("sealed"), hex(again.sealPull(pull["req"]!!.jsonPrimitive.long.toInt(), pull.s("payloadPlain").toByteArray())))
    }

    @Test
    fun replayedReorderedTamperedOrWrongKeyFramesDontOpen() {
        val box = bytes(v.s("helloBox"))
        val r = G.Frames(keys.first)
        r.open(box)
        assertThrows(Exception::class.java) { r.open(box) } // replayed
        assertThrows(Exception::class.java) { G.Frames(keys.first).open(bytes(v.s("pong"))) } // out of order
        assertThrows(Exception::class.java) { G.Frames(keys.second).open(box) } // other direction's key
        val tampered = box.copyOf().also { it[3] = (it[3].toInt() xor 1).toByte() }
        assertThrows(Exception::class.java) { G.Frames(keys.first).open(tampered) }
    }

    @Test
    fun fileBodiesMatchThePage() {
        val f = v["file"]!!.jsonObject
        val fileKey = bytes(f.s("fileKey"))
        val salt = bytes(f.s("salt"))
        val what = f.s("what")
        assertEquals(f.s("key"), hex(G.bodyKey(fileKey, salt, what)))
        assertEquals(f["small"]!!.jsonObject.s("body"), hex(G.sealBody(fileKey, what, f["small"]!!.jsonObject.s("plain").toByteArray(), salt)))
        assertEquals(f["empty"]!!.jsonObject.s("body"), hex(G.sealBody(fileKey, what, ByteArray(0), salt)))
        val big = f["big"]!!.jsonObject
        val plain = ByteArray(big["size"]!!.jsonPrimitive.int) { (it % 251).toByte() }
        val body = G.sealBody(fileKey, what, plain, salt)
        assertEquals(big["bodyLength"]!!.jsonPrimitive.int, body.size)
        assertEquals(G.sealedLength(plain.size.toLong(), 0, 2).toInt(), body.size)
        assertEquals(big.s("bodySha256"), hex(PairCrypto.sha256(body)))
        assertEquals(f.s("chunk1Tag"), hex(G.seal(bytes(f.s("key")), 1, plain.copyOfRange(G.CHUNK, 2 * G.CHUNK))).takeLast(32))
    }

    /**
     * Wire v3: a body is sealed with its connection's random file key (sent only in that connection's sealed welcome),
     * so a recorded download doesn't open with the guest key the browser keeps, nor with another connection's file key.
     */
    @Test
    fun aBodyOpensOnlyWithItsConnectionsFileKey() {
        val fileKey = G.random(32)
        val otherConnection = G.random(32)
        val guestKey = G.random(32)
        val salt = G.random(G.SALT)
        val plain = "a photo".toByteArray()
        val body = G.sealBody(fileKey, "file:x", plain, salt)
        val chunk = body.copyOfRange(G.SALT, body.size)
        assertArrayEquals(plain, G.open(G.bodyKey(fileKey, salt, "file:x"), 0, chunk, last = true))
        assertThrows(Exception::class.java) { G.open(G.bodyKey(guestKey, salt, "file:x"), 0, chunk, last = true) }
        assertThrows(Exception::class.java) { G.open(G.bodyKey(otherConnection, salt, "file:x"), 0, chunk, last = true) }
    }

    @Test
    fun aRangeIsServedFromTheChunksCoveringIt() {
        val size = G.CHUNK * 3L + 5
        assertEquals(G.Span(1, 1, G.CHUNK.toLong(), 2L * G.CHUNK - 1), G.chunkSpan(size, G.CHUNK + 1L, G.CHUNK + 2L))
        assertEquals(G.Span(2, 3, 2L * G.CHUNK, size - 1), G.chunkSpan(size, 2L * G.CHUNK, Long.MAX_VALUE))
        assertEquals(null, G.chunkSpan(size, size, size + 10))
        // Chunks 1–2 written alone are the same bytes as in the whole body: the page opens them by their place.
        val key = ByteArray(32) { 7 }
        val salt = ByteArray(32) { 9 }
        val plain = ByteArray(size.toInt()) { (it * 7).toByte() }
        val whole = G.sealBody(key, "file:x", plain, salt)
        val out = java.io.ByteArrayOutputStream()
        G.writeBody(plain.inputStream().also { it.skip(G.CHUNK.toLong()) }, out, key, "file:x", size, 1, 2, salt)
        val part = out.toByteArray()
        assertEquals(G.sealedLength(size, 1, 2).toInt(), part.size)
        assertArrayEquals(whole.copyOfRange(32 + G.CHUNK + 16, 32 + 3 * (G.CHUNK + 16)), part.copyOfRange(32, part.size))
        assertTrue(part.copyOfRange(0, 32).contentEquals(salt))
    }
}
