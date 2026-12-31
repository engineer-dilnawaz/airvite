package io.github.engineerdilnawaz.landrop.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** The switch for voice calls (Settings → Chats), off until it's turned on: a test for now. */
const val CALLS_TEST_SETTING = "calls_test"
/** Developer mode's test switches for a call's sound: the voice marked as voice for the router, and Wi-Fi's low-latency mode. */
const val CALL_DSCP_SETTING = "call_dscp"
const val CALL_LOW_LATENCY_SETTING = "call_low_latency"

/** Why a call ended. */
/**
 * Why a call ended. `Away`: the other phone stopped answering before the call was picked up (off the Wi-Fi, or this one
 * is), so it couldn't go through.
 */
enum class CallEnd { HungUp, Declined, Busy, NoAnswer, Missed, Failed, RemoteEnded, Away }

/** Where this phone's one call is. `peer` is the other phone's device id, `id` the call's. */
sealed interface CallState {
    data object Idle : CallState
    /** Calling them; `ringing` once their phone said it rings. */
    data class Outgoing(val peer: String, val id: String, val ringing: Boolean) : CallState
    data class Incoming(val peer: String, val id: String) : CallState
    /** Picked up, the voices not through yet. */
    data class Connecting(val peer: String, val id: String) : CallState
    /** Talking; `reconnecting` while the voices aren't getting through and the phones try to find each other again. */
    data class Active(val peer: String, val id: String, val since: Long, val muted: Boolean, val reconnecting: Boolean = false) : CallState
    /** Shown for a moment, then back to [Idle]. */
    data class Ended(val peer: String, val id: String, val reason: CallEnd) : CallState
}

/**
 * The sound of a call: what carries the voices once the two phones have swapped their SDP. The offer and answer are
 * whole (no trickled candidates), so one step each way is enough. `connected` says whether the voices get through now.
 */
interface CallMedia {
    suspend fun offer(): String
    suspend fun answer(remoteOffer: String): String
    suspend fun accept(remoteAnswer: String)
    /** A new offer that looks for a way through again (an ICE restart), for a call whose voices stopped getting through. */
    suspend fun restart(): String
    fun mute(on: Boolean)
    fun close()
    val connected: Flow<Boolean>
}

/**
 * Voice calls between two paired phones, one at a time. The steps go over the paired channel, sealed (Paired.sendCall),
 * and are never kept: a call nobody picks up in 45 seconds is over. When both phones call each other at once, the one
 * whose id sorts first keeps its call and the other picks it up instead of its own.
 */
