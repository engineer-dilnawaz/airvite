package io.github.engineerdilnawaz.landrop.core

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Laptops make groups of paired devices too, and tell each member of them in the words of
 * packages/protocol/fixtures/groups.json (the lan-server tests check the laptops still write exactly that). If this
 * phone read them differently, a group made on a laptop would never show here, or would be a different group.
 */
class GroupsWireTest {
    /** Device A of crypto-vectors.json: its key made the fixture's group id (group-vectors.json). */
    private val laptop = Json.parseToJsonElement(File("../../packages/protocol/fixtures/group-vectors.json").readText()).jsonObject["creatorId"]!!.jsonPrimitive.content
    private val me = "bb".repeat(16)
    private val friend = "cc".repeat(16)
    private val events = Json.parseToJsonElement(File("../../packages/protocol/fixtures/groups.json").readText()).jsonObject["events"]!!.jsonObject
    private fun event(name: String) = wire.decodeFromString<PeerEvent>(events[name].toString())

    @Test fun aGroupMadeOnALaptopIsTheSameGroupHere() {
        val create = event("create") as PeerEvent.Group
        val made = Groups.merge(null, create.group, create.added.orEmpty(), laptop, me)
        assertNotNull(made)
        assertEquals(listOf(laptop, me), made!!.members)
        assertEquals("Weekend", made.name)
        assertEquals("travel", made.icon)
        assertEquals(laptop, made.createdBy)
        // Who made it is proven by the key the id was made from, so its removals can be checked.
        assertEquals(create.group.creatorKey, made.creatorKey)
        assertEquals("Sayyam's Mac", made.names[laptop])

        val add = event("add") as PeerEvent.Group
        val added = Groups.merge(made, add.group, add.added.orEmpty(), laptop, me)!!
        assertEquals(listOf(laptop, me, friend), added.members)
        assertEquals("Friend's Pixel", added.names[friend])

        val rename = event("rename") as PeerEvent.Group
        val renamed = Groups.merge(added, rename.group, rename.added.orEmpty(), laptop, me)!!
        assertEquals("Long weekend", renamed.name)
        assertEquals("party", renamed.icon)

        val leave = event("leave") as PeerEvent.GroupLeave
        assertEquals(made.id, leave.groupId)
        val left = Groups.leave(renamed, laptop, leave.at)!!
        assertEquals(listOf(me, friend), left.members)
        // News the laptop sent before it left can't put it back.
        assertEquals(listOf(me, friend), Groups.merge(left, rename.group, emptyList(), me, me)!!.members)
    }

    // Only whoever made a group removes anyone, signing it with the key the group's id was made from. The removed one
    // ends up exactly as if it had left, so an older member still telling it the group's news can't put it back in.
    @Test fun onlyTheCreatorRemovesAndTheRemovedStayOut() {
        val create = event("create") as PeerEvent.Group
        val add = event("add") as PeerEvent.Group
        val group = Groups.merge(Groups.merge(null, create.group, create.added.orEmpty(), laptop, me), add.group, add.added.orEmpty(), laptop, me)!!
        val remove = event("remove") as PeerEvent.GroupRemove
        assertEquals(group.id, remove.groupId)
        assertEquals(friend, remove.member)

        // Not the creator, or the creator removing itself: nothing changes.
        assertNull(Groups.remove(group, me, remove.member, remove.at))
        assertNull(Groups.remove(group, friend, laptop, remove.at))
        assertNull(Groups.remove(group, laptop, laptop, remove.at))
        // Unsigned, or changed after it was signed: ignored, whoever passes it on.
        assertNull(Groups.removeSigned(group, remove.copy(sig = null), remove.at))
        assertNull(Groups.removeSigned(group, remove.copy(member = me), remove.at))
        assertNull(Groups.removeSigned(group, remove.copy(at = remove.at + 1), remove.at))

        val out = Groups.removeSigned(group, remove, remove.at)!!
        assertEquals(listOf(laptop, me), out.members)
        assertEquals(mapOf(friend to remove.at), out.left)
        // Heard again (passed on by another member): already out, so nothing more happens and it goes no further.
        assertNull(Groups.removeSigned(out, remove, remove.at))
        assertNull(Groups.merge(out, add.group, emptyList(), me, me)?.takeIf { friend in it.members })

        // On the removed device: no longer in it, and the group's news can't bring it back, only being added again.
        val theirs = Groups.merge(null, add.group, add.added.orEmpty(), laptop, friend)!!
        val removed = Groups.removeSigned(theirs, remove, remove.at)!!
        assertEquals(false, removed.has(friend))
        assertNull(Groups.merge(removed, add.group, emptyList(), me, friend))
        val back = add.group.copy(updatedAt = remove.at + 1)
        assertEquals(true, Groups.merge(removed, back, listOf(friend), laptop, friend)?.has(friend))
    }

    @Test fun readsWhatALaptopSaysInAGroup() {
        val message = event("message") as PeerEvent.GroupMessage
        val id = (event("create") as PeerEvent.Group).group.id
        assertEquals(id, message.message.chatId)
        assertEquals("hello group", message.message.text)
        assertEquals(PeerEvent.GroupTyping(id, true), event("typing"))
        assertEquals(PeerEvent.GroupRead(id, 4000), event("read"))
        // A stranger's word never puts this phone in it.
        val create = event("create") as PeerEvent.Group
        assertNull(Groups.merge(null, create.group, create.added.orEmpty(), friend, me))
    }
}
