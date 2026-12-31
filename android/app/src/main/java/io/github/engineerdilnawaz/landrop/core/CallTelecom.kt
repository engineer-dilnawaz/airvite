package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.media.AudioManager
import android.net.Uri
import android.telecom.DisconnectCause
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallEndpointCompat
import androidx.core.telecom.CallsManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * Tells Android's call system (Jetpack Telecom) about each call, so it's a call like any other: sound on the earpiece
 * or Bluetooth, a headset's button answers or ends it, and a phone call coming in ends it rather than talking over it.
 * Each call is added once when it starts ringing either way and follows [Calls.state] until it's over. Where Telecom
 * refuses (an old or unusual phone), the call still works: the sound is set up for talking by hand instead.
 */
class CallTelecom(
    context: Context,
    private val calls: Calls,
    private val scope: CoroutineScope,
    /** The other phone's name, as shown on the call. */
    private val nameOf: (String) -> String,
    /** Where the current call's sound plays, while one runs; null after. */
    private val onAudio: (CallAudio?) -> Unit,
) {
    private val app = context.applicationContext
    /** Registered with Telecom once, the first time a call starts; null where it can't be. */
    private val manager: CallsManager? by lazy {
        try {
            CallsManager(app).also { it.registerAppWithTelecom(CallsManager.CAPABILITY_BASELINE) }
        } catch (e: Exception) {
            journal("calls: Android's call system refused this app (${e.javaClass.simpleName}), calls go without it"); null
        }
    }
    /** The call Telecom has now, and the work following it. */
    private var current: String? = null
    private var job: Job? = null
    private var byHand: ByHand? = null

    /** Each change of [Calls.state], in order, from one thread. */
    fun follow(s: CallState) {
        val id = Calls.idOf(s)
        if (id != null && id != current && (s is CallState.Outgoing || s is CallState.Incoming)) begin(s, id)
        // Without Telecom: the sound is set for talking once picked up, and put back once over. With it, the call's own
        // work ([drive]) ends it in Telecom.
        val b = byHand ?: return
        if (s is CallState.Connecting || s is CallState.Active) talk(b) else if (id == null || s is CallState.Ended) quiet()
    }

    private fun begin(s: CallState, id: String) {
        // The last call's work has ended it in Telecom by now (its state left it); nothing of it may outlive a new one.
        job?.cancel()
        quiet()
        current = id
        val peer = Calls.peerOf(s) ?: return
        val incoming = s is CallState.Incoming
        job = scope.launch {
            val m = manager
            if (m == null) { byHand(); return@launch }
            val attrs = CallAttributesCompat(
                displayName = nameOf(peer),
                address = Uri.parse("airvite:$peer"),
                direction = if (incoming) CallAttributesCompat.DIRECTION_INCOMING else CallAttributesCompat.DIRECTION_OUTGOING,
                callType = CallAttributesCompat.CALL_TYPE_AUDIO_CALL,
                // No hold: a phone call coming in ends this one, rather than leaving it on hold with nobody told.
                callCapabilities = 0,
            )
            try {
                m.addCall(
                    attrs,
                    onAnswer = { if (Calls.idOf(calls.state.value) == id) calls.accept() },
                    onDisconnect = { if (Calls.idOf(calls.state.value) == id) { if (calls.state.value is CallState.Incoming) calls.decline() else calls.hangUp() } },
                    onSetActive = {},
                    onSetInactive = {},
                ) { drive(this, id, incoming) }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                journal("calls: Android's call system didn't take the call (${e.javaClass.simpleName}), it goes on without it")
                if (current == id) byHand()
            }
        }
    }

    /** Follows the call in Telecom: active once picked up, ended with the matching cause; its sound routes as [CallAudio]. */
    private fun drive(call: CallControlScope, id: String, incoming: Boolean) {
        val audio = TelecomAudio(call)
        call.launch { call.availableEndpoints.collect { audio.endpoints = it } }
        call.launch { call.currentCallEndpoint.collect { audio.speakerNow.value = it.type == CallEndpointCompat.TYPE_SPEAKER } }
        call.launch {
            var live = false
            calls.state.collect { s ->
                if (Calls.idOf(s) != id || s is CallState.Ended) {
                    onAudio(null)
                    runCatching { call.disconnect(DisconnectCause((s as? CallState.Ended)?.reason?.let(::cause) ?: DisconnectCause.LOCAL)) }
                    call.cancel()
                    return@collect
                }
                if (!live && (s is CallState.Connecting || s is CallState.Active)) {
                    live = true
                    // Picked up: Telecom makes it the active call now, so the sound is routed by the time the voices come.
                    runCatching { if (incoming) call.answer(CallAttributesCompat.CALL_TYPE_AUDIO_CALL) else call.setActive() }
                    onAudio(audio)
                }
            }
        }
    }

    private fun byHand() {
        val b = ByHand(app)
        byHand = b
        val s = calls.state.value
        if (s is CallState.Connecting || s is CallState.Active) talk(b)
    }

    private fun talk(b: ByHand) { if (!b.talking) { b.start(); onAudio(b) } }

    private fun quiet() { byHand?.let { it.off(); byHand = null; onAudio(null) } }

    /** Telecom's sound for the call: the loudspeaker, or back to the earpiece, Bluetooth or a wired headset. */
    private class TelecomAudio(private val call: CallControlScope) : CallAudio {
        @Volatile var endpoints: List<CallEndpointCompat> = emptyList()
        val speakerNow = MutableStateFlow(false)
        override val speaker: StateFlow<Boolean> = speakerNow
        override fun setSpeaker(on: Boolean) {
            val list = endpoints
            val target = if (on) list.firstOrNull { it.type == CallEndpointCompat.TYPE_SPEAKER }
            else listOf(CallEndpointCompat.TYPE_BLUETOOTH, CallEndpointCompat.TYPE_WIRED_HEADSET, CallEndpointCompat.TYPE_EARPIECE)
                .firstNotNullOfOrNull { type -> list.firstOrNull { it.type == type } }
            target ?: return
            call.launch { runCatching { call.requestEndpointChange(target) } }
        }
    }

    /** A call's sound without Telecom: the phone's mode for talking, the earpiece unless the speaker is asked for. */
    private class ByHand(context: Context) : CallAudio {
        private val audio = context.getSystemService(AudioManager::class.java)
        private val speakerNow = MutableStateFlow(false)
        override val speaker: StateFlow<Boolean> = speakerNow
        var talking = false
            private set
        private var mode = AudioManager.MODE_NORMAL

        fun start() {
            talking = true
            runCatching { mode = audio.mode; audio.mode = AudioManager.MODE_IN_COMMUNICATION }
        }

        fun off() {
            if (!talking) return
            talking = false
            runCatching { setSpeaker(false); audio.mode = mode }
        }

        @Suppress("DEPRECATION")
        override fun setSpeaker(on: Boolean) {
            runCatching {
                if (android.os.Build.VERSION.SDK_INT >= 31) {
                    if (on) audio.availableCommunicationDevices.firstOrNull { it.type == android.media.AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                        ?.let { audio.setCommunicationDevice(it) }
                    else audio.clearCommunicationDevice()
                } else audio.isSpeakerphoneOn = on
                speakerNow.value = on
            }
        }
    }

    companion object {
        /** How Telecom is told a call ended, from why it did. */
        fun cause(reason: CallEnd): Int = when (reason) {
            CallEnd.HungUp -> DisconnectCause.LOCAL
            CallEnd.Declined -> DisconnectCause.REJECTED
            CallEnd.Busy -> DisconnectCause.BUSY
            CallEnd.NoAnswer, CallEnd.RemoteEnded -> DisconnectCause.REMOTE
            CallEnd.Missed -> DisconnectCause.MISSED
            CallEnd.Failed, CallEnd.Away -> DisconnectCause.ERROR
        }
    }
}
