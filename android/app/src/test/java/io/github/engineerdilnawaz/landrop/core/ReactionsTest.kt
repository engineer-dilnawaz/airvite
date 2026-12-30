package io.github.engineerdilnawaz.landrop.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Reactions travel between devices that may hear them late, twice or out of order, and between app versions that don't
 * all know them. What keeps everyone showing the same: one reaction per person per message, the newest winning (a
 * removal too, so an old reaction arriving late can't come back); a batch read piece by piece, so an older app skips a
 * reaction instead of refusing everything sent with it; and a guest reacting only inside their own chat.
 */
class ReactionsTest {
    private val id = "0f8fad5b-d9cb-469f-a165-70867728950e"

    // Newest wins per person: a late, older change of mind is ignored, so every device lands on the same reaction.
    @Test
    fun theNewestReactionWinsAndAnOlderOneArrivingLateIsIgnored() {
        assertTrue("nothing kept yet", reactionIsNewer(null, 5))
        assertTrue(reactionIsNewer(5, 10))
        assertFalse("older than what's kept", reactionIsNewer(10, 5))
        // The same moment twice (a resend) changes nothing.
        assertFalse(reactionIsNewer(10, 10))
    }

    // One per person: another emoji replaces yours, the same one again takes it back, as on WhatsApp.
    @Test
    fun pickingReplacesYourReactionAndPickingItAgainRemovesIt() {
        assertEquals("👍", pickedReaction(null, "👍"))
        assertEquals("❤️", pickedReaction("👍", "❤️"))
        assertNull(pickedReaction("👍", "👍"))
    }

    @Test
    fun chipsCountEachEmojiOnceAndLightYours() {
        val chips = reactionChips(listOf(Reaction("a", "😂", 1), Reaction("self", "❤️", 2), Reaction("b", "❤️", 3)))
        assertEquals(listOf(ReactionChip("❤️", 2, mine = true), ReactionChip("😂", 1, mine = false)), chips)
    }

    // One emoji, or a flag or keycap; never words, which a reaction would otherwise smuggle into someone's chat.
    @Test
    fun onlyOneEmojiIsAReaction() {
        for (ok in listOf("👍", "❤️", "👍🏽", "👨‍👩‍👧‍👦", "🇵🇰", "1️⃣", "#⃣", "🏴󠁧󠁢󠁥󠁮󠁧󠁿")) assertTrue(ok, validReactionEmoji(ok))
        // Two emoji, a lone flag letter, a joiner at either end and a skin tone on its own aren't one emoji: the
        // laptops refuse them too, so a phone accepting them would show reactions no laptop takes.
        for (bad in listOf(null, "", "hi", "👍 ", "👍a", "1", "‍", "👍".repeat(17), "👍👍", "🇵", "🇵🇰🇵", "👍‍", "‍👍", "🏽")) assertFalse("$bad", validReactionEmoji(bad))
    }

    // A removal says `"emoji":null` out loud (this app's wire leaves nulls out otherwise): the laptops' schema needs it.
    @Test
    fun aRemovalIsSentAsAnExplicitNull() {
        val json = wire.encodeToString(PeerEvent.serializer(), PeerEvent.React(id, reactionJson(null), 7))
        assertEquals(JsonNull, Json.parseToJsonElement(json).jsonObject["emoji"])
        val back = wire.decodeFromString(PeerEvent.serializer(), json) as PeerEvent.React
        assertNull(reactionOf(back.emoji))
        assertEquals("👍", reactionOf((wire.decodeFromString(PeerEvent.serializer(), wire.encodeToString(PeerEvent.serializer(), PeerEvent.React(id, reactionJson("👍"), 8))) as PeerEvent.React).emoji))
        // Always in a batch, even alone, so an app that doesn't know it skips it instead of answering 400.
        assertTrue(PeerEvent.React(id, reactionJson("👍"), 8).alwaysBatched)
        assertFalse(PeerEvent.Delete(id).alwaysBatched)
    }

    // What an older app does with a reaction: the same as this one does with news it doesn't know — skips that piece,
    // keeps the rest of the batch.
    @Test
    fun aBatchSkipsPiecesItCantReadAndKeepsTheRest() {
        val batch = wire.decodeFromString(
            PeerEvent.serializer(),
            """{"type":"batch","events":[
                {"type":"something:newer","messageId":"$id"},
                {"type":"react","messageId":"$id","emoji":"👍","at":5},
                {"type":"react","messageId":"$id","at":6},
                {"type":"delete"},
                {"type":"batch","events":[]},
                {"type":"delete","messageId":"$id"}
            ]}""",
        ) as PeerEvent.Batch
        val items = batchItems(batch)
        assertEquals(3, items.size)
        assertEquals("👍", reactionOf((items[0] as PeerEvent.React).emoji))
        // A removal with its emoji left out reads as a removal.
        assertNull(reactionOf((items[1] as PeerEvent.React).emoji))
        assertEquals(PeerEvent.Delete(id), items[2])
        assertEquals(6, Json.parseToJsonElement(wire.encodeToString(PeerEvent.serializer(), batch)).jsonObject["events"]!!.jsonArray.size)
    }

    // A guest reacts to any message in their own chat (either side's) that's still there, with one emoji or none.
    @Test
    fun aGuestReactsOnlyInTheirOwnChatToMessagesStillThere() {
        val chat = guestChatId("guest1")
        val m = Message(id, chat, "self", "Phone", 1, "hi", null, delivered = true)
        assertTrue(Guests.mayReact(m, chat, "👍"))
        assertTrue("taking it back", Guests.mayReact(m, chat, null))
        assertTrue("their own message too", Guests.mayReact(m.copy(senderId = "guest1"), chat, "😂"))
        assertFalse("another guest's chat", Guests.mayReact(m.copy(chatId = guestChatId("guest2")), chat, "👍"))
        assertFalse("deleted for everyone", Guests.mayReact(m.copy(deleted = true), chat, "👍"))
        assertFalse("not here", Guests.mayReact(null, chat, "👍"))
        assertFalse("words, not an emoji", Guests.mayReact(m, chat, "lol"))
    }
}
