package io.github.engineerdilnawaz.landrop

import android.content.ContentProvider
import android.content.ContentValues
import android.net.Uri
import android.util.Log
import io.github.engineerdilnawaz.landrop.core.CallMedia
import io.github.engineerdilnawaz.landrop.core.CallState
import io.github.engineerdilnawaz.landrop.core.Calls
import io.github.engineerdilnawaz.landrop.core.CallsHook
import io.github.engineerdilnawaz.landrop.core.DebugHooks
import io.github.engineerdilnawaz.landrop.core.DebugItem
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.PeerEvent
import io.github.engineerdilnawaz.landrop.core.pairChatId
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * Debug builds only: "Demo phone", a paired phone that isn't there, whose calls a script answers, to see every step of a
 * call through the real screens on an emulator. What its next call does, and calls from it, are picked from its chat's
 * ⋮ menu. Its calls never touch the network or WebRTC; every other phone's go as ever.
 */
object CallDemo : CallsHook {
    /** A device id as real ones are (32 hex), easy to spot. */
    const val PHONE = "de300000000000000000000000000000"
    private const val NAME = "Demo phone"

    /** What the demo phone does with the next call to it. The two "then" ones show their side ending a running call. */
    enum class Next(val label: String) {
        PicksUp("picks up"), Declines("declines"), Busy("busy"), NoAnswer("doesn't answer (45 s)"),
        HangsUp("picks up, hangs up 8 s later"), Drops("picks up, connection drops 8 s later"),
        Blips("picks up, connection drops 8 s later and is back 6 s after"),
    }

    @Volatile private var next = Next.PicksUp
    @Volatile private var node: Node? = null
    @Volatile private var sound: FakeMedia? = null
    @Volatile private var script: Job? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    override fun started(node: Node) {
        this.node = node
        scope.launch(Dispatchers.IO) { runCatching { seed(node) }.onFailure { Log.w("CallDemo", "seed failed", it) } }
    }

    /** Pairs the demo phone as a real pairing would, says it takes calls, and leaves one line in its chat. Idempotent. */
    private fun seed(node: Node) {
        val store = node.store
        // A real key nobody holds the other half of; its address answers nothing, so anything else sent there just waits.
        if (store.byId(PHONE) == null) store.add(PHONE, NAME, PairCrypto.newIdentity().publicKey, "http://127.0.0.1:9")
        if (store.setting("calls:$PHONE") == null) store.setSetting("calls:$PHONE", "1")
        store.addMessage(Message(
            "${PHONE}-intro", pairChatId(PHONE), PHONE, NAME, store.byId(PHONE)?.pairedAt ?: System.currentTimeMillis(),
            "This is a demo phone for trying calls. It only exists in debug builds. Pick what it does from ⋮.", null, delivered = true,
        ))
    }

    override fun media(peer: String): CallMedia? = if (peer != PHONE) null else FakeMedia().also { sound = it }

    override suspend fun send(peer: String, event: PeerEvent.Call): Boolean? {
        if (peer != PHONE) return null
        when (event.step) {
            "offer" -> answerCall(event.id)
            "decline", "end" -> script?.cancel()
        }
        return true
    }

    /** This phone called the demo phone: it does what was picked for its next call. */
    private fun answerCall(id: String) {
        script?.cancel()
        script = scope.launch {
            if (next == Next.Busy) return@launch say(id, "busy")
            delay(1_500)
            say(id, "ringing")
            when (val mode = next) {
                Next.Declines -> { delay(3_000); say(id, "decline") }
                Next.NoAnswer, Next.Busy -> {} // Rings until this phone gives up (45 s: No answer).
                Next.PicksUp, Next.HangsUp, Next.Drops, Next.Blips -> {
                    delay(3_000)
                    say(id, "answer", "demo-answer-sdp")
                    if (mode == Next.PicksUp) return@launch
                    // Their side ends it once it's been talking a while: hung up, or the connection lost (Failed 10 s on).
                    node?.calls?.state?.first { it is CallState.Active || Calls.idOf(it) != id }
                    delay(8_000)
                    if (current() != id) return@launch
                    when (mode) {
                        Next.HangsUp -> say(id, "end")
                        Next.Blips -> { sound?.connected?.value = false; delay(6_000); if (current() == id) sound?.connected?.value = true }
                        else -> sound?.connected?.value = false
                    }
                }
            }
        }
    }

    /** The demo phone calls this one; `giveUp` hangs up after 8 seconds if not picked up. */
    private fun callMe(giveUp: Boolean) {
        script?.cancel()
        script = scope.launch {
            delay(1_000)
            val id = java.util.UUID.randomUUID().toString()
            say(id, "offer", "demo-offer-sdp")
            if (giveUp) {
                delay(8_000)
                if (node?.calls?.state?.value is CallState.Incoming) say(id, "end")
            }
        }
    }

    private fun say(id: String, step: String, sdp: String? = null) {
        runCatching { node?.calls?.heard(PHONE, PeerEvent.Call(id, step, sdp)) }.onFailure { Log.w("CallDemo", "step $step failed", it) }
    }

    /** The current call, when it's with the demo phone. */
    private fun current(): String? = node?.calls?.state?.value?.takeIf { Calls.peerOf(it) == PHONE }?.let(Calls::idOf)

    override fun menu(chatId: String): List<DebugItem> {
        if (chatId != pairChatId(PHONE)) return emptyList()
        // The sheet doesn't scroll, so the next call's choice is one row that moves on to the next choice when tapped.
        val after = Next.entries[(next.ordinal + 1) % Next.entries.size]
        return listOf(
            DebugItem("Demo: next call — ${next.label}", "Tap for: ${after.label}") { next = after },
            DebugItem("Demo: call me now", null) { callMe(giveUp = false) },
            DebugItem("Demo: call me, then give up after 8 s", null) { callMe(giveUp = true) },
        )
    }

    /** Sound that isn't: dummy SDP, through a moment after each side has the other's. */
    private class FakeMedia : CallMedia {
        override val connected = MutableStateFlow(false)
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        override suspend fun offer() = "demo-offer-sdp"
        override suspend fun answer(remoteOffer: String): String { up(); return "demo-answer-sdp" }
        override suspend fun accept(remoteAnswer: String) = up()
        override suspend fun restart() = "demo-restart-sdp"
        override fun mute(on: Boolean) {}
        override fun close() { scope.coroutineContext[Job]?.cancel() }
        private fun up() { scope.launch { delay(800); connected.value = true } }
    }
}

/** Sets the demo's hook before the app's onCreate makes the Node: providers start first. Debug manifest only. */
class CallDemoInstaller : ContentProvider() {
    override fun onCreate(): Boolean { DebugHooks.calls = CallDemo; return true }
    override fun query(uri: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?) = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, s: String?, a: Array<out String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, s: String?, a: Array<out String>?) = 0
}
