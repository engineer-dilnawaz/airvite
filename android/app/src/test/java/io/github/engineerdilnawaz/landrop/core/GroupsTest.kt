package io.github.engineerdilnawaz.landrop.core

import kotlinx.serialization.encodeToString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Groups are kept by their members with no laptop in the middle, so every phone must reach the same group from the
 * same news, whatever order it comes in, and no one can be put in, or kept in, a group against the rules: any member
 * adds, only a device itself leaves (as on the laptops).
 */
class GroupsTest {
    private val me = "aa".repeat(16)
    private val sam = "bb".repeat(16)
    private val alex = "cc".repeat(16)
    private val stranger = "dd".repeat(16)
    private val id = "grp:" + "12".repeat(16)

    private fun wire(members: List<String>, at: Long, name: String = "Trip", by: String = sam) =
        WireGroup(id, name, "travel", members, by, 1, at, mapOf(alex to "Alex's phone"))

    private fun device(id: String, unpaired: Boolean = false) = PairedDevice(id, id.take(4), "key", null, null, unpaired, null, 0)

    // Being put in a group takes a member of it naming this phone; anyone else's word, or one leaving this phone out, is nothing.
    @Test fun onlyAMemberCanPutThisPhoneInAGroup() {
        assertNotNull(Groups.merge(null, wire(listOf(sam, me), 5), listOf(sam, me), sam, me))
        assertNull(Groups.merge(null, wire(listOf(sam, me), 5), listOf(sam, me), stranger, me))
        assertNull(Groups.merge(null, wire(listOf(sam, alex), 5), listOf(sam, alex), sam, me))
        assertNull(Groups.merge(null, wire(listOf(sam, me), 5).copy(id = "pair:$sam"), emptyList(), sam, me))
    }

    // Once in, only a member's news counts: a device that left, or never was in it, can't rename it or add to it.
    @Test fun nonMembersCantChangeAGroup() {
        val here = Groups.merge(null, wire(listOf(sam, me, alex), 5), emptyList(), sam, me)!!
        val left = Groups.leave(here, alex, 6)!!
        assertNull(Groups.merge(left, wire(listOf(sam, me, alex, stranger), 9, "Hijacked"), listOf(stranger), alex, me))
    }

    // Two members change it at once: the newer name wins on every phone, and both sets of added devices stay.
    @Test fun newerNameWinsAndAddsAreNeverLost() {
        val here = Groups.merge(null, wire(listOf(sam, me), 5), emptyList(), sam, me)!!
        val renamed = Groups.merge(here, wire(listOf(sam, me), 8, "Weekend"), emptyList(), sam, me)!!
        // Sam's older news, which hadn't heard of the rename, adds Alex but doesn't undo the name.
        val added = Groups.merge(renamed, wire(listOf(sam, me, alex), 7), listOf(alex), sam, me)!!
        assertEquals("Weekend", added.name)
        assertEquals(setOf(sam, me, alex), added.members.toSet())
        // And news that leaves a member out doesn't drop them: only leaving does.
        assertEquals(added.members.toSet(), Groups.merge(added, wire(listOf(sam, me), 9), emptyList(), sam, me)!!.members.toSet())
    }

    // Someone who left isn't brought back by a member who hadn't heard yet; only adding them again after that does.
    @Test fun leavingSticksUntilAddedAgain() {
        val here = Groups.merge(null, wire(listOf(sam, me, alex), 5), emptyList(), sam, me)!!
        val gone = Groups.leave(here, alex, 10)!!
        assertTrue(alex !in Groups.merge(gone, wire(listOf(sam, me, alex), 11), emptyList(), sam, me)!!.members)
        assertTrue(alex !in Groups.merge(gone, wire(listOf(sam, me, alex), 9), listOf(alex), sam, me)!!.members)
        assertTrue(alex in Groups.merge(gone, wire(listOf(sam, me, alex), 12), listOf(alex), sam, me)!!.members)
    }

    // This phone left: a rename from a member who hadn't heard can't pull it back in; a new invitation can.
    @Test fun thisPhoneComesBackOnlyWhenInvitedAgain() {
        val here = Groups.merge(null, wire(listOf(sam, me), 5), emptyList(), sam, me)!!
        val gone = Groups.leave(here, me, 10)!!
        assertNull(Groups.merge(gone, wire(listOf(sam, me), 11, "Renamed"), emptyList(), sam, me))
        assertNull(Groups.merge(gone, wire(listOf(sam, me), 9), listOf(me), sam, me))
        assertNotNull(Groups.merge(gone, wire(listOf(sam, me), 12), listOf(me), sam, me))
    }

    // What's said goes only to members this phone is still paired with: never to a stranger's id, an unpaired device, or itself.
    @Test fun messagesGoOnlyToPairedMembers() {
        val group = Group(id, "Trip", null, me, 1, 1, listOf(me, sam, alex, stranger))
        val paired = mapOf(sam to device(sam), alex to device(alex, unpaired = true))
        assertEquals(listOf(sam), Groups.audience(group, me, paired::get).map { it.id })
        // Once this phone has left, it tells no one anything more of it.
        assertEquals(emptyList<PairedDevice>(), Groups.audience(Groups.leave(group, me, 2)!!, me, paired::get))
    }

    // A member this phone isn't paired with still has a name: the one another member passed on.
    @Test fun namesComeFromPairingFirstThenFromMembers() {
        val group = Groups.merge(null, wire(listOf(sam, me, alex), 5), emptyList(), sam, me)!!
        assertEquals("Alex's phone", Groups.nameOf(group, alex) { null })
        assertEquals("Alex (paired)", Groups.nameOf(group, alex) { device(it).copy(name = "Alex (paired)") })
        assertEquals("Someone", Groups.nameOf(group, stranger) { null })
    }

    // Group news has types of its own, so a laptop or an older phone refuses it (and the sender learns it can't join)
    // instead of filing a group's words in its chat with the sender; nothing set to null goes on the wire.
    @Test fun groupNewsHasItsOwnTypes() {
        val message = wire.encodeToString<PeerEvent>(PeerEvent.GroupMessage(PeerMessage("m", id, 5, text = "Hi")))
        assertEquals("""{"type":"group:message","message":{"id":"m","chatId":"$id","createdAt":5,"text":"Hi"}}""", message)
        val state = wire.encodeToString<PeerEvent>(PeerEvent.Group(Group(id, "Trip", null, me, 1, 2, listOf(me, sam)).toWire()))
        assertEquals("""{"type":"group","group":{"id":"$id","name":"Trip","members":["$me","$sam"],"createdBy":"$me","createdAt":1,"updatedAt":2}}""", state)
        assertEquals(PeerEvent.GroupLeave(id, 3), wire.decodeFromString<PeerEvent>("""{"type":"group:leave","groupId":"$id","at":3}"""))
        assertTrue(PeerEvent.GroupRead(id, 1).aboutGroups)
        assertTrue(!PeerEvent.Read(id, 1).aboutGroups)
        assertTrue(isGroupId(Groups.newId(io.github.engineerdilnawaz.landrop.crypto.PairCrypto.newIdentity().publicKey).first))
    }
}
