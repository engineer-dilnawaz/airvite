package io.github.engineerdilnawaz.landrop.ui

import androidx.lifecycle.compose.collectAsStateWithLifecycle

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.PairView
import io.github.engineerdilnawaz.landrop.core.Paired
import io.github.engineerdilnawaz.landrop.core.pairChatId
import kotlinx.coroutines.launch

/** Every kind of entry; the two requests wait for an answer while they're live. */
private typealias Kind = io.github.engineerdilnawaz.landrop.core.NoteKind

private enum class Filter(val label: String) { All("All"), Requests("Requests"), Clipboard("Clipboard"), History("History"), Devices("Devices") }

private val Kind.filter get() = when (this) {
    Kind.PairRequest, Kind.HistoryRequest -> Filter.Requests
    Kind.PairAsked, Kind.Paired, Kind.PairDeclined, Kind.PairRefused, Kind.PairEnded, Kind.Unpaired -> Filter.Devices
    Kind.ClipCopied, Kind.ClipUnshared -> Filter.Clipboard
    Kind.Joined, Kind.GroupAdded -> Filter.Devices
    else -> Filter.History
}

/**
 * One notification. [source] is the live request behind it (a PairView or a HistoryAsk) when it needs an answer;
 * [total] is how many messages a history request covers.
 */
private data class Note(
    val key: String, val kind: Kind, val deviceId: String, val name: String, val at: Long,
    val excerpt: String? = null, val total: Int? = null, val source: Any? = null, val fresh: Boolean = true,
)

/** What happened, after the device's name. */
private fun Note.what(): String = when (kind) {
    // Live, it waits for your answer; kept after, it says what was asked.
    Kind.PairRequest -> if (source != null) "Wants to pair · waiting for you" else "Asked to pair"
    Kind.PairAsked -> "Asked to pair · waiting for them"
    Kind.Paired -> "Paired with this phone"
    Kind.PairDeclined -> "Asked to pair · you declined"
    Kind.PairRefused -> "Declined to pair"
    Kind.PairEnded -> "Pairing didn't finish"
    Kind.Unpaired -> "Unpaired · your chat stays"
    Kind.HistoryRequest -> if (source != null) "Asks for your chat history" else "Asked for your chat history"
    Kind.HistoryRefused -> "Asked for your history · you declined"
    Kind.HistoryAsked -> "Got your history request · waiting"
    Kind.HistoryEmpty -> "Has no chat history to send"
    Kind.HistoryAllowed -> "Sending your chat history"
    Kind.HistoryDeclined -> "Declined to send your history"
    Kind.HistoryRestored -> when (total) {
        null -> "Sent your history back"
        0 -> "Sent your history back · nothing missing"
        1 -> "Sent your history back · 1 restored"
        else -> "Sent your history back · ${total.grouped()} restored"
    }
    Kind.HistorySent -> "Has your chat history now"
    Kind.ClipCopied -> "Copied what you shared"
    Kind.ClipUnshared -> "Stopped sharing a clip"
    Kind.Joined -> "Joined AirVite on this Wi-Fi"
    Kind.GroupAdded -> "Added you to a group"
}

@Composable
private fun Kind.icon(): ImageVector = when (this) {
    Kind.PairRequest, Kind.PairAsked, Kind.Paired, Kind.Unpaired -> Ico.Link
    Kind.PairDeclined, Kind.PairRefused, Kind.PairEnded, Kind.HistoryRefused -> Ico.Close
    Kind.ClipCopied -> Ico.Copy
    Kind.ClipUnshared -> Ico.Clipboard
    Kind.Joined -> Ico.Wifi
    Kind.GroupAdded -> Ico.People
    Kind.HistoryDeclined -> Ico.Close
    Kind.HistoryRestored, Kind.HistorySent -> Ico.Tick
    else -> Ico.History
}

/** A colour per area, so a glance tells pairing, history, clipboard and devices apart. White on each is 4.5:1 or more. */
@Composable
private fun Kind.tint(): Color = when (filter) {
    Filter.Clipboard -> Color(0xFFB45309)
    Filter.Devices -> when (this) {
        Kind.Joined -> Color(0xFF15803D)
        Kind.PairDeclined, Kind.PairRefused, Kind.PairEnded, Kind.Unpaired -> colors.danger
        else -> colors.accentFill
    }
    Filter.History, Filter.All -> if (this == Kind.HistoryDeclined || this == Kind.HistoryRefused) colors.danger else Color(0xFF7C3AED)
    Filter.Requests -> if (this == Kind.PairRequest) colors.accentFill else Color(0xFF7C3AED)
}

