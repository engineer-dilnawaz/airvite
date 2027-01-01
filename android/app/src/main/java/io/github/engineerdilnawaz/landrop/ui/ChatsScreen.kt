package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.MINE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.LOUNGE_NAME
import io.github.engineerdilnawaz.landrop.core.loungeOn
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.PairView
import io.github.engineerdilnawaz.landrop.core.PairedDevice
import io.github.engineerdilnawaz.landrop.core.pairChatId
import kotlinx.coroutines.launch

/**
 * A chat in the list: a paired device's, or the Wi-Fi Lounge, which belongs to no device and is always there.
 * `at` is where a chat with nothing said yet sits.
 */
private data class ChatRow(
    val chatId: String,
    val name: String,
    val seed: String,
    val device: PairedDevice?,
    val last: Message?,
    val unread: Int,
    val theyRead: Long,
    val at: Long,
    val relayed: Boolean = false,
    /** A guest this phone hosts in a browser on its Wi-Fi (see core/Guests.kt): `seed` is their id. */
    val hosted: Boolean = false,
    /** A group of paired devices this phone is in. */
    val group: io.github.engineerdilnawaz.landrop.core.Group? = null,
) {
    val lounge get() = chatId == LOUNGE_CHAT_ID
    /** My devices: notes for this person's own devices. */
    val mine get() = chatId == MINE_CHAT_ID
    /** A chat with more than one other side, where each message says who wrote it. */
    val many get() = device == null && !relayed
}

private enum class ChatFilter(val label: String) { All("All"), Unread("Unread"), Private("Private"), Groups("Groups") }

/** At most this many chats stay pinned at the top, as on the laptop. */
private const val MAX_PINS = 2

/** Every paired chat, pinned first then newest; search and filters on top, requests to pair above them all. */
/** A name found by its letters and digits alone, so "wifi" finds the Wi-Fi Lounge. */
internal fun nameMatches(name: String, q: String): Boolean {
    val bare = q.filter { it.isLetterOrDigit() }.lowercase()
    return name.lowercase().contains(q.lowercase()) || (bare.isNotEmpty() && name.filter { it.isLetterOrDigit() }.lowercase().contains(bare))
}

