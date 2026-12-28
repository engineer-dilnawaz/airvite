package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.copyText
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import io.github.engineerdilnawaz.landrop.core.InfoTab
import io.github.engineerdilnawaz.landrop.core.isMedia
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
    val counts = query(node, null as ChatCounts?, chatId) { node.store.counts(chatId) }
    val hideExpired = switchSetting(node, "lounge_hide_expired", false)
    val people = remember(heard) { heard.values.sortedBy { it.name.lowercase() } }
    var members by remember { mutableStateOf(false) }
    var person by remember { mutableStateOf<Mentionable?>(null) }
    val selfId = remember { node.store.identity.id }
    val selfName = query(node, "You") { node.store.name() ?: "You" }
    val here = if (guestId != null) guest?.online == true else heard.containsKey(deviceId)
    var tab by rememberSaveable { mutableIntStateOf(0) }
    // How many of the open tab's newest are read: a page, and a page more each time the list nears its end. Read and
    // sorted off the main thread through the tab's own index, so it costs the same in a chat of any length.
    var wanted by remember(chatId, tab) { mutableIntStateOf(PAGE) }
    // Null until read (or still the tab before's): the list shimmers meanwhile, never saying "No photos or videos yet" of a chat full of them.
    val read = query(node, null as Listed?, chatId, tab, wanted, heard.keys, here) {
        val page = node.store.infoPage(chatId, InfoTab.entries[tab], wanted)
        listed(node, page.asReversed(), lounge, here, heard, tab, page.size)
    }?.takeIf { it.tab == tab }
    val media = read?.media.orEmpty()
    val files = read?.files.orEmpty()
    val links = read?.links.orEmpty()
    val guestName = query(node, null as String?, chatId, guestId) { guestId?.let { node.store.lastNameOf(chatId, it) } }
    val name = if (lounge) LOUNGE_NAME else if (mine) mineName(node) else if (inGroup) group?.name.orEmpty() else if (guestId != null) guest?.name ?: guestName ?: "Someone" else device?.name.orEmpty()
    val unpaired = device?.unpaired == true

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
    // Which one is open, and in which list: one tapped before all were read keeps the screenful it was opened from.
    var viewing by remember { mutableStateOf<Pair<List<MediaItem>?, Int>?>(null) }
    var pdf by remember { mutableStateOf<Pair<String, String>?>(null) }
    // A file LANDrop can't show, tapped: its name and where it is; it asks before anything is copied.
    var cantShow by remember { mutableStateOf<Pair<String, String>?>(null) }
    var ask by remember { mutableStateOf<String?>(null) }
    val soon = { what: String -> toaster.show("$what is coming soon") }
    val list = androidx.compose.foundation.lazy.rememberLazyListState()
    // Near the end of all that's read, a whole page of it: a page more.
    val nearEnd by remember { androidx.compose.runtime.derivedStateOf { list.layoutInfo.let { it.totalItemsCount > 0 && (it.visibleItemsInfo.lastOrNull()?.index ?: 0) >= it.totalItemsCount - 8 } } }
    LaunchedEffect(nearEnd, read) { if (nearEnd && read != null && read.count >= wanted) wanted += PAGE }
    // Another tab opens at its own start, the header and tabs (item 1) left where they are.
    LaunchedEffect(tab) { if (list.firstVisibleItemIndex > 1) list.scrollToItem(1) }
    // The name moves into the top bar once the big one has scrolled away.
    val folded by animateFloatAsState(if (list.firstVisibleItemIndex > 0 || list.firstVisibleItemScrollOffset > 420) 1f else 0f, label = "title")
    val mediaRows = read?.mediaRows.orEmpty()

    Box(Modifier.fillMaxSize().background(colors.panel)) {
        Column(Modifier.fillMaxSize()) {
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

            androidx.compose.foundation.lazy.LazyColumn(
                Modifier.weight(1f).fillMaxWidth().swipeTabs(listOf("0", "1", "2"), "$tab") { tab = it.toInt() }, state = list,
            ) {
                item(key = "who") {
                    // You, them: the face, the name, whether they're here.
                    Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        var full by remember { mutableStateOf(false) }
                        // Not clipped round: the online dot sits on its edge. The Lounge's mark has no picture to open.
                        Box(Modifier.clickable(enabled = !lounge, interactionSource = null, indication = null) { full = true }) {
                            if (lounge) LoungeMark(112.dp) else if (mine) SelfAvatar(node, 112.dp) else if (inGroup) GroupIconArt(group?.icon, Modifier.size(112.dp)) else OnlineAvatar(name, device?.face ?: deviceId, deviceId, here && !unpaired, 112.dp, away = !unpaired)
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
                            counts?.takeIf { countParts(it).isNotEmpty() }?.let { c -> CountChips(c, Modifier.padding(top = 8.dp)) }
                        } else {
                            val stats = counts?.takeIf { countParts(it).isNotEmpty() }
                            val presence = @Composable {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    if (here && !unpaired) { Pulse(10.dp); Spacer(Modifier.width(6.dp)) }
                                    Text(status, fontSize = 14.sp, lineHeight = 20.sp, color = if (here && !unpaired) colors.chipOnInk else colors.muted, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                                }
                            }
                            when {
                                // Your own chat and a group say what they are.
                                mine || inGroup -> presence()
                                // Still counting: the chips' room, so nothing below moves when they come.
                                counts == null -> Spacer(Modifier.height(30.dp))
                                // Nothing to count.
                                stats == null -> presence()
                                // Here: the dot on the face says so, so the line says what the chat holds.
                                here && !unpaired -> CountChips(stats)
                                // Away: what the chat holds, then when they were last here, turned to by itself once and then by swiping.
                                else -> StatsThenStatus(stats, presence)
                            }
                        }
                    }
                    Spacer(Modifier.height(20.dp))
                }
                // What's been sent: photos and videos, files, links. The tabs stay under the top bar as it all scrolls.
                stickyHeader(key = "tabs") {
                    Column(Modifier.fillMaxWidth().background(colors.panel).padding(bottom = 10.dp)) {
                        Tabs(
                            listOf(
                                TabItem("0", "Media", counts?.let { it.photos + it.videos }?.takeIf { it > 0 }, Ico.Gallery),
                                TabItem("1", "Files", counts?.files?.takeIf { it > 0 }, Ico.Document),
                                TabItem("2", "Links", counts?.links?.takeIf { it > 0 }, Ico.Link),
                            ),
                            "$tab", Modifier.padding(horizontal = 8.dp),
                        ) { tab = it.toInt() }
                    }
                }
                // Still reading.
                if (read == null) items(4, key = { "wait$it" }) { i ->
                    // Files and links: rows shaped as theirs, so nothing moves when they come.
                    if (tab != 0) {
                        if (i > 0) InfoDivider()
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(44.dp).clip(Squircle(12.dp)).background(colors.field))
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Box(Modifier.fillMaxWidth(0.6f).height(12.dp).clip(Squircle(6.dp)).background(colors.field))
                                Box(Modifier.fillMaxWidth(0.4f).height(10.dp).clip(Squircle(5.dp)).background(colors.field))
                            }
                        }
                    } else Row(Modifier.padding(horizontal = 12.dp).padding(bottom = 3.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                        repeat(3) { Box(Modifier.weight(1f).aspectRatio(1f).clip(Squircle(14.dp)).background(colors.field)) { PictureLoading() } }
                    }
                }
                else when (tab) {
                    0 -> if (media.isEmpty()) item(key = "none") { Empty(Ico.Gallery, "No photos or videos yet") }
                    else items(mediaRows.size, key = { "m" + mediaRows[it].first().key }) { r ->
                        Row(Modifier.padding(horizontal = 12.dp).padding(bottom = 3.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                            for (c in 0 until 3) {
                                val item = mediaRows[r].getOrNull(c)
                                if (item == null) Spacer(Modifier.weight(1f))
                                // Stream off: blurred in its place, as in the chat; one sent to you no longer opens.
                                else AlbumTile(item, null, Modifier.weight(1f).aspectRatio(1f), onLong = {}, framed = false, stopped = item.stopped || item.ownStopped == true) {
                                    if (!item.stopped) viewing = media to media.indexOf(item)
                                }
                            }
                        }
                    }
                    1 -> if (files.isEmpty()) item(key = "none") { Empty(Ico.Document, "No files yet") }
                    else items(files.size, key = { "f" + files[it].first.id }) { i ->
                        val (m, f) = files[i]
                        if (i > 0) InfoDivider()
                        val ext = f.name.substringAfterLast('.', "").uppercase().take(4)
                        Row(
                            Modifier.fillMaxWidth().clickable {
                                // As in the chat: what LANDrop shows opens here, the rest asks first.
                                when (val kind = previewOf(f.name)) {
                                    Preview.Pdf -> if (f.uri != null) pdf = f.name to f.uri else toaster.show("That file isn't on this phone yet")
                                    null -> if (f.uri != null) cantShow = f.name to f.uri else toaster.show("That file isn't on this phone yet")
                                    else -> if (f.uri != null) preview = Triple(f.name, f.uri, kind) else toaster.show("That file isn't on this phone yet")
                                }
                            }.padding(horizontal = 16.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (ext == "ZIP") ZipIcon(44.dp)
                            else Box(Modifier.size(44.dp).clip(Squircle(12.dp)).background(extColour(ext)), contentAlignment = Alignment.Center) {
                                Text(ext.ifEmpty { "FILE" }, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(f.name, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                // A streamed one that can't be read now, stopped by its sender or with them away, says so.
                                val off = f.unshared || (f.streamed && f.stream == null && m.senderId != "self")
                                Text("${bytes(f.size)} · ${whoSent(m.senderId, m.senderName)} · ${chatDay(m.createdAt)}${if (off) " · streaming off" else ""}", fontSize = 12.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                    else -> if (links.isEmpty()) item(key = "none") { Empty(Ico.Link, "No links yet") }
                    else items(links.size, key = { "l$it" }) { i ->
                        val (url, m) = links[i]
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
                item(key = "end") {
                    if (lounge) {
                        GroupLabel("Settings for this Lounge", Modifier.padding(top = 8.dp))
                        Column(Modifier.padding(horizontal = 16.dp).fillMaxWidth().clip(Squircle(24.dp)).background(colors.bar)) {
                            // How many it is, so it's clear what the switch does here.
                            val expired = query(node, 0, chatId) { node.store.loungeExpired(chatId) }
                            SwitchRow(
                                "Hide expired files", expiredHint(expired, hideExpired, "phone"), hideExpired,
                            ) { on -> node.save { setSwitch("lounge_hide_expired", on) } }
                        }
                    }
                    Spacer(Modifier.navigationBarsPadding().height(32.dp))
                }
            }
        }
        // Far down a tab: the way back to the top, as in an album.
        val down by remember { androidx.compose.runtime.derivedStateOf { list.firstVisibleItemIndex >= 6 } }
        androidx.compose.animation.AnimatedVisibility(
            down, Modifier.align(Alignment.BottomEnd).navigationBarsPadding().padding(end = 12.dp, bottom = 16.dp),
            enter = androidx.compose.animation.fadeIn(tween(200)) + androidx.compose.animation.scaleIn(tween(200), initialScale = 0.8f),
            exit = androidx.compose.animation.fadeOut(tween(160)) + androidx.compose.animation.scaleOut(tween(160), targetScale = 0.8f),
        ) {
            ToNewest(0, up = true, solid = true) {
                scope.launch {
                    // From far down, land near the top first, then glide the rest.
                    if (list.firstVisibleItemIndex > 60) list.scrollToItem(30)
                    list.animateScrollToItem(0)
                }
            }
        }
        viewing?.let { (list, at) -> MediaViewer(list ?: media, at, soon) { viewing = null } }
        preview?.let { (n, u, k) ->
            FilePreview(n, u, k, onSave = { scope.launch { toaster.show(if (saveToDownloads(context, u, n)) "Saved $n to Downloads" else "Couldn't save $n") } }) { preview = null }
        }
        pdf?.let { (file, uri) ->
            val doc by produceState<java.io.File?>(null, uri) { value = runCatching { cacheCopy(context, uri, file) }.getOrNull() }
            PdfReader(file, doc) { pdf = null }
        }
        cantShow?.let { (n, u) ->
            CantShowSheet(
                n, onDismiss = { cantShow = null },
                onOpen = { scope.launch { openWithApp(context, n, { toaster.show(it, alert = true) }) { out -> openFile(context, u)!!.use { it.copyTo(out) } } } },
                onSave = { scope.launch { toaster.show(if (saveToDownloads(context, u, n)) "Saved $n to Downloads" else "Couldn't save $n") } },
            )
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
            node.scope.launch { node.store.clearChat(chatId); node.guests.cleared(chatId) }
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

/** How many of a tab's newest are read at a time: more than a screenful. */
private const val PAGE = 60

/** The newest of a chat's files or links as one tab of its info lists them. */
private class Listed(
    /** Which tab they're for, and how many messages were read for it: as many as asked means there may be more. */
    val tab: Int,
    val count: Int,
    val media: List<MediaItem>,
    /** Newest first, three to a row of even squares; rows are only drawn as they scroll into view. */
    val mediaRows: List<List<MediaItem>>,
    val files: List<Pair<io.github.engineerdilnawaz.landrop.core.Message, Attach.File>>,
    val links: List<Pair<String, io.github.engineerdilnawaz.landrop.core.Message>>,
)

/**
 * Each file as the chat draws it: what's on this phone, and what's streamed (your own from where you picked it, theirs
 * from them while they're here). In the Lounge, others' photos and videos not fetched yet too, from their previews and
 * played from whoever shares them, as the chat shows them.
 */
private fun listed(
    node: Node, messages: List<io.github.engineerdilnawaz.landrop.core.Message>, lounge: Boolean, here: Boolean,
    heard: Map<String, io.github.engineerdilnawaz.landrop.core.Seen>, tab: Int, count: Int,
): Listed {
    val holders = if (lounge) heard.mapValues { it.value.url } else emptyMap()
    val attachments = messages.filter { it.attachment?.let { a -> a.ready || a.live || (a.holder != null && isMedia(a.mimeType)) } == true }.mapNotNull { m ->
        attachOf(m, node.store::file, null, here, holders::get, streamAt = { id -> if (m.senderId in heard) node.streamUrl(id) else null }, previewAt = node.previews::at, smallAt = node::thumbUrl)?.let { m.id to it }
    }.toMap()
    val media = mediaOf(messages, attachments)
    val inMedia = media.mapTo(HashSet()) { it.key }
    // A song is a file here too, as the laptops list it and the counts count it.
    val files = messages.mapNotNull { m ->
        when (val a = attachments[m.id]) {
            is Attach.File -> a.takeIf { m.id !in inMedia }
            is Attach.Audio -> Attach.File(a.name, a.size, FileState.Ready, uri = a.asset)
            else -> null
        }?.let { m to it }
    }.asReversed()
    val links = messages.flatMap { m -> urlPattern.findAll(m.text.orEmpty()).map { it.value.let { u -> if (u.startsWith("www.")) "https://$u" else u } to m }.toList() }.asReversed()
    return Listed(tab, count, media, media.asReversed().chunked(3), files, links)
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

/** What Hide expired files does, with how many of the Lounge's files it is: as the laptops say it. */
internal fun expiredHint(expired: Int, hiding: Boolean, device: String): String {
    val files = if (expired == 1) "1 expired file" else "${expired.grouped()} expired files"
    return when {
        expired == 0 -> "Files no longer shared, and never downloaded here, leave the Lounge on this $device. Everyone else still sees them."
        hiding -> "$files hidden on this $device. Everyone else still sees them."
        else -> "$files would leave the Lounge on this $device. Everyone else still sees them."
    }
}

/** A chat's messages, photos, videos and files, leaving out what it has none of. */
private fun countParts(c: ChatCounts) = listOf(c.messages to "message", c.photos to "photo", c.videos to "video", c.files to "file").filter { it.first > 0 }

/** What a chat holds as chips ("1,204 messages", "310 photos"…): a chip that doesn't fit goes whole to the next line. */
@Composable
private fun CountChips(c: ChatCounts, modifier: Modifier = Modifier) {
    androidx.compose.foundation.layout.FlowRow(
        modifier, horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        for ((k, what) in countParts(c)) Row(
            Modifier.clip(CircleShape).background(colors.field).padding(start = 9.dp, end = 11.dp, top = 5.dp, bottom = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val icon = when (what) { "message" -> Ico.Chats; "photo" -> Ico.Gallery; "video" -> Ico.Video; else -> Ico.Document }
            Icon(icon, null, Modifier.size(15.dp), tint = colors.muted)
            Spacer(Modifier.width(5.dp))
            Text("%,d".format(k), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Text(" " + if (k == 1) what else "${what}s", fontSize = 13.sp, color = colors.muted)
        }
    }
}

/** The chat's counts, then `status` on a second slide it turns to once by itself; after that it's swiped. Dots say which is shown. */
@Composable
private fun StatsThenStatus(stats: ChatCounts, status: @Composable () -> Unit) {
    val pager = androidx.compose.foundation.pager.rememberPagerState { 2 }
    LaunchedEffect(Unit) {
        kotlinx.coroutines.delay(STATS_SHOWN_MS)
        if (!pager.isScrollInProgress && pager.currentPage == 0) pager.animateScrollToPage(1)
    }
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        androidx.compose.foundation.pager.HorizontalPager(pager, Modifier.fillMaxWidth().height(66.dp)) { page ->
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (page == 0) CountChips(stats)
                else status()
            }
        }
        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            repeat(2) { i ->
                Box(Modifier.size(6.dp).clip(CircleShape).background(if (pager.currentPage == i) colors.foreground else colors.muted.copy(alpha = 0.4f)))
            }
        }
    }
}

private const val STATS_SHOWN_MS = 2_500L
