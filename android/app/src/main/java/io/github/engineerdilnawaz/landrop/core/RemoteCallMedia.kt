package io.github.engineerdilnawaz.landrop.core

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * A call's sound as the app's process sees it: the real work is in [CallSoundService]'s own process, so a crash there
 * (WebRTC's native code included) ends only the call. When that process goes away mid-call, `onLost` says so at once
 * (the call ends as failed instead of waiting out a silence) and, a moment later, `onReport` gets Android's own reason
 * for it (a crash, a native crash and its signal, killed for memory…), for the journal.
 */
class RemoteCallMedia(
    context: Context,
    private val onRoute: (String) -> Unit = {},
    private val onStats: (String) -> Unit = {},
    private val onLost: (RemoteCallMedia) -> Unit = {},
    private val onReport: (String) -> Unit = {},
    /** Developer mode's test switches for the sound (WebRtcMedia's `dscp` and `lowLatencyWifi`). */
    private val dscp: Boolean = true,
    private val lowLatencyWifi: Boolean = true,
) : CallMedia {
    private val app = context.applicationContext
    private val _connected = MutableStateFlow(false)
    override val connected: StateFlow<Boolean> = _connected

    private val ids = AtomicInteger()
    private val pending = ConcurrentHashMap<Int, CompletableDeferred<String>>()
    private val service = CompletableDeferred<Messenger>()
    @Volatile private var sound: Messenger? = null
    private val closed = AtomicBoolean(false)
    private val gone = AtomicBoolean(false)
    /** The sound process's id, from its first word: to find why it ended. */
    @Volatile private var pid = 0

    /** News from the sound process, on the main thread (it does no more than hand values on). */
    private val incoming = Messenger(Handler(Looper.getMainLooper()) { m -> heard(m); true })

    private val death = IBinder.DeathRecipient { lost("stopped") }

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder) {
            if (runCatching { binder.linkToDeath(death, 0) }.isFailure) return lost("stopped as it started")
            service.complete(Messenger(binder).also { sound = it })
        }
        override fun onServiceDisconnected(name: ComponentName?) = lost("stopped")
        override fun onBindingDied(name: ComponentName?) = lost("stopped")
        override fun onNullBinding(name: ComponentName?) = lost("didn't start")
    }

    private val bound = runCatching {
        app.bindService(Intent(app, CallSoundService::class.java), connection, Context.BIND_AUTO_CREATE or Context.BIND_IMPORTANT)
    }.getOrDefault(false)

    override suspend fun offer(): String = ask(CallSoundService.OFFER)
    override suspend fun answer(remoteOffer: String): String = ask(CallSoundService.ANSWER, remoteOffer)
    override suspend fun accept(remoteAnswer: String) { ask(CallSoundService.ACCEPT, remoteAnswer) }
    override suspend fun restart(): String = ask(CallSoundService.RESTART)

    override fun mute(on: Boolean) {
        if (closed.get()) return
        sound?.let { s -> runCatching { s.send(Message.obtain(null, CallSoundService.MUTE, 0, if (on) 1 else 0)) } }
    }

    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        _connected.value = false
        failPending("closed")
        sound?.let { s ->
            runCatching { s.send(Message.obtain(null, CallSoundService.CLOSE)) }
            runCatching { s.binder.unlinkToDeath(death, 0) }
        }
        // Its last words (how the call sounded) still come to [incoming] after this.
        if (bound) runCatching { app.unbindService(connection) }
    }

    /** One step done in the sound process: its SDP, or a throw with what went wrong there. */
    private suspend fun ask(what: Int, sdp: String? = null): String {
        check(!closed.get() && !gone.get()) { "closed" }
        check(bound) { "the call's sound couldn't start" }
        val s = withTimeoutOrNull(START_MS) { service.await() } ?: error("the call's sound didn't start in time")
        val id = ids.incrementAndGet()
        val answer = CompletableDeferred<String>().also { pending[id] = it }
        try {
            s.send(Message.obtain(null, what, id, 0).apply {
                replyTo = incoming
                data = Bundle().apply {
                    if (sdp != null) putString(CallSoundService.SDP, sdp)
                    putBoolean(CallSoundService.DSCP, dscp)
                    putBoolean(CallSoundService.LOW_LATENCY, lowLatencyWifi)
                }
            })
            return withTimeout(STEP_MS) { answer.await() }
        } finally {
            pending.remove(id)
        }
    }

    private fun heard(m: Message) {
        val text = m.data?.getString(CallSoundService.TEXT)
        when (m.what) {
            CallSoundService.REPLY -> {
                val waiting = pending.remove(m.arg1) ?: return
                val error = m.data?.getString(CallSoundService.ERROR)
                if (error != null) waiting.completeExceptionally(IllegalStateException(error))
                else waiting.complete(m.data?.getString(CallSoundService.SDP).orEmpty())
            }
            CallSoundService.CONNECTED -> if (!closed.get()) _connected.value = m.arg1 == 1
            CallSoundService.ROUTE -> text?.let { runCatching { onRoute(it) } }
            CallSoundService.STATS -> text?.let { runCatching { onStats(it) } }
            CallSoundService.HELLO -> pid = m.arg1
        }
    }

    /** The sound process went away: if this call was still going, it's over now, and why goes to the journal. */
    private fun lost(how: String) {
        if (closed.get() || !gone.compareAndSet(false, true)) return
        _connected.value = false
        failPending("the call's sound $how")
        runCatching { onLost(this) }
        val pid = pid
        // Android writes down why a process ended a moment after it's gone.
        Handler(Looper.getMainLooper()).postDelayed({
            runCatching { onReport("the call's sound $how" + (exitReason(pid)?.let { ": $it" } ?: "")) }
        }, REPORT_AFTER_MS)
    }

    /** Why Android says process `pid` of this app ended: "native crash (signal 11)", "crash: …", "killed for memory"… */
    private fun exitReason(pid: Int): String? = runCatching {
        if (android.os.Build.VERSION.SDK_INT < 30) return@runCatching null
        val am = app.getSystemService(ActivityManager::class.java)
        val exit = am.getHistoricalProcessExitReasons(app.packageName, pid, 1).firstOrNull()
            ?: am.getHistoricalProcessExitReasons(app.packageName, 0, 5).firstOrNull { it.processName.endsWith(":call") }
            ?: return@runCatching null
        val reason = when (exit.reason) {
            ApplicationExitInfo.REASON_CRASH_NATIVE -> "native crash (signal ${exit.status})"
            ApplicationExitInfo.REASON_CRASH -> "crash"
            ApplicationExitInfo.REASON_ANR -> "not responding"
            ApplicationExitInfo.REASON_LOW_MEMORY -> "killed for memory"
            ApplicationExitInfo.REASON_SIGNALED -> "killed (signal ${exit.status})"
            ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "used too much"
            else -> "reason ${exit.reason}"
        }
        listOfNotNull(reason, exit.description?.take(300)).joinToString(": ")
    }.getOrNull()

    private fun failPending(why: String) {
        pending.values.forEach { it.completeExceptionally(IllegalStateException(why)) }
        pending.clear()
    }

    private companion object {
        const val START_MS = 5_000L
        const val STEP_MS = 10_000L
        const val REPORT_AFTER_MS = 2_000L
    }
}