/**
 * What needs this phone's attention. Requests sit on top as cards you answer in place; everything else follows,
 * newest first under day headers, with a filter per area.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun NotificationsScreen(node: Node, incoming: List<PairView>, asks: List<Paired.HistoryAsk>, go: Go) {
    val log by node.notes.notes.collectAsStateWithLifecycle()
    val toaster = LocalToaster.current
    // When each pairing request was first seen, for its time; a history request knows when it came.
    val seenAt = remember { mutableStateMapOf<String, Long>() }
    val now = remember(incoming) { System.currentTimeMillis() }
    LaunchedEffect(incoming) { incoming.forEach { seenAt.getOrPut(it.requestId) { now } } }

    val paired = query(node, emptyList()) { node.store.paired() }
    val read by node.notes.read.collectAsStateWithLifecycle()
    var filter by remember { mutableStateOf(Filter.All) }

    val live = incoming.map { Note(it.requestId, Kind.PairRequest, it.deviceId, it.name, seenAt[it.requestId] ?: now, source = it) } +
        asks.map { Note(it.requestId, Kind.HistoryRequest, it.deviceId, it.name, it.at, total = it.total, source = it) } +
        // Everything that happened stays listed for reference; a live request shows as its card instead.
        log.filter { n -> incoming.none { it.requestId == n.id } && asks.none { it.requestId == n.id } }
            .map { Note("log:${it.id}:${it.kind}", it.kind, it.deviceId, it.name, it.at, excerpt = it.excerpt, total = it.count) }
    val all = live.map { if (it.key in read) it.copy(fresh = false) else it }.sortedByDescending { it.at }
    val requests = all.filter { it.source != null }
    val rest = all.filter { it.source == null }
    val shown = if (filter == Filter.All) all else all.filter { it.kind.filter == filter }
    val newCount = rest.count { it.fresh }

    fun answer(note: Note, allow: Boolean) {
        when (val s = note.source) {
            is PairView -> node.scope.launch { node.pairing.allow(s.requestId, allow) }
            is Paired.HistoryAsk -> node.paired.answerHistory(s.deviceId, s.requestId, allow)
            else -> {}
        }
    }
    fun open(note: Note) {
        if (note.source == null) node.notes.markRead(listOf(note.key))
        when {
            // Paired or unpaired: that chat. Declined or didn't finish: that device, flashed on Devices.
            note.kind == Kind.Paired || note.kind == Kind.Unpaired -> if (paired.any { it.id == note.deviceId }) go.chat(pairChatId(note.deviceId))
            note.kind == Kind.PairDeclined || note.kind == Kind.PairRefused || note.kind == Kind.PairEnded -> {
                go.landing = Landing.Device(note.deviceId)
                go.back(); go.tab(Tab.Devices)
            }
            // Its entry's id is the group's: that group's chat.
            note.kind == Kind.GroupAdded -> go.chat(note.key.removePrefix("log:").substringBeforeLast(":"))
            note.kind.filter == Filter.Clipboard -> { go.back(); go.tab(Tab.Clipboard) }
            note.kind.filter == Filter.Devices -> { go.back(); go.tab(Tab.Devices) }
            else -> if (paired.any { it.id == note.deviceId }) go.chat(pairChatId(note.deviceId))
        }
    }

    Column(Modifier.fillMaxSize().background(colors.panel)) {
        val summary = listOfNotNull(
            requests.size.takeIf { it > 0 }?.let { "${it.grouped()} to answer" },
            newCount.takeIf { it > 0 }?.let { "${it.grouped()} new" },
        ).joinToString(" · ").ifEmpty { null }
        Header("Notifications", summary, back = { go.back() }) {
            if (newCount > 0) TextAction("Mark all read") { node.notes.markRead(rest.map { it.key }) }
        }
        // The filter chips slide away as the list scrolls down and come straight back on any scroll up.
        HidingBarList(Modifier.weight(1f), bar = {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for (f in Filter.entries) FilterChip(f.label, filter == f, if (f == Filter.Requests) requests.size else null) { filter = f }
            }
        }) {
        if (shown.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                when (filter) {
                    Filter.All -> EmptyState(EmptyKind.Unread, "Nothing here yet", "Pairing, chat history and clipboard news show here, and stay for reference.")
                    Filter.Requests -> EmptyState(EmptyKind.Unread, "Nothing to answer", "Pairing and chat history requests wait here for your Allow.")
                    Filter.Clipboard -> EmptyState(EmptyKind.Clipboard, "No clipboard news", "You’ll see here when someone copies or stops sharing a clip.")
                    Filter.History -> EmptyState(EmptyKind.Files, "No chat history news", "Asking for your earlier messages, and how it went, shows here.")
                    Filter.Devices -> EmptyState(EmptyKind.Devices, "No pairing news", "Pairing, unpairing and new devices on this Wi-Fi show here.")
                }
            }
        } else {
            LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(bottom = 24.dp)) {
                val asking = shown.filter { it.source != null }
                if (asking.isNotEmpty()) {
                    item(key = "asking") { DayLabel("Needs your answer") }
                    items(asking, key = { it.key }) { note -> RequestCard(note, Modifier.animateItem(), { answer(note, false) }) { answer(note, true) } }
                }
                shown.filter { it.source == null }.groupBy { dayLabel(it.at) }.forEach { (day, notes) ->
                    stickyHeader(key = "d$day") { DayLabel(day) }
                    // A day's rows make one rounded card, a sliver of the panel between them.
                    itemsIndexed(notes, key = { _, it -> it.key }) { i, note ->
                        val big = 22.dp
                        val small = 6.dp
                        val shape = androidx.compose.foundation.shape.RoundedCornerShape(
                            topStart = if (i == 0) big else small, topEnd = if (i == 0) big else small,
                            bottomStart = if (i == notes.lastIndex) big else small, bottomEnd = if (i == notes.lastIndex) big else small,
                        )
                        NoteRow(note, Modifier.animateItem().padding(horizontal = 12.dp).padding(bottom = 3.dp).clip(shape)) { open(note) }
                    }
                }
            }
        }
        }
    }
}

@Composable
private fun DayLabel(text: String) = Text(
    text, Modifier.fillMaxWidth().background(colors.panel).padding(start = 20.dp, top = 18.dp, bottom = 8.dp),
    fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.muted,
)

/** A face with the kind's small badge in a disc of the panel's colour, so it reads on any face without a border. */
@Composable
private fun BadgedFace(note: Note, size: Int, ring: Color = colors.panel) {
    Box {
        Avatar(note.name, note.deviceId, size.dp, deviceId = note.deviceId)
        Box(
            Modifier.align(Alignment.BottomEnd).offset(4.dp, 4.dp).size(24.dp).clip(CircleShape).background(ring).padding(2.dp)
                .clip(CircleShape).background(note.kind.tint()),
            contentAlignment = Alignment.Center,
        ) { Icon(note.kind.icon(), null, Modifier.size(12.dp), tint = Color.White) }
    }
}

