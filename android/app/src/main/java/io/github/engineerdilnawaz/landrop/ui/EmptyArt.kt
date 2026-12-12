package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** What an empty list is for, which picks its picture: the laptops' kinds (apps/web/app/empty-state.tsx). */
enum class EmptyKind { Search, Unread, Groups, Private, Clipboard, Paused, Shared, Media, Files, Devices, Folder }

/**
 * A list with nothing to show, as on the laptops: the picture, what it means, and optionally the next step, rising in
 * as it appears.
 */
@Composable
fun EmptyState(kind: EmptyKind, title: String, body: String, action: String? = null, onAction: () -> Unit = {}) {
    val shown = remember { Animatable(0f) }
    LaunchedEffect(Unit) { shown.animateTo(1f, tween(320, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
    Column(
        Modifier.fillMaxWidth().graphicsLayer { alpha = shown.value; translationY = (1f - shown.value) * 8.dp.toPx() }
            .padding(horizontal = 32.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        EmptyArt(kind)
        Spacer(Modifier.height(20.dp))
        Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, textAlign = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        Text(body, Modifier.widthIn(max = 280.dp), fontSize = 14.sp, lineHeight = 22.sp, color = colors.muted, textAlign = TextAlign.Center)
        if (action != null) {
            Spacer(Modifier.height(20.dp))
            FilledAction(action, onClick = onAction)
        }
    }
}

// ---- The pictures: the laptops' SVGs on a 96-unit square, with their CSS animations' timings. ----

private val parser = PathParser()
private fun svg(d: String): Path = parser.parsePathString(d).toPath()

/** CSS ease-in-out, near enough. */
private fun ease(x: Float) = x * x * (3 - 2 * x)

/** Where `now` is in a loop of `period` ms that starts after `delay`; null before it starts. */
private fun phase(now: Long, period: Int, delay: Int = 0): Float? = if (now < delay) null else ((now - delay) % period) / period.toFloat()

/** 0 at the ends, 1 at the middle, eased: the shape of a "50% { … }" keyframe. */
private fun bump(p: Float) = if (p < 0.5f) ease(p / 0.5f) else ease((1 - p) / 0.5f)

/** How much of a line is drawn in empty-line: writes in over 35%, holds, then unwrites over the last 20%. */
private fun written(p: Float?) = when {
    p == null -> 0f
    p < 0.35f -> ease(p / 0.35f)
    p < 0.8f -> 1f
    else -> 1f - ease((p - 0.8f) / 0.2f)
}

/**
 * The art plays three rounds of its slowest part, then holds still mid-round, where every line is drawn: redrawn
 * every frame for as long as an empty screen stays open, it would keep the phone busy for nothing.
 */
private const val PLAYS_FOR_MS = 3 * 3200L + 1900L

@Composable
private fun clock(): State<Long> = produceState(0L) {
    val start = withFrameMillis { it }
    while (value < PLAYS_FOR_MS) withFrameMillis { value = minOf(it - start, PLAYS_FOR_MS) }
}

@Composable
private fun EmptyArt(kind: EmptyKind) {
    val time = clock()
    val accent = colors.accent
    val panel = colors.panel
    val paths = remember(kind) { artPaths(kind) }
    Canvas(Modifier.size(96.dp)) {
        val now = time.value
        scale(size.width / 96f, size.height / 96f, pivot = Offset.Zero) {
            drawCircle(accent.copy(alpha = 0.1f), radius = 44f, center = Offset(48f, 48f))
            translate(top = -4f * bump(phase(now, 3200)!!)) { drawKind(kind, paths, now, accent, panel) }
        }
    }
}

private fun artPaths(kind: EmptyKind): Map<String, Path> = when (kind) {
    EmptyKind.Unread, EmptyKind.Private -> mapOf(
        "bubble" to svg("M26 28h44a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H50L36 78V66h-10a8 8 0 0 1-8-8V36a8 8 0 0 1 8-8Z"),
        "tick" to svg("m36 47 8 8 16-16"),
        "shackle" to svg("M40 43v-4a8 8 0 0 1 16 0v4"),
    )
    EmptyKind.Groups -> mapOf(
        "leftBody" to svg("M16 70c0-8 6-13 14-13 3 0 5 .6 7 1.8-3 3-4.5 7-4.5 11.2Z"),
        "rightBody" to svg("M80 70c0-8-6-13-14-13-3 0-5 .6-7 1.8 3 3 4.5 7 4.5 11.2Z"),
        "body" to svg("M28 74c0-11 9-18 20-18s20 7 20 18Z"),
    )
    EmptyKind.Search -> mapOf("handle" to svg("m56 56 15 15"), "glint" to svg("M36 43h14"))
    EmptyKind.Clipboard, EmptyKind.Paused, EmptyKind.Shared -> mapOf("wave1" to svg("M74 21a7 7 0 0 1 5 5"), "wave2" to svg("M74 14a14 14 0 0 1 10 10"))
    EmptyKind.Media -> mapOf("hills" to svg("M24 66l14-16a3 3 0 0 1 4.6 0L52 61l5-5a3 3 0 0 1 4.2 0L72 66Z"))
    EmptyKind.Files -> mapOf("page" to svg("M30 18h24l16 16v40a8 8 0 0 1-8 8H30a8 8 0 0 1-8-8V26a8 8 0 0 1 8-8Z"), "fold" to svg("M54 18v12a4 4 0 0 0 4 4h12Z"))
    EmptyKind.Devices -> mapOf(
        "base" to svg("M8 68h56a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4Z"),
        "wave1" to svg("M64 28a8 8 0 0 1 8 0"), "wave2" to svg("M60 21a16 16 0 0 1 16 0"),
    )
    EmptyKind.Folder -> mapOf(
        "back" to svg("M18 30a6 6 0 0 1 6-6h14l6 6h28a6 6 0 0 1 6 6v4H18Z"),
        "front" to svg("M18 40h60v28a6 6 0 0 1-6 6H24a6 6 0 0 1-6-6Z"),
    )
}

private fun DrawScope.round(x: Float, y: Float, w: Float, h: Float, r: Float, color: Color) =
    drawRoundRect(color, Offset(x, y), Size(w, h), CornerRadius(r, r))

/** Lines of text that write themselves in, one after another, in the panel's colour. */
private fun DrawScope.lines(rows: List<Triple<Float, Float, Float>>, now: Long, panel: Color) {
    rows.forEachIndexed { i, (x, y, length) ->
        val f = written(phase(now, 3200, i * 350))
        if (f > 0f) drawLine(panel, Offset(x, y), Offset(x + length * f, y), strokeWidth = 5f, cap = StrokeCap.Round)
    }
}

/** Arcs that pulse one after the other: something going out. */
private fun DrawScope.waves(arcs: List<Path>, now: Long, accent: Color) = arcs.forEachIndexed { i, p ->
    val o = phase(now, 1600, i * 300)?.let { 0.2f + 0.8f * bump(it) } ?: 0.2f
    drawPath(p, accent.copy(alpha = o), style = Stroke(4f, cap = StrokeCap.Round))
}

/** The first `f` of a path, for one that draws itself. */
private fun DrawScope.partial(path: Path, f: Float, color: Color, width: Float) {
    if (f <= 0f) return
    val measure = PathMeasure().apply { setPath(path, false) }
    val out = Path()
    measure.getSegment(0f, measure.length * f, out, true)
    drawPath(out, color, style = Stroke(width, cap = StrokeCap.Round, join = StrokeJoin.Round))
}

private fun DrawScope.drawKind(kind: EmptyKind, p: Map<String, Path>, now: Long, accent: Color, panel: Color) {
    when (kind) {
        EmptyKind.Search -> {
            // The glass looks around: a little loop through four points.
            val k = phase(now, 3200)!!
            val pts = listOf(Offset(0f, 0f), Offset(4f, -3f), Offset(0f, -5f), Offset(-4f, -2f), Offset(0f, 0f))
            val seg = (k * 4).toInt().coerceAtMost(3)
            val t = ease(k * 4 - seg)
            val at = pts[seg] + (pts[seg + 1] - pts[seg]) * t
            translate(at.x, at.y) {
                drawCircle(accent, radius = 17f, center = Offset(43f, 43f), style = Stroke(6f))
                drawPath(p.getValue("handle"), accent, style = Stroke(7f, cap = StrokeCap.Round))
                drawPath(p.getValue("glint"), accent.copy(alpha = 0.45f), style = Stroke(4f, cap = StrokeCap.Round))
            }
        }
        EmptyKind.Unread -> {
            drawPath(p.getValue("bubble"), accent)
            // The tick draws itself: all read.
            partial(p.getValue("tick"), written(phase(now, 3200)), panel, 6f)
        }
        EmptyKind.Groups -> {
            // The two at the sides bob in turn, like people chatting.
            val side = accent.copy(alpha = 0.55f)
            translate(top = -4f * bump(phase(now, 1600)!!)) {
                drawCircle(side, 8f, Offset(30f, 40f)); drawPath(p.getValue("leftBody"), side)
            }
            translate(top = -4f * (phase(now, 1600, 800)?.let(::bump) ?: 0f)) {
                drawCircle(side, 8f, Offset(66f, 40f)); drawPath(p.getValue("rightBody"), side)
            }
            drawCircle(accent, 11f, Offset(48f, 36f))
            drawPath(p.getValue("body"), accent)
        }
        EmptyKind.Private -> {
            drawPath(p.getValue("bubble"), accent.copy(alpha = 0.35f))
            // The shackle lifts and clicks shut: private.
            val k = phase(now, 2800)!!
            val lift = when { k < 0.2f -> ease(k / 0.2f); k < 0.3f -> 1f; k < 0.45f -> 1f - ease((k - 0.3f) / 0.15f); else -> 0f }
            translate(top = -5f * lift) { drawPath(p.getValue("shackle"), accent, style = Stroke(5f, cap = StrokeCap.Round)) }
            round(35f, 43f, 26f, 19f, 5f, accent)
        }
        EmptyKind.Clipboard, EmptyKind.Paused, EmptyKind.Shared -> {
            // A clipboard: the board, its clip, and lines of text that write themselves in.
            round(25f, 24f, 46f, 56f, 9f, if (kind == EmptyKind.Paused) accent.copy(alpha = 0.35f) else accent)
            round(36f, 17f, 24f, 13f, 5f, accent)
            round(41f, 21f, 14f, 5f, 2.5f, panel)
            if (kind == EmptyKind.Paused) {
                val o = 1f - 0.55f * bump(phase(now, 2000)!!)
                round(38f, 42f, 7f, 24f, 3f, accent.copy(alpha = o)); round(51f, 42f, 7f, 24f, 3f, accent.copy(alpha = o))
            } else lines(listOf(Triple(34f, 42f, 28f), Triple(34f, 52f, 28f), Triple(34f, 62f, 18f)), now, panel)
            // Waves going out from the corner: shared with every device.
            if (kind == EmptyKind.Shared) waves(listOf(p.getValue("wave1"), p.getValue("wave2")), now, accent)
        }
        EmptyKind.Media -> {
            // A photo: hills, and a sun that glows.
            round(20f, 26f, 56f, 44f, 9f, accent)
            val k = bump(phase(now, 2400)!!)
            drawCircle(panel.copy(alpha = 1f - 0.3f * k), radius = 5f * (1f + 0.3f * k), center = Offset(60f, 40f))
            drawPath(p.getValue("hills"), panel.copy(alpha = 0.85f))
        }
        EmptyKind.Files -> {
            // A page with a folded corner, its lines writing in.
            drawPath(p.getValue("page"), accent)
            drawPath(p.getValue("fold"), panel.copy(alpha = 0.5f))
            lines(listOf(Triple(31f, 48f, 30f), Triple(31f, 58f, 30f), Triple(31f, 68f, 18f)), now, panel)
        }
        EmptyKind.Devices -> {
            // A laptop and a phone, with signal going out.
            round(14f, 34f, 44f, 30f, 5f, accent)
            round(19f, 39f, 34f, 20f, 2f, panel.copy(alpha = 0.85f))
            drawPath(p.getValue("base"), accent)
            round(66f, 40f, 20f, 34f, 5f, accent.copy(alpha = 0.7f))
            waves(listOf(p.getValue("wave1"), p.getValue("wave2")), now, accent)
        }
        EmptyKind.Folder -> {
            // A folder, with a page peeking out and settling back.
            drawPath(p.getValue("back"), accent.copy(alpha = 0.55f))
            translate(top = -4f * bump(phase(now, 1600)!!)) { round(28f, 28f, 40f, 26f, 4f, panel) }
            drawPath(p.getValue("front"), accent)
        }
    }
}
