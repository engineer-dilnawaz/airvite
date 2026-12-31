package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import io.github.engineerdilnawaz.landrop.core.CallAudio
import io.github.engineerdilnawaz.landrop.core.CallEnd
import io.github.engineerdilnawaz.landrop.core.CallState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

// Debug-only looks at every step of the call screen; nothing here runs in the app.

private object PreviewAudio : CallAudio {
    override val speaker: StateFlow<Boolean> = MutableStateFlow(true)
    override fun setSpeaker(on: Boolean) {}
}

@Composable
private fun Shown(state: CallState, audio: CallAudio? = PreviewAudio) = CallPanel(
    state = state, name = "Pixel 9", audio = audio,
    avatar = { Box(Modifier.size(132.dp).clip(CircleShape).background(Color(0xFF3B82F6))) },
    onAccept = {}, onDecline = {}, onHangUp = {}, onMute = {},
)

@Preview(widthDp = 390, heightDp = 844) @Composable private fun Calling() = Shown(CallState.Outgoing("p", "c", ringing = false))
@Preview(widthDp = 390, heightDp = 844) @Composable private fun Ringing() = Shown(CallState.Outgoing("p", "c", ringing = true))
@Preview(widthDp = 390, heightDp = 844) @Composable private fun Incoming() = Shown(CallState.Incoming("p", "c"))
@Preview(widthDp = 390, heightDp = 844) @Composable private fun Connecting() = Shown(CallState.Connecting("p", "c"))
@Preview(widthDp = 390, heightDp = 844) @Composable private fun Active() = Shown(CallState.Active("p", "c", since = System.currentTimeMillis() - 83_000, muted = true))
@Preview(widthDp = 390, heightDp = 844) @Composable private fun ActiveNoAudio() = Shown(CallState.Active("p", "c", since = System.currentTimeMillis() - 3_700_000, muted = false), audio = null)
@Preview(widthDp = 390, heightDp = 844) @Composable private fun Ended() = Shown(CallState.Ended("p", "c", CallEnd.NoAnswer))
