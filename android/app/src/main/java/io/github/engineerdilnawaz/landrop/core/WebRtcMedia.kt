package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * A call's sound over WebRTC: the mic's voice one way, theirs the other, straight between the two phones on the Wi-Fi.
 * No STUN or TURN servers: only the phones' own addresses are offered, so nothing of a call leaves the Wi-Fi. The offer
 * and answer wait until every address is gathered (a few hundred milliseconds on a Wi-Fi) and go whole, in one step.
 * `onRoute` hears the other phone's address once the voices get through, for the journal.
 */
class WebRtcMedia(context: Context, private val onRoute: (String) -> Unit = {}) : CallMedia {
    private val _connected = MutableStateFlow(false)
    override val connected: StateFlow<Boolean> = _connected

    /** Every address gathered: the whole SDP can go. */
    private val gathered = MutableStateFlow(false)
    private val app = context.applicationContext
    /** The connection and the mic's track, made on the first SDP step (off the main thread), never in the constructor. */
    @Volatile private var parts: Parts? = null
    /** Set before anything is disposed; WebRTC's own callbacks read it without the lock, which [close] holds while disposing. */
    @Volatile private var closed = false

    private class Parts(val pc: PeerConnection, val source: AudioSource, val track: AudioTrack)

    override suspend fun offer(): String {
        parts()
        return local(sdp { pc, o -> pc.createOffer(o, MediaConstraints()) })
    }

    override suspend fun answer(remoteOffer: String): String {
        parts()
        set { pc, o -> pc.setRemoteDescription(o, SessionDescription(SessionDescription.Type.OFFER, remoteOffer)) }
        return local(sdp { pc, o -> pc.createAnswer(o, MediaConstraints()) })
    }

    override suspend fun accept(remoteAnswer: String) {
        parts()
        set { pc, o -> pc.setRemoteDescription(o, SessionDescription(SessionDescription.Type.ANSWER, remoteAnswer)) }
    }

    @Synchronized
    override fun mute(on: Boolean) { parts?.let { runCatching { it.track.setEnabled(!on) } } }

    @Synchronized
    override fun close() {
        if (closed) return
        closed = true
        _connected.value = false
        val p = parts ?: return
        parts = null
        // The connection lets go of its own hold on the track; ours, and the mic's source, go after it.
        runCatching { p.pc.dispose() }
        runCatching { p.track.dispose() }
        runCatching { p.source.dispose() }
    }