@Composable
fun ChatsScreen(node: Node, incoming: List<PairView>, go: Go, modifier: Modifier) {
    val guestAsks by node.guests.asks.collectAsStateWithLifecycle()
    val rows = query(node, null as List<ChatRow>?) {
        val last = node.store.lastMessages()
        // The Lounge first while nothing has been said anywhere; after that it takes its turn by what was said last.
        val lounge = ChatRow(
            LOUNGE_CHAT_ID, LOUNGE_NAME, LOUNGE_CHAT_ID, null, last[LOUNGE_CHAT_ID],
            node.store.unread(LOUNGE_CHAT_ID), 0L, at = Long.MAX_VALUE,
        )
        // Always there, like WhatsApp's chat with yourself: it sits by its last message like any chat.
        val mine = ChatRow(MINE_CHAT_ID, MINE_NAME, MINE_CHAT_ID, null, last[MINE_CHAT_ID], node.store.unread(MINE_CHAT_ID), 0L, at = 0L)
        // Groups this phone is in, and those it left until they're deleted: read only, with what was said.
        val deleted = node.store.list(io.github.engineerdilnawaz.landrop.core.Paired.DELETED_GROUPS).toSet()
        val selfId = node.store.identity.id
        val groups = node.store.groups().filter { it.has(selfId) || (selfId in it.left && it.id !in deleted) }.map { g ->
            ChatRow(g.id, g.name, g.id, null, last[g.id], node.store.unread(g.id), node.paired.groupReadUpTo(g.id), g.createdAt, group = g)
        }
        // Guests this phone hosts, from when they join; a removed one's chat stays until it's cleared.
        val hosted = node.guests.all().mapNotNull { g ->
            val chatId = io.github.engineerdilnawaz.landrop.core.guestChatId(g.id)
            if (g.removed && last[chatId] == null) return@mapNotNull null
            ChatRow(chatId, g.name, g.id, null, last[chatId], node.store.unread(chatId), node.store.readUpTo(chatId, g.id), g.lastSeen, relayed = true, hosted = true)
        }
        // Off in Settings → Chats: the Lounge isn't listed at all, so it's in no filter, search or count either.
        listOfNotNull(lounge.takeIf { node.store.loungeOn() }, mine) + node.store.paired().map { d ->
            val chatId = pairChatId(d.id)
            ChatRow(chatId, d.name, d.face ?: d.id, d, last[chatId], node.store.unread(chatId), node.store.readUpTo(chatId, d.id), d.pairedAt)
        } + hosted + groups
    }
    val pins = query(node, emptyList()) { node.store.list("pinned_chats") }
    val heard by node.peers.here.collectAsStateWithLifecycle()
    val typing by node.paired.typing.collectAsStateWithLifecycle()
    val liveGuests by node.guests.live.collectAsStateWithLifecycle()
    val drafts = query(node, emptyMap()) { node.store.drafts() }
    val draftTimes = query(node, emptyMap()) { node.store.draftTimes() }
    // A chat's draft as its row says it: a voice note or files kept there first, then the words.
    fun draftOf(chatId: String) = listOfNotNull(Drafts.said(chatId), drafts[chatId]?.replace('\n', ' ')).joinToString(" · ").ifEmpty { null }
    val toaster = LocalToaster.current
    var search by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf(ChatFilter.All) }
    var starting by remember { mutableStateOf(false) }
    var actionsFor by remember { mutableStateOf<ChatRow?>(null) }
    var deleting by remember { mutableStateOf<ChatRow?>(null) }

    val q = search.trim().lowercase()
    // Searching looks through every message; a chat found by its words shows the newest one that matched.
    val found = query(node, emptyMap<String, Message>(), q) { if (q.isEmpty()) emptyMap() else node.store.newestMatches(q) }
    val shown = rows.orEmpty()
        // A one-to-one chat shows once something's been said or drafted in it, or when searched for by name; the
        // Lounge, your own chat and groups always do. Start one from Devices or New chat.
        .filter { it.many || it.mine || q.isNotEmpty() || it.last != null || it.unread > 0 || draftOf(it.chatId) != null }
        .mapNotNull { row ->
            val hit = found[row.chatId]
            when {
                q.isEmpty() || nameMatches(row.name, q) -> row
                hit != null -> row.copy(last = hit)
                else -> null
            }
        }
        .filter {
            when (filter) {
                ChatFilter.Unread -> it.unread > 0
                // The Lounge and groups aren't private; the chat with yourself is, and is no group.
                ChatFilter.Private -> !it.many || it.mine
                ChatFilter.Groups -> it.many && !it.mine
                else -> true
            }
        }
        // As WhatsApp: chats with a draft first, newest draft first (one from before drafts had a time after those);
        // then newest message first, a chat with nothing said yet counting from when it was paired.
        .sortedWith(draftsFirst({ if (draftOf(it.chatId) == null) null else draftTimes[it.chatId] ?: 0L }) { it.last?.createdAt ?: it.at })
    val pinned = shown.filter { it.chatId in pins }.sortedBy { pins.indexOf(it.chatId) }
    val rest = shown.filter { it.chatId !in pins }
    val unreadChats = rows.orEmpty().count { it.unread > 0 }

    fun togglePin(chatId: String) {
        val now = pins.toMutableList()
        if (chatId in now) now.remove(chatId)
        else if (now.size >= MAX_PINS) return toaster.show("You can pin up to 2 chats. Unpin one first.", alert = true)
        else now.add(0, chatId)
        node.scope.launch { node.store.setList("pinned_chats", now) }
    }

    Column(modifier.fillMaxSize().background(colors.panel)) {
        HomeHeader(node, go) {
            IconButton(onClick = { starting = true }) { Icon(Ico.NewChat, "New chat or group", tint = colors.foreground) }
        }
        // Search and the filter chips stay in place while the list scrolls under them.
        HidingBarList(Modifier.weight(1f), sticky = true, bar = {
            SearchField(search, { search = it }, "Search chats and messages", Modifier.padding(horizontal = 16.dp))
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for (f in ChatFilter.entries) FilterChip(f.label, filter == f, if (f == ChatFilter.Unread) unreadChats else null) { filter = f }
            }
        }) {
            val list = androidx.compose.foundation.lazy.rememberLazyListState()
            ToTopOnRetap(go, Tab.Chats) { list.animateScrollToItem(0) }
            LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(bottom = BarSpace)) {
                items(incoming, key = { it.requestId }) { IncomingCard(node, it) }
                items(guestAsks, key = { "ask" + it.id }) { GuestAskCard { node.guests.reopen(it.id) } }
                if (pinned.isNotEmpty()) item { Section("Pinned", top = 0.dp) }
                itemsIndexed(pinned, key = { _, it -> "p" + it.chatId }) { i, row ->
                    ChatListRow(node, row, (row.device != null && heard.containsKey(row.device.id)) || (row.hosted && row.seed in liveGuests), typing[row.chatId], draftOf(row.chatId), pinned = true, i < pinned.lastIndex, { go.chat(row.chatId) }) { actionsFor = row }
                }
                if (pinned.isNotEmpty() && rest.isNotEmpty()) item { Section("All chats", top = 12.dp) }
                itemsIndexed(rest, key = { _, it -> it.chatId }) { i, row ->
                    ChatListRow(node, row, (row.device != null && heard.containsKey(row.device.id)) || (row.hosted && row.seed in liveGuests), typing[row.chatId], draftOf(row.chatId), pinned = false, i < rest.lastIndex, { go.chat(row.chatId) }) { actionsFor = row }
                }
                // Nothing stands in for an empty list: the Lounge is always there, and Devices is a tap away.
                if (rows != null && shown.isEmpty()) {
                    item {
                        when {
                            q.isNotEmpty() -> EmptyState(EmptyKind.Search, "No chats found", "Nothing matches “$search”. Try a different name or word.")
                            filter == ChatFilter.Unread -> EmptyState(EmptyKind.Unread, "You’re all caught up", "There are no unread chats right now.")
                            filter == ChatFilter.Groups -> EmptyState(EmptyKind.Groups, "No groups yet", "Put a few devices together and chat with just them.", "New group") { go.newGroup() }
                            else -> EmptyState(EmptyKind.Private, "No private chats yet", "Pick a device to message it directly. Only the two of you see it.", "Start a chat") {
                                go.tab(Tab.Devices)
                            }
                        }
                    }
                }
            }
        }
    }

    actionsFor?.let { row ->
        val chatId = row.chatId
        val isPinned = chatId in pins
        Sheet(onDismiss = { actionsFor = null }, title = row.name) {
            SheetItem(if (isPinned) "Unpin from top" else "Pin to top", Ico.Pin) { actionsFor = null; togglePin(chatId) }
            SheetItem(if (row.many) "Clear chat" else "Delete chat", Ico.Trash, danger = true) { actionsFor = null; deleting = row }
            SheetItem("Cancel", Ico.Close) { actionsFor = null }
        }
    }
    deleting?.let { row ->
        val name = row.name
        val title = if (row.many) "Clear $name?" else "Delete chat with $name?"
        val subtitle =
            if (row.mine) "All messages are removed from this phone. This can't be undone."
            else if (row.lounge) "All messages are removed from this phone. Everyone else on the Wi-Fi keeps theirs."
            else if (row.group != null) "All messages are removed from this phone. Everyone else in the group keeps theirs."
            else "All messages are removed from this device. $name keeps their copy."
        Sheet(onDismiss = { deleting = null }, title = title, subtitle = subtitle) {
            SheetButtons(if (row.many) "Clear chat" else "Delete chat", danger = true, onCancel = { deleting = null }) {
                deleting = null
                node.scope.launch { node.store.clearChat(row.chatId); node.guests.cleared(row.chatId) }
            }
        }
    }
    // New: a chat with one device (pick it in Devices) or a group of several.
    if (starting) Sheet({ starting = false }) {
        SheetItem("New chat", Ico.Chats, hint = "Message one device directly") { starting = false; go.tab(Tab.Devices) }
        SheetItem("New group", Ico.People, hint = "Put a few devices together") { starting = false; go.newGroup() }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ChatListRow(node: Node, row: ChatRow, here: Boolean, typist: io.github.engineerdilnawaz.landrop.core.Paired.Typist?, draft: String?, pinned: Boolean, divider: Boolean, onClick: () -> Unit, onLongClick: () -> Unit) {
    val typing = typist != null
    val haptics = LocalHapticFeedback.current
    // Between rows, a hairline from under the name to the edge, like the clipboard's.
    Column {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp).clip(Squircle(20.dp))
            .combinedClickable(onClick = onClick, onLongClick = { haptics.performHapticFeedback(HapticFeedbackType.LongPress); onLongClick() })
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (row.mine) SelfAvatar(node, 49.dp) else if (row.lounge) LoungeMark() else if (row.group != null) GroupIconArt(row.group.icon, Modifier.size(49.dp)) else OnlineAvatar(row.name, row.seed, row.device?.id ?: row.seed, here, away = row.device?.unpaired != true)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                // The name takes all the room the time leaves; it's cut only when it doesn't fit.
                Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                    // A guest in a browser: marked, so they're not taken for a paired device.
                    if (row.hosted) {
                        Icon(Ico.User, "Guest", Modifier.size(15.dp), tint = colors.muted)
                        Spacer(Modifier.width(4.dp))
                    }
                    Text(row.name, fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                }
                row.last?.let {
                    Spacer(Modifier.width(8.dp))
                    Text(listTime(it.createdAt), fontSize = 12.sp, fontWeight = if (row.unread > 0) FontWeight.Medium else FontWeight.Normal, color = if (row.unread > 0) colors.accent else colors.muted)
                }
            }
            Spacer(Modifier.height(3.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                val last = row.last
                // Ticks go with your last message only (a call has none); "Unpaired" stands alone, after its own mark.
                if (row.device?.unpaired == true && !typing) {
                    Icon(Ico.LinkOff, null, Modifier.size(15.dp), tint = colors.muted)
                    Spacer(Modifier.width(4.dp))
                    // Nobody answers for the Lounge, so your own carry no ticks there.
                } else if (!typing && draft == null && !row.many && last?.senderId == "self" && last.call == null) {
                    val read = row.theyRead >= last.createdAt
                    Icon(
                        when { read || last.delivered -> Ico.Ticks; else -> Ico.Clock },
                        null, Modifier.size(16.dp), tint = if (read) colors.tick else colors.muted.copy(alpha = 0.8f),
                    )
                    Spacer(Modifier.width(4.dp))
                }
                val lastAttach = last?.let { attachOf(it, { id -> java.io.File(id) }, null, false) }
                val mark = if (typing || draft != null || row.device?.unpaired == true || last == null) null else previewIcon(last, lastAttach)
                if (mark != null) {
                    Icon(mark, null, Modifier.size(15.dp), tint = colors.muted)
                    Spacer(Modifier.width(4.dp))
                }
                // Something typed here and not sent: said first, as a draft, in place of the last message.
                if (draft != null && !typing) {
                    Text("Draft: ", fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = colors.chipOnInk, maxLines = 1)
                    Text(draft, Modifier.weight(1f), fontSize = 13.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                } else Text(
                    when {
                        typing -> if (typist?.recording == true) "recording audio…" else typist?.picked ?: "typing…"
                        row.device?.unpaired == true -> "Unpaired"
                        row.lounge && row.last == null -> "Everyone on this Wi-Fi"
                        row.mine && row.last == null -> "Message yourself"
                        // In the Lounge anyone may have written: their name goes before their words, as on the laptops.
                        else -> last?.let {
                            val words = previewOf(it, lastAttach)
                            // In the chat with yourself everything is yours: no name goes before it.
                            if (row.many && !row.mine) "${whoSent(it.senderId, it.senderName)}: $words" else words
                        } ?: "No messages yet"
                    },
                    fontSize = 13.5.sp,
                    color = if (typing) colors.accent else colors.muted,
                    fontWeight = if (typing) FontWeight.Medium else FontWeight.Normal,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
                )
                if (pinned) {
                    Spacer(Modifier.width(6.dp))
                    Icon(Ico.Pin, "Pinned", Modifier.size(16.dp), tint = colors.muted)
                }
                if (row.unread > 0) {
                    Spacer(Modifier.width(6.dp))
                    CountBadge(row.unread)
                }
            }
        }
    }
    if (divider) Box(Modifier.fillMaxWidth().padding(start = 82.dp, end = 20.dp).height(1.dp).background(colors.divider))
    }
}

