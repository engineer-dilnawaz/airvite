package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.background
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.LOUNGE_NAME
import io.github.engineerdilnawaz.landrop.core.MINE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.isGroupId
import kotlinx.coroutines.launch

/**
 * A chat's messages deleted for me, kept a while on this phone only, drawn as the chat draws them (its wallpaper, its
 * bar, albums as grids). As in the chat, a tap opens (a photo full screen, a video or voice note plays, a file in its
 * viewer) and a hold picks, as does a tap once Restore in the bar starts picking; Restore then puts the picked back where
 * they were. Only to look at: no swipe, copy, save or share here, and pictures show whole.
 */
@Composable
fun TrashScreen(node: Node, chatId: String, go: Go) {
    val toaster = LocalToaster.current
    val bin = query(node, emptyList(), chatId) { node.store.trashed(chatId) }
    val trashed = remember(bin) { bin.map { it.first } }
    val deletedAt = remember(bin) { bin.associate { (m, at) -> m.id to at } }
    val chatName = query(node, "", chatId) {
        when {
            chatId == LOUNGE_CHAT_ID -> LOUNGE_NAME
            chatId == MINE_CHAT_ID -> mineName(node)
            isGroupId(chatId) -> node.store.group(chatId)?.name.orEmpty()
            else -> node.store.byId(chatId.removePrefix("pair:"))?.name ?: trashed.firstOrNull { it.senderId != "self" }?.senderName.orEmpty()
        }
    }
    val folded = remember(trashed) { fold(trashed) { attachOf(it, node.store::trashFile, null, false) } }
    var picked by remember { mutableStateOf(emptySet<String>()) }
    // Picking stays on, even with nothing picked, until ✕, back or Restore.
    var picking by remember { mutableStateOf(false) }
    val many = chatId == LOUNGE_CHAT_ID || isGroupId(chatId)
    fun toggle(id: String) { picking = true; picked = if (id in picked) picked - id else picked + id }
    fun stopPicking() { picking = false; picked = emptySet() }
    androidx.activity.compose.BackHandler(picking) { stopPicking() }
    val context = androidx.compose.ui.platform.LocalContext.current
    val player = remember { Player(context.applicationContext) }
    androidx.compose.runtime.DisposableEffect(player) { onDispose { player.stop() } }
    var media by remember { mutableStateOf<Pair<List<MediaItem>, Int>?>(null) }
    var audio by remember { mutableStateOf<Pair<io.github.engineerdilnawaz.landrop.core.Message, Attach.Audio>?>(null) }
    var preview by remember { mutableStateOf<Triple<String, String, Preview>?>(null) }
    var pdf by remember { mutableStateOf<Pair<String, String>?>(null) }
    /** Opens it to look at, as the chat would; what isn't on this phone comes back only with Restore. */
    fun open(m: io.github.engineerdilnawaz.landrop.core.Message, a: Attach) {
        when (a) {
            is Attach.Photo, is Attach.Video, is Attach.Album -> mediaOf(folded.messages, folded.attachments).let { all ->
                // An album's items are keyed by tile (id/0, id/1…): it opens at its first.
                val at = all.indexOfFirst { it.key == m.id || it.key.startsWith("${m.id}/") }
                if (at >= 0) media = all to at else toaster.show("Put it back to get it again")
            }
            is Attach.Audio -> if (a.asset != null) audio = m to a
            is Attach.File -> when (val kind = a.uri?.let { previewOf(a.name) }) {
                null -> toaster.show(if (a.uri == null) "Put it back to get it again" else "Put it back to save it")
                Preview.Pdf -> pdf = a.name to a.uri!!
                else -> preview = Triple(a.name, a.uri!!, kind)
            }
            else -> Unit
        }
    }

    androidx.compose.runtime.CompositionLocalProvider(LocalPlayer provides player) {
    Box(Modifier.fillMaxSize()) {
        ChatWallpaper(LocalLook.current.wallpaper, Modifier.fillMaxSize())
        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier.fillMaxWidth().background(colors.panel).statusBarsPadding().height(64.dp).padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (!picking) {
                    IconButton(onClick = { go.back() }) { Icon(Ico.Back, "Back", tint = colors.foreground) }
                    Column(Modifier.weight(1f).padding(start = 8.dp)) {
                        Text(chatName.ifEmpty { "Deleted for me" }, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            if (chatName.isEmpty()) "Kept 30 days" else "Deleted for me · kept 30 days",
                            fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (folded.messages.isNotEmpty()) IconButton(onClick = { picking = true }) { Icon(Ico.History, "Restore", tint = colors.foreground) }
                } else {
                    IconButton(onClick = { stopPicking() }) { Icon(Ico.Close, "Cancel selection", tint = colors.foreground) }
                    Text(
                        if (picked.isEmpty()) "Pick to restore" else "${picked.size} selected",
                        Modifier.weight(1f).padding(start = 8.dp), fontSize = 17.sp, fontWeight = FontWeight.Medium, color = colors.foreground,
                    )
                    // Nothing picked yet: Restore waits, dimmed.
                    TextAction("Restore", Modifier.padding(end = 8.dp), color = if (picked.isEmpty()) colors.muted else colors.chipOnInk) {
                        if (picked.isEmpty()) return@TextAction
                        val ids = folded.expand(picked)
                        stopPicking()
                        node.scope.launch {
                            ids.forEach(node.store::restore)
                            toaster.show(if (ids.size == 1) "Message restored" else "${ids.size} messages restored")
                        }
                    }
                }
            }
            if (folded.messages.isEmpty()) {
                Box(Modifier.weight(1f).fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                    Text(
                        "Nothing here. Messages you delete for yourself wait here for 30 days, so you can put them back.",
                        color = colors.muted, fontSize = 15.sp, textAlign = TextAlign.Center,
                    )
                }
                return@Column
            }
            LazyColumn(
                Modifier.weight(1f).navigationBarsPadding(),
                contentPadding = PaddingValues(top = 4.dp, bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                item(key = "how") {
                    Text(
                        "Tap ↺, or hold a message, to pick what to put back.",
                        Modifier.fillMaxWidth().padding(vertical = 8.dp), color = colors.muted, fontSize = 13.sp, textAlign = TextAlign.Center,
                    )
                }
                folded.messages.forEachIndexed { i, m ->
                    val older = folded.messages.getOrNull(i - 1)
                    if (older == null || !chatSameDay(older.createdAt, m.createdAt)) item(key = "day:${m.id}") { DayChip(m.createdAt) }
                    item(key = m.id) {
                        Column {
                        val face: @Composable () -> Unit = {
                            if (many) Avatar(m.senderName, m.senderId, 32.dp, deviceId = m.senderId)
                            else Avatar(chatName, chatId.removePrefix("pair:"), 32.dp, deviceId = chatId.removePrefix("pair:"))
                        }
                        // A "deleted" note can be put back too: held or tapped while picking, like a bubble, its row lit evenly.
                        if (m.deleted) Box(
                            Modifier.fillMaxWidth().combinedClickable(
                                interactionSource = null, indication = null,
                                onClick = { if (picking) toggle(m.id) }, onLongClick = { toggle(m.id) },
                            ),
                        ) {
                            DeletedBubble(m, true, if (m.id in picked) colors.accent.copy(alpha = 0.15f) else androidx.compose.ui.graphics.Color.Transparent, face)
                            if (picking) Box(Modifier.matchParentSize().padding(top = 8.dp)) {
                                PickMark(m.id in picked, Modifier.align(if (m.senderId == "self") Alignment.CenterStart else Alignment.CenterEnd).padding(horizontal = 16.dp))
                            }
                        } else ChatBubble(
                            m = m,
                            theyRead = 0,
                            first = true,
                            last = true,
                            pinned = false,
                            picked = m.id in picked,
                            picking = picking,
                            highlighted = false,
                            query = "",
                            animate = false,
                            onReply = {},
                            onPick = { toggle(m.id) },
                            onQuote = {},
                            copyable = false,
                            attach = folded.attachments[m.id],
                            onOpen = { folded.attachments[m.id]?.let { open(m, it) } },
                            avatar = face,
                            sender = if (many && m.senderId != "self") m.senderName else null,
                            // As in the chat: in the Lounge nobody answers for the others, so no ticks.
                            ticks = chatId != LOUNGE_CHAT_ID,
                            browse = true,
                        )
                        DaysLeft(deletedAt[m.id], m.senderId == "self")
                        }
                    }
                }
                item(key = "end") { Spacer(Modifier.height(8.dp).width(1.dp)) }
            }
        }
    }
    media?.let { (items, start) -> MediaViewer(items, start, canSave = false, canCopy = false) { media = null } }
    audio?.let { (m, a) -> AudioScreen(m, a) { audio = null } }
    preview?.let { (n, u, k) -> FilePreview(n, u, k, onSave = null) { preview = null } }
    pdf?.let { (name, uri) ->
        val file by androidx.compose.runtime.produceState<java.io.File?>(null, name, uri) { value = runCatching { cacheCopy(context, uri, name) }.getOrNull() }
        PdfReader(name, file, { toaster.show("Put it back to share it") }, canShare = false) { pdf = null }
    }
    }
}

/** Under a message in Deleted for me: how many days it's kept before it goes for good, on its bubble's side (past their picture). */
@Composable
private fun DaysLeft(deletedAt: Long?, mine: Boolean) {
    deletedAt ?: return
    val days = ((deletedAt + io.github.engineerdilnawaz.landrop.core.TRASH_KEEP_MS - System.currentTimeMillis()) / 86_400_000.0).let { kotlin.math.ceil(it).toInt() }.coerceAtLeast(1)
    Box(Modifier.fillMaxWidth().padding(start = if (mine) 10.dp else 50.dp, end = 10.dp, bottom = 4.dp), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Text(
            if (days == 1) "1 day left" else "$days days left",
            Modifier.clip(Pill).background(colors.panel.copy(alpha = 0.85f)).padding(horizontal = 10.dp, vertical = 3.dp),
            fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = colors.muted,
        )
    }
}