    /** This call's connection with the mic's track on it, made once; throws once closed or when WebRTC can't start. */
    @Synchronized
    private fun parts(): Parts {
        check(!closed) { "closed" }
        parts?.let { return it }
        val factory = factory(app)
        val source = factory.createAudioSource(MediaConstraints())
        val track = factory.createAudioTrack("voice", source)
        val config = PeerConnection.RTCConfiguration(emptyList()).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_ONCE
        }
        val pc = factory.createPeerConnection(config, Watcher())
        if (pc == null) { runCatching { track.dispose() }; runCatching { source.dispose() }; error("no peer connection") }
        pc.addTrack(track, listOf("call"))
        return Parts(pc, source, track).also { parts = it }
    }

    /** Sets this side's SDP, then waits for its addresses (at most [GATHER_MS]) and gives the whole of it. */
    private suspend fun local(desc: SessionDescription): String {
        set { pc, o -> pc.setLocalDescription(o, desc) }
        withTimeoutOrNull(GATHER_MS) { gathered.first { it } }
        return use { it.localDescription?.description } ?: desc.description
    }

    /** Runs `block` on the connection unless it's closed (then throws): never a call on a disposed one. */
    @Synchronized
    private fun <T> use(block: (PeerConnection) -> T): T {
        val p = parts
        check(!closed && p != null) { "closed" }
        return block(p.pc)
    }

    private suspend fun sdp(make: (PeerConnection, SdpObserver) -> Unit): SessionDescription = suspendCancellableCoroutine { c ->
        use { make(it, Answer(c) { onCreate = { c.resumeOnce(it) } }) }
    }

    private suspend fun set(make: (PeerConnection, SdpObserver) -> Unit): Unit = suspendCancellableCoroutine { c ->
        use { make(it, Answer(c) { onSet = { c.resumeOnce(Unit) } }) }
    }

    /** The other phone's address on the pair of candidates the voices go over, from the connection's stats. */
    private fun findRoute() {
        // On WebRTC's own thread, which close() waits for while it disposes: so no lock here, only the flag.
        val pc = parts?.pc?.takeIf { !closed } ?: return
        runCatching {
            pc.getStats { report ->
                runCatching {
                    val stats = report.statsMap
                    val pair = stats.values.firstOrNull { it.type == "candidate-pair" && it.members["state"] == "succeeded" && it.members["nominated"] == true }
                    val remote = stats[pair?.members?.get("remoteCandidateId") as? String]
                    val address = remote?.members?.get("address") ?: remote?.members?.get("ip")
                    if (address != null) onRoute("$address")
                }
            }
        }
    }

    /** One SDP step's callbacks, resuming the waiting coroutine once with the result or the failure. */
    private class Answer<T>(private val c: CancellableContinuation<T>, setup: Answer<T>.() -> Unit) : SdpObserver {
        var onCreate: (SessionDescription) -> Unit = {}
        var onSet: () -> Unit = {}
        init { setup() }
        override fun onCreateSuccess(desc: SessionDescription) = onCreate(desc)
        override fun onSetSuccess() = onSet()
        override fun onCreateFailure(error: String?) = c.failOnce(error)
        override fun onSetFailure(error: String?) = c.failOnce(error)
    }

    private inner class Watcher : PeerConnection.Observer {
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
            when (state) {
                PeerConnection.IceConnectionState.CONNECTED, PeerConnection.IceConnectionState.COMPLETED -> {
                    if (!_connected.value) { _connected.value = true; findRoute() }
                }
                PeerConnection.IceConnectionState.DISCONNECTED, PeerConnection.IceConnectionState.FAILED,
                PeerConnection.IceConnectionState.CLOSED -> _connected.value = false
                else -> {}
            }
        }
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {
            if (state == PeerConnection.IceGatheringState.COMPLETE) gathered.value = true
        }
        override fun onSignalingChange(state: PeerConnection.SignalingState) {}
        override fun onIceConnectionReceivingChange(receiving: Boolean) {}
        override fun onIceCandidate(candidate: IceCandidate) {}
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) {}
        override fun onAddStream(stream: MediaStream) {}
        override fun onRemoveStream(stream: MediaStream) {}
        override fun onDataChannel(channel: DataChannel) {}
        override fun onRenegotiationNeeded() {}
    }

    companion object {
        /** How long to wait for this phone's addresses before sending what's gathered. */
        private const val GATHER_MS = 3_000L

        @Volatile private var shared: PeerConnectionFactory? = null

        /**
         * WebRTC's one factory for the process, made the first time a call starts: the mic and speaker through Android's
         * own echo canceller and noise suppressor where the phone has them.
         */
        private fun factory(context: Context): PeerConnectionFactory = shared ?: synchronized(this) {
            shared ?: run {
                val app = context.applicationContext
                PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(app).createInitializationOptions())
                val audio = JavaAudioDeviceModule.builder(app)
                    .setUseHardwareAcousticEchoCanceler(JavaAudioDeviceModule.isBuiltInAcousticEchoCancelerSupported())
                    .setUseHardwareNoiseSuppressor(JavaAudioDeviceModule.isBuiltInNoiseSuppressorSupported())
                    .createAudioDeviceModule()
                PeerConnectionFactory.builder().setAudioDeviceModule(audio).createPeerConnectionFactory().also { shared = it }
            }
        }

        private fun <T> CancellableContinuation<T>.resumeOnce(value: T) { if (isActive) runCatching { resume(value) } }
        private fun <T> CancellableContinuation<T>.failOnce(error: String?) {
            if (isActive) runCatching { resumeWithException(IllegalStateException(error ?: "WebRTC failed")) }
        }
    }
}
