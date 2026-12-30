package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.LOUNGE_NAME
import io.github.engineerdilnawaz.landrop.core.LOUNGE_ALL_NETWORKS
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.Paired
import kotlinx.coroutines.launch
import androidx.compose.runtime.MutableState

/**
 * What the notices under the chat's header (ChatBanners) read, change and do, handed down from ChatScreen as it is: its
 * state stays remembered there, so a sheet or a notice opens and closes exactly as it did.
 */
internal class ChatBannersState(
    val node: io.github.engineerdilnawaz.landrop.core.Node,
    val chatId: String,
    val go: Go,
    val name: String,
    val lounge: Boolean,
    val many: Boolean,
    val relayed: Boolean,
    val unpaired: Boolean,
    val deviceId: String,
    val heard: Map<String, io.github.engineerdilnawaz.landrop.core.Seen>,
    val offline: Map<String, io.github.engineerdilnawaz.landrop.core.Offline>,
    val joining: androidx.compose.runtime.snapshots.SnapshotStateList<io.github.engineerdilnawaz.landrop.core.Seen>,
    val theyAsk: io.github.engineerdilnawaz.landrop.core.Paired.HistoryAsk?,
    val asked: io.github.engineerdilnawaz.landrop.core.Paired.Asked?,
    val pinnedMessage: Message?,
    /** What the pinned message's file looks like now. */
    val pinnedAttach: Attach?,
    val picked: Set<String>,
    val searching: Boolean,
    val netChips: List<NetChip>,
    val netFilter: String?,
    val toaster: Toaster,
    answering: MutableState<Boolean>,
    pickingNet: MutableState<Boolean>,
    choosingNet: MutableState<Boolean>,
    draft: MutableState<String>,
    replyTo: MutableState<Message?>,
    val calm: () -> Unit,
    val openMentioned: (Mentionable) -> Unit,
    val togglePinMessage: (String) -> Unit,
    val jumpTo: (String) -> Unit,
    val toldWaiting: (String) -> Unit,
) {
    var answering by answering
    var pickingNet by pickingNet
    var choosingNet by choosingNet
    var draft by draft
    var replyTo by replyTo
}

/**
 * The chats whose notice bar shows now, so its dome hangs under the header or the bar: their message list keeps its first
 * row clear of the dome ([DOME_ROOM]) instead of the dome sitting on it (on the scope card, the same fill, the two ran
 * together). Written as the bar comes and goes, read only as the list is measured.
 */
internal val domedChats = androidx.compose.runtime.mutableStateMapOf<String, Boolean>()

/** The dome's height under its bar (Foldable's tab), and so the room left above a chat's first row while it shows. */
internal val DOME_ROOM = 24.dp

/** Under the header: one notice at a time (who joined, scan its code, history asked or coming, the pinned message), and in
 * the Lounge the Wi-Fi it shows, with the sheets to pick it and to choose where words wait to go. */
