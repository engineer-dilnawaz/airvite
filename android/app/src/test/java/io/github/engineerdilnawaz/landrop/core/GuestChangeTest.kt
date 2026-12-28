package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A browser guest may change or take back only their own words, as anyone in the app may: an edit any time, a delete
 * for everyone within two days. The phone's own messages, another chat's, anything already deleted (or older, to
 * delete) stay exactly as said, whatever a page sends. As the laptop's guests.ts mayChange.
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
        // Right at the limit still counts for a delete.
        assertTrue(Guests.mayChange(said(at = now - DELETE_FOR_EVERYONE_MS), chat, guest, now, edit = false))
    }

    @Test
    fun anEditHasNoTimeLimitButADeleteForEveryoneDoes() {
        val old = said(at = now - 5 * DELETE_FOR_EVERYONE_MS)
        assertTrue(Guests.mayChange(old, chat, guest, now, edit = true))
        assertFalse(Guests.mayChange(old, chat, guest, now, edit = false))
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
