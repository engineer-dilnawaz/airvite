package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.spring
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.AnchoredDraggableState
import androidx.compose.foundation.gestures.DraggableAnchors
import androidx.compose.foundation.gestures.animateTo
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitVerticalTouchSlopOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

// The folded tab: one wide, low hump out of its bar's edge, in the bar's own colour, as if the bar swelled there.
private val TAB_WIDTH = 96.dp
private val TAB_HEIGHT = 24.dp

/**
 * The hump: a single smooth swell out of an edge, curving in gently where it leaves it and round over the top, with no
 * flat part and no corner anywhere. [hangs] is down from an edge above (the header); otherwise it rises from one below.
 */
private fun humpPath(w: Float, h: Float, hangs: Boolean): Path {
    fun y(v: Float) = if (hangs) v else h - v
    return Path().apply {
        moveTo(0f, y(0f))
        cubicTo(w * 0.24f, y(0f), w * 0.24f, y(h), w * 0.5f, y(h))
        cubicTo(w * 0.76f, y(h), w * 0.76f, y(0f), w, y(0f))
        close()
    }
}

/**
 * A soft shade around a hump, so it reads over busy messages without a border or an elevation: its own outline a few
 * times, each a little larger and fainter, which fades out like a blur. [edge] is the middle of the edge it grows from.
 */
private fun DrawScope.humpShade(path: Path, edge: Offset, strength: Float, dark: Boolean) {
    if (strength <= 0f) return
    val ink = (if (dark) Color.Black else Color(0xFF0B141A)).copy(alpha = (if (dark) 0.015f else 0.0035f) * strength)
    for (i in 8 downTo 1) scale(1f + 0.022f * i, 1f + 0.08f * i, edge) { drawPath(path, ink) }
}

// The message box the copy offer sits on (ChatComposer's Composer): its side inset, the padding above its fill and how far
// its top corners curve in. Out, the offer is the box's own width and fills those corners, so the two read as one.
private val BOX_SIDE = 12.dp
private val BOX_GAP = 4.dp
private val BOX_CORNER = 30.dp
/** How long a bar stays out untouched before it folds itself away. */
private const val AUTO_FOLD_MS = 10_000L
/** How long the dome takes to form, before it can stir. */
private const val DRIP_MS = 700L
/** Folded with something that needs seeing, how long between the dome's stirs until it's opened. */
private const val STIR_AGAIN_MS = 20_000L
/** How much longer the dome draws out of its edge as it stirs, as a share of its height. */
private const val STIR = 0.45f
/** The offer's top corners while it's out, as it always had. */
private val OFFER_CORNER = 22.dp

/**
 * A vertical drag that folds or unfolds a bar, following the finger by where it is on the screen: the bar and its tab
 * move as it folds, so their own coordinates would swallow the very movement they follow. A drag a child takes first
 * (the notices' pager) is left to it. Let go, [onEnd] gets the speed.
 */
private fun Modifier.foldDrag(fold: AnchoredDraggableState<Fold>, where: () -> LayoutCoordinates?, onEnd: (Float) -> Unit) =
    pointerInput(fold) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            val start = awaitVerticalTouchSlopOrCancellation(down.id) { change, _ -> change.consume() } ?: return@awaitEachGesture
            val first = where() ?: return@awaitEachGesture
            var last = first.localToRoot(down.position).y
            val speed = VelocityTracker()
            var change: PointerInputChange = start
            while (true) {
                val y = (where() ?: break).localToRoot(change.position).y
                fold.dispatchRawDelta(y - last)
                last = y
                speed.addPosition(change.uptimeMillis, Offset(0f, y))
                change.consume()
                change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                if (!change.pressed) break
            }
            onEnd(speed.calculateVelocity().y)
        }
    }

/** A bar that's out, or folded away into its dome. */
enum class Fold { Out, Away }

/** How a bar folds and comes back out: a little give before it settles, so it pours rather than snaps. */
private val FoldSpring = spring<Float>(dampingRatio = 0.8f, stiffness = Spring.StiffnessMediumLow)

/** Folds or unfolds with the spring. A finger taking it over midway isn't a failure; only this coroutine ending is. */
internal suspend fun AnchoredDraggableState<Fold>.foldTo(to: Fold) {
    try { animateTo(to, FoldSpring) } catch (e: CancellationException) { currentCoroutineContext().ensureActive() }
}

