package io.github.engineerdilnawaz.landrop.ui

import java.util.Date
import java.text.DateFormat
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
    /** Whether "Media and files" is offered: not for a hosted guest's chat, which has no info page yet. */
    files: Boolean = true,
    onDismiss: () -> Unit,
    onFiles: () -> Unit,
    /** Search this chat: it lives in the menu, so the header keeps its place for the call button. */
    onSearch: () -> Unit,
    onAskHistory: () -> Unit,
    onPin: () -> Unit,
    onClear: () -> Unit,
    onUnpair: () -> Unit,
    /** A paired device: shows the security code both can compare. */
    onSecurityCode: (() -> Unit)? = null,
    /** A group: its members, name and the way out. */
    onGroupInfo: (() -> Unit)? = null,
    /** How many messages deleted for me wait in this chat's bin; its row shows only when there are some. */
    trashed: Int = 0,
    onTrash: () -> Unit = {},
    /** A guest this phone hosts: ends their page and forgets them, after a confirm. */
    onRemoveGuest: (() -> Unit)? = null,
    /** The paired device is offline: finds it again and sends what's waiting (Restore connection). */
    onRestore: (() -> Unit)? = null,
    /** Debug builds only: the demo phone's script (DebugHooks); always empty in a release. */
    extra: List<io.github.engineerdilnawaz.landrop.core.DebugItem> = emptyList(),
) = Sheet(onDismiss, name) {
    onRestore?.let { SheetItem("Restore connection", Ico.Refresh, hint = "$name looks offline. Find it again and send what's waiting") { onDismiss(); it() } }
    onGroupInfo?.let { SheetItem("Group info", Ico.People) { onDismiss(); it() } }
    SheetItem("Search", Ico.Search) { onDismiss(); onSearch() }
    if (!lounge && files) SheetItem("Media and files", Ico.Gallery) { onDismiss(); onFiles() }
    if (!unpaired && !many) SheetItem("Ask $name for history", Ico.History) { onDismiss(); onAskHistory() }
    onSecurityCode?.let { SheetItem("Security code", Ico.Lock) { onDismiss(); it() } }
    SheetItem(if (pinned) "Unpin chat" else "Pin chat to top", Ico.Pin) { onDismiss(); onPin() }
    if (trashed > 0) SheetItem("Deleted for me ($trashed)", Ico.History) { onDismiss(); onTrash() }
    SheetItem("Clear chat", Ico.Trash, danger = true) { onDismiss(); onClear() }
    if (!unpaired && !many) SheetItem("Unpair", Ico.LinkOff, danger = true) { onDismiss(); onUnpair() }
    onRemoveGuest?.let { SheetItem("Remove", Ico.LinkOff, danger = true) { onDismiss(); it() } }
    extra.forEach { item -> SheetItem(item.text, Ico.Call, hint = item.hint) { onDismiss(); item.run() } }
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
    /** Delete: its sheet asks whether for everyone or for you. */
    canRemove: Boolean,
    hasText: Boolean,
    /** Photos, videos and files among them that are on this phone: Save (one) or Save all puts them away. */
    saveable: Int = 0,
    onSave: () -> Unit = {},
    /** Wi-Fi Lounge files among them still on their sender's device: Download fetches them all at once. */
    fetchable: Int = 0,
    onFetch: () -> Unit = {},
    /** One of your own texts: its words can be changed. */
    canEdit: Boolean = false,
    onEdit: () -> Unit = {},
    /** Your own Wi-Fi Lounge file, not removed yet: it stops being shared, after a confirm. */
    onStopSharing: (() -> Unit)? = null,
    /** Your own Wi-Fi Lounge file, stopped or ended but still here: offer it again. */
    onShareAgain: (() -> Unit)? = null,
    /** Your own, none sent yet: taken off the queue and off this phone, instead of deleted. */
    onCancelSend: (() -> Unit)? = null,
    onDismiss: () -> Unit,
    onInfo: () -> Unit,
    onReply: () -> Unit,
    onForward: () -> Unit,
    onCopy: () -> Unit,
    onRemove: () -> Unit,
) = Sheet(onDismiss, if (count == 1) "1 message" else "${count.grouped()} messages") {
    if (count == 1) {
        SheetItem("Info", Ico.Info) { onDismiss(); onInfo() }
        if (canEdit) SheetItem("Edit", Ico.Edit) { onDismiss(); onEdit() }
        SheetItem("Reply", Ico.Reply) { onDismiss(); onReply() }
        if (onShareAgain != null) SheetItem("Share again", Ico.Forward) { onDismiss(); onShareAgain() }
    }
    if (full) SheetItem("Forward", Ico.Forward) { onDismiss(); onForward() }
    if (full && hasText) SheetItem("Copy", Ico.Copy) { onDismiss(); onCopy() }
    if (fetchable > 0) SheetItem(if (fetchable == 1) "Download" else "Download $fetchable", Ico.ArrowDown, hint = "From the Wi-Fi Lounge to this phone") { onDismiss(); onFetch() }
    if (saveable > 0) SheetItem(if (saveable == 1) "Save" else "Save all", Ico.Save, hint = "Photos and videos to Gallery, files to Downloads") { onDismiss(); onSave() }
    if (count == 1 && onStopSharing != null) SheetItem("Stop sharing", Ico.Trash, danger = true) { onDismiss(); onStopSharing() }
    if (onCancelSend != null) SheetItem("Cancel sending", Ico.Close, danger = true) { onDismiss(); onCancelSend() }
    if (canRemove) SheetItem("Delete", Ico.Trash, danger = true) { onDismiss(); onRemove() }
}

