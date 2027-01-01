package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.MarqueeSpacing
import androidx.compose.foundation.basicMarquee
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.runtime.key
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.Canvas
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeOut
import androidx.compose.animation.fadeIn
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.animation.Crossfade
import androidx.compose.runtime.MutableState
import androidx.compose.ui.unit.Dp
import kotlin.math.roundToInt
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.layout.layout
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.composed
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.animation.core.animateFloat
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

// The building blocks every screen shares, after apps/web/app/ui.tsx: flat, no borders, no shadows.

/** The one toast: a pill in inverted colours with a tick or "!" dot, like the laptop's. */
@Stable
class Toaster {
    class Toast(val text: String, val alert: Boolean, val action: String?, val onAction: (() -> Unit)?, val at: Long = System.nanoTime())
    var current by mutableStateOf<Toast?>(null)
        private set

    fun show(text: String, alert: Boolean = false, action: String? = null, onAction: (() -> Unit)? = null) {
        // The same words already showing don't start it over.
        if (current?.text == text) return
        current = Toast(text, alert, action, onAction)
    }

    fun dismiss() { current = null }
}

/** A switch's change with the system's on or off tick, felt as it flips. */
@Composable
fun toggleHaptics(onChange: (Boolean) -> Unit): (Boolean) -> Unit {
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    return { on -> haptics.performHapticFeedback(if (on) androidx.compose.ui.hapticfeedback.HapticFeedbackType.ToggleOn else androidx.compose.ui.hapticfeedback.HapticFeedbackType.ToggleOff); onChange(on) }
}

val LocalToaster = staticCompositionLocalOf { Toaster() }

@Composable
fun ToastHost(toaster: Toaster, modifier: Modifier = Modifier) {
    val toast = toaster.current
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    LaunchedEffect(toast) {
        // Something went wrong: felt as well as seen; something done: a light double tap.
        if (toast != null) haptics.performHapticFeedback(if (toast.alert) androidx.compose.ui.hapticfeedback.HapticFeedbackType.Reject else androidx.compose.ui.hapticfeedback.HapticFeedbackType.Confirm)
        // Errors go by themselves too, as on the laptop (the mic's "Tap the mic once…" after a pull, about 2 s); only
        // an error with something to do stays until it's done or closed.
        if (toast == null || (toast.alert && toast.action != null)) return@LaunchedEffect
        delay((1000L + toast.text.length * 45L).coerceIn(1600L, 6000L))
        toaster.dismiss()
    }
    // The last toast stays drawn while it slides away.
    var shown by remember { mutableStateOf(toast) }
    if (toast != null) shown = toast
    // Like the laptop's: up from below the screen's edge with a small overshoot, then back down past it.
    val away = with(LocalDensity.current) { 96.dp.roundToPx() } + WindowInsets.navigationBars.getBottom(LocalDensity.current)
    val lift = with(LocalDensity.current) { 6.dp.roundToPx() }
    Box(modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 96.dp), contentAlignment = Alignment.BottomCenter) {
        AnimatedVisibility(
            toast != null,
            // The laptop's toast-in: up from past the edge, 6dp beyond its place at 70%, then settling, in 420ms.
            enter = slideInVertically(
                keyframes {
                    durationMillis = 420
                    androidx.compose.ui.unit.IntOffset(0, -lift) at 294 using CubicBezierEasing(0.32f, 0.72f, 0f, 1f)
                },
            ) { it + away },
            exit = slideOutVertically(tween(320, easing = CubicBezierEasing(0.55f, 0f, 1f, 0.45f))) { it + away },
        ) {
            val shown = shown ?: return@AnimatedVisibility
            val closable = shown.alert
            // Dark mode keeps the laptop's light pill; light mode sits on the tab bar's soft fill, not a black slab.
            val fill = if (colors.dark) colors.foreground else colors.field
            val ink = if (colors.dark) colors.panel else colors.foreground
            Row(
                Modifier.padding(horizontal = 16.dp).widthIn(max = 480.dp).clip(RoundedCornerShape(22.dp)).background(fill)
                    .padding(start = 10.dp, end = if (shown.action != null || closable) 6.dp else 20.dp, top = 10.dp, bottom = 10.dp),
                verticalAlignment = Alignment.Top,
            ) {
                key(shown.at) { ToastMark(shown.alert) }
                Spacer(Modifier.width(10.dp))
                Text(
                    shown.text, color = ink, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium,
                    modifier = Modifier.weight(1f, fill = false).padding(vertical = 2.dp),
                )
                if (shown.action != null) {
                    Spacer(Modifier.width(4.dp))
                    Text(
                        shown.action, color = if (colors.dark) colors.panel else colors.chipOnInk, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold,
                        textDecoration = if (colors.dark) TextDecoration.Underline else null,
                        modifier = Modifier.clip(Pill).clickable { shown.onAction?.invoke(); toaster.dismiss() }.padding(horizontal = 12.dp, vertical = 2.dp),
                    )
                }
                if (closable) {
                    Spacer(Modifier.width(4.dp))
                    Icon(Ico.Close, "Dismiss", Modifier.size(32.dp).offset(y = (-4).dp).clip(CircleShape).clickable { toaster.dismiss() }.padding(7.dp), tint = if (colors.dark) colors.panel else colors.muted)
                }
            }
        }
    }
}

