package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntSize
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.Avatars
import io.github.engineerdilnawaz.landrop.core.Node

// Pieces only the Settings pages use.

/** The animals and birds, in avatars.tsx's order, with their pictures. */
val avatarChoices = Avatars.PRESETS

/** This phone's own face: the person's photo, the animal picked in Profile, or the one its id picks. */
@Composable
fun SelfAvatar(node: Node, size: Dp, modifier: Modifier = Modifier) {
    val name = query(node, "") { node.selfName() }
    val chosen = query(node, null as String?) { node.store.setting("avatar") }
    val own by node.avatars.self.collectAsStateWithLifecycle()
    val photo = remember(own) { own?.asImageBitmap() }
    val res = avatarChoices.firstOrNull { it.first == chosen }?.second
    if (photo != null) Image(photo, name, modifier.size(size).clip(CircleShape), contentScale = ContentScale.Crop)
    else if (res != null) Image(painterResource(res), name, modifier.size(size).clip(CircleShape))
    else Avatar(name, node.store.identity.id, size, modifier)
}

/** A small uppercase label over a group. */
@Composable
fun GroupLabel(text: String, modifier: Modifier = Modifier) = Text(
    text.uppercase(), modifier.padding(start = 24.dp, end = 24.dp, top = 20.dp, bottom = 8.dp),
    fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = colors.muted,
)

/** Two or three choices side by side: the picked one lifts onto the panel colour. */
@Composable
fun Segmented(options: List<Pair<String, String>>, selected: String, modifier: Modifier = Modifier, onSelect: (String) -> Unit) {
    val index = options.indexOfFirst { it.first == selected }.coerceAtLeast(0)
    // The accent's soft pill slides under the picked option, on a track set into the card.
    val at by animateFloatAsState(index.toFloat(), spring(dampingRatio = 0.8f, stiffness = Spring.StiffnessMediumLow), label = "segment")
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    BoxWithConstraints(modifier.fillMaxWidth().clip(CircleShape).background(colors.panel).padding(4.dp)) {
        val each = maxWidth / options.size
        Box(Modifier.offset(x = each * at).width(each).height(38.dp).clip(CircleShape).background(colors.chipOn))
        Row {
            for ((id, label) in options) {
                val on = id == selected
                val ink by animateColorAsState(if (on) colors.chipOnInk else colors.muted, label = "segment ink")
                Box(Modifier.weight(1f).height(38.dp).clip(CircleShape).clickable { if (!on) haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.SegmentTick); onSelect(id) }, contentAlignment = Alignment.Center) {
                    Text(label, fontSize = 14.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium, color = ink, maxLines = 1)
                }
            }
        }
    }
}

/** A text field on the field colour, with an optional icon and a counter. */
@Composable
fun SettingsField(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    max: Int? = null,
    singleLine: Boolean = true,
    minHeight: Dp = 48.dp,
    keyboard: KeyboardOptions = KeyboardOptions.Default,
    onDone: (() -> Unit)? = null,
    fill: androidx.compose.ui.graphics.Color = colors.field,
) {
    // A focused field keeps all of itself, plus a little room, above the keyboard as it slides in, not just the
    // cursor's line, which is all the scroll would show on its own.
    val seen = remember { BringIntoViewRequester() }
    var focused by remember { mutableStateOf(false) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val ime = WindowInsets.ime
    val density = LocalDensity.current
    val room = with(density) { 16.dp.toPx() }
    LaunchedEffect(focused) {
        if (focused) snapshotFlow { ime.getBottom(density) }.collect {
            seen.bringIntoView(Rect(0f, 0f, size.width.toFloat(), size.height + room))
        }
    }
    Row(
        modifier.fillMaxWidth().onSizeChanged { size = it }.bringIntoViewRequester(seen).onFocusChanged { focused = it.hasFocus }
            .clip(squircle(16.dp)).background(fill).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = if (singleLine) Alignment.CenterVertically else Alignment.Top,
    ) {
        if (icon != null) {
            Icon(icon, null, Modifier.size(20.dp), tint = colors.muted)
            Spacer(Modifier.width(10.dp))
        }
        Box(Modifier.weight(1f).height(if (singleLine) 24.dp else minHeight)) {
            if (value.isEmpty()) Text(placeholder, color = colors.muted, fontSize = 15.sp)
            BasicTextField(
                value, { onChange(if (max != null) it.take(max) else it) },
                singleLine = singleLine, cursorBrush = SolidColor(colors.accent), keyboardOptions = keyboard, keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { onDone?.invoke() }),
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.foreground, fontSize = 15.sp),
                modifier = Modifier.fillMaxWidth().let { if (singleLine) it else it.height(minHeight) },
            )
        }
        if (max != null) {
            Spacer(Modifier.width(8.dp))
            Text("${value.length}/$max", fontSize = 12.sp, color = colors.muted)
        }
    }
}