/** The + menu: what can be attached. */
/**
 * What you can send, one per row: a round colour icon, its name, and a line on what it sends. The rows slide in one
 * after another.
 */
@Composable
fun AttachSheet(
    name: String, onDismiss: () -> Unit,
    /** From the composer's +: Clipboard is offered too. Add more in the picked grid only adds photos and files. */
    clipboard: Boolean = false,
    onPick: (String) -> Unit,
) =
    Sheet(onDismiss) {
        val options = listOfNotNull(
            AttachChoice("Photos & videos", "From your gallery, at full quality", Ico.Gallery, Color(0xFF007BFC)),
            AttachChoice("Camera", "Take a photo or record a video", Ico.Camera, Color(0xFFFF2E74)),
            AttachChoice("Files", "Documents, audio, anything", Ico.Document, Color(0xFF7F66FF)),
            AttachChoice("Folder", "Every file in it, however many", Ico.Folder, Color(0xFF0A9E7B)),
            AttachChoice("Clipboard", "Something you copied, or a clip shared with you", Ico.Clipboard, Color(0xFFD97706)).takeIf { clipboard },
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

/**
 * Message info: the message, then the device on the other side with where it got to (read, delivered, or not yet) and
 * whether they copied it, how often and when last. Copies show only for your own messages. Your own in the Wi-Fi Lounge
 * (`viewers` set): who on other LANDrops has seen it, and when.
 */
@Composable
fun MessageInfoSheet(
    m: Message, device: PairedDevice?, theyRead: Long, attach: Attach?, failed: Boolean, copies: Pair<Int, Long>?,
    /** Your own streamed file: when they saved a copy of it, if they did. */
    kept: Long? = null,
    viewers: List<io.github.engineerdilnawaz.landrop.core.LoungeViewer>? = null,
    /** Your own in a group: each member this phone reaches, with how far they read the group. */
    readers: List<Pair<PairedDevice, Long>>? = null, onDismiss: () -> Unit,
) = Sheet(onDismiss, "Message info") {
    val mine = m.senderId == "self"
    // The message itself, exactly as it sits in the chat (photos, files, audio, code, all of it), on a piece of the
    // wallpaper. Only to look at: touches stop at the cover over it.
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(Squircle(20.dp)).background(colors.wall).padding(vertical = 10.dp)) {
        ChatBubble(
            m = m, theyRead = theyRead, first = true, last = true, pinned = false, picked = false, picking = false,
            highlighted = false, query = "", animate = false, onReply = {}, onPick = {}, onQuote = {}, failed = failed, attach = attach, copyable = false,
            // No one on the other side (the chat with yourself, the Lounge): no ticks.
            ticks = device != null || readers != null,
        )
        Box(Modifier.matchParentSize().clickable(interactionSource = null, indication = null) {})
    }
    Text(
        if (mine) "Sent ${chatInfoTime(m.createdAt)}" else "Sent by ${m.senderName}, ${chatInfoTime(m.createdAt)}",
        Modifier.padding(horizontal = 24.dp, vertical = 8.dp), fontSize = 13.sp, color = colors.muted,
    )
    if (mine && viewers != null) {
        SectionLabel("SEEN BY", Modifier.padding(start = 24.dp, top = 12.dp))
        if (viewers.isEmpty()) Text(
            "Nobody on another AirVite has seen it yet.",
            Modifier.padding(horizontal = 24.dp, vertical = 10.dp), fontSize = 14.sp, color = colors.muted,
        )
        Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
            for (v in viewers) Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Avatar(v.name, v.id, 44.dp, deviceId = v.id)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(v.name, fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Ico.Ticks, null, Modifier.size(15.dp), tint = colors.tick)
                        Spacer(Modifier.width(5.dp))
                        Text("Seen ${chatInfoTime(v.at)}", fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        Text(
            "Seen means it was on their screen. Only you see who.",
            Modifier.padding(horizontal = 24.dp, vertical = 8.dp), fontSize = 12.sp, color = colors.muted,
        )
        Spacer(Modifier.height(4.dp))
        return@Sheet
    }
    if (mine && readers != null) {
        // Read first, then the rest; a member only counts as delivered once the message has reached every one.
        val sorted = readers.sortedByDescending { it.second >= m.createdAt }
        for ((label, rows) in listOf("READ BY" to sorted.filter { it.second >= m.createdAt }, (if (m.delivered) "DELIVERED TO" else "WAITING FOR") to sorted.filter { it.second < m.createdAt })) {
            if (rows.isEmpty()) continue
            SectionLabel(label, Modifier.padding(start = 24.dp, top = 12.dp))
            for ((d, upTo) in rows) Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Avatar(d.name, d.face ?: d.id, 44.dp, deviceId = d.id)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(d.name, fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val read = upTo >= m.createdAt
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(if (read || m.delivered) Ico.Ticks else Ico.Clock, null, Modifier.size(15.dp), tint = if (read) colors.tick else colors.muted)
                        Spacer(Modifier.width(5.dp))
                        Text(if (read) "Read" else if (m.delivered) "Delivered, not opened yet" else "Not delivered to everyone yet", fontSize = 13.sp, color = colors.muted, maxLines = 1)
                    }
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        return@Sheet
    }
    if (!mine || device == null) {
        Spacer(Modifier.height(12.dp))
        return@Sheet
    }
    val read = theyRead >= m.createdAt
    val state = when { read -> 0; m.delivered -> 1; else -> 2 }
    SectionLabel("SENT TO", Modifier.padding(start = 24.dp, top = 12.dp))
    Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Avatar(device.name, device.face ?: device.id, 44.dp, deviceId = device.id)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(device.name, fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (state == 2) Ico.Clock else Ico.Ticks, null, Modifier.size(15.dp), tint = if (state == 0) colors.tick else colors.muted)
                Spacer(Modifier.width(5.dp))
                Text(
                    when (state) { 0 -> "Read"; 1 -> "Delivered, not opened yet"; else -> "Not delivered yet" },
                    fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (kept != null) {
            Spacer(Modifier.width(10.dp))
            Column(horizontalAlignment = Alignment.End) {
                Row(
                    Modifier.clip(CircleShape).background(colors.chipOn).padding(horizontal = 9.dp, vertical = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Ico.Save, null, Modifier.size(13.dp), tint = colors.chipOnInk)
                    Spacer(Modifier.width(4.dp))
                    Text("Saved a copy", fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = colors.chipOnInk)
                }
                Text(
                    DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(kept)),
                    Modifier.padding(top = 2.dp), fontSize = 11.5.sp, color = colors.muted,
                )
            }
        }
        if (copies != null) {
            Spacer(Modifier.width(10.dp))
            Column(horizontalAlignment = Alignment.End) {
                Row(
                    Modifier.clip(CircleShape).background(colors.chipOn).padding(horizontal = 9.dp, vertical = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Ico.Copy, null, Modifier.size(13.dp), tint = colors.chipOnInk)
                    Spacer(Modifier.width(4.dp))
                    Text(if (copies.first == 1) "Copied" else "Copied ${copies.first}×", fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = colors.chipOnInk)
                }
                Text(
                    DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(copies.second)),
                    Modifier.padding(top = 2.dp), fontSize = 11.5.sp, color = colors.muted,
                )
            }
        }
    }
    if (state == 2) Text("They get it when they're back.", Modifier.padding(horizontal = 24.dp), fontSize = 12.sp, color = colors.muted)
    Text(
        "Copies are counted when they copy it in AirVite. Only you see them.",
        Modifier.padding(horizontal = 24.dp, vertical = 8.dp), fontSize = 12.sp, color = colors.muted,
    )
    Spacer(Modifier.height(4.dp))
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
    "${if (ask.total == 1) "1 message" else "${ask.total.grouped()} messages"}${if (ask.wantFiles) " · with files" else ""} · only this chat"