/**
 * The toast's mark, drawn as the laptop's: the dot pops in, a ring ripples out from it, then the tick (or "!") draws
 * itself in white.
 */
@Composable
private fun ToastMark(alert: Boolean) {
    val fill = if (alert) colors.danger else colors.accentFill
    val dot = remember { Animatable(0f) }
    val ring = remember { Animatable(0f) }
    val stroke = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        launch { delay(220); dot.animateTo(1f, tween(360, easing = CubicBezierEasing(0.34f, 1.56f, 0.64f, 1f))) }
        launch { delay(380); ring.animateTo(1f, tween(650, easing = LinearOutSlowInEasing)) }
        launch { delay(460); stroke.animateTo(1f, tween(380, easing = LinearOutSlowInEasing)) }
    }
    Canvas(Modifier.size(24.dp)) { drawMark(alert, fill, dot.value, ring.value, stroke.value) }
}

/** A filled disc with a white tick or "!" in a 20-unit box, as the laptop's SVG; `stroke` is how much of it is drawn. */
fun androidx.compose.ui.graphics.drawscope.DrawScope.drawMark(alert: Boolean, fill: Color, dot: Float = 1f, ring: Float = 0f, stroke: Float = 1f) {
    val u = size.minDimension / 20f
    val c = center
    if (ring in 0.001f..0.999f) drawCircle(fill.copy(alpha = 0.6f * (1f - ring)), radius = 10f * u * (0.6f + 1.4f * ring), center = c)
    drawCircle(fill, radius = 10f * u * dot, center = c)
    if (stroke <= 0f) return
    val path = androidx.compose.ui.graphics.Path().apply {
        if (alert) { moveTo(10f * u, 5.5f * u); lineTo(10f * u, 11f * u); moveTo(10f * u, 14.4f * u); lineTo(10f * u, 14.5f * u) }
        else { moveTo(6f * u, 10.5f * u); lineTo(8.6f * u, 13.1f * u); lineTo(14f * u, 7.6f * u) }
    }
    val pen = androidx.compose.ui.graphics.drawscope.Stroke(2.2f * u, cap = androidx.compose.ui.graphics.StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round)
    // The "!" is two pieces, so it fades in whole; the tick draws along its line.
    if (alert) { drawPath(path, Color.White, alpha = stroke, style = pen); return }
    val measure = androidx.compose.ui.graphics.PathMeasure().apply { setPath(path, false) }
    val part = androidx.compose.ui.graphics.Path()
    measure.getSegment(0f, measure.length * stroke, part, true)
    drawPath(part, Color.White, style = pen)
}

/** WhatsApp's "not sent" mark: a red disc with a white "!", beside a message that didn't go. */
@Composable
fun AlertDot(size: Dp = 22.dp, modifier: Modifier = Modifier) {
    val fill = colors.danger
    Canvas(modifier.size(size)) { drawMark(alert = true, fill = fill) }
}

