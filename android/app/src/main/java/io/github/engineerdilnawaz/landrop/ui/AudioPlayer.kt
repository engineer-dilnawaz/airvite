package io.github.engineerdilnawaz.landrop.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Message
import kotlin.math.abs

internal val artColours = listOf(
    0xFF7C4DFF to 0xFF2F80ED, 0xFFE76F51 to 0xFFDB2777, 0xFF2A9D8F to 0xFF04855D, 0xFF6D28D9 to 0xFFDB2777, 0xFF0090FF to 0xFF12A594,
)

/**
 * An audio file full screen: its cover (the type on a gradient that breathes while playing), name and size, a big
 * waveform you can tap or drag to move through, its times, and back 10 s, play/pause, ahead 10 s and the speed.
 * [action]: at the header's right, such as Add to link; [extra]: at the right of the controls, across from the speed.
 */
@Composable
fun AudioScreen(m: Message, a: Attach.Audio, action: (@Composable () -> Unit)? = null, extra: (@Composable () -> Unit)? = null, onDismiss: () -> Unit) {
    val player = LocalPlayer.current
    val playing = player.isPlaying(m.id)
    val progress = player.at(m.id)
    val ext = a.name.substringAfterLast('.', "").uppercase().take(4).ifEmpty { "AUDIO" }
    val (top, bottom) = artColours[abs(a.name.hashCode()) % artColours.size]
    // Its length: from the message, else read from the file itself (laptop recordings often don't say).
    val context = androidx.compose.ui.platform.LocalContext.current
    val read by androidx.compose.runtime.produceState(a.seconds, a.asset) {
        if (a.seconds > 0 || a.asset == null) return@produceState
        value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            runCatching {
                val r = android.media.MediaMetadataRetriever()
                try { r.setDataSource(context, android.net.Uri.parse(a.asset)); (r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLong() ?: 0L) / 1000 } finally { r.release() }
            }.getOrDefault(0L).toInt()
        }
    }
    // One streamed here can't be read that way (it's on the network): the player says, once it plays.
    val seconds = read.takeIf { it > 0 } ?: player.length(m.id, 0)
    fun skip(by: Int) = player.seek(m.id, progress + by.toFloat() / seconds.coerceAtLeast(1))

    AudioFrame(
        Color(top), Color(bottom), playing, onDismiss, whoSent(m.senderId, m.senderName), chatInfoTime(m.createdAt), a.name, "${bytes(a.size)} · $ext", action,
        cover = {
            Wave(a.name, 1f, playing, Color.White.copy(alpha = 0.9f), Color.White, Modifier.fillMaxWidth(0.6f).height(72.dp), count = 18)
            Text(ext, Modifier.align(Alignment.BottomStart).padding(20.dp), fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Color.White.copy(alpha = 0.85f))
        },
    ) {
        // Tap or drag along the waveform to move through it.
        Wave(
            a.name, progress, playing, colors.accentFill, colors.foreground.copy(alpha = 0.18f),
            Modifier.fillMaxWidth().height(56.dp)
                .pointerInput(m.id) { detectTapGestures { player.seek(m.id, it.x / size.width) } }
                .pointerInput(m.id) { detectHorizontalDragGestures { change, _ -> player.seek(m.id, change.position.x / size.width) } },
            count = 56,
        )
        Spacer(Modifier.height(8.dp))
        Row {
            // Where it is, and how long it is in all.
            Text(longClock((progress * seconds).toInt()), fontSize = 13.sp, color = colors.muted)
            Spacer(Modifier.weight(1f))
            if (seconds > 0) Text(longClock(seconds), fontSize = 13.sp, color = colors.muted)
        }
        Spacer(Modifier.height(20.dp))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(64.dp)) { SpeedChip(player.speed(m.id), colors.foreground, big = true) { player.nextSpeed(m.id) } }
            Spacer(Modifier.weight(1f))
            IconButton(onClick = { skip(-10) }, Modifier.size(52.dp)) { Icon(Ico.Back10, "Back 10 seconds", Modifier.size(30.dp), tint = colors.foreground) }
            Spacer(Modifier.width(16.dp))
            Box(
                Modifier.size(72.dp).clip(CircleShape).background(colors.accentFill).clickable { player.toggle(m.id, a.name, a.seconds, a.asset) },
                contentAlignment = Alignment.Center,
            ) { Icon(if (playing) Ico.PauseBold else Ico.PlayBold, if (playing) "Pause" else "Play", Modifier.size(30.dp), tint = Color.White) }
            Spacer(Modifier.width(16.dp))
            IconButton(onClick = { skip(10) }, Modifier.size(52.dp)) { Icon(Ico.Ahead10, "Ahead 10 seconds", Modifier.size(30.dp), tint = colors.foreground) }
            Spacer(Modifier.weight(1f))
            Box(Modifier.width(64.dp), contentAlignment = Alignment.CenterEnd) { extra?.invoke() }
        }
    }
}