/** A settings row: an icon tile, a label and a hint. */
@Composable
fun SettingsRow(icon: ImageVector, title: String, hint: String?, tint: androidx.compose.ui.graphics.Color = colors.chipOnInk, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 20.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).clip(squircle(12.dp)).background(colors.chipOn), contentAlignment = Alignment.Center) {
            Icon(icon, null, Modifier.size(22.dp), tint = tint)
        }
        Spacer(Modifier.width(16.dp))
        androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
            Text(title, fontSize = 16.sp, color = colors.foreground)
            if (hint != null) Text(hint, fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
        }
    }
}

/** One choice in a [ChoiceRow]'s sheet: what's stored, what it's called, and a few words on it. */
class Choice(val id: String, val label: String, val detail: String? = null)

/**
 * A setting with a few choices, as a row: tinted icon, name and a few words, and the picked one in an accent pill.
 * A tap opens a sheet of the choices, the picked one in the accent's wash with a tick; a tap there takes it.
 */
@Composable
fun ChoiceRow(icon: ImageVector, tint: androidx.compose.ui.graphics.Color, title: String, hint: String?, choices: List<Choice>, selected: String, onSelect: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val picked = choices.firstOrNull { it.id == selected }
    Row(Modifier.fillMaxWidth().clickable { open = true }.padding(horizontal = 18.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        TileIcon(icon, tint, 40.dp)
        Spacer(Modifier.width(14.dp))
        androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
            Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            if (hint != null) Text(hint, Modifier.padding(top = 2.dp), fontSize = 13.sp, lineHeight = 17.sp, color = colors.muted)
        }
        Spacer(Modifier.width(10.dp))
        if (picked != null) Text(
            picked.label, Modifier.clip(CircleShape).background(colors.chipOn).padding(horizontal = 12.dp, vertical = 6.dp),
            fontSize = 13.sp, fontWeight = FontWeight.Bold, color = colors.chipOnInk, maxLines = 1,
        )
        Spacer(Modifier.width(4.dp))
        Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
    }
    if (open) Sheet(onDismiss = { open = false }, title = title, subtitle = hint) {
        androidx.compose.foundation.layout.Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(4.dp)) {
            for (c in choices) {
                val on = c.id == selected
                Row(
                    Modifier.fillMaxWidth().clip(squircle(18.dp)).background(if (on) colors.chipOn else androidx.compose.ui.graphics.Color.Transparent)
                        .clickable { open = false; if (!on) onSelect(c.id) }.padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
                        Text(c.label, fontSize = 16.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium, color = if (on) colors.chipOnInk else colors.foreground)
                        if (c.detail != null) Text(c.detail, Modifier.padding(top = 2.dp), fontSize = 13.sp, color = if (on) colors.chipOnInk.copy(alpha = 0.8f) else colors.muted)
                    }
                    Box(
                        Modifier.size(24.dp).clip(CircleShape).background(if (on) colors.accentFill else colors.field),
                        contentAlignment = Alignment.Center,
                    ) { if (on) Icon(Ico.Tick, null, Modifier.size(15.dp), tint = androidx.compose.ui.graphics.Color.White) }
                }
            }
        }
    }
}