class Calls(
    private val selfId: () -> String,
    /** The sound for a call with this paired phone. */
    private val media: (peer: String) -> CallMedia,
    private val send: suspend (deviceId: String, event: PeerEvent.Call) -> Boolean,
    private val scope: CoroutineScope,
    private val now: () -> Long = System::currentTimeMillis,
    private val wait: suspend (Long) -> Unit = { delay(it) },
    private val newId: () -> String = { java.util.UUID.randomUUID().toString() },
) {
    private val _state = MutableStateFlow<CallState>(CallState.Idle)
    val state: StateFlow<CallState> = _state

    private val lock = Any()
    private var sound: CallMedia? = null
    private var remoteOffer: String? = null
    /** The 45 seconds to be picked up. */
    private var ring: Job? = null
    /** The caller's wait for the next "ringing": none for [AWAY_MS] and the other phone is gone. */
    private var away: Job? = null
    /** The callee's "ringing", said every [RINGING_EVERY_MS] until its answer is out, so the caller knows it's still there. */
    private var beat: Job? = null
    private var watch: Job? = null
    /** The 15 seconds a picked-up call has for the voices to get through. */
    private var connect: Job? = null
    /** The [LOST_MS] a lost connection has to come back, and the tries to bring it back. */
    private var lost: Job? = null
    /** This phone placed the current call: it's the one that asks for a way through again, so both never ask at once. */
    private var caller = false

    /** Call this paired phone; false when there's a call already. */
    fun start(peer: String): Boolean {
        val id = newId()
        val m = synchronized(lock) {
            if (!free()) return false
            media(peer).also { sound = it; caller = true; _state.value = CallState.Outgoing(peer, id, ringing = false) }
        }
        watch(id, m)
        ring = scope.launch { wait(RING_MS); end(id, CallEnd.NoAnswer, say = "end") }
        scope.launch {
            val sdp = attempt { m.offer() }
            when {
                sdp == null -> end(id, CallEnd.Failed, say = null)
                // Nobody took it: the phone isn't there (or this one isn't on the Wi-Fi).
                !send(peer, PeerEvent.Call(id, "offer", sdp)) -> end(id, CallEnd.Away, say = null)
                else -> synchronized(lock) { if (_state.value.let { it is CallState.Outgoing && it.id == id }) expectRinging(id) }
            }
        }
        return true
    }

    /** A call step from a paired phone. Steps for another call than this one are ignored. */
    fun heard(from: String, event: PeerEvent.Call) {
        when (event.step) {
            "offer" -> heardOffer(from, event)
            "ringing" -> synchronized(lock) {
                val s = _state.value
                if (s is CallState.Outgoing && s.id == event.id && s.peer == from) {
                    _state.value = s.copy(ringing = true)
                    expectRinging(event.id)
                }
            }
            "answer" -> {
                val sdp = event.sdp ?: return
                val m = synchronized(lock) {
                    val s = _state.value
                    if (s !is CallState.Outgoing || s.id != event.id || s.peer != from) return
                    ring?.cancel(); away?.cancel(); away = null
                    _state.value = CallState.Connecting(from, event.id)
                    connecting(event.id)
                    sound
                } ?: return
                scope.launch { if (attempt { m.accept(sdp) } == null) end(event.id, CallEnd.Failed, say = "end") }
            }
            "decline" -> if (peerOf(event.id) == from) end(event.id, CallEnd.Declined, say = null)
            "busy" -> if (peerOf(event.id) == from) end(event.id, CallEnd.Busy, say = null)
            // They gave up while it rang here: a missed call for this phone, not one that was talked and ended.
            // Finding a way through again after the voices stopped: their new offer, answered on the same call.
            "reoffer" -> {
                val sdp = event.sdp ?: return
                val m = synchronized(lock) { (_state.value as? CallState.Active)?.takeIf { it.id == event.id && it.peer == from }?.let { sound } } ?: return
                scope.launch { attempt { m.answer(sdp) }?.let { send(from, PeerEvent.Call(event.id, "reanswer", it)) } }
            }
            "reanswer" -> {
                val sdp = event.sdp ?: return
                val m = synchronized(lock) { (_state.value as? CallState.Active)?.takeIf { it.id == event.id && it.peer == from }?.let { sound } } ?: return
                scope.launch { attempt { m.accept(sdp) } }
            }
            "end" -> if (peerOf(event.id) == from) end(event.id, if (_state.value is CallState.Incoming) CallEnd.Missed else CallEnd.RemoteEnded, say = null)
        }
    }

    /** Pick up the call that's ringing here. */
    fun accept(): Boolean {
        val (s, m, offer) = synchronized(lock) {
            val s = _state.value as? CallState.Incoming ?: return false
            val offer = remoteOffer ?: return false
            ring?.cancel()
            val m = media(s.peer).also { sound = it }
            _state.value = CallState.Connecting(s.peer, s.id)
            connecting(s.id)
            Triple(s, m, offer)
        }
        watch(s.id, m)
        scope.launch {
            val sdp = attempt { m.answer(offer) }
            when {
                sdp == null -> end(s.id, CallEnd.Failed, say = "end")
                // The caller can't be reached: it's gone, or this phone is off the Wi-Fi.
                !send(s.peer, PeerEvent.Call(s.id, "answer", sdp)) -> end(s.id, CallEnd.Away, say = "end")
                // The answer is there: the caller no longer waits on "ringing".
                else -> synchronized(lock) { if (idOf(_state.value) == s.id) { beat?.cancel(); beat = null } }
            }
        }
        return true
    }

    /** Turn down the call that's ringing here. */
    fun decline() {
        val s = _state.value as? CallState.Incoming ?: return
        end(s.id, CallEnd.Declined, say = "decline")
    }

    /** End the call, whatever step it's at. */
    fun hangUp() {
        val id = idOf(_state.value) ?: return
        end(id, CallEnd.HungUp, say = "end")
    }

    /** Call `m`'s sound is gone for good (its process ended): if it's this call's, the call is over now, not after a silence. */
    fun mediaLost(m: CallMedia) {
        val id = synchronized(lock) { if (sound !== m) return; idOf(_state.value) } ?: return
        end(id, CallEnd.Failed, say = "end")
    }

    fun mute(on: Boolean) {
        synchronized(lock) {
            val s = _state.value as? CallState.Active ?: return
            sound?.mute(on)
            _state.value = s.copy(muted = on)
        }
    }

    private fun heardOffer(from: String, event: PeerEvent.Call) {
        val sdp = event.sdp ?: return
        synchronized(lock) {
            val s = _state.value
            if (s is CallState.Outgoing && s.peer == from) {
                // Both called at once: the smaller id keeps its call; the other drops its own, unsaid, and picks this one up.
                if (selfId() < from) return
                drop()
                take(from, event.id, sdp)
            } else if (!free()) {
                scope.launch { send(from, PeerEvent.Call(event.id, "busy")) }
                return
            } else {
                take(from, event.id, sdp)
                ring = scope.launch { wait(RING_MS); end(event.id, CallEnd.Missed, say = "end") }
                return
            }
        }
        accept()
    }

    /** Free for a new call: none, or one that just ended and is only still shown. */
    private fun free() = _state.value.let { it is CallState.Idle || it is CallState.Ended }

    private fun take(from: String, id: String, sdp: String) {
        remoteOffer = sdp
        caller = false
        _state.value = CallState.Incoming(from, id)
        beat = scope.launch { while (true) { send(from, PeerEvent.Call(id, "ringing")); wait(RINGING_EVERY_MS) } }
    }

    /** The other phone said it's ringing (or the offer reached it): it has [AWAY_MS] to say so again. Holding the lock. */
    private fun expectRinging(id: String) {
        away?.cancel()
        away = scope.launch { wait(AWAY_MS); end(id, CallEnd.Away, say = "end") }
    }

    /** Lets go of the current call's timers and sound. */
    private fun drop() {
        ring?.cancel(); away?.cancel(); beat?.cancel(); watch?.cancel(); lost?.cancel(); connect?.cancel()
        ring = null; away = null; beat = null; watch = null; lost = null; connect = null
        sound?.close(); sound = null
        remoteOffer = null
    }

    /**
     * Follows whether the voices get through: through → Active. Lost once Active → "Reconnecting" on both screens, the
     * caller asking for a way through again every few seconds; back → talking on; still lost after [LOST_MS] → over.
     */
    private fun watch(id: String, m: CallMedia) {
        watch = scope.launch {
            m.connected.collect { up ->
                synchronized(lock) {
                    val s = _state.value
                    if (idOf(s) != id) return@synchronized
                    if (up) {
                        lost?.cancel(); lost = null
                        if (s is CallState.Connecting) {
                            connect?.cancel(); connect = null
                            _state.value = CallState.Active(s.peer, id, now(), muted = false)
                        } else if (s is CallState.Active && s.reconnecting) _state.value = s.copy(reconnecting = false)
                    } else if (s is CallState.Active && lost == null) {
                        _state.value = s.copy(reconnecting = true)
                        val peer = s.peer
                        lost = scope.launch {
                            if (caller) launch {
                                while (true) {
                                    wait(RESTART_EVERY_MS)
                                    attempt { m.restart() }?.let { send(peer, PeerEvent.Call(id, "reoffer", it)) }
                                }
                            }
                            wait(LOST_MS)
                            end(id, CallEnd.Failed, say = "end")
                        }
                    }
                }
            }
        }
    }

    /** Picked up: the voices must get through within 15 seconds, or the call is over. Called holding the lock. */
    private fun connecting(id: String) {
        connect = scope.launch { wait(CONNECT_MS); end(id, CallEnd.Failed, say = "end") }
    }

    /** Ends call `id` if it's still the current one, telling the other phone `say` if anything; [Idle] a moment later. */
    private fun end(id: String, reason: CallEnd, say: String?) {
        val ended = synchronized(lock) {
            val s = _state.value
            if (s is CallState.Ended || idOf(s) != id) return
            drop()
            CallState.Ended(peerOf(s)!!, id, reason).also { _state.value = it }
        }
        scope.launch {
            if (say != null) send(ended.peer, PeerEvent.Call(id, say))
        }
        scope.launch {
            wait(ENDED_MS)
            synchronized(lock) { if (_state.value === ended) _state.value = CallState.Idle }
        }
    }

    private fun peerOf(id: String): String? = _state.value.takeIf { idOf(it) == id }?.let(::peerOf)

    private suspend fun <T> attempt(block: suspend () -> T): T? =
        try { block() } catch (e: Exception) { if (e is CancellationException) throw e; null }

    companion object {
        const val RING_MS = 45_000L
        const val LOST_MS = 30_000L
        /** How often the caller asks for a way through again while reconnecting. */
        const val RESTART_EVERY_MS = 4_000L
        const val CONNECT_MS = 15_000L
        /** How often a ringing phone says it still rings, and how long the caller goes without hearing it before it's away. */
        const val RINGING_EVERY_MS = 3_000L
        const val AWAY_MS = 10_000L
        const val ENDED_MS = 2_000L

        /** The call a state is about, or null when there is none. */
        fun idOf(s: CallState): String? = when (s) {
            CallState.Idle -> null
            is CallState.Outgoing -> s.id
            is CallState.Incoming -> s.id
            is CallState.Connecting -> s.id
            is CallState.Active -> s.id
            is CallState.Ended -> s.id
        }

        /** The other phone of a state's call, or null when there is none. */
        fun peerOf(s: CallState): String? = when (s) {
            CallState.Idle -> null
            is CallState.Outgoing -> s.peer
            is CallState.Incoming -> s.peer
            is CallState.Connecting -> s.peer
            is CallState.Active -> s.peer
            is CallState.Ended -> s.peer
        }
    }
}

