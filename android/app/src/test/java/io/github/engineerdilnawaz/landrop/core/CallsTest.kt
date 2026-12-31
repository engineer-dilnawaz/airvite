package io.github.engineerdilnawaz.landrop.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CallsTest {
    /** Virtual time: waits finish only when the test moves the clock on. */
    private class Clock {
        var now = 0L
        private val sleepers = mutableListOf<Pair<Long, CompletableDeferred<Unit>>>()
        suspend fun wait(ms: Long) { val d = CompletableDeferred<Unit>(); sleepers += (now + ms) to d; d.await() }
        fun advance(ms: Long) {
            now += ms
            val due = sleepers.filter { it.first <= now }
            sleepers.removeAll(due)
            due.forEach { it.second.complete(Unit) }
        }
    }

    private class FakeMedia : CallMedia {
        override val connected = MutableStateFlow(false)
        var closed = false
        var muted = false
        var accepted: String? = null
        override suspend fun offer() = "offer-sdp"
        override suspend fun answer(remoteOffer: String) = "answer-to-$remoteOffer"
        override suspend fun accept(remoteAnswer: String) { accepted = remoteAnswer }
        var restarts = 0
        override suspend fun restart(): String { restarts++; return "restart-sdp-$restarts" }
        override fun mute(on: Boolean) { muted = on }
        override fun close() { closed = true }
    }

    private val scope = CoroutineScope(Dispatchers.Unconfined + SupervisorJob())
    private val clock = Clock()
    private val medias = mutableListOf<FakeMedia>()
    private val sent = mutableListOf<Pair<String, PeerEvent.Call>>()
    private var sendWorks = true

    private fun calls(self: String = "b", ids: Iterator<String> = generateSequence(1) { it + 1 }.map { "call$it" }.iterator()) = Calls(
        selfId = { self },
        media = { FakeMedia().also { medias += it } },
        send = { to, e -> sent += to to e; sendWorks },
        scope = scope,
        now = { clock.now },
        wait = clock::wait,
        newId = { ids.next() },
    )

    private fun steps() = sent.map { it.second.step }

    @After fun done() = scope.cancel()

    /** The ordinary call: ring, pick up, talk. If this breaks no call ever connects. */
    @Test fun ringAcceptActive() {
        val c = calls()
        assertTrue(c.start("peer"))
        assertEquals(PeerEvent.Call("call1", "offer", "offer-sdp"), sent.single().second)
        c.heard("peer", PeerEvent.Call("call1", "ringing"))
        assertEquals(CallState.Outgoing("peer", "call1", ringing = true), c.state.value)
        clock.now = 5_000
        c.heard("peer", PeerEvent.Call("call1", "answer", "their-sdp"))
        assertEquals(CallState.Connecting("peer", "call1"), c.state.value)
        assertEquals("their-sdp", medias.single().accepted)
        medias.single().connected.value = true
        assertEquals(CallState.Active("peer", "call1", 5_000, muted = false), c.state.value)
        // The 45 seconds were for picking up: a call that's talking doesn't time out.
        clock.advance(60_000)
        assertTrue(c.state.value is CallState.Active)
    }

    /**
     * The sound's process crashed mid-call: the call is over at once (not after 10 s of silence), the other phone is told,
     * and a sound from an older call going away never ends the current one.
     */
    @Test fun soundLostEndsOnlyItsOwnCall() {
        val c = calls()
        c.start("peer")
        c.heard("peer", PeerEvent.Call("call1", "answer", "their-sdp"))
        medias.single().connected.value = true
        c.mediaLost(FakeMedia())
        assertTrue(c.state.value is CallState.Active)
        c.mediaLost(medias.single())
        assertEquals(CallState.Ended("peer", "call1", CallEnd.Failed), c.state.value)
        assertEquals("end", steps().last())
    }

    /** The callee's side: pick up answers with our SDP, so the caller's phone can connect. */
    @Test fun incomingAccept() {
        val c = calls()
        c.heard("peer", PeerEvent.Call("x", "offer", "o"))
        assertEquals(CallState.Incoming("peer", "x"), c.state.value)
        assertEquals("ringing", steps().single())
        assertTrue(c.accept())
        assertEquals(PeerEvent.Call("x", "answer", "answer-to-o"), sent.last().second)
        medias.single().connected.value = true
        assertTrue(c.state.value is CallState.Active)
    }

    /** Declining must tell the caller, or their phone keeps ringing for 45 seconds. */
    @Test fun decline() {
        val c = calls()
        c.heard("peer", PeerEvent.Call("x", "offer", "o"))
        c.decline()
        assertEquals(listOf("ringing", "decline"), steps())
        assertEquals(CallState.Ended("peer", "x", CallEnd.Declined), c.state.value)
        clock.advance(2_000)
        assertEquals(CallState.Idle, c.state.value)
        // And the caller's side shows it was turned down.
        val caller = calls()
        caller.start("peer")
        caller.heard("peer", PeerEvent.Call("call1", "decline"))
        assertEquals(CallEnd.Declined, (caller.state.value as CallState.Ended).reason)
        assertTrue(medias.last().closed)
    }

    /** One call at a time: a second caller hears busy instead of breaking the call in progress. */
    @Test fun busyWhenInACall() {
        val c = calls()
        c.start("peer")
        c.heard("other", PeerEvent.Call("y", "offer", "o"))
        assertEquals("other" to PeerEvent.Call("y", "busy"), sent.last())
        assertEquals(CallState.Outgoing("peer", "call1", ringing = false), c.state.value)
        assertFalse(c.start("someone"))
        // The caller who got busy sees why.
        c.heard("peer", PeerEvent.Call("call1", "busy"))
        assertEquals(CallEnd.Busy, (c.state.value as CallState.Ended).reason)
    }

    /** Nobody picks up: the caller gives up after 45 s and tells the callee, so their phone stops ringing too. */
    @Test fun noAnswer() {
        val c = calls()
        c.start("peer")
        // Their phone rings on, saying so every few seconds.
        repeat(14) { clock.advance(Calls.RINGING_EVERY_MS); c.heard("peer", PeerEvent.Call("call1", "ringing")) }
        clock.advance(44_999 - 14 * Calls.RINGING_EVERY_MS)
        assertTrue(c.state.value is CallState.Outgoing)
        clock.advance(1)
        assertEquals(CallState.Ended("peer", "call1", CallEnd.NoAnswer), c.state.value)
        assertEquals("end", steps().last())
        assertTrue(medias.single().closed)
    }

    /** An unanswered incoming call becomes missed, so it can be shown as such and the caller stops waiting. */
    @Test fun incomingMissed() {
        val c = calls()
        c.heard("peer", PeerEvent.Call("x", "offer", "o"))
        clock.advance(45_000)
        assertEquals(CallState.Ended("peer", "x", CallEnd.Missed), c.state.value)
        assertEquals("end", steps().last())
    }

    /** They hang up before it's picked up here: shown (and told to Android) as missed, not as a call that ended. */
    @Test fun callerGivesUpIsMissed() {
        val c = calls()
        c.heard("peer", PeerEvent.Call("x", "offer", "o"))
        c.heard("peer", PeerEvent.Call("x", "end"))
        assertEquals(CallState.Ended("peer", "x", CallEnd.Missed), c.state.value)
        assertEquals(listOf("ringing"), steps())
    }

    /** Both call at once, the smaller id: keeps its own call and ignores theirs, or both would drop and nothing connects. */
    @Test fun glareSmallerKeeps() {
        val c = calls(self = "a")
        c.start("b")
        c.heard("b", PeerEvent.Call("theirs", "offer", "o"))
        assertEquals(CallState.Outgoing("b", "call1", ringing = false), c.state.value)
        assertEquals(listOf("offer"), steps())
        assertFalse(medias.single().closed)
    }

    /** Both call at once, the larger id: drops its own call without saying end and picks up theirs. */
    @Test fun glareLargerYields() {
        val c = calls(self = "c")
        c.start("b")
        c.heard("b", PeerEvent.Call("theirs", "offer", "o"))
        assertTrue(medias.first().closed)
        assertEquals(CallState.Connecting("b", "theirs"), c.state.value)
        assertEquals(listOf("offer", "ringing", "answer"), steps())
        // Its own dropped call's timer mustn't end the call it picked up (connected, so the 15 s connect limit is out of it).
        medias.last().connected.value = true
        clock.advance(45_000)
        assertTrue(c.state.value is CallState.Active)
    }

    /** The other side hanging up must end the call here and free the microphone. */
    @Test fun remoteEnd() {
        val c = calls()
        c.start("peer")
        c.heard("peer", PeerEvent.Call("call1", "answer", "s"))
        medias.single().connected.value = true
        c.heard("peer", PeerEvent.Call("call1", "end"))
        assertEquals(CallEnd.RemoteEnded, (c.state.value as CallState.Ended).reason)
        assertTrue(medias.single().closed)
        assertEquals(listOf("offer"), steps())
    }

    /** A late step from an older call, or from a phone not in the call, must not end or change this one. */
    @Test fun staleIdIgnored() {
        val c = calls()
        c.start("peer")
        c.heard("peer", PeerEvent.Call("old", "end"))
        c.heard("peer", PeerEvent.Call("old", "answer", "s"))
        c.heard("intruder", PeerEvent.Call("call1", "end"))
        assertEquals(CallState.Outgoing("peer", "call1", ringing = false), c.state.value)
    }

    /** Mute reaches the sound itself, not just the screen, or the other side still hears you. */
    @Test fun mute() {
        val c = calls()
        c.heard("peer", PeerEvent.Call("x", "offer", "o"))
        c.accept()
        medias.single().connected.value = true
        c.mute(true)
        assertTrue(medias.single().muted)
        assertTrue((c.state.value as CallState.Active).muted)
        c.mute(false)
        assertFalse(medias.single().muted)
    }

    /**
     * A Wi-Fi blip mid-call: both screens say Reconnecting instead of the clock, and the call goes on when the voices are
     * back; only [Calls.LOST_MS] without them ends it, told to the other phone.
     */
    @Test fun connectionLost() {
        val c = calls()
        c.heard("peer", PeerEvent.Call("x", "offer", "o"))
        c.accept()
        val m = medias.single()
        m.connected.value = true
        m.connected.value = false
        assertEquals(true, (c.state.value as CallState.Active).reconnecting)
        clock.advance(20_000)
        m.connected.value = true
        assertEquals(false, (c.state.value as CallState.Active).reconnecting)
        clock.advance(40_000)
        assertTrue(c.state.value is CallState.Active)
        m.connected.value = false
        clock.advance(Calls.LOST_MS)
        assertEquals(CallEnd.Failed, (c.state.value as CallState.Ended).reason)
        assertEquals("end", steps().last())
    }

    /**
     * While reconnecting, only the phone that placed the call asks for a way through again (both asking at once would
     * cross), every few seconds; the other answers each ask on the same call.
     */
    @Test fun callerAsksForAWayThroughAgain() {
        val c = calls()
        c.start("peer")
        c.heard("peer", PeerEvent.Call("call1", "answer", "their-sdp"))
        val m = medias.single()
        m.connected.value = true
        m.connected.value = false
        clock.advance(Calls.RESTART_EVERY_MS)
        assertEquals(PeerEvent.Call("call1", "reoffer", "restart-sdp-1"), sent.last().second)
        clock.advance(Calls.RESTART_EVERY_MS)
        assertEquals(2, m.restarts)
        c.heard("peer", PeerEvent.Call("call1", "reanswer", "their-new-sdp"))
        assertEquals("their-new-sdp", m.accepted)
        m.connected.value = true
        clock.advance(Calls.RESTART_EVERY_MS * 3)
        assertEquals("no more asks once through", 2, m.restarts)

        val callee = calls(self = "z")
        sent.clear()
        callee.heard("peer", PeerEvent.Call("y", "offer", "o"))
        callee.accept()
        val cm = medias.last()
        cm.connected.value = true
        cm.connected.value = false
        clock.advance(Calls.RESTART_EVERY_MS * 2)
        assertEquals(0, cm.restarts)
        callee.heard("peer", PeerEvent.Call("y", "reoffer", "new-offer"))
        assertEquals(PeerEvent.Call("y", "reanswer", "answer-to-new-offer"), sent.last().second)
    }

    /** An offer nobody takes: they're away, said at once rather than ringing for 45 s into nothing. */
    @Test fun offerNotSent() {
        sendWorks = false
        val c = calls()
        c.start("peer")
        assertEquals(CallEnd.Away, (c.state.value as CallState.Ended).reason)
    }

    /**
     * Their phone leaves the Wi-Fi while it rings (or it took the offer and went before ringing): its "ringing" stops,
     * and the caller hears it's away within [Calls.AWAY_MS] instead of "Ringing…" for 45 s.
     */
    @Test fun calleeGoneWhileRinging() {
        val c = calls()
        c.start("peer")
        c.heard("peer", PeerEvent.Call("call1", "ringing"))
        clock.advance(Calls.RINGING_EVERY_MS)
        c.heard("peer", PeerEvent.Call("call1", "ringing"))
        clock.advance(Calls.AWAY_MS - 1)
        assertTrue(c.state.value is CallState.Outgoing)
        clock.advance(1)
        assertEquals(CallState.Ended("peer", "call1", CallEnd.Away), c.state.value)
        assertEquals("end", steps().last())
        assertTrue(medias.single().closed)

        val d = calls(ids = listOf("call2").iterator())
        clock.advance(ENDED_WAIT)
        d.start("peer")
        clock.advance(Calls.AWAY_MS)
        assertEquals(CallEnd.Away, (d.state.value as CallState.Ended).reason)
    }

    /**
     * A ringing phone says so every few seconds, and still while it makes its answer (which can take seconds), so the
     * caller never takes a pick-up for gone; once the answer is out it stops.
     */
    @Test fun ringingPhoneKeepsSayingSo() {
        val c = calls()
        c.heard("peer", PeerEvent.Call("x", "offer", "o"))
        repeat(3) { clock.advance(Calls.RINGING_EVERY_MS) }
        assertEquals(List(4) { "ringing" }, steps())
        c.accept()
        assertEquals("answer", steps().last())
        clock.advance(Calls.RINGING_EVERY_MS * 3)
        assertEquals("answer", steps().last())
    }

    /** Picked up here with the caller gone, or this phone off the Wi-Fi: the answer can't go, so the call is away. */
    @Test fun answerNotSentIsAway() {
        val c = calls()
        c.heard("peer", PeerEvent.Call("x", "offer", "o"))
        sendWorks = false
        c.accept()
        assertEquals(CallEnd.Away, (c.state.value as CallState.Ended).reason)
    }

    /** Picked up but the voices never get through (a firewall, a lost answer): over in 15 s, not "Connecting…" forever. */
    @Test fun connectingTimesOut() {
        val c = calls()
        c.heard("peer", PeerEvent.Call("x", "offer", "o"))
        c.accept()
        clock.advance(14_000)
        assertTrue(c.state.value is CallState.Connecting)
        clock.advance(1_000)
        assertEquals(CallEnd.Failed, (c.state.value as CallState.Ended).reason)
        assertEquals("end", steps().last())
        // Through in time, the clock no longer runs: a talking call isn't cut at 15 s.
        clock.advance(ENDED_WAIT)
        val d = calls(ids = listOf("call9").iterator())
        d.start("peer")
        d.heard("peer", PeerEvent.Call("call9", "answer", "a"))
        medias.last().connected.value = true
        clock.advance(30_000)
        assertTrue(d.state.value is CallState.Active)
    }

    private companion object { const val ENDED_WAIT = Calls.ENDED_MS }
}
