package io.github.engineerdilnawaz.landrop.ui

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.CallAudio
import io.github.engineerdilnawaz.landrop.core.CallEnd
import io.github.engineerdilnawaz.landrop.core.CallState
import io.github.engineerdilnawaz.landrop.core.Calls
import io.github.engineerdilnawaz.landrop.core.Node
import kotlinx.coroutines.delay

/** This phone's calls, once Node has them; null until calls are wired in. */
internal fun callsOf(node: Node): Calls? = node.calls

/**
 * Asks for the microphone before a call is started or picked up, then does it. Refused, it says why and does nothing.
 * Returns what to call with the step to take.
 */
@Composable
internal fun rememberCallMic(): (() -> Unit) -> Unit {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    var pending by remember { mutableStateOf<(() -> Unit)?>(null) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val then = pending
        pending = null
        if (granted) then?.invoke() else toaster.show("AirVite needs the microphone for calls", alert = true)
    }
    return remember(context, ask) {
        { step ->
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) step()
            else { pending = step; runCatching { ask.launch(Manifest.permission.RECORD_AUDIO) }.onFailure { pending = null } }
        }
    }
}

// The call's own dark panel in both themes, as WhatsApp's: every colour on it is fixed, so its contrast is too.
private val CallPanel = Color(0xFF0E1417)
/** 11:1 on the panel. */
private val CallMuted = Color(0xFFB7C0C6)
private val CallKey = Color(0x1FFFFFFF)
/** White on it is 4.8:1. */
private val CallRed = Color(0xFFDC2626)
/** White on it is 4.5:1. */
private val CallGreen = Color(0xFF15803D)

/** The call over everything while there is one: who, where it is, and its buttons. Nothing at all while there's none. */
@Composable
fun CallOverlay(node: Node) {
    val calls = remember(node) { callsOf(node) } ?: return
    val state by calls.state.collectAsStateWithLifecycle()
    // Back on a call that has ended closes it before its moment is up.
    var closed by rememberSaveable { mutableStateOf<String?>(null) }
    val s = state
    // A call that ended because the other phone was gone: once its screen closes, a sheet says why.
    var away by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(s) { if (s is CallState.Ended && s.reason == CallEnd.Away) away = s.peer }
    val (peer, id) = peerAndId(s)
    if (s is CallState.Idle || (s is CallState.Ended && closed == id)) {
        away?.let { AwaySheet(node, it, onDismiss = { away = null }) { away = null; calls.start(it) } }
        return
    }

    val device = query(node, null, peer) { node.store.byId(peer) }
    val name = device?.name ?: "Paired phone"
    val askMic = rememberCallMic()
    // Where the sound goes is the call's: read again as the call moves on, since it's there only while one runs.
    val audio by node.callAudio.collectAsStateWithLifecycle()

    BackHandler { if (s is CallState.Ended) closed = id }
    CallPanel(
        state = s,
        name = name,
        audio = audio,
        avatar = { Avatar(name, device?.face ?: peer, 132.dp, deviceId = peer) },
        onAccept = { askMic { calls.accept() } },
        onDecline = calls::decline,
        onHangUp = calls::hangUp,
        onMute = calls::mute,
    )
}

private fun peerAndId(s: CallState): Pair<String, String> = when (s) {
    is CallState.Outgoing -> s.peer to s.id
    is CallState.Incoming -> s.peer to s.id
    is CallState.Connecting -> s.peer to s.id
    is CallState.Active -> s.peer to s.id
    is CallState.Ended -> s.peer to s.id
    CallState.Idle -> "" to ""
}

/** The words under the name, for every step but a running call (that shows its clock). */
internal fun callStatus(s: CallState): String = when (s) {
    is CallState.Outgoing -> if (s.ringing) "Ringing…" else "Calling…"
    is CallState.Incoming -> "Incoming voice call"
    is CallState.Connecting -> "Connecting…"
    is CallState.Active -> if (s.reconnecting) "Reconnecting…" else ""
    is CallState.Ended -> when (s.reason) {
        CallEnd.HungUp, CallEnd.RemoteEnded -> "Call ended"
        CallEnd.Declined -> "Declined"
        CallEnd.Busy -> "Busy"
        CallEnd.NoAnswer -> "No answer"
        CallEnd.Missed -> "Missed call"
        CallEnd.Failed -> "Call failed"
        CallEnd.Away -> "Offline"
    }
    CallState.Idle -> ""
}

/**
 * Why a call couldn't go through: the other phone left the Wi-Fi (or was never on it), or this one isn't on it now,
 * read as the sheet opens. Call again is right there for when they're back.
 */
@Composable
private fun AwaySheet(node: Node, peer: String, onDismiss: () -> Unit, onCallAgain: () -> Unit) {
    val name = query(node, null, peer) { node.store.byId(peer)?.name } ?: "They"
    val mode by node.net.mode.collectAsStateWithLifecycle()
    val askMic = rememberCallMic()
    val toaster = LocalToaster.current
    val offline = !mode.wifi && !mode.ethernet
    Sheet(
        onDismiss,
        if (offline) "You're offline" else "$name is away",
        if (offline) "This phone isn't connected to the Wi-Fi, so the call couldn't go through. Connect to the Wi-Fi and try again."
        else "$name isn't connected to the Wi-Fi right now, so the call couldn't go through. Try again when they're back.",
    ) {
        SheetButtons("Call again", cancel = "OK", onCancel = onDismiss) {
            onDismiss()
            askMic { runCatching(onCallAgain).onFailure { toaster.show("Couldn't call", alert = true) } }
        }
    }
}

