package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.PairView
import io.github.engineerdilnawaz.landrop.core.PairView.Stage
import io.github.engineerdilnawaz.landrop.core.pairChatId
import kotlinx.coroutines.launch

/** A pairing in progress, from asking to done: one sheet, its content following the steps. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PairSheet(node: Node, views: List<PairView>, openChat: (String) -> Unit) {
    val view = views.lastOrNull() ?: return
    val ended = view.stage is Stage.Failed || view.stage is Stage.Done
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val close = { if (ended) node.pairing.dismiss(view.requestId) else node.pairing.cancel(view.requestId) }
    ModalBottomSheet(onDismissRequest = close, sheetState = state, containerColor = colors.panel, tonalElevation = 0.dp) {
        DevBubbleOver()
        Column(
            Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 24.dp).padding(bottom = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            when (val stage = view.stage) {
                Stage.Waiting -> {
                    Pulsing(view.name, view.deviceId)
                    Title("Waiting for ${view.name} to accept")
                    Body("They see your request on their screen.")
                    Spacer(Modifier.height(20.dp))
                    TextButton(onClick = close) { Text("Cancel", color = colors.foreground) }
                }
                Stage.Incoming, Stage.Connecting -> {
                    Pulsing(view.name, view.deviceId)
                    Title("Connecting to ${view.name}")
                    Body("Swapping keys, so only the two of you can read your chat.")
                }
                is Stage.Code -> Code(node, view, stage, close)
                is Stage.Failed -> {
                    Icon(Ico.Danger, null, Modifier.size(56.dp), tint = colors.danger)
                    Spacer(Modifier.height(12.dp))
                    Title("Not paired")
                    Body(failedReason(stage.reason, view.name))
                    Spacer(Modifier.height(20.dp))
                    Button(onClick = close, shape = Pill, modifier = Modifier.fillMaxWidth().height(48.dp)) { Text("OK") }
                }
                // Just asked: connected means straight into the chat, on both sides, as on the laptops.
                is Stage.Done -> if (view.mode == "ask") {
                    LaunchedEffect(view.requestId) {
                        node.pairing.dismiss(view.requestId)
                        openChat(pairChatId(stage.deviceId))
                    }
                } else {
                    Box(Modifier.size(72.dp).clip(CircleShape).background(colors.accentFill), contentAlignment = Alignment.Center) {
                        Icon(Ico.Tick, null, Modifier.size(40.dp), tint = Color.White)
                    }
                    Spacer(Modifier.height(16.dp))
                    Title("Paired with ${view.name}")
                    Body("Your chat is in Chats. Messages wait for each other while one of you is away.")
                    Spacer(Modifier.height(20.dp))
                    Button(
                        onClick = { node.pairing.dismiss(view.requestId); openChat(pairChatId(stage.deviceId)) },
                        shape = Pill, modifier = Modifier.fillMaxWidth().height(48.dp),
                    ) { Text("Open chat") }
                }
            }
        }
    }
}

@Composable
private fun Code(node: Node, view: PairView, stage: Stage.Code, cancel: () -> Unit) {
    when {
        // Compare: both screens show the same digits.
        view.mode == "compare" -> {
            Title("Check the code")
            Body("Make sure ${view.name} shows the same code.")
            Digits(stage.digits ?: "")
            if (stage.confirmed) {
                Body("Waiting for ${view.name} to confirm…")
                Spacer(Modifier.height(16.dp))
                CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 3.dp)
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Button(
                        onClick = { node.scope.launch { node.pairing.match(view.requestId, false) } },
                        colors = ButtonDefaults.buttonColors(containerColor = colors.field, contentColor = colors.foreground),
                        shape = Pill, modifier = Modifier.weight(1f).height(48.dp),
                    ) { Text("They don't") }
                    Button(
                        onClick = { node.scope.launch { node.pairing.match(view.requestId, true) } },
                        shape = Pill, modifier = Modifier.weight(1f).height(48.dp),
                    ) { Text("They match") }
                }
            }
        }
        // Type, showing side: the other person types this.
        view.asker -> {
            Title("Type this code on ${view.name}")
            stage.triesLeft?.let { Body("That code was wrong. Here's a new one: $it ${if (it == 1) "try" else "tries"} left.", colors.danger) }
                ?: Body("It never leaves this phone; ${view.name} proves it has it.")
            Digits(stage.digits ?: "")
            TextButton(onClick = cancel) { Text("Cancel", color = colors.foreground) }
        }
        // Type, typing side.
        else -> {
            var typed by remember(stage.triesLeft) { mutableStateOf("") }
            val focus = remember { FocusRequester() }
            LaunchedEffect(stage.triesLeft) { focus.requestFocus() }
            Title("Type the code")
            stage.triesLeft?.let { Body("Wrong code. ${view.name} shows a new one: $it ${if (it == 1) "try" else "tries"} left.", colors.danger) }
                ?: Body("Type the 6 digits ${view.name} shows.")
            Spacer(Modifier.height(20.dp))
            BasicTextField(
                typed,
                { next ->
                    val digits = next.filter(Char::isDigit).take(6)
                    typed = digits
                    if (digits.length == 6) node.scope.launch { node.pairing.typed(view.requestId, digits) }
                },
                Modifier.focusRequester(focus),
                enabled = !stage.checking,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                decorationBox = {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (i in 0 until 6) {
                            Box(
                                Modifier.size(44.dp, 56.dp).clip(Squircle(16.dp)).background(if (i == typed.length) colors.chipOn else colors.field),
                                contentAlignment = Alignment.Center,
                            ) { Text(typed.getOrNull(i)?.toString() ?: "", fontSize = 26.sp, fontWeight = FontWeight.SemiBold, fontFamily = FontFamily.Monospace) }
                        }
                    }
                },
            )
            Spacer(Modifier.height(20.dp))
            if (stage.checking || stage.confirmed) CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 3.dp)
            else TextButton(onClick = cancel) { Text("Cancel", color = colors.foreground) }
        }
    }
}

@Composable
private fun Digits(digits: String) {
    Text(
        digits.chunked(3).joinToString(" "),
        Modifier.padding(vertical = 24.dp),
        fontSize = 44.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, letterSpacing = 4.sp, color = colors.foreground,
    )
}

@Composable
private fun Title(text: String) {
    Text(text, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
    Spacer(Modifier.height(6.dp))
}

@Composable
private fun Body(text: String, color: Color = colors.muted) =
    Text(text, style = MaterialTheme.typography.bodyMedium, color = color, textAlign = TextAlign.Center)

/** The other device's circle, breathing while it's waited on. */
@Composable
private fun Pulsing(name: String, seed: String) {
    val t = rememberInfiniteTransition(label = "pulse")
    val scale by t.animateFloat(0.94f, 1.06f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "scale")
    Box(Modifier.padding(vertical = 16.dp).scale(scale)) { Avatar(name, seed, 80.dp, deviceId = seed) }
}