/** A sheet from the bottom with a grab handle, for every menu, choice and confirm. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheet(
    onDismiss: () -> Unit, title: String? = null, subtitle: String? = null, dismissable: Boolean = true,
    /** Beside the title, at the right: a quick action for the whole sheet, such as Clear all. */
    action: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    ModalBottomSheet(
        // Not dismissable: a swipe, a tap outside and Back all leave it up, for what must be answered first.
        onDismissRequest = { if (dismissable) onDismiss() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { dismissable || it != androidx.compose.material3.SheetValue.Hidden }),
        containerColor = colors.panel,
        tonalElevation = 0.dp,
        shape = Squircle(28.dp, 28.dp, 0.dp, 0.dp),
        scrimColor = if (colors.dark) Color.Black.copy(alpha = 0.6f) else Color(0xFF0B141A).copy(alpha = 0.5f),
        // Not dismissable: it doesn't move under a finger either, and has no handle saying it would.
        sheetGesturesEnabled = dismissable,
        dragHandle = if (dismissable) ({ BottomSheetDefaults.DragHandle(width = 36.dp, height = 4.dp, color = colors.divider) }) else ({ Spacer(Modifier.height(24.dp)) }),
    ) {
        DevBubbleOver()
        Column(Modifier.navigationBarsPadding().padding(bottom = 8.dp)) {
            if (title != null) {
                Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(title, Modifier.weight(1f), fontSize = 20.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
                    action?.invoke()
                }
                if (subtitle != null) Text(subtitle, Modifier.padding(horizontal = 24.dp, vertical = 6.dp), fontSize = 14.sp, color = colors.muted)
                Spacer(Modifier.height(8.dp))
            }
            content()
        }
    }
}

/** [onClick], felt first: a light tap for an answer or a row, a firm one for something that can't be undone. */
@Composable
private fun felt(type: androidx.compose.ui.hapticfeedback.HapticFeedbackType, onClick: () -> Unit): () -> Unit {
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    return { haptics.performHapticFeedback(type); onClick() }
}

/** A row in a sheet: an icon and words, 15sp, padded 24/14. */
@Composable
fun SheetItem(text: String, icon: ImageVector? = null, danger: Boolean = false, enabled: Boolean = true, hint: String? = null, onClick: () -> Unit) {
    val ink = when { !enabled -> colors.muted; danger -> colors.danger; else -> colors.foreground }
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = felt(if (danger) androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress else androidx.compose.ui.hapticfeedback.HapticFeedbackType.ContextClick, onClick)).padding(horizontal = 24.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, null, Modifier.size(22.dp), tint = ink)
            Spacer(Modifier.width(16.dp))
        }
        Column {
            Text(text, fontSize = 15.sp, color = ink)
            if (hint != null) Text(hint, fontSize = 13.sp, color = colors.muted)
        }
    }
}

/** Cancel and a filled answer, at the foot of a confirm sheet. */
@Composable
fun SheetButtons(confirm: String, danger: Boolean = false, enabled: Boolean = true, cancel: String = "Cancel", onCancel: () -> Unit, onConfirm: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
        TextAction(cancel, onClick = onCancel)
        FilledAction(confirm, danger = danger, enabled = enabled, onClick = onConfirm)
    }
}

/** The laptop's FILLED_BUTTON: accent fill, white words, radius 8. */
@Composable
fun FilledAction(text: String, modifier: Modifier = Modifier, danger: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        modifier.alpha(if (enabled) 1f else 0.4f).clip(Squircle(12.dp)).background(if (danger) colors.danger else colors.accentFill)
            .clickable(enabled = enabled, onClick = felt(if (danger) androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress else androidx.compose.ui.hapticfeedback.HapticFeedbackType.ContextClick, onClick)).padding(horizontal = 20.dp, vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = if (danger) colors.panel else Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium) }
}

/** The laptop's TEXT_BUTTON: chip-on ink words. */
@Composable
fun TextAction(text: String, modifier: Modifier = Modifier, color: Color = colors.chipOnInk, enabled: Boolean = true, onClick: () -> Unit) {
    Text(
        text, modifier.clip(Squircle(12.dp)).clickable(enabled = enabled, onClick = felt(androidx.compose.ui.hapticfeedback.HapticFeedbackType.SegmentTick, onClick)).padding(horizontal = 16.dp, vertical = 10.dp),
        color = if (enabled) color else colors.muted.copy(alpha = 0.5f), fontSize = 14.sp, fontWeight = FontWeight.Medium,
    )
}

