package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto as C
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Who made a group used to be taken on the word of whoever first told this phone of it, so a dishonest member could
 * claim to have made it and remove people here. Now the id is made from the creator's key, only removals signed with
 * that key are taken (from any member passing them on), and an old one can't be sent again once the member is back.
 */
class GroupRemovalTest {
    private val creator = C.newIdentity()
    private val liar = C.newIdentity()
    private val me = "aa".repeat(16)
    private val friend = "cc".repeat(16)
    private val made = Groups.newId(creator.publicKey)
    private val id = made.first
    private val salt = made.second

    private fun wire(members: List<String>, at: Long, by: String = creator.id, key: String? = creator.publicKey, s: String? = salt) =
        WireGroup(id, "Trip", null, members, by, 1, at, null, key, s)

    private fun removal(member: String, at: Long, signer: C.Identity = creator, key: String? = creator.publicKey, s: String? = salt) =
        PeerEvent.GroupRemove(id, member, at, C.signGroupRemoval(signer, id, member, at), key, s)

    /** This phone's copy, put in it by `from` (not necessarily the creator) with `members`. */
    private fun joined(from: String, members: List<String>, at: Long = 10, w: WireGroup = wire(members, at)) =
        Groups.merge(null, w, members, from, me)!!

    @Test fun addedByAMemberThePhoneStillKnowsWhoMadeIt() {
        val group = joined(liar.id, listOf(creator.id, liar.id, me), w = wire(listOf(creator.id, liar.id, me), 10))
        assertEquals(creator.id, group.createdBy)
        assertEquals(creator.publicKey, group.creatorKey)
    }

    @Test fun aMemberClaimingToHaveMadeItIsNotBelieved() {
        val members = listOf(creator.id, liar.id, me, friend)
        // The liar says it made the group, with its own key (which doesn't make the id), or with no proof at all.
        val claimed = joined(liar.id, members, w = wire(members, 10, by = liar.id, key = liar.publicKey, s = salt))
        assertNull(claimed.creatorKey)
        val bare = joined(liar.id, members, w = wire(members, 10, by = liar.id, key = null, s = null))
        // Either way its removals are refused: unsigned, signed with its key, or naming the creator's key.
        for (g in listOf(claimed, bare)) {
            assertNull(Groups.removeSigned(g, PeerEvent.GroupRemove(id, friend, 20), 20))
            assertNull(Groups.removeSigned(g, removal(friend, 20, signer = liar, key = liar.publicKey), 20))
            assertNull(Groups.removeSigned(g, removal(friend, 20, signer = liar), 20))
        }
        // The creator's own, passed on by anyone, proves itself and who made it.
        val out = Groups.removeSigned(bare, removal(friend, 20), 20)!!
        assertEquals(false, out.has(friend))
        assertEquals(creator.id, out.createdBy)
        assertEquals(creator.publicKey, out.creatorKey)
        // Once the creator is proven, a later claim with no proof changes nothing.
        assertEquals(creator.id, Groups.merge(out, wire(listOf(creator.id, liar.id, me), 30, by = liar.id, key = null, s = null), emptyList(), liar.id, me)!!.createdBy)
    }

    @Test fun anOldRemovalCantBeSentAgainOnceTheMemberIsBack() {
        val members = listOf(creator.id, me, friend)
        val group = joined(creator.id, members)
        val first = removal(friend, 20)
        val out = Groups.removeSigned(group, first, 20)!!
        // Passed on again by another member while they're out: nothing more (and it isn't passed on further).
        assertNull(Groups.removeSigned(out, first, 25))
        // Added back at 30: the removal from 20 is refused, a new one from the creator isn't.
        val back = Groups.merge(out, wire(members, 30), listOf(friend), creator.id, me)!!
        assertEquals(true, back.has(friend))
        assertEquals(30L, back.addedAt[friend])
        assertNull(Groups.removeSigned(back, first, 40))
        assertNotNull(Groups.removeSigned(back, removal(friend, 31), 40))
    }

    @Test fun theCreatorCantBeRemovedNorRemoveAfterLeaving() {
        val group = joined(creator.id, listOf(creator.id, me, friend))
        assertNull(Groups.removeSigned(group, removal(creator.id, 20), 20))
        val left = Groups.leave(group, creator.id, 15)!!
        assertNull(Groups.removeSigned(left, removal(friend, 20), 20))
        // Signed before it left, and only now heard: still taken.
        assertNotNull(Groups.removeSigned(left, removal(friend, 12), 20))
    }

    @Test fun aGroupFromBeforeIdsCameFromKeysHasNoProvenCreator() {
        val old = Groups.merge(null, WireGroup("grp:" + "12".repeat(16), "Old", null, listOf(creator.id, me), creator.id, 1, 1), listOf(me), creator.id, me)!!
        assertNull(old.creatorKey)
        assertNull(Groups.removeSigned(old, PeerEvent.GroupRemove(old.id, me, 5), 5))
    }
}
