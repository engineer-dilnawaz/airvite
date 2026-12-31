package io.github.engineerdilnawaz.landrop.core

import android.app.Service
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Message
import android.os.Messenger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * A call's sound (WebRTC, the mic, the speaker), in its own process (":call" in the manifest), so that whatever goes
 * wrong in it — even a crash inside WebRTC's native code, which no catch can stop — ends only the call: the app goes on,
 * and [RemoteCallMedia] in the app's process notes what happened. Bound by RemoteCallMedia for one call at a time; it
 * says each step's SDP back, and whether the voices get through, the route and how it sounded as they come.
 *
 * Nothing else of the app runs in this process (LanDropApp.onCreate stops early here), so it never opens the database or
 * the network: its only way out is the messages below.
 */
class CallSoundService : Service() {
    private val thread = HandlerThread("call-sound").apply { start() }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var media: WebRtcMedia? = null
    private var watch: Job? = null
    /** Where this call's news goes: the app's side, from its first message. */
    @Volatile private var app: Messenger? = null
    /** Developer mode's test switches, from the app with each step; set before the sound is made with the first. */
    private var dscp = true
    private var lowLatencyWifi = true

    private val messenger = Messenger(Handler(thread.looper) { m -> heard(m); true })

    override fun onBind(intent: Intent?): IBinder = messenger.binder

    override fun onUnbind(intent: Intent?): Boolean {
        close()
        return false
    }

    override fun onDestroy() {
        close()
        scope.cancel()
        thread.quitSafely()
        super.onDestroy()
    }

    private fun heard(m: Message) {
        m.replyTo?.let { app = it }
        val id = m.arg1
        val sdp = m.data?.getString(SDP)
        m.data?.let { if (it.containsKey(DSCP)) { dscp = it.getBoolean(DSCP, true); lowLatencyWifi = it.getBoolean(LOW_LATENCY, true) } }
        when (m.what) {
            OFFER -> step(id) { media().offer() }
            ANSWER -> step(id) { media().answer(sdp ?: error("no offer")) }
            ACCEPT -> step(id) { media().accept(sdp ?: error("no answer")); "" }
            RESTART -> step(id) { media().restart() }
            MUTE -> runCatching { media?.mute(m.arg2 == 1) }
            CLOSE -> close()
        }
    }

    /** The one call's sound, made with its first step; its news goes back to the app as it comes. */
    private fun media(): WebRtcMedia = media ?: WebRtcMedia(
        this,
        onRoute = { tell(ROUTE, it) },
        onStats = { tell(STATS, it) },
        dscp = dscp,
        lowLatencyWifi = lowLatencyWifi,
    ).also { made ->
        media = made
        tell(HELLO, null, android.os.Process.myPid())
        watch = scope.launch { made.connected.collect { tell(CONNECTED, null, if (it) 1 else 0) } }
    }

    /** Runs one SDP step and answers it: the SDP, or what went wrong. */
    private fun step(id: Int, block: suspend () -> String) {
        scope.launch {
            val reply = Bundle()
            try { reply.putString(SDP, block()) } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                reply.putString(ERROR, "${e.javaClass.simpleName}: ${e.message}".take(300))
            }
            send(Message.obtain(null, REPLY, id, 0).apply { data = reply })
        }
    }

    private fun tell(what: Int, text: String?, arg: Int = 0) =
        send(Message.obtain(null, what, arg, 0).apply { if (text != null) data = Bundle().apply { putString(TEXT, text) } })

    private fun send(m: Message) { runCatching { app?.send(m) } }

    private fun close() {
        watch?.cancel(); watch = null
        media?.let { runCatching { it.close() } }
        media = null
    }

    companion object {
        // From the app.
        const val OFFER = 1
        const val ANSWER = 2
        const val ACCEPT = 3
        const val MUTE = 4
        const val CLOSE = 5
        const val RESTART = 6
        // To the app.
        const val REPLY = 10
        const val CONNECTED = 11
        const val ROUTE = 12
        const val STATS = 13
        const val HELLO = 14

        const val SDP = "sdp"
        const val ERROR = "error"
        const val TEXT = "text"
        const val DSCP = "dscp"
        const val LOW_LATENCY = "low_latency"
    }
}