/** A chip-on pill button, like Pair, Share or Message. */
@Composable
fun ChipAction(text: String, modifier: Modifier = Modifier, danger: Boolean = false, onClick: () -> Unit) {
    Text(
        text,
        modifier.clip(Squircle(16.dp)).background(if (danger) colors.danger.copy(alpha = 0.1f) else colors.chipOn)
            .clickable(onClick = felt(androidx.compose.ui.hapticfeedback.HapticFeedbackType.ContextClick, onClick)).padding(horizontal = 14.dp, vertical = 7.dp),
        color = if (danger) colors.danger else colors.chipOnInk, fontSize = 13.sp, fontWeight = FontWeight.Medium,
    )
}

/** A filter chip: foreground fill when on, field when off. Tapped, it scrolls fully into view in a scrolling row. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun FilterChip(text: String, selected: Boolean, count: Int? = null, onClick: () -> Unit) {
    val seen = remember { BringIntoViewRequester() }
    val scope = rememberCoroutineScope()
    // Picked: the accent's soft tint with its ink and a tick sliding in; otherwise a quiet field. Both inks 4.5:1 or more.
    val fill by animateColorAsState(if (selected) colors.chipOn else colors.field, label = "chip")
    val ink by animateColorAsState(if (selected) colors.chipOnInk else colors.muted, label = "chipInk")
    Row(
        Modifier.bringIntoViewRequester(seen).height(34.dp).clip(CircleShape).background(fill)
            .clickable { onClick(); scope.launch { seen.bringIntoView() } }.padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AnimatedVisibility(selected, enter = expandHorizontally() + fadeIn(), exit = shrinkHorizontally() + fadeOut()) {
            Icon(Ico.Tick, null, Modifier.padding(end = 6.dp).size(15.dp), tint = ink)
        }
        Text(text, fontSize = 13.5.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium, color = ink, maxLines = 1, softWrap = false)
        if (count != null && count > 0) {
            Spacer(Modifier.width(6.dp))
            CountBadge(count)
        }
    }
}

/** The copy icon, crossfading to a tick in the accent once copied; one size for both, so the tick lands where it was. */
@Composable
fun CopyTick(copied: Boolean, size: Dp, tint: Color) {
    Crossfade(copied, label = "copied") { done ->
        Icon(if (done) Ico.Tick else Ico.Copy, if (done) "Copied" else "Copy", Modifier.size(size), tint = if (done) colors.accent else tint)
    }
}

/** True for a moment after [copied] is set, then false again: how long a copy tick shows. */
@Composable
fun rememberCopied(): MutableState<Boolean> {
    val copied = remember { mutableStateOf(false) }
    LaunchedEffect(copied.value) { if (copied.value) { delay(1500); copied.value = false } }
    return copied
}

/**
 * An unread count: a bright accent pill, round for one digit and growing for more, capped at 99+. Dark ink on the pale
 * accent in the dark theme so it glows on the dark list; white on the accent fill in light. Both 4.5:1 or more.
 */
@Composable
fun CountBadge(count: Int, modifier: Modifier = Modifier) {
    val label = if (count > 99) "99+" else "$count"
    val size = 11.5.sp
    Box(
        modifier.height(20.dp).widthIn(min = 20.dp).clip(CircleShape).background(if (colors.dark) colors.chipOnInk else colors.accentFill)
            .padding(horizontal = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label, color = if (colors.dark) colors.app else Color.White, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false,
            style = TextStyle(
                fontSize = size, lineHeight = size, textAlign = TextAlign.Center, fontFeatureSettings = "tnum",
                platformStyle = PlatformTextStyle(includeFontPadding = false),
                lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.Both),
            ),
        )
    }
}

/**
 * A [bar] above a list that slides away as the list scrolls down and comes straight back on any scroll up. The bar
 * takes the scroll first, so it moves with the finger; it really gives up its room as it goes, so a list's pinned
 * headers always sit just under it.
 */
@Composable
fun HidingBarList(modifier: Modifier = Modifier, sticky: Boolean = false, bar: @Composable ColumnScope.() -> Unit, list: @Composable () -> Unit) {
    var height by remember { mutableIntStateOf(0) }
    // 0 shows the bar, -height hides it.
    var offset by remember { mutableFloatStateOf(0f) }
    val scroll = remember {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                val before = offset
                offset = (offset + available.y).coerceIn(-height.toFloat(), 0f)
                return Offset(0f, offset - before)
            }
        }
    }
    // A [sticky] bar stays put and the list scrolls under it.
    Column(if (sticky) modifier else modifier.nestedScroll(scroll)) {
        Column(
            Modifier.fillMaxWidth().clipToBounds().background(colors.panel).layout { measurable, constraints ->
                val placeable = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
                height = placeable.height
                val shown = (placeable.height + offset).roundToInt().coerceIn(0, placeable.height)
                layout(placeable.width, shown) { placeable.place(0, shown - placeable.height) }
            },
            content = bar,
        )
        Box(Modifier.weight(1f)) { list() }
    }
}

