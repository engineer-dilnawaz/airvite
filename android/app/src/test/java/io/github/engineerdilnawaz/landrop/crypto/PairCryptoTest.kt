package io.github.engineerdilnawaz.landrop.crypto

import io.github.engineerdilnawaz.landrop.core.LOUNGE_BAD_SIGNATURE
import io.github.engineerdilnawaz.landrop.core.LoungeMessage
import io.github.engineerdilnawaz.landrop.core.loungeSigner
import io.github.engineerdilnawaz.landrop.core.wire
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto as C
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A phone pairs with a laptop only if both work out the very same values: these come from the laptops' own code
 * (apps/lan-server/scripts/crypto-vectors.ts), and the laptops' tests check the file still matches it.
 */
class PairCryptoTest {
    private val v = Json.parseToJsonElement(File("../../packages/protocol/fixtures/crypto-vectors.json").readText()).jsonObject
    private fun s(key: String) = v[key]!!.jsonPrimitive.content
    private fun identity(key: String) = v[key]!!.jsonObject.let { C.Identity(C.unb64(it.s("privateKey")), it.s("publicKey")) }
    private fun JsonObject.s(key: String) = this[key]!!.jsonPrimitive.content
    private val a = identity("a")
    private val b = identity("b")

    @Test
    fun idsCodesAndVouchesMatchTheLaptops() {
        assertEquals(v["a"]!!.jsonObject.s("id"), a.id)
        assertEquals(s("commitB"), C.commit(b.publicKey, s("nonceB")))
        assertEquals(s("digits"), C.digits(a.publicKey, b.publicKey, s("nonceA"), s("nonceB")))
        // Either way round, as each side works it out with its own key first.
        assertEquals(s("securityCode"), C.securityCode(a.publicKey, b.publicKey))
        assertEquals(s("securityCode"), C.securityCode(b.publicKey, a.publicKey))
        val passkey = v["passkeyCommit"]!!.jsonArray.map { it.jsonPrimitive.content }
        assertEquals(passkey, listOf(0, 1).map { C.passkeyCommit(s("nonceA"), s("requestId"), 7, a.publicKey, b.publicKey, it) })
        val m = v["message"]!!.jsonObject
        assertEquals(s("vouchA"), C.vouch(a.ownMessageKey, m.s("id"), m["createdAt"]!!.jsonPrimitive.long, m.s("text"), null))
        assertEquals(s("vouchFileA"), C.vouch(a.ownMessageKey, m.s("id"), m["createdAt"]!!.jsonPrimitive.long, null, "ab".repeat(32)))
    }

    @Test
    fun bothSidesAgreeOnTheSharedKey() {
        assertEquals(s("sharedKey"), C.hex(C.sharedKey(a, b.publicKey)))
        assertEquals(s("sharedKey"), C.hex(C.sharedKey(b, a.publicKey)))
    }

    @Test
    fun acceptsALaptopsSignatureAndRefusesAChangedRequest() {
        val r = v["request"]!!.jsonObject
        val at = r["at"]!!.jsonPrimitive.long
        assertTrue(C.verify(a.publicKey, r.s("method"), r.s("path"), r.s("body"), at, r.s("nonce"), s("signatureA")))
        assertFalse(C.verify(a.publicKey, r.s("method"), r.s("path"), r.s("body") + " ", at, r.s("nonce"), s("signatureA")))
        assertFalse(C.verify(b.publicKey, r.s("method"), r.s("path"), r.s("body"), at, r.s("nonce"), s("signatureA")))
    }

    @Test
    fun signsInTheLaptopsFormat() {
        // r‖s, 64 bytes: what the laptops check against, and what this side checks too.
        val sig = C.sign(b, "POST", "/x", "{}", 1L, "n")
        assertEquals(64, C.unb64(sig).size)
        assertTrue(C.verify(b.publicKey, "POST", "/x", "{}", 1L, "n", sig))
    }

    @Test
    fun opensWhatALaptopSealedAndSealsWhatItCanOpen() {
        val key = C.sharedKey(b, a.publicKey)
        assertEquals(s("event"), String(C.open(key, s("sealedByA"), "landrop-event:${a.id}")))
        val sealed = C.seal(key, "hello".toByteArray(), "landrop-event:${b.id}")
        assertEquals("hello", String(C.open(C.sharedKey(a, b.publicKey), sealed, "landrop-event:${b.id}")))
        // Passed off as the other side's, it doesn't open.
        assertTrue(runCatching { C.open(key, sealed, "landrop-event:${a.id}") }.isFailure)
    }

    @Test
    fun aNewIdentityRoundTrips() {
        val fresh = C.newIdentity()
        assertEquals(87, fresh.publicKey.length)
        assertEquals(fresh.id, C.Identity(fresh.privateKeyBytes, fresh.publicKey).id)
    }

