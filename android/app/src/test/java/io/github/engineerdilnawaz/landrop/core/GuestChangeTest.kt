package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A browser guest may change or take back only their own words, and only for as long as anyone in the app may (two
 * days): the phone's own messages, another chat's, anything older or already deleted stay exactly as said, whatever a
 * page sends. As the laptop's guests.ts mayChange.
 */
class GuestChangeTest {
    private val guest = "a".repeat(32)
    private val chat = guestChatId(guest)
    private val now = 10L * DELETE_FOR_EVERYONE_MS
    private fun said(senderId: String = guest, chatId: String = chat, at: Long = now - 1000, text: String? = "hi", file: Boolean = false, deleted: Boolean = false) =
        Message("m1", chatId, senderId, "Guest", at, text, null, delivered = true, attachment = if (file) Attachment("a.jpg", 1, "image/jpeg", null, "live") else null, deleted = deleted)

    @Test
    fun theirOwnRecentWordsCanBeEditedAndDeleted() {
        assertTrue(Guests.mayChange(said(), chat, guest, now, edit = true))
        assertTrue(Guests.mayChange(said(), chat, guest, now, edit = false))
        // Right at the limit still counts.
        assertTrue(Guests.mayChange(said(at = now - DELETE_FOR_EVERYONE_MS), chat, guest, now, edit = true))
    }

    @Test
    fun thePhonesOwnAnotherChatsAnOldOneOrADeletedOneNever() {
        assertFalse(Guests.mayChange(said(senderId = "self"), chat, guest, now, edit = false))
        assertFalse(Guests.mayChange(said(chatId = guestChatId("b".repeat(32))), chat, guest, now, edit = false))
        assertFalse(Guests.mayChange(said(at = now - DELETE_FOR_EVERYONE_MS - 1), chat, guest, now, edit = false))
        assertFalse(Guests.mayChange(said(deleted = true, text = null), chat, guest, now, edit = false))
        assertFalse(Guests.mayChange(null, chat, guest, now, edit = false))
    }

    @Test
    fun aFileCanBeDeletedButNotEdited() {
        val file = said(text = null, file = true)
        assertTrue(Guests.mayChange(file, chat, guest, now, edit = false))
        assertFalse(Guests.mayChange(file, chat, guest, now, edit = true))
    }
}