/** A search field: 40dp, field fill, search icon and a clear ✕. */
@Composable
fun SearchField(value: String, onChange: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier, fill: Color = colors.field) {
    Row(
        modifier.fillMaxWidth().height(40.dp).clip(Squircle(16.dp)).background(fill).padding(start = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ico.Search, null, Modifier.size(18.dp), tint = colors.muted)
        Spacer(Modifier.width(10.dp))
        Box(Modifier.weight(1f)) {
            if (value.isEmpty()) Text(placeholder, color = colors.muted, fontSize = 15.sp)
            BasicTextField(
                value, onChange, singleLine = true, cursorBrush = SolidColor(colors.accent),
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.foreground, fontSize = 15.sp), modifier = Modifier.fillMaxWidth(),
            )
        }
        if (value.isNotEmpty()) IconButton(onClick = { onChange("") }, Modifier.size(32.dp)) { Icon(Ico.Close, "Clear", Modifier.size(18.dp), tint = colors.muted) }
    }
}

/** A page header: 64dp, the title and an optional subtitle (or a [PathTrail] in its place), actions on the right. */
@Composable
fun Header(
    title: String, subtitle: String? = null, back: (() -> Unit)? = null, titleColor: Color = colors.foreground,
    trail: (@Composable () -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {},
) {
    Row(
        Modifier.fillMaxWidth().background(colors.panel).statusBarsPadding().height(64.dp).padding(start = if (back == null) 16.dp else 4.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (back != null) IconButton(onClick = back) { Icon(Ico.Back, "Back", tint = colors.foreground) }
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = titleColor, maxLines = 1)
            if (trail != null) trail() else if (subtitle != null) Text(subtitle, Modifier.ticker(subtitle), fontSize = 13.sp, color = colors.muted, maxLines = 1)
        }
        actions()
    }
}

/**
 * The folders above the one open, as a header's subtitle: "Photos.zip  ›  Trip". Each goes straight back there, instead
 * of Back after Back. A long path stays on one line and scrolls sideways, kept at its end so the nearest folders show.
 */
@Composable
fun PathTrail(parts: List<String>, onPick: (Int) -> Unit) {
    val scroll = androidx.compose.foundation.rememberScrollState()
    // Its width is only known once laid out, and changes with the path: follow it to the end each time.
    LaunchedEffect(parts) { androidx.compose.runtime.snapshotFlow { scroll.maxValue }.collect { scroll.scrollTo(it) } }
    Row(Modifier.horizontalScroll(scroll), verticalAlignment = Alignment.CenterVertically) {
        parts.forEachIndexed { i, part ->
            if (i > 0) Text("  ›  ", fontSize = 13.sp, color = colors.muted, maxLines = 1)
            Text(part, Modifier.clip(Squircle(4.dp)).clickable { onPick(i) }, fontSize = 13.sp, color = colors.muted, maxLines = 1)
        }
    }
}

/** An empty list: a soft circle with an icon, a title, words and maybe a button. */
/** On/off with a label and a hint underneath; the switch is flat, accent when on. */
@Composable
fun SwitchRow(title: String, hint: String?, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    val flip = toggleHaptics(onChange)
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled) { flip(!checked) }.padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 16.sp, color = if (enabled) colors.foreground else colors.muted)
            if (hint != null) Text(hint, fontSize = 13.sp, color = colors.muted)
        }
        Spacer(Modifier.width(16.dp))
        Switch(
            checked, flip, enabled = enabled,
            colors = SwitchDefaults.colors(
                checkedTrackColor = colors.accent, checkedThumbColor = Color.White, checkedBorderColor = Color.Transparent,
                uncheckedTrackColor = colors.muted.copy(alpha = 0.35f), uncheckedThumbColor = Color.White, uncheckedBorderColor = Color.Transparent,
            ),
        )
    }
}