/** Which edge a [Foldable] folds into: [Top] hangs under a header, [Bottom] sits on a bar below (the message box). */
enum class FoldEdge { Top, Bottom }

/** A [Foldable]'s state, out or folded; read its `settledValue` to remember it, or [foldTo] to move it. */
@Composable
internal fun rememberFoldState(initial: Fold = Fold.Out): AnchoredDraggableState<Fold> = remember { AnchoredDraggableState(initial) }

/**
 * A bar that a swipe folds away into a small dome on its [edge] and brings back, the one way every bar in a chat folds.
 *
 * Use: `Foldable(FoldEdge.Top, show = "Show notice", key = whatIsNew) { MyBar() }`. The bar draws its own fill for
 * [FoldEdge.Top]; for [FoldEdge.Bottom] it doesn't, as this draws the shape: the message box's width, sitting on it,
 * shrinking into the dome. [show] is the dome's description for a screen reader; the bar gets "Minimise".
 *
 * - Swiped toward its edge it folds, back the other way (on the bar or the dome) or a tap on the dome brings it out; it
 *   follows the finger and settles with a spring, the fling deciding which way. A swipe the content scrolls with first
 *   (a pager) goes to it, and what's left folds.
 * - Left untouched for 10 s ([autoFold]) it folds itself, with the same spring; a touch starts that over.
 * - The dome comes in like a drop: it swells out of the edge, a touch long, and settles round.
 * - A new [key] (new content) never brings it out by itself: out, it starts the 10 s over; folded, the dome slides out
 *   and back a couple of times. While [attention] (something that has to be seen or answered), it does that again every
 *   20 s until it's opened. The first key it's given stirs it only with [attention], once the dome has formed.
 * - How far it's folded is read only as things are measured, placed and drawn: folding never recomposes the screen, and
 *   what's laid out around it follows its height as it's measured. The dome takes no room of its own.
 */
