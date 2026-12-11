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
}
