package io.github.engineerdilnawaz.landrop.core

/**
 * Debug builds only: a made-up paired phone whose calls a script answers, to see every step of a call on an emulator
 * (app/src/debug CallDemo sets [calls] before the app starts). Nothing sets it in a release, so there it's always null
 * and calls go to real phones only.
 */
object DebugHooks {
    @Volatile var calls: CallsHook? = null
}

interface CallsHook {
    /** Seeds the demo phone, once the Node is up. */
    fun started(node: Node)
    /** The sound for a call with `peer`; null for a real phone. */
    fun media(peer: String): CallMedia?
    /** Takes a call step meant for `peer`; null for a real phone. */
    suspend fun send(peer: String, event: PeerEvent.Call): Boolean?
    /** What the ⋮ menu of `chatId` adds; empty for every real chat. */
    fun menu(chatId: String): List<DebugItem>
}

/** A row the hook adds to a chat's ⋮ menu. */
class DebugItem(val text: String, val hint: String?, val run: () -> Unit)
