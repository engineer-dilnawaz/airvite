package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What a browser guest's page can't make this phone do, whatever it sends. As the laptop's guests.ts mayResume and
 * reportAllowed (apps/lan-server/test/guests.test.ts "what a guest can't do").
 */
class GuestRulesTest {
    private val guest = "a".repeat(32)
    private val chat = guestChatId(guest)
    private fun file(senderId: String = guest, stopped: Boolean = true, size: Long = 100, deleted: Boolean = false) =
        Message("m1", chat, senderId, "Guest", 1, null, null, delivered = true, attachment = Attachment("a.bin", size, "application/octet-stream", null, "live", stopped = stopped), deleted = deleted)

    // A guest re-offering the phone's own stopped file's id must not un-stop it: /g/file would serve it again.
    @Test
    fun onlyTheirOwnStoppedFileCanBeSharedAgain() {
        assertTrue(Guests.mayResume(file(), chat, guest, 100))
        assertFalse(Guests.mayResume(file(senderId = "self"), chat, guest, 100))
        assertFalse(Guests.mayResume(file(senderId = "b".repeat(32)), chat, guest, 100))
        assertFalse(Guests.mayResume(file(deleted = true), chat, guest, 100))
        assertFalse(Guests.mayResume(file(), guestChatId("b".repeat(32)), guest, 100))
        assertFalse(Guests.mayResume(file(size = 99), chat, guest, 100))
        assertFalse(Guests.mayResume(file(stopped = false), chat, guest, 100))
        assertFalse(Guests.mayResume(null, chat, guest, 100))
    }

    // One page in a loop mustn't flood the developer's issues.
    @Test
    fun aGuestFilesAFewReportsAnHourAndADaysWorthAtMost() {
        val hour = 3_600_000L
        val now = 100 * hour
        assertTrue(Guests.reportAllowed(List(Guests.REPORTS_PER_HOUR - 1) { now - it }, now))
        assertFalse(Guests.reportAllowed(List(Guests.REPORTS_PER_HOUR) { now - it }, now))
        assertTrue(Guests.reportAllowed(List(Guests.REPORTS_PER_HOUR) { now - hour - it }, now))
        assertFalse(Guests.reportAllowed(List(Guests.REPORTS_PER_DAY) { now - (it + 1) * hour + 1 }, now))
        assertTrue(Guests.reportAllowed(List(Guests.REPORTS_PER_DAY) { now - 25 * hour - it }, now))
    }

    // A guest's reports reach the developer only while the owner's Developer mode is on, and one dropped (mode off, or
    // over the limit) doesn't use up their allowance, so turning the mode on later still takes their next one.
    @Test
    fun aReportIsTakenOnlyInDeveloperModeAndADroppedOneDoesntCount() {
        val now = 1_000_000_000L
        assertNull(Guests.reportTaken(false, emptyList(), now))
        assertEquals(listOf(now), Guests.reportTaken(true, emptyList(), now))
        val full = List(Guests.REPORTS_PER_HOUR) { now - it }
        assertNull(Guests.reportTaken(true, full, now))
        assertEquals(listOf(now - 5, now), Guests.reportTaken(true, listOf(now - 5), now))
    }
}