/** How a call went, as its row in the chat says. */
enum class CallOutcome { Talked, NoAnswer, Declined, Busy, Failed, Cancelled, Missed, Away }

/**
 * A call's row in the chat with that phone (Message.call): each phone writes its own when the call ends and it never
 * goes to the other. `outgoing` when this phone called; `seconds` how long they talked, 0 when they didn't.
 */
data class CallRecord(val outgoing: Boolean, val outcome: CallOutcome, val seconds: Int = 0) {
    /** Missed here: counts as unread, as a message from them would, and shows in red. */
    val missed get() = outcome == CallOutcome.Missed

    val title: String get() = when (outcome) {
        CallOutcome.Talked -> "Voice call"
        CallOutcome.NoAnswer -> "No answer"
        CallOutcome.Declined -> "Declined"
        CallOutcome.Busy -> "Busy"
        CallOutcome.Failed -> "Call failed"
        CallOutcome.Cancelled -> "Cancelled"
        CallOutcome.Missed -> "Missed voice call"
        CallOutcome.Away -> "Not reachable"
    }

    /** What the chat list says of it: the title, with how long they talked. */
    val preview: String get() = if (outcome == CallOutcome.Talked) "$title · ${callLength(seconds)}" else title

    /** As kept in the messages table's `call` column: "out:Talked:192". Unread counts read its "in:Missed" start. */
    fun encode() = "${if (outgoing) "out" else "in"}:${outcome.name}:$seconds"