/**
 * The audio player's page, shared with the voice recorder: the top, from the bar to the name, on two colours drifting
 * slowly (livelier while [lively]); the header (close, [title] over [subtitle], [action] at its right); the cover, a
 * squircle on the two colours that breathes while lively, holding [cover]; [name] and [detail] under it; then [controls].
 */
@Composable
internal fun AudioFrame(
    top: Color, bottom: Color, lively: Boolean, onDismiss: () -> Unit,
    title: String, subtitle: String, name: String, detail: String,
    action: (@Composable () -> Unit)? = null,
    cover: @Composable androidx.compose.foundation.layout.BoxScope.() -> Unit,
    controls: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit,
) {
    BackHandler(onBack = onDismiss)
    val breath by rememberInfiniteTransition(label = "breath").animateFloat(
        1f, 1.04f, infiniteRepeatable(tween(1200), RepeatMode.Reverse), label = "scale",
    )
    Column(
        Modifier.fillMaxSize().background(colors.panel).clickable(interactionSource = null, indication = null) {}
            .navigationBarsPadding(),
    ) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
        Aura(top, bottom, lively, Modifier.matchParentSize())
        // The glow runs up under the status bar; only what's on it keeps clear.
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().height(64.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onDismiss) { Icon(Ico.Back, "Close", tint = colors.foreground) }
            Column(Modifier.weight(1f)) {
                Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                // Over the glow, plain grey can fall below 4.5:1; the text colour softened stays well above it.
                Text(subtitle, fontSize = 13.sp, color = colors.foreground.copy(alpha = 0.75f), maxLines = 1)
            }
            action?.invoke()
        }
        Column(
            Modifier.weight(1f).fillMaxWidth().padding(horizontal = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
        ) {
            Box(
                Modifier.fillMaxWidth(0.78f).aspectRatio(1f).scale(if (lively) breath else 1f).clip(Squircle(40.dp))
                    .background(Brush.linearGradient(listOf(top, bottom))),
                contentAlignment = Alignment.Center, content = cover,
            )
            Spacer(Modifier.height(36.dp))
            Text(name, fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(6.dp))
            Text(detail, fontSize = 14.sp, color = colors.foreground.copy(alpha = 0.75f))
        }
        }
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 24.dp), content = controls)
    }
}

internal fun longClock(seconds: Int) = "%02d:%02d".format(seconds / 60, seconds % 60)

/**
 * Soft blots of the cover's two colours drifting on their own paths and swelling a little, fading into the page at
 * the bottom. Playing, they drift faster and glow brighter; paused, they all but rest.
 */
@Composable
private fun Aura(top: Color, bottom: Color, playing: Boolean, modifier: Modifier) {
    val speed by androidx.compose.animation.core.animateFloatAsState(if (playing) 1f else 0.2f, tween(900), label = "speed")
    val glow by androidx.compose.animation.core.animateFloatAsState(if (playing) 1f else 0.65f, tween(900), label = "glow")
    var t by androidx.compose.runtime.remember { androidx.compose.runtime.mutableFloatStateOf(0f) }
    androidx.compose.runtime.LaunchedEffect(Unit) {
        var last = androidx.compose.runtime.withFrameMillis { it }
        while (true) {
            val now = androidx.compose.runtime.withFrameMillis { it }
            t += (now - last) / 1000f * speed
            last = now
        }
    }
    val page = colors.panel
    val strength = if (colors.dark) 0.42f else 0.32f
    androidx.compose.foundation.Canvas(modifier.clipToBounds()) {
        val w = size.width
        val h = size.height
        val r = maxOf(w, h) * 0.5f
        fun blot(c: Color, x: Float, y: Float, scale: Float) {
            val centre = androidx.compose.ui.geometry.Offset(x, y)
            drawCircle(Brush.radialGradient(listOf(c.copy(alpha = strength * glow), Color.Transparent), centre, r * scale), r * scale, centre)
        }
        blot(top, w * (0.3f + 0.22f * kotlin.math.sin(t * 0.7f)), h * (0.3f + 0.14f * kotlin.math.cos(t * 0.5f)), 1f + 0.1f * kotlin.math.sin(t * 1.6f))
        blot(bottom, w * (0.72f + 0.2f * kotlin.math.cos(t * 0.6f)), h * (0.55f + 0.15f * kotlin.math.sin(t * 0.8f)), 0.95f + 0.1f * kotlin.math.cos(t * 1.3f))
        blot(androidx.compose.ui.graphics.lerp(top, bottom, 0.5f), w * (0.5f + 0.26f * kotlin.math.sin(t * 0.45f + 2f)), h * (0.15f + 0.1f * kotlin.math.cos(t * 0.9f)), 0.75f)
        drawRect(Brush.verticalGradient(0.65f to Color.Transparent, 1f to page))
    }
}
