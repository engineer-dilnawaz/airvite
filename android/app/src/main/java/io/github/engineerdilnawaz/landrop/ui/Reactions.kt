package io.github.engineerdilnawaz.landrop.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.QUICK_REACTIONS
import io.github.engineerdilnawaz.landrop.core.Reaction
import io.github.engineerdilnawaz.landrop.core.ReactionChip
import io.github.engineerdilnawaz.landrop.core.reactionChips
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** "Remove animations" is on in the system's settings: motion becomes a plain fade. */
@Composable
fun rememberReduceMotion(): Boolean {
    val context = LocalContext.current
    return remember {
        runCatching { android.provider.Settings.Global.getFloat(context.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
            .getOrDefault(false)
    }
}

/** The message a reaction bar is open over, and where its bubble sits on screen (root coordinates). */
class ReactTarget(val message: Message, val bounds: Rect, val mine: Boolean)

/**
 * A chat's reaction bar: which message it's open over, whether it's on its way out, and how far that bubble is lifted.
 * Bubbles read the lift only in their drawing layer (and only the one lifted, by a derived state), so opening and
 * closing it redraws one bubble, never the list.
 */
@Stable
class ReactBar {
    var target by mutableStateOf<ReactTarget?>(null)
    var leaving by mutableStateOf(false)
    /** The bubble lifted now, while the bar is open or leaving. */
    var liftId by mutableStateOf<String?>(null)
    val lift = Animatable(0f)
    fun open(t: ReactTarget) { target = t; leaving = false }
    fun close() { if (target != null) leaving = true }
}

val LocalReactBar = staticCompositionLocalOf<ReactBar?> { null }

/** How a lifted bubble grows and rises, at lift `p` (0…1): the bar's scrim cuts its hole to the same. */
private const val LIFT_SCALE = 0.035f
private val LIFT_RISE = 6.dp

/** Lifts the bubble of message `id` while its reaction bar is open: transform only, in its drawing layer. */
@Composable
fun Modifier.reactLift(id: String): Modifier {
    val bar = LocalReactBar.current ?: return this
    val lifted by remember(id) { androidx.compose.runtime.derivedStateOf { bar.liftId == id } }
    if (!lifted) return this
    return graphicsLayer {
        val p = bar.lift.value
        scaleX = 1f + LIFT_SCALE * p
        scaleY = scaleX
        translationY = -LIFT_RISE.toPx() * p
    }
}

/**
 * The reaction bar over a held bubble, with the rest of the chat dimmed around it: the quick five and ➕ spring in from
 * the bubble's corner, one after another, and leave quicker, all at once, on a pick, a touch anywhere else or Back.
 * Transform and opacity only. With Remove animations on, it fades. `current`: this phone's person's reaction now.
 */
@Composable
fun ReactionOverlay(bar: ReactBar, current: String?, onPick: (String) -> Unit, onMore: () -> Unit) {
    val t = bar.target ?: return
    val reduce = rememberReduceMotion()
    val haptics = LocalHapticFeedback.current
    val density = LocalDensity.current
    val appear = remember(t) { Animatable(0f) }
    val dim = remember(t) { Animatable(0f) }
    val count = QUICK_REACTIONS.size + 1
    val items = remember(t) { List(count) { Animatable(if (reduce) 1f else 0f) } }
    LaunchedEffect(t, bar.leaving) {
        if (!bar.leaving) {
            bar.liftId = t.message.id
            launch { dim.animateTo(1f, tween(180)) }
            if (reduce) { appear.animateTo(1f, tween(150)); return@LaunchedEffect }
            launch { bar.lift.animateTo(1f, spring(dampingRatio = 0.6f, stiffness = 500f)) }
            launch { appear.animateTo(1f, spring(dampingRatio = 0.62f, stiffness = 520f)) }
            items.forEachIndexed { i, a -> launch { delay(40L + i * 25L); a.animateTo(1f, spring(dampingRatio = 0.45f, stiffness = 700f)) } }
        } else {
            val out = tween<Float>(140, easing = FastOutLinearInEasing)
            coroutineScope {
                launch { dim.animateTo(0f, out) }
                launch { appear.animateTo(0f, out) }
                launch { bar.lift.animateTo(0f, out) }
                if (!reduce) items.forEach { launch { it.animateTo(0f, out) } }
            }
            bar.liftId = null
            bar.target = null
            bar.leaving = false
        }
    }
    BackHandler { bar.close() }
    var origin by remember { mutableStateOf(Offset.Zero) }
    val radius = with(density) { 20.dp.toPx() }
    val rise = with(density) { LIFT_RISE.toPx() }
    // The bubble as lifted now, in this box's coordinates: grown about its centre and risen, as reactLift draws it.
    fun hole(): Rect {
        val b = t.bounds.translate(-origin)
        val s = 1f + LIFT_SCALE * bar.lift.value
        val c = b.center
        return Rect(c.x - b.width * s / 2, c.y - b.height * s / 2 - rise * bar.lift.value, c.x + b.width * s / 2, c.y + b.height * s / 2 - rise * bar.lift.value)
    }
    Box(
        Modifier.fillMaxSize().onPlaced { origin = it.positionInRoot() }
            // Any touch outside the bar, a tap or the start of a scroll, closes it; nothing under it moves.
            .pointerInput(Unit) { awaitEachGesture { awaitFirstDown(); bar.close() } }
            .drawBehind {
                val path = Path().apply {
                    fillType = PathFillType.EvenOdd
                    addRect(Rect(Offset.Zero, size))
                    addRoundRect(RoundRect(hole(), CornerRadius(radius)))
                }
                drawPath(path, Color.Black.copy(alpha = 0.32f * dim.value))
            },
    ) {
        val item = 44.dp
        val pad = 6.dp
        val gap = 8.dp
        val margin = 12.dp
        Row(
            Modifier
                .layout { measurable, constraints ->
                    val p = measurable.measure(constraints.copy(minWidth = 0, minHeight = 0))
                    layout(constraints.maxWidth, constraints.maxHeight) {
                        val h = hole()
                        val m = margin.roundToPx()
                        val above = h.top - p.height - gap.toPx() >= m
                        val y = if (above) h.top - gap.toPx() - p.height else h.bottom + gap.toPx()
                        val x = (if (t.mine) h.right - p.width else h.left).coerceIn(m.toFloat(), (constraints.maxWidth - p.width - m).toFloat().coerceAtLeast(m.toFloat()))
                        p.placeWithLayer(x.toInt(), y.toInt()) {
                            // From the bubble's corner nearest the bar, as if it grew out of the hold.
                            val anchor = if (t.mine) h.right - 24.dp.toPx() else h.left + 24.dp.toPx()
                            transformOrigin = TransformOrigin(((anchor - x) / p.width).coerceIn(0f, 1f), if (above) 1f else 0f)
                            val a = appear.value
                            alpha = a.coerceIn(0f, 1f)
                            if (!reduce) {
                                scaleX = 0.6f + 0.4f * a
                                scaleY = scaleX
                                translationY = (1f - a) * 10.dp.toPx() * (if (above) 1f else -1f)
                            }
                        }
                    }
                }
                .clip(Pill).background(if (colors.dark) colors.field else colors.panel)
                // Its own touches are its own: the closing touch above is only for outside it.
                .pointerInput(Unit) { awaitEachGesture { awaitFirstDown(requireUnconsumed = false).consume() } }
                .padding(pad),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            QUICK_REACTIONS.forEachIndexed { i, emoji ->
                val picked = emoji == current
                Box(
                    Modifier.size(item).graphicsLayer { val v = items[i].value; scaleX = v; scaleY = v; alpha = v.coerceIn(0f, 1f) }
                        .clip(CircleShape).background(if (picked) colors.chipOn else Color.Transparent)
                        .clickable(onClickLabel = if (picked) "Remove $emoji" else "React $emoji") {
                            haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                            onPick(emoji)
                            bar.close()
                        },
                    contentAlignment = Alignment.Center,
                ) { Text(emoji, fontSize = 26.sp) }
            }
            Box(
                Modifier.size(item).graphicsLayer { val v = items[count - 1].value; scaleX = v; scaleY = v; alpha = v.coerceIn(0f, 1f) }
                    .clip(CircleShape).background(colors.bar)
                    .clickable(onClickLabel = "More reactions") { haptics.performHapticFeedback(HapticFeedbackType.Confirm); onMore(); bar.close() },
                contentAlignment = Alignment.Center,
            ) { Icon(Ico.Add, "More reactions", Modifier.size(22.dp), tint = colors.muted) }
        }
    }
}

/**
 * A message's reactions under its bubble: each emoji with its count when more than one gave it, yours lit. A tap opens
 * who reacted. Yours changing pops it, the picked emoji landing in its chip.
 */
@Composable
fun ReactionChips(reactions: List<Reaction>, mine: Boolean, modifier: Modifier = Modifier, onOpen: () -> Unit) {
    val chips = remember(reactions) { reactionChips(reactions) }
    val yours = remember(reactions) { reactions.firstOrNull { it.by == "self" }?.emoji }
    val pop = remember { Animatable(1f) }
    var was by remember { mutableStateOf(yours) }
    val reduce = rememberReduceMotion()
    LaunchedEffect(yours) {
        if (yours == was) return@LaunchedEffect
        was = yours
        if (yours != null && !reduce) { pop.snapTo(0.4f); pop.animateTo(1f, spring(dampingRatio = 0.45f, stiffness = 600f)) }
    }
    Row(
        modifier.clip(Pill).background(if (colors.dark) colors.field else colors.panel).clickable(onClickLabel = "Reactions", onClick = onOpen)
            .padding(horizontal = 4.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp, if (mine) Alignment.End else Alignment.Start),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (c in chips.take(5)) Chip(c, if (c.mine) Modifier.graphicsLayer { scaleX = pop.value; scaleY = pop.value } else Modifier)
        if (chips.size > 5) Text("+${chips.size - 5}", Modifier.padding(horizontal = 4.dp), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
    }
}

@Composable
private fun Chip(c: ReactionChip, modifier: Modifier) {
    Row(
        modifier.clip(Pill).background(if (c.mine) colors.chipOn else Color.Transparent).padding(horizontal = 6.dp, vertical = 1.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(c.emoji, fontSize = 15.sp)
        // chipOnInk on chipOn, and the foreground on the panel: 4.5:1 or more in both themes.
        if (c.count > 1) Text("${c.count}", Modifier.padding(start = 3.dp), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = if (c.mine) colors.chipOnInk else colors.foreground)
    }
}

/** Who reacted with what, yours first; a tap on your own row takes it back. `names`: each reactor's name, "You" for yours. */
@Composable
fun ReactionsSheet(m: Message, names: Map<String, String>, onRemove: (() -> Unit)?, onDismiss: () -> Unit) {
    Sheet(onDismiss, title = "Reactions") {
        val rows = remember(m.reactions) { m.reactions.sortedWith(compareByDescending<Reaction> { it.by == "self" }.thenByDescending { it.at }) }
        for (r in rows) {
            val yours = r.by == "self"
            val removable = yours && onRemove != null
            Row(
                Modifier.fillMaxWidth().clickable(enabled = removable, onClickLabel = "Remove your reaction") { onRemove?.invoke(); onDismiss() }
                    .padding(horizontal = 24.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(names[r.by] ?: if (yours) "You" else "Someone", fontSize = 16.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (removable) Text("Tap to remove", fontSize = 13.sp, color = colors.muted)
                }
                Spacer(Modifier.width(12.dp))
                Text(r.emoji, fontSize = 24.sp)
            }
        }
        Spacer(Modifier.height(8.dp))
    }
}

/** The whole picker in a sheet, from a reaction bar's ➕: one pick reacts with it. */
@Composable
fun ReactionPickerSheet(onPick: (String) -> Unit, onDismiss: () -> Unit) {
    Sheet(onDismiss) {
        EmojiPicker(Modifier.fillMaxWidth().height(360.dp).padding(horizontal = 8.dp)) { onPick(it); onDismiss() }
    }
}
