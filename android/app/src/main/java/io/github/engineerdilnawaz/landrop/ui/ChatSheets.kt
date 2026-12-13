package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.layout.Box
import kotlinx.coroutines.delay
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.runtime.remember
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.PairedDevice

/** The chat's ⋮ menu. */
@Composable
fun ChatMenuSheet(
    name: String,
    pinned: Boolean,
    unpaired: Boolean,
    /** The Wi-Fi Lounge: no device to unpair, no history to ask for, and no files in it yet. */
    lounge: Boolean = false,
    /** The Lounge or the chat with yourself: no one device to unpair or ask for history. */
    many: Boolean = lounge,
    onDismiss: () -> Unit,
    onFiles: () -> Unit,
    onAskHistory: () -> Unit,
    onPin: () -> Unit,
    onClose: () -> Unit,
    onClear: () -> Unit,
    onUnpair: () -> Unit,
    /** A paired device: shows the security code both can compare. */
    onSecurityCode: (() -> Unit)? = null,
) = Sheet(onDismiss, name) {
    if (!lounge) SheetItem("Media and files", Ico.Gallery) { onDismiss(); onFiles() }
    if (!unpaired && !many) SheetItem("Ask $name for history", Ico.History) { onDismiss(); onAskHistory() }
    onSecurityCode?.let { SheetItem("Security code", Ico.Lock) { onDismiss(); it() } }
    SheetItem(if (pinned) "Unpin chat" else "Pin chat to top", Ico.Pin) { onDismiss(); onPin() }
    SheetItem("Close chat", Ico.Close) { onDismiss(); onClose() }
    SheetItem("Clear chat", Ico.Trash, danger = true) { onDismiss(); onClear() }
    if (!unpaired && !many) SheetItem("Unpair", Ico.LinkOff, danger = true) { onDismiss(); onUnpair() }
}

/** A question with Cancel and one danger answer. */
@Composable
fun ChatConfirmSheet(title: String, body: String, confirm: String, onDismiss: () -> Unit, onConfirm: () -> Unit) =
    Sheet(onDismiss, title, body) {
        SheetButtons(confirm, danger = true, onCancel = onDismiss, onConfirm = { onDismiss(); onConfirm() })
    }

/** What to do with the picked messages. */
@Composable
fun SelectionSheet(
    count: Int,
    full: Boolean,
    canRemove: Boolean,
    /** In the Lounge anyone may delete anything, for themselves alone. */
    forMe: Boolean = false,
    /** The chat with yourself: kept on this phone only, so a plain delete. */
    self: Boolean = false,
    hasText: Boolean,
    /** One of your own texts: its words can be changed. */
    canEdit: Boolean = false,
    onEdit: () -> Unit = {},
    /** Your own Wi-Fi Lounge file, still offered: stop offering it. */
    onStopSharing: (() -> Unit)? = null,
    /** Your own Wi-Fi Lounge file, stopped or ended but still here: offer it again. */
    onShareAgain: (() -> Unit)? = null,
    onDismiss: () -> Unit,
    onInfo: () -> Unit,
    onReply: () -> Unit,
    onForward: () -> Unit,
    onCopy: () -> Unit,
    onRemove: () -> Unit,
) = Sheet(onDismiss, if (count == 1) "1 message" else "$count messages") {
    if (count == 1) {
        if (full) SheetItem("Info", Ico.Info) { onDismiss(); onInfo() }
        if (canEdit) SheetItem("Edit", Ico.Edit) { onDismiss(); onEdit() }
        SheetItem("Reply", Ico.Reply) { onDismiss(); onReply() }
        if (onStopSharing != null) SheetItem("Stop sharing", Ico.Close) { onDismiss(); onStopSharing() }
        if (onShareAgain != null) SheetItem("Share again", Ico.Forward) { onDismiss(); onShareAgain() }
    }
    if (full) SheetItem("Forward", Ico.Forward) { onDismiss(); onForward() }
    if (hasText) SheetItem("Copy", Ico.Copy) { onDismiss(); onCopy() }
    if (canRemove) SheetItem(if (self) "Delete" else if (forMe) "Delete for me" else "Remove for everyone", Ico.Trash, danger = true) { onDismiss(); onRemove() }
}

/** The + menu: what can be attached. */
/**
 * What you can send, one per row: a round colour icon, its name, and a line on what it sends. The rows slide in one
 * after another.
 */
@Composable
fun AttachSheet(name: String, onDismiss: () -> Unit, onPick: (String) -> Unit) =
    Sheet(onDismiss) {
        val options = listOf(
            AttachChoice("Photos & videos", "From your gallery, at full quality", Ico.Gallery, Color(0xFF007BFC)),
            AttachChoice("Camera", "Take a photo or record a video", Ico.Camera, Color(0xFFFF2E74)),
            AttachChoice("Files", "Documents, audio, anything on this phone", Ico.Document, Color(0xFF7F66FF)),
            AttachChoice("Folder", "A whole folder, as it is", Ico.Folder, Color(0xFFD97706)),
        )
        Column(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 12.dp)) {
            options.forEachIndexed { i, o -> AttachOption(o, i) { onDismiss(); onPick(o.label) } }
        }
    }

private class AttachChoice(val label: String, val hint: String, val icon: ImageVector, val tint: Color)