    companion object {
        /** A kept row back; null for anything it can't read, so a bad one shows as nothing rather than crashing. */
        fun decode(s: String?): CallRecord? {
            val parts = s?.split(':')?.takeIf { it.size == 3 } ?: return null
            val outcome = CallOutcome.entries.firstOrNull { it.name == parts[1] } ?: return null
            return CallRecord(parts[0] == "out", outcome, parts[2].toIntOrNull() ?: 0)
        }
    }
}

/** A call's length as m:ss, or h:mm:ss from an hour. */
fun callLength(seconds: Int): String {
    val s = seconds.coerceAtLeast(0)
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

/**
 * The row a call leaves, from the states this phone saw of it (in order, one call's) and when it ended; null until it
 * has ended. Who called comes from its first Outgoing or Incoming; when neither was seen (a call picked up the moment
 * it came, both phones calling at once, shows Connecting first) it was theirs, as only an incoming call skips its
 * ringing. Talked once it was Active, however it ended; otherwise why it ended, as this phone's side of it.
 */
fun callRecord(seen: List<CallState>, endedAt: Long): CallRecord? {
    val ended = seen.lastOrNull() as? CallState.Ended ?: return null
    val outgoing = seen.firstOrNull { it is CallState.Outgoing || it is CallState.Incoming } is CallState.Outgoing
    val active = seen.firstOrNull { it is CallState.Active } as CallState.Active?
    if (active != null) return CallRecord(outgoing, CallOutcome.Talked, ((endedAt - active.since) / 1000).toInt().coerceAtLeast(0))
    val outcome = if (outgoing) when (ended.reason) {
        CallEnd.NoAnswer, CallEnd.Missed -> CallOutcome.NoAnswer
        CallEnd.Declined -> CallOutcome.Declined
        CallEnd.Busy -> CallOutcome.Busy
        // Hung up before they answered.
        CallEnd.HungUp -> CallOutcome.Cancelled
        // They picked up and it never got through.
        CallEnd.Failed, CallEnd.RemoteEnded -> CallOutcome.Failed
        CallEnd.Away -> CallOutcome.Away
    } else when (ended.reason) {
        // Rang out, or they gave up while it rang.
        CallEnd.Missed, CallEnd.NoAnswer -> CallOutcome.Missed
        // Turned down here, or picked up and hung up before it got through.
        CallEnd.Declined, CallEnd.HungUp -> CallOutcome.Declined
        CallEnd.Failed, CallEnd.RemoteEnded, CallEnd.Busy, CallEnd.Away -> CallOutcome.Failed
    }
    return CallRecord(outgoing, outcome)
}
