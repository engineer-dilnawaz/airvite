package io.github.engineerdilnawaz.landrop.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** Why a call ended. */
enum class CallEnd { HungUp, Declined, Busy, NoAnswer, Missed, Failed, RemoteEnded }

/** Where this phone's one call is. `peer` is the other phone's device id, `id` the call's. */
sealed interface CallState {
    data object Idle : CallState
    /** Calling them; `ringing` once their phone said it rings. */
    data class Outgoing(val peer: String, val id: String, val ringing: Boolean) : CallState
    data class Incoming(val peer: String, val id: String) : CallState
    /** Picked up, the voices not through yet. */
    data class Connecting(val peer: String, val id: String) : CallState
    data class Active(val peer: String, val id: String, val since: Long, val muted: Boolean) : CallState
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
    private var watch: Job? = null
    /** The 15 seconds a picked-up call has for the voices to get through. */
    private var connect: Job? = null
    /** The 10 seconds a lost connection has to come back. */
    private var lost: Job? = null

    /** Call this paired phone; false when there's a call already. */
    fun start(peer: String): Boolean {
        val id = newId()
        val m = synchronized(lock) {
            if (!free()) return false
            media(peer).also { sound = it; _state.value = CallState.Outgoing(peer, id, ringing = false) }
        }
        watch(id, m)
        ring = scope.launch { wait(RING_MS); end(id, CallEnd.NoAnswer, say = "end") }
        scope.launch {
            val sdp = attempt { m.offer() }
            if (sdp == null || !send(peer, PeerEvent.Call(id, "offer", sdp))) end(id, CallEnd.Failed, say = null)
        }
        return true
    }

    /** A call step from a paired phone. Steps for another call than this one are ignored. */
    fun heard(from: String, event: PeerEvent.Call) {
        when (event.step) {
            "offer" -> heardOffer(from, event)
            "ringing" -> synchronized(lock) {
                val s = _state.value
                if (s is CallState.Outgoing && s.id == event.id && s.peer == from) _state.value = s.copy(ringing = true)
            }
            "answer" -> {
                val sdp = event.sdp ?: return
                val m = synchronized(lock) {
                    val s = _state.value
                    if (s !is CallState.Outgoing || s.id != event.id || s.peer != from) return
                    ring?.cancel()
                    _state.value = CallState.Connecting(from, event.id)
                    connecting(event.id)
                    sound
                } ?: return
                scope.launch { if (attempt { m.accept(sdp) } == null) end(event.id, CallEnd.Failed, say = "end") }
            }
            "decline" -> if (peerOf(event.id) == from) end(event.id, CallEnd.Declined, say = null)
            "busy" -> if (peerOf(event.id) == from) end(event.id, CallEnd.Busy, say = null)
            // They gave up while it rang here: a missed call for this phone, not one that was talked and ended.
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
            if (sdp == null || !send(s.peer, PeerEvent.Call(s.id, "answer", sdp))) end(s.id, CallEnd.Failed, say = "end")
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
                scope.launch { send(from, PeerEvent.Call(event.id, "ringing")) }
                return
            }
        }
        accept()
    }

    /** Free for a new call: none, or one that just ended and is only still shown. */
    private fun free() = _state.value.let { it is CallState.Idle || it is CallState.Ended }

    private fun take(from: String, id: String, sdp: String) {
        remoteOffer = sdp
        _state.value = CallState.Incoming(from, id)
    }

    /** Lets go of the current call's timers and sound. */
    private fun drop() {
        ring?.cancel(); watch?.cancel(); lost?.cancel(); connect?.cancel()
        ring = null; watch = null; lost = null; connect = null
        sound?.close(); sound = null
        remoteOffer = null
    }

    /** Follows whether the voices get through: through → Active; lost for 10 seconds once Active → over. */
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
                        }
                    } else if (s is CallState.Active && lost == null) {
                        lost = scope.launch { wait(LOST_MS); end(id, CallEnd.Failed, say = "end") }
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
        const val LOST_MS = 10_000L
        const val CONNECT_MS = 15_000L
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
