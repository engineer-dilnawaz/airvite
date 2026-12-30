package io.github.engineerdilnawaz.landrop.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.PairedDevice
import io.github.engineerdilnawaz.landrop.core.pairChatId

/**
 * Where to forward, full screen: a search that filters as you type, and one list of chats, the Wi-Fi Lounge and
 * groups together, where you last forwarded to first (`forwardedTo`, newest first), then whoever you talked with
 * most recently, then everyone else by name.
 */
@Composable
fun ForwardScreen(
    count: Int, chats: List<PairedDevice>, last: Map<String, Message>, onDismiss: () -> Unit,
    title: String = if (count == 1) "Forward to" else "Forward ${count.grouped()} messages to",
    /** The Wi-Fi Lounge and your groups, to forward to as well; none where they can't take it. */
    groups: List<ForwardGroup> = emptyList(), onGroup: (ForwardGroup) -> Unit = {},
    /** Chat ids forwarded to before, the latest first. */
    forwardedTo: List<String> = emptyList(),
    /** Files shared into the app: "Make a share link" first, opening New link with them. */
    onShareLink: (() -> Unit)? = null,
    onPick: (PairedDevice) -> Unit,
) {
    BackHandler(onBack = onDismiss)
    var q by rememberSaveable { mutableStateOf("") }
    val all = remember(chats, groups) { chats.map { Target(pairChatId(it.id), it.name, device = it) } + groups.map { Target(it.chatId, it.name, group = it) } }
    val shown = remember(all, q, last, forwardedTo) {
        all.filter { q.isBlank() || it.name.contains(q.trim(), ignoreCase = true) }.sortedWith(
            compareBy<Target> { forwardedTo.indexOf(it.chatId).let { i -> if (i < 0) Int.MAX_VALUE else i } }
                .thenByDescending { last[it.chatId]?.createdAt ?: 0L }
                .thenBy { it.name.lowercase() },
        )
    }

    Column(Modifier.fillMaxSize().background(colors.panel).clickable(interactionSource = null, indication = null) {}) {
        Header(title, back = onDismiss)
        Column(Modifier.background(colors.panel).padding(start = 16.dp, end = 16.dp, bottom = 4.dp)) {
            SearchField(q, { q = it }, "Search by name")
        }
        LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(bottom = 8.dp)) {
            if (onShareLink != null && q.isBlank()) item(key = "share-link") {
                ForwardRow("Make a share link", null, { IconTile(Ico.Link, colors.chipOn, colors.chipOnInk, 48) }, "Anyone on this Wi-Fi opens it from a link or QR", onShareLink)
            }
            when {
                all.isEmpty() -> item { EmptyState(EmptyKind.Private, "No other chats yet", "Pair another device and it shows up here.") }
                shown.isEmpty() -> item { EmptyState(EmptyKind.Search, "No one called \"${q.trim()}\"", "Try another name.") }
                else -> items(shown, key = { it.chatId }) { t ->
                    ForwardRow(t.name, last[t.chatId], {
                        when {
                            t.device != null -> Avatar(t.name, t.device.face ?: t.device.id, 48.dp, deviceId = t.device.id)
                            t.group?.lounge == true -> LoungeMark(48.dp)
                            else -> GroupIconArt(t.group?.icon, Modifier.size(48.dp))
                        }
                    }) { if (t.device != null) onPick(t.device) else t.group?.let(onGroup) }
                }
            }
            item { Spacer(Modifier.navigationBarsPadding()) }
        }
    }
}

/** One place to forward to: a paired device's chat, or a group (the Lounge among them). */
private class Target(val chatId: String, val name: String, val device: PairedDevice? = null, val group: ForwardGroup? = null)

@Composable
private fun ForwardRow(name: String, last: Message?, avatar: @Composable () -> Unit, hint: String? = null, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(interactionSource = null, indication = null, onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        avatar()
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                hint ?: last?.let { (if (it.senderId == "self") "You: " else "") + (it.text?.lineSequence()?.firstOrNull() ?: "Attachment") } ?: "No messages yet",
                fontSize = 14.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        if (last != null) {
            Spacer(Modifier.width(12.dp))
            Text(listTime(last.createdAt), fontSize = 12.sp, color = colors.muted)
        }
    }
}

/** A group to forward to: the Wi-Fi Lounge, or one of yours. */
data class ForwardGroup(val chatId: String, val name: String, val icon: String? = null, val lounge: Boolean = false)

/** Chat ids forwarded to, the latest first, so Forward lists them on top next time. */
fun forwardedTo(store: io.github.engineerdilnawaz.landrop.core.Store): List<String> =
    store.setting("forwarded_to")?.split(',')?.filter { it.isNotEmpty() }.orEmpty()

fun forwardedTo(store: io.github.engineerdilnawaz.landrop.core.Store, chatId: String) =
    store.setSetting("forwarded_to", (listOf(chatId) + forwardedTo(store).filter { it != chatId }).take(20).joinToString(","))