    /** A file a laptop sealed opens here, and one sealed here opens back; a changed or cut-short one never does. */
    @Test
    fun filesTravelSealedInTheLaptopsPieces() {
        val key = C.sharedKey(b, a.publicKey)
        val label = "landrop-file:${v["message"]!!.jsonObject.s("id")}"
        val size = v["fileSize"]!!.jsonPrimitive.long
        val plain = ByteArray(size.toInt()) { (it % 251).toByte() }
        val fromLaptop = C.unb64(s("sealedFileByA"))
        assertEquals(C.sealedSize(size), fromLaptop.size.toLong())
        fun open(bytes: ByteArray) = java.io.ByteArrayOutputStream().also { C.openFile(key, label, size, bytes.inputStream(), it) }.toByteArray()
        assertTrue(plain.contentEquals(open(fromLaptop)))

        val sealed = java.io.ByteArrayOutputStream().also { C.sealFile(key, label, size, plain.inputStream(), it) }.toByteArray()
        assertEquals(C.sealedSize(size), sealed.size.toLong())
        assertTrue(plain.contentEquals(open(sealed)))

        val changed = sealed.copyOf().also { it[100] = (it[100] + 1).toByte() }
        assertTrue(runCatching { open(changed) }.isFailure)
        assertTrue(runCatching { open(sealed.copyOf(sealed.size - 1)) }.isFailure)
        assertTrue(runCatching { open(sealed + 0) }.isFailure)
        // Under another message's label, the pieces can't be passed off as that file.
        assertTrue(runCatching { C.openFile(key, "landrop-file:other", size, sealed.inputStream(), java.io.ByteArrayOutputStream()) }.isFailure)
    }

    /**
     * A Lounge card's signature is checked by phones and laptops alike: both must build the very same bytes from a card,
     * or one side would drop the other's messages as forged.
     */
    @Test
    fun loungeCardsSignedByALaptopCheckHereAndTheirBytesMatch() {
        val cards = v["loungeCards"]!!.jsonArray
        val bytes = v["loungeBytes"]!!.jsonArray
        cards.forEachIndexed { i, json ->
            val card = wire.decodeFromJsonElement(LoungeMessage.serializer(), json)
            assertEquals(bytes[i].jsonPrimitive.content, C.hex(C.loungeSignedBytes(card.signedFields())))
            assertEquals(a.id, loungeSigner(card))
            // Changed after signing, or passed off under another key: refused.
            assertEquals(LOUNGE_BAD_SIGNATURE, loungeSigner(card.copy(senderId = b.id)))
            assertEquals(LOUNGE_BAD_SIGNATURE, loungeSigner(card.copy(key = b.publicKey)))
            assertEquals(LOUNGE_BAD_SIGNATURE, loungeSigner(card.copy(sig = null)))
            // Signed here, it checks as this phone's, in the laptops' r‖s format.
            val mine = card.copy(senderId = b.id).signedBy(b)
            assertEquals(86, mine.sig!!.length)
            assertEquals(b.id, loungeSigner(mine))
        }
    }

    /** Streams: pieces the laptops sealed open here, and the pieces this app sealed (the laptops' tests open them) still do. */
    @Test
    fun streamPiecesMatchTheLaptops() {
        val sv = Json.parseToJsonElement(File("../../packages/protocol/fixtures/stream-vectors.json").readText()).jsonObject
        val size = sv["size"]!!.jsonPrimitive.long
        val label = "landrop-stream:${sv["messageId"]!!.jsonPrimitive.content}"
        val plain = ByteArray(size.toInt()) { (it % 251).toByte() }
        fun pieces(from: Long, to: Long) = plain.copyOfRange((from * C.STREAM_PIECE).toInt(), minOf(size, (to + 1) * C.STREAM_PIECE).toInt())
        fun open(key: ByteArray, bytes: ByteArray, from: Long, to: Long) =
            java.io.ByteArrayOutputStream().also { out -> C.openPieces(key, label, size, from, to, bytes.inputStream()) { _, p -> out.write(p) } }.toByteArray()

        val from = sv["from"]!!.jsonPrimitive.long
        val to = sv["to"]!!.jsonPrimitive.long
        val byLaptop = C.unb64(sv["sealedPiecesByA"]!!.jsonPrimitive.content)
        assertEquals(C.sealedPiecesSize(size, from, to), byLaptop.size.toLong())
        assertTrue(pieces(from, to).contentEquals(open(C.sharedKey(b, a.publicKey), byLaptop, from, to)))
        assertTrue(runCatching { open(C.sharedKey(b, a.publicKey), byLaptop, from - 1, to - 1) }.isFailure)

        val byPhone = C.unb64(sv["sealedPiecesByB"]!!.jsonPrimitive.content)
        assertTrue(pieces(0, 2).contentEquals(open(C.sharedKey(a, b.publicKey), byPhone, 0, 2)))
    }
}
