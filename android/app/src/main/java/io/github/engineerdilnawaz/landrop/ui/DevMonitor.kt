package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.background
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import io.github.engineerdilnawaz.landrop.core.DevMetrics
import kotlin.math.roundToInt

/**
 * The performance monitor card, over every screen while its switch is on (Settings → Developer mode): frames, memory,
 * CPU, GCs and the open chat's pages (DevMetrics), read only while it's shown and the app is in front.
 */
@Composable
fun BoxScope.DevMonitor() {
    val on by DevMetrics.shown.collectAsStateWithLifecycle()
    if (!on) return
    val window = androidx.activity.compose.LocalActivity.current?.window ?: return
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(window, lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { DevMetrics.track(window) } }
    MonitorCard()
}

/**
 * The card itself: dragged anywhere on screen, always wholly in view. A tap opens what each number means, a long press
 * folds it to the frame rate and back. It alone reads the numbers, in a layer of its own, so their changing once a
 * second redraws only it. Drawn in the theme's inverse (dark on a light app, light on a dark one) so it stands out over
 * any chat, and each number in green, orange or red by how it's doing ([Health]).
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun BoxScope.MonitorCard() {
    val now by DevMetrics.now.collectAsStateWithLifecycle()
    var full by remember { mutableStateOf(true) }
    var explaining by remember { mutableStateOf(false) }
    val window = LocalWindowInfo.current.containerSize
    val safe = WindowInsets.safeDrawing
    val direction = LocalLayoutDirection.current
    val margin = with(LocalDensity.current) { 8.dp.roundToPx() }
    // Where it was put; it starts at the right edge, its top two fifths down so the card sits about mid-screen, clear of
    // the headers' buttons and search above and the message box below. inView moves the far right in to the edge.
    var at by remember { mutableStateOf(IntOffset(Int.MAX_VALUE, window.height * 2 / 5)) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    /** `p`, moved where need be so all of the card shows: in the window, clear of the bars, cutouts and keyboard. */
    fun Density.inView(p: IntOffset): IntOffset {
        val left = safe.getLeft(this, direction) + margin
        val top = safe.getTop(this) + margin
        val right = window.width - safe.getRight(this, direction) - margin - size.width
        val bottom = window.height - safe.getBottom(this) - margin - size.height
        return IntOffset(p.x.coerceIn(left, maxOf(left, right)), p.y.coerceIn(top, maxOf(top, bottom)))
    }
    // The card is the theme's inverse, so its inks are those for the other darkness.
    val onDark = !colors.dark
    Column(
        // Kept in view as it's laid out: a rotation, a resize or the keyboard moves it without recomposing anything.
        Modifier.align(AbsoluteAlignment.TopLeft).absoluteOffset { inView(at) }.graphicsLayer()
            .onSizeChanged { size = it }
            .pointerInput(window) {
                detectDragGestures { change, drag ->
                    change.consume()
                    at = inView(inView(at) + IntOffset(drag.x.roundToInt(), drag.y.roundToInt()))
                }
            }
            .clip(RoundedCornerShape(12.dp)).background(colors.foreground)
            .combinedClickable(onLongClick = { full = !full }) { explaining = true }
            .padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        val n = now
        if (n == null) {
            Text("– fps", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.panel)
            return@Column
        }
        Text(gauged(onDark, Health.fps(n) to "${n.fps} fps"), fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        if (full) {
            Line(gauged(onDark, Health.plain to "Frame ", Health.frame(n) to "%.1f ms".format(n.frameMs), Health.plain to " · worst ", Health.worstFrame(n) to "%.1f".format(n.worstFrameMs)))
            Line(gauged(onDark, Health.plain to "Janky ", Health.janky(n) to n.janky.compact(), Health.plain to " · GC ", Health.gc(n) to "${gcPerMinute(n).compact()}/min"))
            Line(gauged(onDark, Health.plain to "Memory ", Health.memory(n) to "${n.memoryMb} MB", Health.plain to " · CPU ", Health.cpu(n) to "${n.cpuPercent}%", Health.plain to " of ${n.cores} cores"))
            if (n.rows != null) Line(gauged(onDark, Health.plain to "Loaded ${n.rows.compact()} rows"))
            if (n.pageMs != null) Line(gauged(onDark, Health.plain to "Page ", Health.page(n) to "${n.pageMs} ms", Health.plain to " · slowest ", Health.slowestPage(n) to "${n.worstPageMs}"))
        }
    }
    if (explaining) Sheet(onDismiss = { explaining = false }, title = "Performance monitor", subtitle = "Long-press the card to fold it") {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 24.dp)) {
            for (g in Health.gauges) Explained(g)
        }
    }
}

/** GCs per minute of the card showing, counting a first minute as a whole one so a burst at the start reads as it is. */
private fun gcPerMinute(n: DevMetrics.Snapshot): Long = n.gcs * 60 / maxOf(60, n.seconds)

/** How a number is doing, and its ink on the card or the sheet. */
private enum class Level { Good, Watch, Bad, Plain }

/**
 * Green, orange or red: each 4.5:1 or more on the card and the sheet in both themes (checked against #18222A, #141B20,
 * #E7ECEF and #FBFCFC); `onDark` picks the light inks for a dark background.
 */