/** When, close up: "Just now", "12 min ago", "3 h ago" today; the clock time on earlier days. */
private fun noteTime(at: Long) = if (dayLabel(at) == "Today") ago(at) else clockTime(at)

/** A request, answered right here: who and what on top, Decline and Allow side by side beneath. */
@Composable
private fun RequestCard(note: Note, modifier: Modifier, onDecline: () -> Unit, onAllow: () -> Unit) {
    val hint = when (val s = note.source) {
        is PairView -> if (s.mode == "type") "You’ll type the code it shows" else "You’ll both check a code matches"
        else -> if (note.kind == Kind.PairRequest) "You’ll both check a code matches"
        else "${if (note.total == 1) "1 message" else "${(note.total ?: 0).grouped()} messages"}${if ((s as? io.github.engineerdilnawaz.landrop.core.Paired.HistoryAsk)?.wantFiles == true) " · with files" else ""} · only this chat"
    }
    Column(modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp).clip(Squircle(24.dp)).background(colors.field).padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            BadgedFace(note, 52, ring = colors.field)
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text(note.name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(note.what(), fontSize = 14.sp, color = colors.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(2.dp))
                Text("$hint · ${noteTime(note.at)}", fontSize = 12.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.height(14.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.weight(1f).height(44.dp).clip(Pill).background(colors.panel).clickable(onClick = onDecline), contentAlignment = Alignment.Center) {
                Text("Decline", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            }
            Box(Modifier.weight(1f).height(44.dp).clip(Pill).background(colors.accentFill).clickable(onClick = onAllow), contentAlignment = Alignment.Center) {
                Text("Allow", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
            }
        }
    }
}

/**
 * Anything else, as a chat in the list: the face, the name in bold with when at the right, what happened beneath, and a
 * quote of the clip when there is one. New ones sit on a soft wash of the accent, with its dot.
 */
@Composable
private fun NoteRow(note: Note, modifier: Modifier, onClick: () -> Unit) {
    Row(
        modifier.fillMaxWidth().background(if (note.fresh) colors.chipOn else colors.field).clickable(onClick = onClick)
            .padding(start = 14.dp, end = 16.dp, top = 14.dp, bottom = 14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        BadgedFace(note, 46, ring = if (note.fresh) colors.chipOn else colors.field)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    note.name, Modifier.weight(1f), fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.width(8.dp))
                Text(noteTime(note.at), fontSize = 12.5.sp, color = if (note.fresh) colors.chipOnInk else colors.muted, fontWeight = if (note.fresh) FontWeight.SemiBold else FontWeight.Normal)
            }
            Spacer(Modifier.height(3.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(note.what(), Modifier.weight(1f), fontSize = 14.sp, lineHeight = 19.sp, color = if (note.fresh) colors.foreground else colors.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                // The new dot keeps its place on every row, so the words don't shift when it's read.
                Box(Modifier.padding(start = 10.dp).size(9.dp).clip(CircleShape).background(if (note.fresh) colors.accentFill else Color.Transparent))
            }
            if (note.excerpt != null) {
                Spacer(Modifier.height(8.dp))
                Text(
                    "“${note.excerpt}”", Modifier.clip(Squircle(14.dp)).background(colors.panel).padding(horizontal = 12.dp, vertical = 8.dp),
                    fontSize = 13.5.sp, color = colors.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}