/** One choice of several: a filled disc, accent with a white dot when picked. */
@Composable
fun RadioRow(title: String, hint: String?, selected: Boolean, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 20.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(22.dp).clip(CircleShape).background(if (selected) colors.accentFill else colors.muted.copy(alpha = 0.35f)), contentAlignment = Alignment.Center) {
            if (selected) Box(Modifier.size(8.dp).clip(CircleShape).background(Color.White))
        }
        Spacer(Modifier.width(14.dp))
        Column {
            Text(title, fontSize = 16.sp, color = colors.foreground)
            if (hint != null) Text(hint, fontSize = 13.sp, color = colors.muted)
        }
    }
}

/** A round tick mark for picking: accent with a tick, or a faint empty disc. */
@Composable
fun PickMark(picked: Boolean, modifier: Modifier = Modifier) {
    Box(modifier.size(24.dp).clip(CircleShape).background(if (picked) colors.accentFill else colors.muted.copy(alpha = 0.35f)), contentAlignment = Alignment.Center) {
        if (picked) Icon(Ico.Tick, null, Modifier.size(16.dp), tint = Color.White)
    }
}

/** A card: field fill, radius 16, for grouping settings. */
@Composable
fun Card(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).clip(Squircle(22.dp)).background(colors.bar), content = content)

/** A small circle with an icon, for row leads. */
@Composable
fun IconTile(icon: ImageVector, background: Color = colors.field, tint: Color = colors.foreground, size: Int = 40, content: @Composable BoxScope.() -> Unit = {}) {
    Box(Modifier.size(size.dp).clip(CircleShape).background(background), contentAlignment = Alignment.Center) {
        Icon(icon, null, Modifier.size((size * 0.5f).dp), tint = tint)
        content()
    }
}

/** One tab: what it's called and, optionally, how many things are in it. */
class TabItem(val id: String, val label: String, val count: Int? = null, val icon: androidx.compose.ui.graphics.vector.ImageVector? = null)

/**
 * Text too long to fit scrolls by slowly three times, or for half a minute when it's so long that three would take
 * longer, then rests at its start: moving for ever would keep the screen drawing while nothing happens. [text] is
 * what it shows; new words scroll by afresh.
 */
@Composable
fun Modifier.ticker(text: String): Modifier {
    var moving by remember(text) { mutableStateOf(true) }
    LaunchedEffect(text) { delay(30_000); moving = false }
    return if (moving) basicMarquee(iterations = 3, initialDelayMillis = 1500, spacing = MarqueeSpacing(32.dp), velocity = 28.dp) else this
}

/** Swiping across what a set of tabs shows moves to the tab beside it, as on the laptop's trackpad. */
fun Modifier.swipeTabs(ids: List<String>, selected: String, onSelect: (String) -> Unit): Modifier = pointerInput(ids, selected) {
    var moved = 0f
    detectHorizontalDragGestures(onDragStart = { moved = 0f }, onDragEnd = {
        val i = ids.indexOf(selected)
        val far = 72.dp.toPx()
        if (moved < -far && i < ids.lastIndex) onSelect(ids[i + 1]) else if (moved > far && i > 0) onSelect(ids[i - 1])
    }) { _, by -> moved += by }
}

/**
 * Tabs between views (not a setting: that's [Segmented]): the names spread across, the open one in full ink with an
 * accent bar under it that slides and stretches to the next one; counts sit in small pills beside the names.
 */