@Composable
internal fun ChatBannersState.ChatBanners() {
    var scanOffered by remember(deviceId) { mutableStateOf(false) }
    val away = offline[deviceId]
    val reached = heard.containsKey(deviceId)
    LaunchedEffect(away, reached) {
        if (reached) scanOffered = false
        else if (away?.connecting == false && away.why == io.github.engineerdilnawaz.landrop.core.AwayReason.Elsewhere) scanOffered = true
    }
    // Under the header, one at a time: who just came into the Lounge, the history on its way, the pinned message.
    val notices = buildList {
        joining.firstOrNull()?.let { who ->
            val named = who.name.ifBlank { "Someone" }
            add(Notice(key = "joined:${who.id}", icon = Ico.People, title = LOUNGE_NAME, body = "$named joined") {
                calm(); joining.remove(who); openMentioned(Mentionable(who.id, named))
            })
        }
        // The last way left, offered only when every other has failed: never reached on this Wi-Fi, and not
        // being tried now. Scanning its code finds it, and it finds this phone from there.
        // Once offered it stays until they're reached: each retry would otherwise fold it away and back, moving the chat.
        val elsewhere = offline[deviceId]?.why == io.github.engineerdilnawaz.landrop.core.AwayReason.Elsewhere
        if (!many && !relayed && !unpaired && scanOffered && elsewhere) {
            add(Notice(key = "scan", icon = Ico.Scan, title = "Is $name on this Wi-Fi?", body = "Scan its code to connect") { calm(); go.connect(scan = true) })
        }
        if (theyAsk != null) {
            add(Notice(key = "asks", icon = Ico.History, title = "$name asks for your history", body = "Tap to allow or decline", urgent = true) { calm(); answering = true })
        }
        asked?.let { a ->
            val waiting = a.total == null
            add(Notice(
                key = "history", icon = Ico.History,
                title = if (waiting) "Asked $name for your history" else "Getting history from $name",
                body = if (waiting) "Nothing comes until they allow it" else "${a.got.grouped()} of ${a.total.grouped()} messages so far",
                progress = a.total?.let { t -> if (t == 0) 1f else a.got.toFloat() / t },
                // Its ✕ stops waiting, like the pinned one's unpins.
                onClose = { node.paired.stopWaiting(chatId); toaster.show("Stopped waiting for $name") },
            ) {})
        }
        pinnedMessage?.let { p ->
            add(Notice(
                key = "pin", icon = Ico.Pin,
                title = "Pinned · ${whoSent(p.senderId, p.senderName)}", body = previewOf(p, pinnedAttach),
                onClose = { togglePinMessage(p.id) },
            ) { calm(); jumpTo(p.id) })
        }
    }
    // Only once the Lounge has messages from more than one Wi-Fi: with one, All and it are the same. One pill says
    // whose messages show; the Wi-Fis to pick from are in a sheet. It folds away with the notices, as one block.
    val netPill = lounge && picked.isEmpty() && !searching && netChips.size > 1
    // The bar shows (and its dome hangs) with a notice or the Wi-Fi pill, as NoticeBanner decides.
    val domed = notices.isNotEmpty() || netPill
    androidx.compose.runtime.DisposableEffect(chatId, domed) {
        if (domed) domedChats[chatId] = true else domedChats.remove(chatId)
        onDispose { domedChats.remove(chatId) }
    }
    NoticeBanner(notices,
        below = if (netPill) ({ Row(
        Modifier.fillMaxWidth().background(colors.panel).padding(start = 16.dp, end = 16.dp, top = 2.dp, bottom = 8.dp),
    ) {
        val shown = netChips.firstOrNull { it.id == netFilter }
        Row(
            Modifier.clip(CircleShape).background(colors.field).clickable { pickingNet = true }.padding(start = 12.dp, end = 10.dp, top = 7.dp, bottom = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.Wifi, null, Modifier.size(16.dp), tint = colors.accent)
            Spacer(Modifier.width(8.dp))
            Text(
                when { shown == null -> "All Wi-Fis"; shown.here -> "${shown.label} · this Wi-Fi"; else -> shown.label },
                Modifier.widthIn(max = 240.dp), fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.width(4.dp))
            Icon(Ico.ArrowDown, null, Modifier.size(16.dp), tint = colors.muted)
        }
    } }) else null)
    if (pickingNet) Sheet({ pickingNet = false }, "Show messages from") {
        fun pick(value: String) { pickingNet = false; node.scope.launch { node.pickLoungeNetwork(value) } }
        // This Wi-Fi first, then the others newest first; two with the same name are told apart by their address.
        val ordered = netChips.sortedByDescending { it.here }
        for (c in ordered) {
            val twin = netChips.count { it.label == c.label } > 1
            val label = if (twin) "${c.label} · ${c.id.substringBefore('/')}" else c.label
            SheetItem(label, if (netFilter == c.id) Ico.Tick else Ico.Wifi, hint = if (c.here) "This Wi-Fi" else null) { pick(c.id) }
        }
        SheetItem("All Wi-Fis", if (netFilter == null) Ico.Tick else null, hint = "Every Wi-Fi this phone has been in the Lounge on") { pick(LOUNGE_ALL_NETWORKS) }
    }
    if (choosingNet) Sheet({ choosingNet = false }, "Send it on which Wi-Fi?") {
        for (c in netChips) {
            val twin = netChips.count { it.label == c.label } > 1
            SheetItem(if (twin) "${c.label} · ${c.id.substringBefore('/')}" else c.label, Ico.Wifi, hint = "Goes when you're back on it") {
                choosingNet = false
                node.lounge.say(draft.trim(), replyTo?.id, network = c.id)
                toldWaiting(c.id)
                draft = ""
                replyTo = null
            }
        }
    }
}