/**
 * A browser guest waits to be let in while its question ("chatted before?") is unanswered: it stays here until it is,
 * and Answer opens the question again.
 */
@Composable
fun GuestAskCard(onAnswer: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).clip(Squircle(24.dp)).background(colors.chipOn).padding(16.dp),
    ) {
        Text("A guest is joining", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        Text("Is this someone you've chatted with before? They wait until you answer.", fontSize = 13.sp, color = colors.chipOnInk)
        Spacer(Modifier.height(12.dp))
        Box(
            Modifier.fillMaxWidth().height(44.dp).clip(Pill).background(colors.accentFill).clickable(onClick = onAnswer),
            contentAlignment = Alignment.Center,
        ) { Text("Answer", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White) }
    }
}

/** Someone asks to pair: Allow or Decline, right where it's seen. */
@Composable
fun IncomingCard(node: Node, view: PairView) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).clip(Squircle(24.dp)).background(colors.chipOn).padding(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Avatar(view.name, view.deviceId, 44.dp, deviceId = view.deviceId)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("${view.name} wants to connect", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                Text(
                    when (view.mode) {
                        "type" -> "You'll type the code it shows"
                        "compare" -> "You'll both check a code"
                        else -> "Accept to start a private chat"
                    },
                    fontSize = 13.sp, color = colors.chipOnInk,
                )
            }
        }
        Spacer(Modifier.height(12.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(
                Modifier.weight(1f).height(44.dp).clip(Pill).background(colors.panel.copy(alpha = 0.7f))
                    .clickable { node.scope.launch { node.pairing.allow(view.requestId, false) } },
                contentAlignment = Alignment.Center,
            ) { Text("Decline", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = colors.foreground) }
            Box(
                Modifier.weight(1f).height(44.dp).clip(Pill).background(colors.accentFill)
                    .clickable { node.scope.launch { node.pairing.allow(view.requestId, true) } },
                contentAlignment = Alignment.Center,
            ) { Text("Accept", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White) }
        }
    }
}

/**
 * The chat list's order: chats with a draft first, newest draft first (`draftAt`: when its draft was last changed, 0 when
 * unknown, null without one), then by `latest` (its newest message, else when it began), newest first.
 */
internal fun <T> draftsFirst(draftAt: (T) -> Long?, latest: (T) -> Long): Comparator<T> =
    compareByDescending<T> { draftAt(it) ?: Long.MIN_VALUE }.thenByDescending(latest)