@Composable
internal fun Foldable(
    edge: FoldEdge,
    show: String,
    modifier: Modifier = Modifier,
    key: Any? = null,
    autoFold: Boolean = true,
    attention: Boolean = false,
    state: AnchoredDraggableState<Fold> = rememberFoldState(),
    content: @Composable () -> Unit,
) {
    val fold = state
    val up = edge == FoldEdge.Top
    val scope = rememberCoroutineScope()
    val firstKey = remember { arrayOf(key) }
    // 0 to 1 as the dome first forms; then how far out it is as it stirs. Both read only as it's drawn.
    val drop = remember { Animatable(0f) }
    val born = remember { android.os.SystemClock.uptimeMillis() }
    LaunchedEffect(Unit) { drop.animateTo(1f, spring(dampingRatio = 0.5f, stiffness = Spring.StiffnessLow)) }
    val stir = remember { Animatable(0f) }
    val needed by rememberUpdatedState(attention)
    LaunchedEffect(key) {
        // What it opens with stirs it only if it has to be seen, once the dome has formed.
        val first = key == firstKey[0]
        if (first && !needed) return@LaunchedEffect
        firstKey[0] = key
        if (fold.settledValue != Fold.Away) return@LaunchedEffect
        // Not before the dome has formed.
        delay(born + DRIP_MS - android.os.SystemClock.uptimeMillis())
        coroutineScope {
            val stirring = launch {
                while (true) {
                    // Out and back, twice, the second a little less.
                    for (far in floatArrayOf(1f, 0.7f)) {
                        stir.animateTo(far, tween(280, easing = FastOutSlowInEasing))
                        stir.animateTo(0f, tween(320, easing = FastOutSlowInEasing))
                    }
                    if (!needed) break
                    delay(STIR_AGAIN_MS)
                }
            }
            // Seen once is enough: opened, it stops.
            snapshotFlow { fold.settledValue }.first { it == Fold.Out }
            stirring.cancel()
            stir.snapTo(0f)
        }
    }
    // Bumped by every touch on it: each gives it another 10 s out. Read only by the timer, never as it's composed.
    // New content ([key]) starts the 10 s over too.
    var stirred by remember { mutableIntStateOf(0) }
    if (autoFold) LaunchedEffect(fold, key) {
        snapshotFlow { stirred to fold.settledValue }.collectLatest { (_, at) ->
            if (at == Fold.Out) { delay(AUTO_FOLD_MS); fold.foldTo(Fold.Away) }
        }
    }
    val dark = colors.dark
    val flung = with(LocalDensity.current) { 125.dp.toPx() }
    // 0 out, 1 folded away.
    fun away(): Float {
        val end = if (fold.anchors.hasPositionFor(Fold.Away)) fold.anchors.positionOf(Fold.Away) else Float.NaN
        val at = fold.offset
        return if (end.isNaN() || end == 0f || at.isNaN()) (if (fold.currentValue == Fold.Away) 1f else 0f) else (at / end).coerceIn(0f, 1f)
    }
    // Let go: a fling decides which way, else whichever end it's nearer.
    suspend fun settle(velocity: Float) {
        val towardAway = if (up) velocity < -flung else velocity > flung
        val towardOut = if (up) velocity > flung else velocity < -flung
        fold.foldTo(if (towardAway) Fold.Away else if (towardOut) Fold.Out else if (away() > 0.5f) Fold.Away else Fold.Out)
    }
    // Where the bar and its tab are, to follow a finger on screen rather than on them: both move with the fold.
    val bar = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val tab = remember { arrayOfNulls<LayoutCoordinates>(1) }
    // What the bar's own content (the notices' pager) leaves of a drag folds or unfolds it; a half-folded bar goes back
    // the way it came before the pager pages.
    val nested = remember(fold, up, flung) {
        object : NestedScrollConnection {
            fun moving() = away().let { it > 0f && it < 1f }
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                val back = if (up) available.y > 0f else available.y < 0f
                return if (source == NestedScrollSource.UserInput && back && moving()) Offset(0f, fold.dispatchRawDelta(available.y)) else Offset.Zero
            }
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
                if (source == NestedScrollSource.UserInput) Offset(0f, fold.dispatchRawDelta(available.y)) else Offset.Zero
            override suspend fun onPreFling(available: Velocity): Velocity {
                if (!moving()) return Velocity.Zero
                settle(available.y)
                return available
            }
            override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
                if (!moving()) return Velocity.Zero
                settle(available.y)
                return available
            }
        }
    }
    // Composed once per fold, not per frame: the folded bar leaves the screen reader for its chevron.
    val folded = fold.settledValue == Fold.Away
    // The bar's whole height, as last measured: rising from the message box it takes no room of its own, so how much
    // of it shows is worked out from this as it's drawn.
    val whole = remember { IntArray(1) }
    fun shown() = whole[0] * (1f - away())
    val under = with(LocalDensity.current) { (BOX_GAP + BOX_CORNER).toPx() }
    Layout(
        content = {
            Box(
                Modifier.onPlaced { bar[0] = it }
                    .foldDrag(fold, { bar[0] }) { v -> scope.launch { settle(v) } }
                    .nestedScroll(nested)
                    .pointerInput(Unit) {
                        awaitPointerEventScope { while (true) { awaitPointerEvent(PointerEventPass.Initial); stirred++ } }
                    }
                    .then(
                        if (folded) Modifier.clearAndSetSemantics {}
                        else Modifier.semantics { customActions = listOf(CustomAccessibilityAction("Minimise") { scope.launch { fold.foldTo(Fold.Away) }; true }) },
                    )
                    // Under the header it's cut at its own edge. On the message box it floats over the messages, taking no
                    // room, so the list never moves as it comes and goes: cut where the box's top is.
                    .then(if (up) Modifier.clipToBounds() else Modifier.drawWithContent {
                        // Cut to the message box's own outline, reaching up as far as it shows: the box seems to grow
                        // taller for it, and as it folds the last of it goes behind the box's rounded top, with nothing
                        // straight left over.
                        val w = size.width - 2 * BOX_SIDE.toPx()
                        val outline = Squircle(BOX_CORNER, BOX_CORNER, 0.dp, 0.dp).createOutline(Size(w, shown() + under), layoutDirection, this)
                        val path = (outline as? androidx.compose.ui.graphics.Outline.Generic)?.path ?: return@drawWithContent drawContent()
                        translate(BOX_SIDE.toPx(), -shown()) { clipPath(path) { translate(-BOX_SIDE.toPx(), shown()) { this@drawWithContent.drawContent() } } }
                    })
                    // Measured whole, then shown only as much as is still out: it slides under the header, or down
                    // behind the message box.
                    .layout { measurable, constraints ->
                        val p = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
                        // On the message box its foot is always behind the box, filling its rounded top from behind.
                        val tall = if (up) p.height else p.height - under.roundToInt()
                        val end = if (up) -tall.toFloat() else tall.toFloat()
                        if (!fold.anchors.hasPositionFor(Fold.Away) || fold.anchors.positionOf(Fold.Away) != end) {
                            fold.updateAnchors(DraggableAnchors { Fold.Out at 0f; Fold.Away at end })
                        }
                        val gone = (away() * tall).roundToInt()
                        // Under the header it slides up behind it; on the message box, down behind that.
                        whole[0] = tall
                        if (up) layout(p.width, p.height - gone) { p.place(0, -gone) }
                        else layout(p.width, 0) { p.place(0, -(tall - gone)) }
                    },
            ) {
                // On the message box it's one container with it, the way the notices are one with the header: the
                // box's width and fill, round on top, its foot reaching down behind the box.
                if (up) content() else Column(
                    Modifier.padding(horizontal = BOX_SIDE).background(if (colors.dark) colors.field else colors.panel, Squircle(OFFER_CORNER, OFFER_CORNER, 0.dp, 0.dp)),
                ) {
                    content()
                    Spacer(Modifier.height(BOX_GAP + BOX_CORNER))
                }
            }
            // The tab: hanging from the header's bottom edge in its fill, drawn here; rising from the message box, the
            // offer's own shape shrunk to it, drawn behind everything below. Its touch target is the full 48dp.
            val fill = if (up || !colors.dark) colors.panel else colors.field
            Box(
                Modifier.width(TAB_WIDTH).height(48.dp)
                    .onPlaced { tab[0] = it }
                    .foldDrag(fold, { tab[0] }) { v -> scope.launch { settle(v) } }
                    // Out, a tap on it folds the bar; folded, brings it out.
                    .clickable(role = Role.Button) { scope.launch { fold.foldTo(if (folded) Fold.Out else Fold.Away) } }
                    .semantics { contentDescription = if (folded) show else "Minimise" },
                contentAlignment = if (up) Alignment.TopCenter else Alignment.BottomCenter,
            ) {
                Box(
                    Modifier.size(TAB_WIDTH, TAB_HEIGHT).graphicsLayer {
                        // Forming, it swells out of the edge, a little long before it settles.
                        val d = drop.value
                        transformOrigin = TransformOrigin(0.5f, if (up) 0f else 1f)
                        scaleY = d
                        scaleX = 0.6f + 0.4f * d.coerceAtMost(1f)
                        alpha = d.coerceIn(0f, 1f)
                    }.then(
                        Modifier.drawWithCache {
                            val path = humpPath(size.width, size.height, hangs = up)
                            val root = Offset(size.width / 2, if (up) 0f else size.height)
                            onDrawBehind {
                                // Stirring, it draws out longer and back, never leaving its edge, as if pulling the bar.
                                scale(1f, 1f + STIR * stir.value, root) {
                                    humpShade(path, root, strength = 1f, dark = dark)
                                    drawPath(path, fill)
                                }
                            }
                        },
                    ),
                    contentAlignment = Alignment.Center,
                ) { Icon(
                    // It turns with the fold, read as it's drawn: pointing the way the bar goes next.
                    Ico.ArrowDown, null, Modifier.size(16.dp).graphicsLayer {
                        rotationZ = (if (up) 1f - away() else away()) * 180f
                        // Kept in the middle of the dome as it draws out.
                        translationY = stir.value * STIR * TAB_HEIGHT.toPx() / 2 * (if (up) 1f else -1f)
                    }, tint = colors.foreground) }
            }
        },
        modifier,
    ) { measurables, constraints ->
        val barP = measurables[0].measure(constraints.copy(minHeight = 0))
        val tab = measurables[1].measure(Constraints())
        val a = away()
        val height = barP.height
        val width = if (constraints.hasBoundedWidth) constraints.maxWidth else barP.width
        // The tab rides the bar's moving edge and grows out of it as the bar folds in; opening, the bar pours back out of
        // it while it sinks into the edge. The same both ways: hanging under the header, rising from the message box.
        val gap = BOX_GAP.roundToPx()
        layout(width, height) {
            barP.place(0, 0)
            // Always there, on the bar's outer edge: out, it's the clear place to fold it; folded, to bring it back.
            tab.place((width - tab.width) / 2, if (up) height else (-shown()).roundToInt() - tab.height + gap)
        }
    }
}