@Composable
private fun AttachOption(o: AttachChoice, order: Int, onClick: () -> Unit) {
    val pop = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        delay(35L * order)
        pop.animateTo(1f, spring(dampingRatio = 0.7f, stiffness = 380f))
    }
    Row(
        Modifier.fillMaxWidth().graphicsLayer { alpha = pop.value.coerceIn(0f, 1f); translationY = (1f - pop.value) * 24.dp.toPx() }
            .clip(Squircle(18.dp)).clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(48.dp).clip(CircleShape).background(o.tint.copy(alpha = if (colors.dark) 0.18f else 0.12f)), contentAlignment = Alignment.Center) {
            Icon(o.icon, null, Modifier.size(23.dp), tint = o.tint)
        }
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f)) {
            Text(o.label, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1)
            Text(o.hint, fontSize = 13.sp, color = colors.muted, maxLines = 1)
        }
    }
}

/** Who has a message: read, delivered, or still waiting, for the one device on the other side. */
@Composable
fun MessageInfoSheet(m: Message, device: PairedDevice?, theyRead: Long, attach: Attach?, failed: Boolean, onDismiss: () -> Unit) = Sheet(onDismiss, "Message info") {
    val mine = m.senderId == "self"
    // The message itself, exactly as it sits in the chat (photos, files, audio, code, all of it), on a piece of the
    // wallpaper. Only to look at: touches stop at the cover over it.
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(Squircle(20.dp)).background(colors.wall).padding(vertical = 10.dp)) {
        ChatBubble(
            m = m, theyRead = theyRead, first = true, last = true, pinned = false, picked = false, picking = false,
            highlighted = false, query = "", animate = false, onReply = {}, onPick = {}, onQuote = {}, failed = failed, attach = attach, copyable = false,
            // No one on the other side (the chat with yourself, the Lounge): no ticks.
            ticks = device != null,
        )
        Box(Modifier.matchParentSize().clickable(interactionSource = null, indication = null) {})
    }
    Text(
        if (mine) "Sent ${chatInfoTime(m.createdAt)}" else "Sent by ${m.senderName}, ${chatInfoTime(m.createdAt)}",
        Modifier.padding(horizontal = 24.dp, vertical = 8.dp), fontSize = 13.sp, color = colors.muted,
    )
    if (!mine || device == null) {
        Spacer(Modifier.height(12.dp))
        return@Sheet
    }
    val read = theyRead >= m.createdAt
    val state = when { read -> 0; m.delivered -> 1; else -> 2 }
    Spacer(Modifier.height(16.dp))
    Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        InfoTile("Read", if (state == 0) 1 else 0, colors.tick, Modifier.weight(1f))
        InfoTile("Delivered", if (state == 1) 1 else 0, colors.foreground, Modifier.weight(1f))
        InfoTile("Waiting", if (state == 2) 1 else 0, colors.foreground, Modifier.weight(1f))
    }
    Spacer(Modifier.height(12.dp))
    val (label, hint, icon) = when (state) {
        0 -> Triple("READ BY 1", null, Ico.Ticks)
        1 -> Triple("DELIVERED TO", "Has it, hasn't opened the chat yet.", Ico.Ticks)
        else -> Triple("NOT DELIVERED YET", "Offline since it was sent. They get it when they're back.", Ico.Clock)
    }
    SectionLabel(label, Modifier.padding(start = 24.dp, top = 8.dp))
    if (hint != null) Text(hint, Modifier.padding(horizontal = 24.dp, vertical = 2.dp), fontSize = 12.sp, color = colors.muted)
    Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Avatar(device.name, device.face ?: device.id, 40.dp, deviceId = device.id)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(device.name, fontSize = 15.sp, color = colors.foreground)
            if (state == 0) Text("Read", fontSize = 13.sp, color = colors.muted)
        }
        Icon(icon, null, Modifier.size(18.dp), tint = if (state == 0) colors.tick else colors.muted)
    }
    Spacer(Modifier.height(8.dp))
}

@Composable
private fun InfoTile(label: String, count: Int, tint: Color, modifier: Modifier) {
    Column(modifier.clip(Squircle(16.dp)).background(colors.bar).padding(vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text("$count", fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = if (count > 0) tint else colors.muted)
        Text(label, fontSize = 12.sp, color = colors.muted)
    }
}

/** Asking a paired device for this chat's history: its messages, or its messages with their pictures and files, as the laptops offer. */
@Composable
fun HistoryChoice(name: String, onDismiss: () -> Unit, onPick: (wantFiles: Boolean) -> Unit) {
    Sheet(onDismiss, title = "Ask $name for your history", subtitle = "Only this chat. Nothing comes until they allow it.") {
        SheetItem("Messages only", Ico.Chats, hint = "Quick, and light on space") { onPick(false) }
        SheetItem("Messages and files", Ico.Gallery, hint = "Pictures and files too, fetched after the messages") { onPick(true) }
    }
}

/** A paired device asks for this chat's history: allow or decline, as on the Notifications card. */
@Composable
fun HistoryAnswer(ask: io.github.engineerdilnawaz.landrop.core.Paired.HistoryAsk, onDismiss: () -> Unit, onAnswer: (allow: Boolean) -> Unit) {
    Sheet(onDismiss, title = "${ask.name} asks for your history", subtitle = historyAskHint(ask)) {
        SheetItem("Allow", Ico.Tick) { onAnswer(true) }
        SheetItem("Decline", Ico.Close, danger = true) { onAnswer(false) }
    }
}

fun historyAskHint(ask: io.github.engineerdilnawaz.landrop.core.Paired.HistoryAsk) =
    "${if (ask.total == 1) "1 message" else "${ask.total} messages"}${if (ask.wantFiles) " · with files" else ""} · only this chat"
