package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto as C
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A phone and a laptop find each other over Bluetooth only if both make the same hints and open each other's
 * answers: the values come from the laptops' own code (packages/protocol/fixtures/crypto-vectors.json).
 */
class HandshakeTest {
    private val v = Json.parseToJsonElement(File("../../packages/protocol/fixtures/crypto-vectors.json").readText()).jsonObject
    private fun s(key: String) = v[key]!!.jsonPrimitive.content
    private fun identity(key: String) = v[key]!!.jsonObject.let { C.Identity(C.unb64(it["privateKey"]!!.jsonPrimitive.content), it["publicKey"]!!.jsonPrimitive.content) }
    private val a = identity("a")
    private val b = identity("b")
    private val key = C.sharedKey(b, a.publicKey)
    private val challenge = s("bluetoothChallenge").chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private val me = NearbyInfo(b.id, "Lucky Puffin", 3, listOf("http://192.168.1.31:4545"))

    @Test
    fun makesTheLaptopsHintAndOpensTheirAnswer() {
        assertEquals(s("bluetoothHint"), C.hex(C.bluetoothHint(key, challenge)))
        assertEquals(s("bluetoothHint"), C.hex(C.bluetoothHint(C.sharedKey(a, b.publicKey), challenge)))
        val info = Handshake.opened(C.unb64(s("bluetoothSealedByA")), challenge, listOf(a.id to key))
        assertEquals(NearbyInfo(a.id, "Sayyam's Mac", 3, listOf("http://192.168.1.20:4545")), info)
    }

    @Test
    fun answersThePairedDeviceItsHelloIsFrom() {
        val hello = Handshake.hello(challenge, listOf(C.sharedKey(a, b.publicKey)))
        val reply = Handshake.answer(challenge, hello, listOf(key), me)
        assertEquals(me, Handshake.opened(reply, challenge, listOf(b.id to C.sharedKey(a, b.publicKey))))
    }

    @Test
    fun answersAStrangerOrAnOverheardHelloWithNothing() {
        val stranger = C.sharedKey(C.newIdentity(), b.publicKey)
        assertTrue(Handshake.answer(challenge, Handshake.hello(challenge, listOf(stranger)), listOf(key), me).isEmpty())
        // A hello made for an earlier challenge isn't good for this one.
        val earlier = ByteArray(16) { 9 }
        assertTrue(Handshake.answer(challenge, Handshake.hello(earlier, listOf(key)), listOf(key), me).isEmpty())
        // And an answer sealed for one challenge doesn't open under another.
        val reply = Handshake.answer(challenge, Handshake.hello(challenge, listOf(key)), listOf(key), me)
        assertNull(Handshake.opened(reply, earlier, listOf(b.id to key)))
    }

    // A direct link is opened only when a paired phone asks for one, and only it learns how to join.
    @Test
    fun opensALinkOnlyForThePairedPhoneThatAsks() {
        val link = LinkInfo("DIRECT-ab-LANDropXYZ", "a-long-passphrase")
        val opened = mutableListOf<String>()
        val open = { k: ByteArray -> opened += C.hex(k); link }
        val asking = C.sharedKey(a, b.publicKey)
        // An ordinary hello opens nothing.
        Handshake.answer(challenge, Handshake.hello(challenge, listOf(asking)), listOf(key), me, open)
        assertTrue(opened.isEmpty())
        // Asked by the paired phone: opened for it, and in its answer.
        val reply = Handshake.answer(challenge, Handshake.hello(challenge, listOf(asking), link = true), listOf(key), me, open)
        assertEquals(link, Handshake.opened(reply, challenge, listOf(b.id to asking))?.link)
        assertEquals(listOf(C.hex(key)), opened)
        // Asked by a stranger: nothing opened, nothing said.
        val stranger = C.sharedKey(C.newIdentity(), b.publicKey)
        assertTrue(Handshake.answer(challenge, Handshake.hello(challenge, listOf(stranger), link = true), listOf(key), me, open).isEmpty())
        assertEquals(1, opened.size)
    }

    @Test
    fun ignoresALinkThatIsntAWiFiDirectOne() {
        // A link whose name isn't a Wi-Fi Direct one could send the phone onto any Wi-Fi: the whole answer is refused.
        val bad = LinkInfo("MyHomeWiFi", "a-long-passphrase")
        val reply = Handshake.answer(challenge, Handshake.hello(challenge, listOf(C.sharedKey(a, b.publicKey)), link = true), listOf(key), me) { bad }
        assertNull(Handshake.opened(reply, challenge, listOf(b.id to C.sharedKey(a, b.publicKey))))
    }
}
