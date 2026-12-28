package io.github.engineerdilnawaz.landrop.crypto

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto as C
import java.io.File
import java.util.Base64
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A removal from a group is taken only when it's signed with the key the group's id was made from. The laptops made
 * packages/protocol/fixtures/group-vectors.json (apps/lan-server/scripts/group-vectors.ts) and check it too: if this
 * phone made the id or the signed bytes differently, every removal made on a laptop would be thrown away here, and a
 * phone's on the laptops; if it checked less, a member could remove people on others' copies.
 */
class GroupSignatureTest {
    private val v = Json.parseToJsonElement(File("../../packages/protocol/fixtures/group-vectors.json").readText()).jsonObject
    private val keys = Json.parseToJsonElement(File("../../packages/protocol/fixtures/crypto-vectors.json").readText()).jsonObject
    private fun str(name: String) = v[name]!!.jsonPrimitive.content
    private val removal = v["removal"]!!.jsonObject
    private val groupId = str("groupId")
    private val key = str("creatorKey")
    private val salt = str("creatorSalt")
    private val member = removal["member"]!!.jsonPrimitive.content
    private val at = removal["at"]!!.jsonPrimitive.long
    private val sig = removal["sig"]!!.jsonPrimitive.content
    private val b = keys["b"]!!.jsonObject["publicKey"]!!.jsonPrimitive.content

    @Test fun theLaptopsGroupIdAndSignatureCheckHere() {
        assertEquals(str("creatorId"), C.deviceIdOf(key))
        assertEquals(groupId, C.groupIdOf(key, salt))
        assertTrue(C.groupCreatorProven(groupId, key, salt))
        assertTrue(C.groupRemovalValid(key, groupId, member, at, sig))
    }

    @Test fun onlyTheKeyAndSaltTheIdWasMadeFromProveWhoMadeIt() {
        assertFalse(C.groupCreatorProven(groupId, b, salt))
        assertFalse(C.groupCreatorProven(groupId, key, "c29tZS1vdGhlci1zYWx0"))
        assertFalse(C.groupCreatorProven(groupId, null, salt))
        assertFalse(C.groupCreatorProven(groupId, "not a key", salt))
    }

    @Test fun aRemovalChangedInAnyPartOrSignedByAnyoneElseIsRefused() {
        assertFalse(C.groupRemovalValid(key, groupId, "dd".repeat(16), at, sig))
        assertFalse(C.groupRemovalValid(key, groupId, member, at + 1, sig))
        assertFalse(C.groupRemovalValid(key, "grp:" + "12".repeat(16), member, at, sig))
        assertFalse(C.groupRemovalValid(key, groupId, member, at, null))
        assertFalse(C.groupRemovalValid(b, groupId, member, at, sig))
        assertFalse(C.groupRemovalValid(key, groupId, member, at, C.signGroupRemoval(C.newIdentity(), groupId, member, at)))
        // Signed here by A's own key, it checks: the phone signs as the laptops check.
        val a = C.Identity(Base64.getUrlDecoder().decode(keys["a"]!!.jsonObject["privateKey"]!!.jsonPrimitive.content), key)
        assertTrue(C.groupRemovalValid(key, groupId, member, at, C.signGroupRemoval(a, groupId, member, at)))
    }
}
