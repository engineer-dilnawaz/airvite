package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A browser that lost its saved login arrives with only a fresh invite. Only the owner's pick may hand it a past guest's
 * chat, and then the old login must stop working (a stolen or old browser can't read on); a removed guest is never
 * offered, and anyone not picked is someone new, never an old guest by accident.
 */
class GuestAskTest {
    private val cousin = HostedGuest("a".repeat(32), "old-token", "Cousin", "iPhone", lastSeen = 100, key = "old-key")
    private val friend = HostedGuest("b".repeat(32), "t2", "Friend", "Android", lastSeen = 300, key = "k2")
    private val gone = HostedGuest("c".repeat(32), "", "Removed one", "Mac", lastSeen = 500, removed = true)

    @Test
    fun pastGuestsLeaveOutRemovedOnesAndThoseHereNowNewestFirst() {
        val here = HostedGuest("d".repeat(32), "t", "Here now", "Mac", lastSeen = 900, key = "k")
        val past = Guests.pastGuests(listOf(cousin, friend, gone, here), setOf(here.id))
        assertEquals(listOf(friend.id, cousin.id), past.map { it.id })
    }

    @Test
    fun pickingAPastGuestGivesThemNewSecretsSoTheOldLoginStopsWorking() {
        val (kept, guest) = Guests.settled(listOf(cousin, friend), cousin.id, "Safari new", "iPhone guest", 999, "unused", "new-token", "new-key")
        assertEquals(cousin.id, guest.id)
        assertEquals("Cousin", guest.name)
        assertEquals("new-token", guest.token)
        assertEquals("new-key", guest.key)
        assertEquals(999, guest.lastSeen)
        // Still one of them, not a second Cousin.
        assertEquals(2, kept.size)
        assertFalse(kept.any { it.token == "old-token" || it.key == "old-key" })
    }

    @Test
    fun someoneNewOrARemovedPickIsANewGuest() {
        val (kept, guest) = Guests.settled(listOf(cousin, gone), null, "Chrome", "Android guest", 5, "e".repeat(32), "t", "k")
        assertEquals("e".repeat(32), guest.id)
        assertEquals("Android guest", guest.name)
        assertEquals(3, kept.size)
        // A removed guest can't be brought back this way: their chat stays closed to browsers.
        val (_, notBack) = Guests.settled(listOf(cousin, gone), gone.id, "Chrome", "Android guest", 5, "f".repeat(32), "t", "k")
        assertTrue(notBack.id != gone.id)
    }

    // An owner can't be flooded with sheets: past three open asks, a joiner is simply someone new (never queued).
    @Test
    fun theOwnerIsAskedAboutAtMostThreeBrowsersAtOnce() {
        val past = listOf(cousin)
        for (open in 0 until Guests.MAX_ASKS) assertTrue(Guests.asksOwner(past, open))
        assertEquals(3, Guests.MAX_ASKS)
        assertFalse(Guests.asksOwner(past, Guests.MAX_ASKS))
        // No one to pick from: nothing to ask.
        assertFalse(Guests.asksOwner(emptyList(), 0))
    }

    // A guest list that can't be read must stop every join (and every write) rather than read as empty, which would
    // let the next write forget every guest and hand a past guest's chat to a stranger.
    @Test
    fun aGuestListThatCantBeReadFailsClosed() {
        assertEquals(emptyList<HostedGuest>(), Guests.parsedGuests(null))
        assertEquals(listOf(cousin, gone), Guests.parsedGuests(wire.encodeToString(listOf(cousin, gone))))
        assertNull(Guests.parsedGuests("[{\"id\":"))
        assertNull(Guests.parsedGuests("not json"))
        assertNull(Guests.parsedGuests("{}"))
    }
}
