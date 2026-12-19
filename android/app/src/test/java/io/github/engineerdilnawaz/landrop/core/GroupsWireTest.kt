package io.github.engineerdilnawaz.landrop.core

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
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
    private val laptop = "aa".repeat(16)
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

    @Test fun readsWhatALaptopSaysInAGroup() {
        val message = event("message") as PeerEvent.GroupMessage
        assertEquals("grp:" + "12".repeat(16), message.message.chatId)
        assertEquals("hello group", message.message.text)
        assertEquals(PeerEvent.GroupTyping("grp:" + "12".repeat(16), true), event("typing"))
        assertEquals(PeerEvent.GroupRead("grp:" + "12".repeat(16), 4000), event("read"))
        // A stranger's word never puts this phone in it.
        val create = event("create") as PeerEvent.Group
        assertNull(Groups.merge(null, create.group, create.added.orEmpty(), friend, me))
    }
}