@Composable
fun Tabs(items: List<TabItem>, selected: String, modifier: Modifier = Modifier, onSelect: (String) -> Unit) {
    val density = LocalDensity.current
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    // Where each tab's name sits, measured, so the bar can travel to it.
    val spots = remember(items.size) { mutableStateListOf(*Array(items.size) { 0f to 0f }) }
    val index = items.indexOfFirst { it.id == selected }.coerceAtLeast(0)
    val motion = spring<Dp>(dampingRatio = 0.8f, stiffness = Spring.StiffnessMediumLow)
    val x by animateDpAsState(with(density) { spots.getOrNull(index)?.first?.toDp() ?: 0.dp }, motion, label = "tab x")
    val w by animateDpAsState(with(density) { spots.getOrNull(index)?.second?.toDp() ?: 0.dp }, motion, label = "tab w")
    Box(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth()) {
            items.forEachIndexed { i, t ->
                val on = i == index
                val ink by animateColorAsState(if (on) colors.foreground else colors.muted, label = "tab ink")
                Box(
                    Modifier.weight(1f).height(52.dp).clickable(interactionSource = null, indication = null) { if (!on) haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.SegmentTick); onSelect(t.id) },
                    contentAlignment = Alignment.Center,
                ) {
                    Row(
                        Modifier.onGloballyPositioned { c ->
                            val left = c.positionInParent().x + (c.parentLayoutCoordinates?.positionInParent()?.x ?: 0f)
                            spots[i] = left to c.size.width.toFloat()
                        },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        t.icon?.let {
                            Icon(it, null, Modifier.size(20.dp), tint = if (on) colors.chipOnInk else ink)
                            Spacer(Modifier.width(8.dp))
                        }
                        Text(t.label, fontSize = 15.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium, color = ink, maxLines = 1)
                        t.count?.takeIf { it > 0 }?.let { n ->
                            Spacer(Modifier.width(6.dp))
                            Text(
                                if (n > 999) "999+" else "$n",
                                Modifier.clip(Pill).background(if (on) colors.chipOn else colors.field).padding(horizontal = 7.dp, vertical = 1.dp),
                                fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = if (on) colors.chipOnInk else colors.muted,
                            )
                        }
                    }
                }
            }
        }
        // The bar: a little wider than the name, rounded, in the accent.
        Box(
            Modifier.align(Alignment.BottomStart).offset(x = x - 6.dp).width(w + 12.dp).height(3.dp)
                .clip(RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)).background(colors.accent),
        )
    }
}

/** A count as every count shows it, with thousands separators: "10,000". */
internal fun Int.grouped(): String = "%,d".format(this)

/** A count read at a glance, where there's room for only a few characters: 950, 1.2k, 10k, 1.5M, 12M, 2.1B. */
internal fun Long.compact(): String {
    fun inUnits(unit: Long, suffix: String): String {
        val tenths = this * 10 / unit
        return if (tenths < 100 && tenths % 10 != 0L) "${tenths / 10}.${tenths % 10}$suffix" else "${this / unit}$suffix"
    }
    return when {
        this < 1_000 -> "$this"
        this < 1_000_000 -> inUnits(1_000, "k")
        this < 1_000_000_000 -> inUnits(1_000_000, "M")
        else -> inUnits(1_000_000_000, "B")
    }
}
internal fun Int.compact(): String = toLong().compact()

/** Inside [Skeleton] while it loads: where the light sweeping across the bones is, -1 to 2; null once the real content shows. */
val LocalBones = androidx.compose.runtime.staticCompositionLocalOf<androidx.compose.runtime.State<Float>?> { null }

/**
 * Skeleton loading, as Flutter's Skeletonizer: while [Skeleton] loads, what's marked draws as a shimmering block of its
 * own size and shape in place of its content, so the real content lands exactly where the block was. Outside, nothing.
 */
fun Modifier.bone(shape: androidx.compose.ui.graphics.Shape = RoundedCornerShape(6.dp)): Modifier = composed {
    val sweep = LocalBones.current ?: return@composed Modifier
    val fill = colors.muted.copy(alpha = if (colors.dark) 0.16f else 0.12f)
    val glow = if (colors.dark) Color.White.copy(alpha = 0.06f) else Color.White.copy(alpha = 0.5f)
    Modifier.drawWithContent {
        val outline = shape.createOutline(size, layoutDirection, this)
        drawOutline(outline, fill)
        val x = size.width * sweep.value
        drawOutline(outline, Brush.linearGradient(listOf(Color.Transparent, glow, Color.Transparent), start = Offset(x - size.width / 2, 0f), end = Offset(x + size.width / 2, size.height)))
    }
}

/** A page that may still be loading: while `loading`, its bones shimmer and taps don't reach it (see [bone]). */
@Composable
fun Skeleton(loading: Boolean, content: @Composable ColumnScope.() -> Unit) {
    val sweep = if (loading) androidx.compose.animation.core.rememberInfiniteTransition(label = "bones")
        .animateFloat(-1f, 2f, androidx.compose.animation.core.infiniteRepeatable(tween(1400, easing = androidx.compose.animation.core.LinearEasing)), label = "sweep") else null
    CompositionLocalProvider(LocalBones provides sweep) {
        Column(
            (if (loading) Modifier.pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent(androidx.compose.ui.input.pointer.PointerEventPass.Initial).changes.forEach { it.consume() } } } else Modifier)
                .semantics { if (loading) contentDescription = "Loading" },
            content = content,
        )
    }
}
