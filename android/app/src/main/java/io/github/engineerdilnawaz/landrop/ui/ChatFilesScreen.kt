package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.copyText
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.MINE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.LOUNGE_NAME
import io.github.engineerdilnawaz.landrop.core.ChatCounts
import io.github.engineerdilnawaz.landrop.core.PeerError
import io.github.engineerdilnawaz.landrop.core.isGroupId
import kotlinx.coroutines.launch

/**
 * Who a chat is with, opened from its name: their face and whether they're here, a few quick actions, the photos,
 * files and links sent in it (each opening in its viewer), how the chat stays private, then clearing and unpairing.
 * The Wi-Fi Lounge's: who's in it now, what it holds here, and its own settings.
 */
@Composable
fun ChatFilesScreen(node: Node, chatId: String, go: Go) {
    val toaster = LocalToaster.current
    val uri = LocalUriHandler.current
    // Someone using LANDrop in a browser on a paired laptop: no pairing of their own to end, no history to ask for.
    val guestId = remember(chatId) { node.paired.guestIn(chatId) }
    val deviceId = guestId ?: chatId.removePrefix("pair:")
    val device = query(node, null, chatId) { node.store.byId(deviceId) }
    val stored = query(node, emptyList(), chatId) { node.store.messages(chatId) }
    val pinnedChats = query(node, emptyList()) { node.store.list("pinned_chats") }
    val heard by node.peers.here.collectAsStateWithLifecycle()
    val offline by node.peers.offline.collectAsStateWithLifecycle()
    val guest = query(node, null, chatId, heard.keys) { if (guestId != null) node.paired.guest(chatId) else null }
    // My devices: no one device behind it.
    val mine = chatId == MINE_CHAT_ID
    // A group: no one device behind it either, and no pairing of its own to end or history to ask for.
    val group = query(node, null as io.github.engineerdilnawaz.landrop.core.Group?, chatId) { if (isGroupId(chatId)) node.store.group(chatId) else null }
    val inGroup = isGroupId(chatId)
    // The Wi-Fi Lounge: no one device behind it; its members are the LANDrops heard here now, and you.
    val lounge = chatId == LOUNGE_CHAT_ID
    val counts = query(node, null as ChatCounts?, chatId) { if (lounge) node.store.counts(chatId) else null }
    val hideExpired = switchSetting(node, "lounge_hide_expired", false)
    val people = remember(heard) { heard.values.sortedBy { it.name.lowercase() } }
    var members by remember { mutableStateOf(false) }
    var person by remember { mutableStateOf<Mentionable?>(null) }
    val selfId = remember { node.store.identity.id }
    val selfName = query(node, "You") { node.store.name() ?: "You" }
    val name = if (lounge) LOUNGE_NAME else if (mine) mineName(node) else if (inGroup) group?.name.orEmpty() else if (guestId != null) guest?.name ?: stored.lastOrNull { it.senderId == guestId }?.senderName ?: "Someone" else device?.name.orEmpty()
    val unpaired = device?.unpaired == true
    val here = if (guestId != null) guest?.online == true else heard.containsKey(deviceId)
    val messages = stored
    // Each file as the chat draws it: what's on this phone, and what's streamed (your own from where you picked it,
    // theirs from them while they're here).
    val attachments = remember(messages, heard) {
        messages.filter { it.attachment?.let { a -> a.ready || a.live } == true }.mapNotNull { m ->
            attachOf(m, node.store::file, null, here, streamAt = { id -> if (m.senderId in heard) node.streamUrl(id) else null })?.let { m.id to it }
        }.toMap()
    }
    val media = remember(messages, attachments) { mediaOf(messages, attachments) }
    val inMedia = remember(media) { media.map { it.key }.toSet() }
    val files = remember(messages, attachments) { messages.mapNotNull { m -> (attachments[m.id] as? Attach.File)?.takeIf { m.id !in inMedia }?.let { m to it } }.asReversed() }
    val links = remember(messages) {
        messages.flatMap { m -> urlPattern.findAll(m.text.orEmpty()).map { it.value.let { u -> if (u.startsWith("www.")) "https://$u" else u } to m }.toList() }.asReversed()
    }

    val status = when {
        lounge -> "Everyone on this Wi-Fi"
        mine -> "Message yourself"
        inGroup -> "Group · ${group?.members?.size ?: 0} devices"
        guestId != null -> guest?.let { g -> (if (g.online) "Online" else "Last seen ${lastHere(g.lastSeen)}") + " · via ${g.laptop.name}" } ?: "In a browser"
        unpaired -> "No longer paired"
        here -> "Online"
        else -> offlineStatus(offline[deviceId], device?.lastSeen).replaceFirstChar { it.uppercase() }
    }
    var historyChoice by remember { mutableStateOf(false) }
    if (historyChoice) HistoryChoice(name, { historyChoice = false }) { files ->
        historyChoice = false
        node.paired.askHistory(chatId, files)
        toaster.show("Asked $name. Nothing comes until they allow it.")
    }
    var more by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf<Triple<String, String, Preview>?>(null) }
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val context = LocalContext.current
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var viewing by remember { mutableStateOf<Int?>(null) }
    var pdf by remember { mutableStateOf<Pair<String, String>?>(null) }
    var ask by remember { mutableStateOf<String?>(null) }
    val soon = { what: String -> toaster.show("$what is coming soon") }
    val scroll = rememberScrollState()
    // The name moves into the top bar once the big one has scrolled away.
    val folded by animateFloatAsState(if (scroll.value > 420) 1f else 0f, label = "title")

    Box(Modifier.fillMaxSize().background(colors.panel)) {
        Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
            Spacer(Modifier.statusBarsPadding().height(64.dp))
            // You, them: the face, the name, whether they're here.
            Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                var full by remember { mutableStateOf(false) }
                // Not clipped round: the online dot sits on its edge. The Lounge's mark has no picture to open.
                Box(Modifier.clickable(enabled = !lounge, interactionSource = null, indication = null) { full = true }) {
                    if (lounge) LoungeMark(112.dp) else if (mine) SelfAvatar(node, 112.dp) else if (inGroup) GroupIconArt(group?.icon, Modifier.size(112.dp)) else OnlineAvatar(name, device?.face ?: deviceId, deviceId, here && !unpaired, 112.dp)
                }
                if (full && !lounge) FullAvatar({ full = false }) { size ->
                    if (mine) SelfAvatar(node, size) else if (inGroup) GroupIconArt(group?.icon, Modifier.size(size)) else Avatar(name, device?.face ?: deviceId, size, deviceId = deviceId)
                }
                Spacer(Modifier.height(16.dp))
                Text(name, fontSize = 24.sp, fontWeight = FontWeight.Bold, color = colors.foreground, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(6.dp))
                if (lounge) {
                    val n = people.size + 1
                    Text(
                        "%,d %s".format(n, if (n == 1) "member" else "members"),
                        Modifier.clip(Squircle(10.dp)).clickable { members = true }.padding(horizontal = 8.dp, vertical = 2.dp),
                        fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.link,
                    )
                    counts?.let { c ->
                        val line = listOf(c.messages to "message", c.photos to "photo", c.videos to "video", c.files to "file")
                            .filter { it.first > 0 }.joinToString(" · ") { (k, what) -> "%,d %s".format(k, if (k == 1) what else "${what}s") }
                        if (line.isNotEmpty()) Text(line, Modifier.padding(top = 4.dp), fontSize = 13.5.sp, color = colors.muted, textAlign = TextAlign.Center)
                    }
                } else Row(verticalAlignment = Alignment.CenterVertically) {
                    if (here && !unpaired) { Pulse(10.dp); Spacer(Modifier.width(6.dp)) }
                    Text(
                        status,
                        fontSize = 14.sp, color = if (here && !unpaired) colors.chipOnInk else colors.muted,
                    )
                }
            }
            Spacer(Modifier.height(20.dp))
            // What's been sent: photos and videos, files, links.
            Column(Modifier.fillMaxWidth()) {
                Tabs(
                    listOf(
                        TabItem("0", "Media", media.size.takeIf { it > 0 }, Ico.Gallery),
                        TabItem("1", "Files", files.size.takeIf { it > 0 }, Ico.Document),
                        TabItem("2", "Links", links.size.takeIf { it > 0 }, Ico.Link),
                    ),
                    "$tab", Modifier.padding(horizontal = 8.dp),
                ) { tab = it.toInt() }
                Spacer(Modifier.height(10.dp))
                AnimatedContent(tab, Modifier.swipeTabs(listOf("0", "1", "2"), "$tab") { tab = it.toInt() }, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "shared") { t ->
                    when (t) {
                        0 -> if (media.isEmpty()) Empty(Ico.Gallery, "No photos or videos yet") else Column(Modifier.padding(horizontal = 16.dp)) {
                            // Masonry: three columns, each picture keeping its shape, each one added to the shortest column.
                            val shown = media.asReversed().take(15)
                            val columns = remember(shown) {
                                val cols = List(3) { mutableListOf<MediaItem>() }
                                val heights = FloatArray(3)
                                shown.forEach { item ->
                                    val c = heights.indices.minBy { heights[it] }
                                    cols[c] += item; heights[c] += 1f / item.ratio.coerceIn(0.6f, 1.6f)
                                }
                                cols
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                columns.forEach { col ->
                                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        col.forEach { item ->
                                            Box(Modifier.fillMaxWidth().aspectRatio(item.ratio.coerceIn(0.6f, 1.6f)).clip(Squircle(14.dp)).clickable { viewing = media.indexOf(item) }) {
                                                // Streamed to this phone: its sender's preview, kept here.
                                                val preview = if (item.thumb != null && item.uri?.startsWith("http") != false) rememberPreview(item.thumb) else null
                                                if (preview != null) androidx.compose.foundation.Image(preview, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
                                                else Picture(item.seed, null, Modifier.matchParentSize(), shape = RectangleShape, uri = item.uri)
                                                if (item.video != null) Badge(clock(item.video), Modifier.align(Alignment.BottomStart).padding(6.dp))
                                                else if (item.gif) Badge("GIF", Modifier.align(Alignment.TopStart).padding(6.dp))
                                            }
                                        }
                                    }
                                }
                            }
                            if (media.size > shown.size) Text(
                                "See all ${media.size}", Modifier.fillMaxWidth().padding(top = 6.dp).clip(Squircle(14.dp)).clickable { viewing = media.size - 1 }.padding(12.dp),
                                fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.link, textAlign = TextAlign.Center,
                            )
                        }
                        1 -> if (files.isEmpty()) Empty(Ico.Document, "No files yet") else Column(Modifier.padding(bottom = 6.dp)) {
                            files.forEachIndexed { i, (m, f) ->
                                if (i > 0) InfoDivider()
                                val ext = f.name.substringAfterLast('.', "").uppercase().take(4)
                                Row(
                                    Modifier.fillMaxWidth().clickable {
                                        // As in the chat: what LANDrop shows opens here, the rest goes to Downloads.
                                        when (val kind = previewOf(f.name)) {
                                            Preview.Pdf -> if (f.uri != null) pdf = f.name to f.uri else toaster.show("That file isn't on this phone yet")
                                            null -> f.uri?.let { u -> scope.launch { toaster.show(if (saveToDownloads(context, u, f.name)) "Saved ${f.name} to Downloads" else "Couldn't save ${f.name}") } } ?: toaster.show("That file isn't on this phone yet")
                                            else -> if (f.uri != null) preview = Triple(f.name, f.uri, kind) else toaster.show("That file isn't on this phone yet")
                                        }
                                    }.padding(horizontal = 16.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Box(Modifier.size(44.dp).clip(Squircle(12.dp)).background(extColour(ext)), contentAlignment = Alignment.Center) {
                                        Text(ext.ifEmpty { "FILE" }, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
                                    }
                                    Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(f.name, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text("${bytes(f.size)} · ${whoSent(m.senderId, m.senderName)} · ${chatDay(m.createdAt)}", fontSize = 12.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                }
                            }
                        }
                        else -> if (links.isEmpty()) Empty(Ico.Link, "No links yet") else Column(Modifier.padding(bottom = 6.dp)) {
                            links.forEachIndexed { i, (url, m) ->
                                if (i > 0) InfoDivider()
                                val host = url.substringAfter("://").substringBefore('/').removePrefix("www.")
                                Row(Modifier.fillMaxWidth().clickable { uri.openUri(url) }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Box(Modifier.size(44.dp).clip(Squircle(12.dp)).background(colors.chipOn), contentAlignment = Alignment.Center) {
                                        Icon(Ico.Link, null, Modifier.size(20.dp), tint = colors.chipOnInk)
                                    }
                                    Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(host, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text(url, fontSize = 12.5.sp, color = colors.link, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text("${whoSent(m.senderId, m.senderName)} · ${chatDay(m.createdAt)}", fontSize = 12.sp, color = colors.muted, maxLines = 1)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if (lounge) {
                GroupLabel("Settings for this Lounge", Modifier.padding(top = 8.dp))
                Column(Modifier.padding(horizontal = 16.dp).fillMaxWidth().clip(Squircle(24.dp)).background(colors.bar)) {
                    SwitchRow(
                        "Hide expired files", "Files no longer shared, and never downloaded here, leave the Lounge on this phone. Everyone else still sees them.", hideExpired,
                    ) { on -> node.save { setSwitch("lounge_hide_expired", on) } }
                }
            }
            Spacer(Modifier.navigationBarsPadding().height(32.dp))
        }

        // The top bar: back, and the name once the big one has scrolled off.
        Row(
            Modifier.fillMaxWidth().background(colors.panel.copy(alpha = folded)).statusBarsPadding().height(64.dp).padding(start = 4.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = { go.back() }) { Icon(Ico.Back, "Back", tint = colors.foreground) }
            Row(Modifier.weight(1f).graphicsLayer { alpha = folded; translationY = (1f - folded) * 12f }, verticalAlignment = Alignment.CenterVertically) {
                if (lounge) LoungeMark(36.dp) else Avatar(name, device?.face ?: deviceId, 36.dp, deviceId = deviceId)
                Spacer(Modifier.width(12.dp))
                Column {
                    Text(name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(status, fontSize = 12.5.sp, color = if (here && !unpaired) colors.chipOnInk else colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            IconButton(onClick = { more = true }) { Icon(Ico.More, "More", tint = colors.foreground) }
        }

        viewing?.let { MediaViewer(media, it, soon) { viewing = null } }
        preview?.let { (n, u, k) ->
            FilePreview(n, u, k, onSave = { scope.launch { toaster.show(if (saveToDownloads(context, u, n)) "Saved $n to Downloads" else "Couldn't save $n") } }) { preview = null }
        }
        pdf?.let { (file, uri) ->
            val doc by produceState<java.io.File?>(null, uri) { value = runCatching { cacheCopy(context, uri, file) }.getOrNull() }
            PdfReader(file, doc, soon) { pdf = null }
        }
    }

    if (more) Sheet({ more = false }) {
        val pinned = chatId in pinnedChats
        SheetItem(if (pinned) "Unpin chat" else "Pin chat", if (pinned) Ico.PinBold else Ico.Pin) {
            more = false
            if (!pinned && pinnedChats.size >= 2) toaster.show("You can pin up to 2 chats. Unpin one first.", alert = true)
            else node.scope.launch { node.store.setList("pinned_chats", if (pinned) pinnedChats - chatId else pinnedChats + chatId) }
        }
        if (!mine && !lounge) {
            if (guestId == null && !inGroup) SheetItem("Ask for message history", Ico.History, enabled = !unpaired) {
                more = false; historyChoice = true
            }
            SheetItem("Copy device id", Ico.Copy) { more = false; copyText(context, deviceId); toaster.show("Device id copied") }
        }
        // The ones you can't take back, last, in red, each asking first.
        if (inGroup && group?.has(node.store.identity.id) == true) SheetItem("Leave group", Ico.LinkOff, danger = true) { more = false; ask = "leave" }
        if (inGroup && group?.has(node.store.identity.id) == false) SheetItem("Delete chat", Ico.Trash, danger = true) { more = false; ask = "deleteGroup" }
        else SheetItem("Clear chat", Ico.Trash, danger = true) { more = false; ask = "clear" }
        if (!unpaired && !mine && !inGroup && !lounge && guestId == null) SheetItem("Unpair $name", Ico.LinkOff, danger = true) { more = false; ask = "unpair" }
    }

    // Who's in the Lounge now: you, then each LANDrop heard here. A tap opens your chat with one you're paired with,
    // or who they are, to connect, as tapping their @name does.
    if (members) Sheet({ members = false }, "In the Lounge now") {
        MemberRow(selfName, selfId, selfId, "You", onClick = null, selfAvatar = node)
        for (p in people) {
            val who = Mentionable(p.id, p.name.ifBlank { "Someone" })
            MemberRow(who.name, p.face ?: p.id, p.id, "On this Wi-Fi now", onClick = {
                members = false
                scope.launch {
                    val pairedWith = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { runCatching { node.store.paired() }.getOrDefault(emptyList()) }.any { it.id == who.id && !it.unpaired }
                    if (pairedWith) go.chat(io.github.engineerdilnawaz.landrop.core.pairChatId(who.id)) else person = who
                }
            })
        }
        Spacer(Modifier.height(12.dp))
    }
    person?.let { who -> PersonSheet(node, who, go, onConnect = {
        person = null
        scope.launch { try { node.pairing.start(who.id) } catch (e: PeerError) { toaster.show(e.message, alert = true) } }
    }) { person = null } }

    when (ask) {
        "clear" -> ChatConfirmSheet("Clear $name?", if (mine) "All messages so far are removed. This can't be undone." else "All messages so far are removed from this device. ${if (inGroup) "Everyone else in the group" else if (lounge) "Everyone else on the Wi-Fi" else name} keeps theirs.", "Clear chat", onDismiss = { ask = null }) {
            node.scope.launch { node.store.clearChat(chatId) }
        }
        "leave" -> ChatConfirmSheet("Leave $name?", "You stop sending and getting its messages. What was said stays on this phone until you delete it.", "Leave", onDismiss = { ask = null }) {
            node.paired.leaveGroup(chatId)
        }
        "deleteGroup" -> ChatConfirmSheet("Delete $name?", "Its messages and files go from this phone, and it leaves your chats. This can't be undone.", "Delete", onDismiss = { ask = null }) {
            node.paired.deleteLeftGroup(chatId); go.back(); go.back()
        }
        "unpair" -> ChatConfirmSheet("Unpair $name?", "Neither of you can send anything more until you pair again. This chat's history stays on both.", "Unpair", onDismiss = { ask = null }) {
            node.paired.unpair(deviceId)
        }
    }
}

@Composable
private fun Empty(icon: ImageVector, text: String) {
    Column(Modifier.fillMaxWidth().padding(vertical = 72.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(56.dp).clip(CircleShape).background(colors.chipOn), contentAlignment = Alignment.Center) {
            Icon(icon, null, Modifier.size(26.dp), tint = colors.chipOnInk)
        }
        Spacer(Modifier.height(10.dp))
        Text(text, fontSize = 14.sp, color = colors.muted)
    }
}