@Composable
private fun ink(level: Level, onDark: Boolean): Color = when (level) {
    Level.Good -> if (onDark) Color(0xFF4ADE80) else Color(0xFF166534)
    Level.Watch -> if (onDark) Color(0xFFFB923C) else Color(0xFF9A3412)
    Level.Bad -> if (onDark) Color(0xFFF87171) else Color(0xFFB91C1C)
    // The theme's own text on its own background; the inverse card's on the card.
    Level.Plain -> if (onDark == colors.dark) colors.foreground else colors.panel
}

/** Words in pieces, each in the ink of how it's doing. */
@Composable
private fun gauged(onDark: Boolean, vararg parts: Pair<Level, String>) = buildAnnotatedString {
    for ((level, text) in parts) withStyle(SpanStyle(color = ink(level, onDark))) { append(text) }
}

/** What a number means and where it's good, to read in the sheet. */
private class Gauge(val name: String, val about: String, val good: String, val watch: String, val bad: String)

/**
 * Where each number is good, worth watching, or bad, in one place for the card's colours and the sheet's words.
 * Frames are judged at 60 Hz (16.7 ms a frame); a page by whether it's read within half a frame.
 */
private object Health {
    val plain = Level.Plain
    private fun lowIsGood(v: Number, good: Double, watch: Double) = v.toDouble().let { if (it <= good) Level.Good else if (it <= watch) Level.Watch else Level.Bad }

    // Nothing drawn is a still screen, not a slow one.
    fun fps(n: DevMetrics.Snapshot) = if (n.fps == 0) Level.Plain else if (n.fps >= 55) Level.Good else if (n.fps >= 40) Level.Watch else Level.Bad
    fun frame(n: DevMetrics.Snapshot) = if (n.fps == 0) Level.Plain else lowIsGood(n.frameMs, 12.0, 16.0)
    fun worstFrame(n: DevMetrics.Snapshot) = if (n.fps == 0) Level.Plain else lowIsGood(n.worstFrameMs, 16.0, 33.0)
    fun janky(n: DevMetrics.Snapshot) = lowIsGood(n.janky, 0.0, 5.0)
    fun gc(n: DevMetrics.Snapshot) = lowIsGood(gcPerMinute(n), 10.0, 60.0)
    fun memory(n: DevMetrics.Snapshot) = lowIsGood(n.memoryMb, 150.0, 300.0)
    fun cpu(n: DevMetrics.Snapshot) = lowIsGood(n.cpuPercent, 30.0, 60.0)
    fun page(n: DevMetrics.Snapshot) = lowIsGood(n.pageMs ?: 0, 8.0, 16.0)
    fun slowestPage(n: DevMetrics.Snapshot) = lowIsGood(n.worstPageMs ?: 0, 16.0, 50.0)

    val gauges = listOf(
        Gauge("FPS", "Frames drawn in the last second. It falls to 0 on a still screen, which is fine.", "55 or more", "40–54", "under 40"),
        Gauge("Frame", "The app's time on one frame, on average over the last second. Under 16.7 ms keeps 60 fps.", "12 ms or less", "12–16 ms", "over 16 ms"),
        Gauge("Worst frame", "The slowest frame in the last second: one over 33 ms is a stutter you can see.", "16 ms or less", "16–33 ms", "over 33 ms"),
        Gauge("Janky", "Frames that missed their deadline since the card was shown, as Android counts them.", "0", "1–5", "more than 5"),
        Gauge("GC", "Clean-ups of memory the app threw away, per minute. Many mean it makes too much garbage.", "10 or fewer", "11–60", "over 60"),
        Gauge("Memory", "All the memory the app holds now. It should settle, not keep climbing.", "150 MB or less", "150–300 MB", "over 300 MB"),
        Gauge("CPU", "How busy the app keeps the phone's cores together. 100% is every core flat out.", "30% or less", "30–60%", "over 60%"),
        Gauge("Loaded", "The open chat's rows held in memory: its messages, and the notes and days between them. Capped, so it stays put however far you scroll.", "—", "—", "—"),
        Gauge("Page", "How long the last page of messages took to read from storage.", "8 ms or less", "8–16 ms", "over 16 ms"),
        Gauge("Slowest page", "The slowest page read since the card was shown: a long one is a stall.", "16 ms or less", "16–50 ms", "over 50 ms"),
    )
}

/** One number in the sheet: its name, what it means, then its ranges in their colours. */
@Composable
private fun Explained(g: Gauge) {
    val onDark = colors.dark
    Column(Modifier.padding(vertical = 10.dp)) {
        Text(g.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        Text(g.about, fontSize = 13.sp, color = colors.muted)
        if (g.good != "—") Text(
            gauged(onDark, Level.Good to "Good ${g.good}", Level.Plain to " · ", Level.Watch to "Watch ${g.watch}", Level.Plain to " · ", Level.Bad to "Bad ${g.bad}"),
            fontSize = 13.sp,
        )
    }
}

@Composable
private fun Line(text: androidx.compose.ui.text.AnnotatedString) = Text(text, fontSize = 12.sp)