/** A call's length: m:ss, h:mm:ss past an hour. */
internal fun callClock(ms: Long): String {
    val t = (ms / 1000).coerceAtLeast(0)
    val h = t / 3600
    val m = (t % 3600) / 60
    val sec = t % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%02d:%02d".format(m, sec)
}

/** The call's screen, drawn from its state alone, so previews can show every step. */
@Composable
internal fun CallPanel(
    state: CallState,
    name: String,
    audio: CallAudio?,
    avatar: @Composable () -> Unit,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    onHangUp: () -> Unit,
    onMute: (Boolean) -> Unit,
) {
    KeepOnWithLightBars()
    val ringing = state is CallState.Outgoing || state is CallState.Incoming
    Box(
        Modifier.fillMaxSize().background(CallPanel)
            // Taps never reach the app under it.
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {},
    ) {
        Column(Modifier.fillMaxSize().systemBarsPadding().padding(horizontal = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.weight(0.6f))
            Pulse(ringing) { avatar() }
            Spacer(Modifier.height(28.dp))
            Text(name, color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            // The voices stopped getting through: said in place of the clock until they're back or the call gives up.
            if (state is CallState.Active && !state.reconnecting) CallTimer(state.since)
            else Text(callStatus(state), color = CallMuted, fontSize = 16.sp, textAlign = TextAlign.Center)
            Spacer(Modifier.weight(1f))
            CallButtons(state, audio, onAccept, onDecline, onHangUp, onMute)
            Spacer(Modifier.height(48.dp))
        }
    }
}

/** Only this text moves on every second: the rest of the screen stays still. */
@Composable
private fun CallTimer(since: Long) {
    val now by produceState(System.currentTimeMillis(), since) {
        while (true) { value = System.currentTimeMillis(); delay(1_000 - (value - since).mod(1_000L)) }
    }
    Text(callClock(now - since), color = CallMuted, fontSize = 16.sp)
}

@Composable
private fun CallButtons(state: CallState, audio: CallAudio?, onAccept: () -> Unit, onDecline: () -> Unit, onHangUp: () -> Unit, onMute: (Boolean) -> Unit) {
    when (state) {
        is CallState.Incoming -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
            RoundKey(Ico.CallBold, "Decline", CallRed, Color.White, size = 72.dp, turn = 135f, onClick = onDecline)
            RoundKey(Ico.CallBold, "Accept", CallGreen, Color.White, size = 72.dp, onClick = onAccept)
        }
        is CallState.Ended -> Spacer(Modifier.height(100.dp))
        else -> {
            val connected = state is CallState.Active
            val muted = (state as? CallState.Active)?.muted == true
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.Top) {
                if (audio != null) {
                    val speaker by audio.speaker.collectAsStateWithLifecycle()
                    ToggleKey(Ico.Sound, "Speaker", speaker) { audio.setSpeaker(!speaker) }
                }
                ToggleKey(if (muted) Ico.MicOff else Ico.Mic, if (muted) "Unmute" else "Mute", muted, enabled = connected) { onMute(!muted) }
                RoundKey(Ico.CallBold, "End", CallRed, Color.White, size = 64.dp, turn = 135f, onClick = onHangUp)
            }
        }
    }
}

/** Speaker and Mute: a soft round key, solid white while it's on. */
@Composable
private fun ToggleKey(icon: ImageVector, label: String, on: Boolean, enabled: Boolean = true, onClick: () -> Unit) =
    RoundKey(icon, label, if (on) Color.White else CallKey, if (on) CallPanel else Color.White, size = 64.dp, enabled = enabled, onClick = onClick)

@Composable
private fun RoundKey(icon: ImageVector, label: String, fill: Color, ink: Color, size: androidx.compose.ui.unit.Dp, turn: Float = 0f, enabled: Boolean = true, onClick: () -> Unit) {
    Column(Modifier.width(88.dp).alpha(if (enabled) 1f else 0.4f), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier.size(size).clip(CircleShape).background(fill).clickable(enabled = enabled, onClickLabel = label, onClick = onClick),
            contentAlignment = Alignment.Center,
        ) { Icon(icon, label, Modifier.size(28.dp).rotate(turn), tint = ink) }
        Spacer(Modifier.height(8.dp))
        Text(label, color = CallMuted, fontSize = 13.sp, maxLines = 1)
    }
}

/** A gentle breath on the avatar while it rings; still when motion is off. Drawn in the layer, so nothing recomposes. */
@Composable
private fun Pulse(on: Boolean, content: @Composable () -> Unit) {
    val still = rememberReduceMotion()
    if (!on || still) { Box { content() }; return }
    val scale by rememberInfiniteTransition(label = "ring").animateFloat(1f, 1.06f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "ring")
    Box(Modifier.graphicsLayer { scaleX = scale; scaleY = scale }) { content() }
}

/** While a call shows: the screen stays on and the status bar's icons turn light over its dark panel; both go back after. */
@Composable
private fun KeepOnWithLightBars() {
    val view = LocalView.current
    val activity = LocalContext.current as? Activity
    DisposableEffect(view, activity) {
        view.keepScreenOn = true
        val bars = activity?.let { WindowCompat.getInsetsController(it.window, it.window.decorView) }
        val status = bars?.isAppearanceLightStatusBars
        val nav = bars?.isAppearanceLightNavigationBars
        bars?.isAppearanceLightStatusBars = false
        bars?.isAppearanceLightNavigationBars = false
        onDispose {
            view.keepScreenOn = false
            if (status != null) bars.isAppearanceLightStatusBars = status
            if (nav != null) bars.isAppearanceLightNavigationBars = nav
        }
    }
}
