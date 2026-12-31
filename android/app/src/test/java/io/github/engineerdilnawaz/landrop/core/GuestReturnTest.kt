package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A QR seen once may be reused for ten minutes by anyone in the room; after that a stranger who photographed it must not
 * get in (nor make the owner answer a question), but the guest who joined with it, whose browser lost its login, may come
 * back by their pass for 30 days, across a restart of this phone, and never after. Same rules as the laptop's.
 */
class GuestReturnTest {
    private val pass = Guests.passHash("P".repeat(43))!!
    private val known = HostedGuest("a".repeat(32), "t", "Cousin", "iPhone", lastSeen = 100, key = "k", pass = pass)
    private val friend = HostedGuest("b".repeat(32), "t2", "Friend", "Android", lastSeen = 300, key = "k2")
    private val made = 1_000_000L
    private val invite = KeptInvite("i".repeat(22), "k".repeat(43), made, made + 10 * 60_000L)

    /** Whether a hello on [invite] at `now` carrying `pass` gets in, as admit decides once the box opened. */
    private fun joins(now: Long, pass: String?): Boolean {
        val open = Guests.inviteOpenTo(invite, now) ?: return false
        return Guests.admits(open, Guests.whoJoins(listOf(known, friend), pass, emptySet(), 0))
    }

    @Test
    fun aFreshInviteLetsAnyoneInAsBefore() {
        assertEquals(Guests.InviteOpen.ANYONE, Guests.inviteOpenTo(invite, made + 60_000))
        assertTrue(joins(made + 60_000, null))
        assertTrue(joins(made + 60_000, Guests.passHash("N".repeat(43))))
    }

    @Test
    fun pastTenMinutesOnlyAGuestKnownByTheirPassGetsBackIn() {
        val later = made + 11 * 60_000L
        assertEquals(Guests.InviteOpen.KNOWN, Guests.inviteOpenTo(invite, later))
        assertTrue(joins(later, pass))
        // A stranger's pass, or none: refused, never an ask to the owner even though past guests exist.
        assertFalse(joins(later, Guests.passHash("N".repeat(43))))
        assertFalse(joins(later, null))
        // A removed guest's pass is forgotten with them, so it can't reopen an old invite either.
        val gone = known.copy(removed = true, token = "", key = "")
        assertFalse(Guests.admits(Guests.InviteOpen.KNOWN, Guests.whoJoins(listOf(gone), pass, emptySet(), 0)))
    }

    @Test
    fun past30DaysEvenAKnownGuestNeedsAFreshQr() {
        assertNull(Guests.inviteOpenTo(invite, made + Guests.RETURN_MS))
        assertFalse(joins(made + Guests.RETURN_MS + 1, pass))
        assertNull(Guests.inviteOpenTo(null, made))
    }

    @Test
    fun keptInvitesReloadAfterARestartAgeOutAndNeverPileUp() {
        val now = 10 * Guests.RETURN_MS
        fun j(n: Int, at: Long) = KeptInvite("id$n", "k", at, at + 10 * 60_000L)
        val many = (0 until Guests.MAX_INVITES + 5).map { j(it, now - it) } + j(999, now - Guests.RETURN_MS)
        val kept = Guests.keptInvites(many, now)
        assertEquals(Guests.MAX_INVITES, kept.size)
        assertEquals("id0", kept.first().id)
        assertTrue(kept.none { it.id == "id999" })
        // What's written is what's read back after a restart, byte for byte.
        assertEquals(kept, Guests.parsedInvites(wire.encodeToString(kept)))
        // A damaged list costs only known guests' returns: never a crash.
        assertEquals(emptyList<KeptInvite>(), Guests.parsedInvites("{not json"))
        assertEquals(emptyList<KeptInvite>(), Guests.parsedInvites(null))
    }

    @Test
    fun theSiteLinkNamesThisPhoneAsTheLaptopDoes() {
        val direct = "http://192.168.0.5:4545/g#i=${"A".repeat(22)}&k=${"B".repeat(43)}"
        val base = "https://airvite.vercel.app/g#h=192.168.0.5:4545&i=${"A".repeat(22)}&k=${"B".repeat(43)}&g=G"
        assertEquals("$base&n=Sayyam%27s%20Pixel", Guests.siteLink(direct, "G", "Sayyam's Pixel"))
        assertEquals("$base&n=${"x".repeat(40)}", Guests.siteLink(direct, "G", "x".repeat(50)))
        assertEquals("$base&n=%20Pixel", Guests.siteLink(direct, "G", "\uD800 Pixel"))
        assertEquals(base, Guests.siteLink(direct, "G", ""))
    }
}
