package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The row a call leaves in the chat: each phone writes its own, so what it says must be this phone's side of the call. */
class CallRecordTest {
    private val out = CallState.Outgoing("p", "c", ringing = true)
    private val inc = CallState.Incoming("p", "c")
    private val connecting = CallState.Connecting("p", "c")
    private fun active(since: Long) = CallState.Active("p", "c", since, muted = false)
    private fun ended(reason: CallEnd) = CallState.Ended("p", "c", reason)

    @Test fun `a call still going leaves no row yet`() {
        // Node writes once, on Ended: a row before that would be written again, or say the wrong thing.
        assertNull(callRecord(listOf(out, connecting, active(0)), 5_000))
    }

    @Test fun `a talked call says how long, from when the voices got through to the end`() {
        // Ringing and connecting aren't talking: the length starts at Active, as WhatsApp's does.
        val r = callRecord(listOf(out, connecting, active(10_000), ended(CallEnd.HungUp)), 10_000 + 192_000)!!
        assertEquals(CallRecord(true, CallOutcome.Talked, 192), r)
        assertEquals("Voice call · 3:12", r.preview)
    }

    @Test fun `a talked call is talked however it ended`() {
        // A line lost after a chat is still a call they had, not "Call failed".
        assertEquals(CallOutcome.Talked, callRecord(listOf(inc, connecting, active(0), ended(CallEnd.Failed)), 1_000)!!.outcome)
    }

    @Test fun `who called comes from the first state, and decides the side the row sits on`() {
        assertTrue(callRecord(listOf(out, ended(CallEnd.NoAnswer)), 0)!!.outgoing)
        assertFalse(callRecord(listOf(inc, ended(CallEnd.Missed)), 0)!!.outgoing)
        // Picked up the moment it came (both calling at once): only an incoming call skips its ringing here.
        assertFalse(callRecord(listOf(connecting, active(0), ended(CallEnd.RemoteEnded)), 0)!!.outgoing)
    }

    @Test fun `an outgoing call not picked up says why, from this phone's side`() {
        fun of(reason: CallEnd) = callRecord(listOf(out, ended(reason)), 0)!!.title
        assertEquals("No answer", of(CallEnd.NoAnswer))
        assertEquals("Declined", of(CallEnd.Declined))
        assertEquals("Busy", of(CallEnd.Busy))
        assertEquals("Call failed", of(CallEnd.Failed))
        // They weren't on the Wi-Fi: not a fault of the call, and it says so.
        assertEquals("Not reachable", of(CallEnd.Away))
        // Hanging up before they answer is giving up on it, not a failure.
        assertEquals("Cancelled", of(CallEnd.HungUp))
    }

    @Test fun `an incoming call not picked up is missed, declined or failed, and only missed counts as unread`() {
        fun of(reason: CallEnd) = callRecord(listOf(inc, ended(reason)), 0)!!
        assertEquals("Missed voice call", of(CallEnd.Missed).title)
        assertTrue(of(CallEnd.Missed).missed)
        assertEquals("Declined", of(CallEnd.Declined).title)
        assertFalse(of(CallEnd.Declined).missed)
        assertEquals("Call failed", of(CallEnd.Failed).title)
        // An outgoing one nobody answered was never missed by this phone's person: it mustn't raise unread.
        assertFalse(callRecord(listOf(out, ended(CallEnd.NoAnswer)), 0)!!.missed)
    }

    @Test fun `what's kept reads back the same, and the unread count's match only finds missed ones`() {
        for (r in listOf(CallRecord(true, CallOutcome.Talked, 3_725), CallRecord(false, CallOutcome.Missed), CallRecord(false, CallOutcome.Declined))) {
            assertEquals(r, CallRecord.decode(r.encode()))
        }
        // Store's unread count matches "in:Missed:" at the start of the column.
        assertTrue(CallRecord(false, CallOutcome.Missed).encode().startsWith("in:Missed:"))
        assertFalse(CallRecord(true, CallOutcome.NoAnswer).encode().startsWith("in:Missed:"))
        // A row it can't read shows as nothing rather than crashing the chat.
        assertNull(CallRecord.decode("garbage"))
        assertNull(CallRecord.decode(null))
    }

    @Test fun `a length reads m colon ss, and h colon mm colon ss from an hour`() {
        assertEquals("0:07", callLength(7))
        assertEquals("3:12", callLength(192))
        assertEquals("1:02:05", callLength(3_725))
    }
}
