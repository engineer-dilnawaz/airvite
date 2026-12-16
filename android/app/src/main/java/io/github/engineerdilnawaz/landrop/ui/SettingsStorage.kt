package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.LOUNGE_NAME
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.StorageUse
import io.github.engineerdilnawaz.landrop.core.StoredFile
import io.github.engineerdilnawaz.landrop.core.clearCache
import io.github.engineerdilnawaz.landrop.core.measureStorage
import io.github.engineerdilnawaz.landrop.core.storedOlderThan
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The bar's parts, as the laptops' Settings → Storage colours them. Only fills: every word stays in the page's own ink. */
private val PARTS: List<Triple<String, Color?, (StorageUse) -> Long>> = listOf(
    Triple("Photos & videos", null, StorageUse::photosVideos),
    Triple("Documents & other files", Color(0xFF6366F1), StorageUse::documents),
    Triple("Chats", Color(0xFFF59E0B), StorageUse::chats),
    Triple("Clipboard", Color(0xFFEC4899), StorageUse::clipboard),
    Triple("Profile photos", Color(0xFF14B8A6), StorageUse::profilePhotos),
    Triple("Cache", Color(0xFF94A3B8), StorageUse::cache),
)

/** One confirm: what it says will happen, and doing it. */
private class StorageAsk(val title: String, val body: String, val action: String, val run: suspend () -> Unit)

/**
 * Settings → Storage on the phone: what LANDrop keeps here, chats by size, and freeing space. Everything is this phone's
 * own copy, so removing a file removes it from this phone only; the laptop in the chat keeps its own.
 */
@Composable
fun StoragePage(node: Node, go: Go) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val scope = rememberCoroutineScope()
    var measured by remember { mutableIntStateOf(0) }
    var use by remember { mutableStateOf<StorageUse?>(null) }
    var openChat by remember { mutableStateOf<String?>(null) }
    var ask by remember { mutableStateOf<StorageAsk?>(null) }
    LaunchedEffect(measured) { use = measureStorage(context, node.store) }
    val again = { measured++ }

    fun freed(bytes: Long) {
        toaster.show(if (bytes > 0) "Freed ${bytes(bytes)}" else "Nothing was left to remove")
        again()
    }

    val chat = openChat
    if (chat != null) {
        ChatFilesToFree(node, chat, chatTitle(node, chat), onBack = { openChat = null }) { bytes -> openChat = null; freed(bytes) }
        return
    }
    val u = use
    if (u == null) {
        Row(Modifier.padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Measuring…", fontSize = 15.sp, color = colors.muted)
        }
        return
    }

    Column(Modifier.padding(horizontal = 24.dp, vertical = 8.dp)) {
        Text(bytes(u.total), fontSize = 28.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        Text("used by LANDrop on this phone", fontSize = 13.sp, color = colors.muted)
        Spacer(Modifier.height(16.dp))
        Row(Modifier.fillMaxWidth().height(12.dp).clip(CircleShape).background(colors.field)) {
            for ((_, color, size) in PARTS) {
                val share = if (u.total > 0) size(u).toFloat() / u.total else 0f
                if (share > 0f) Box(Modifier.weight(share).fillMaxHeight().background(color ?: colors.accentFill))
            }
        }
        Spacer(Modifier.height(16.dp))
        for ((label, color, size) in PARTS) {
            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(10.dp).clip(CircleShape).background(color ?: colors.accentFill))
                Spacer(Modifier.width(12.dp))
                Text(label, Modifier.weight(1f), fontSize = 14.sp, color = colors.foreground)
                Text(bytes(size(u)), fontSize = 14.sp, color = colors.muted)
            }
        }
    }

    GroupLabel("Chats", Modifier.padding(top = 4.dp))
    if (u.byChat.isEmpty()) {
        Text("No files are kept on this phone.", Modifier.padding(horizontal = 24.dp), fontSize = 14.sp, color = colors.muted)
    }
    for ((chatId, files, size) in u.byChat) {
        StorageRow(chatTitle(node, chatId), if (files == 1) "1 file" else "$files files", size) { openChat = chatId }
    }

    GroupLabel("Free up space", Modifier.padding(top = 4.dp))
    StorageRow("Clear cache", "Safe: nothing is lost, pictures just load a little slower once", u.cache, enabled = u.cache > 0) {
        ask = StorageAsk("Clear cache?", "This frees ${bytes(u.cache)}. Nothing is lost: chats and files stay.", "Clear cache") {
            clearCache(context)
            toaster.show("Freed ${bytes(u.cache)}")
            again()
        }
    }
    for ((days, files, size) in u.olderThan) {
        StorageRow(
            "Delete files older than $days days",
            if (files == 0) "None that old" else "${if (files == 1) "1 file" else "$files files"}, from this phone",
            size, enabled = files > 0,
        ) {
            ask = StorageAsk(
                "Delete ${if (files == 1) "1 file" else "$files files"} (${bytes(size)}) from this phone?",
                "Every file sent more than $days days ago is removed from this phone. The messages stay and say the file was removed. The laptops in your chats keep their copies.",
                "Delete",
            ) { freed(withContext(Dispatchers.IO) { node.store.removeFiles(node.store.storedOlderThan(days)) }) }
        }
    }
    StorageRow("Clipboard history", "Clear it in Clipboard settings", u.clipboard) { go.back(); go.tab(Tab.Clipboard) }
    Spacer(Modifier.height(12.dp))

    ask?.let { a ->
        var busy by remember(a) { mutableStateOf(false) }
        Sheet({ if (!busy) ask = null }, a.title, a.body) {
            SheetButtons(if (busy) "Working…" else a.action, danger = true, enabled = !busy, onCancel = { ask = null }) {
                busy = true
                scope.launch { a.run(); ask = null }
            }
        }
    }
}

/** One chat's files kept on this phone, biggest first: pick some and remove them from this phone. */
@Composable
private fun ChatFilesToFree(node: Node, chatId: String, title: String, onBack: () -> Unit, onFreed: (Long) -> Unit) {
    val scope = rememberCoroutineScope()
    var files by remember { mutableStateOf<List<StoredFile>?>(null) }
    var picked by remember { mutableStateOf(setOf<String>()) }
    var asking by remember { mutableStateOf(false) }
    LaunchedEffect(chatId) { files = withContext(Dispatchers.IO) { node.store.storedFiles(chatId) } }
    androidx.activity.compose.BackHandler(onBack = onBack)

    val list = files.orEmpty()
    val chosen = list.filter { it.messageId in picked }
    val size = chosen.sumOf { it.size }
    // The page's own header already has the back arrow: this row just names the chat (a second arrow was one too many).
    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f), fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (list.isNotEmpty()) {
            val all = chosen.size == list.size
            TextAction(if (all) "Select none" else "Select all") { picked = if (all) emptySet() else list.map { it.messageId }.toSet() }
        }
    }
    if (files == null) Text("Loading files…", Modifier.padding(20.dp), fontSize = 14.sp, color = colors.muted)
    else if (list.isEmpty()) Text("No files are kept on this phone for this chat.", Modifier.padding(20.dp), fontSize = 14.sp, color = colors.muted)
    fun toggle(id: String) { picked = if (id in picked) picked - id else picked + id }
    // Photos and videos as pictures, three across, so you can see what you're removing; a tick on the picked ones.
    val media = list.filter { it.mimeType.startsWith("image/") || it.mimeType.startsWith("video/") }
    for (row in media.chunked(3)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for (f in row) {
                val on = f.messageId in picked
                Box(Modifier.weight(1f).aspectRatio(1f).clip(Squircle(12.dp)).clickable { toggle(f.messageId) }) {
                    Picture(f.messageId.hashCode(), null, Modifier.matchParentSize(), shape = Squircle(12.dp), uri = android.net.Uri.fromFile(node.store.file(f.messageId)).toString())
                    if (f.mimeType.startsWith("video/")) Icon(Ico.PlayBold, null, Modifier.align(Alignment.Center).size(28.dp), tint = Color.White)
                    if (on) Box(Modifier.matchParentSize().background(Color.Black.copy(alpha = 0.35f)))
                    Box(
                        Modifier.align(Alignment.TopEnd).padding(6.dp).size(24.dp).clip(CircleShape)
                            .background(if (on) colors.accentFill else Color.Black.copy(alpha = 0.3f)),
                        contentAlignment = Alignment.Center,
                    ) { if (on) Icon(Ico.Tick, null, Modifier.size(16.dp), tint = Color.White) }
                    Text(bytes(f.size), Modifier.align(Alignment.BottomStart).padding(6.dp).clip(Pill).background(Color.Black.copy(alpha = 0.5f)).padding(horizontal = 7.dp, vertical = 2.dp), fontSize = 11.sp, color = Color.White)
                }
            }
            repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
        }
    }
    // Other files as rows: their type in its colour, name, day and size.
    for (f in list - media.toSet()) {
        val on = f.messageId in picked
        val ext = f.name.substringAfterLast('.', "").uppercase().take(4).ifEmpty { "FILE" }
        Row(
            Modifier.fillMaxWidth().clickable { toggle(f.messageId) }.padding(horizontal = 20.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(40.dp).clip(Squircle(10.dp)).background(extColour(ext)), contentAlignment = Alignment.Center) {
                Text(ext, fontSize = 10.sp, fontWeight = FontWeight.Bold, color = Color.White)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(f.name, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${chatDay(f.createdAt)} · ${bytes(f.size)}", fontSize = 13.sp, color = colors.muted)
            }
            Checkbox(on, { toggle(f.messageId) }, colors = CheckboxDefaults.colors(checkedColor = colors.accentFill, uncheckedColor = colors.muted))
        }
    }
    if (chosen.isNotEmpty()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp)) {
            Spacer(Modifier.weight(1f))
            FilledAction("Delete ${chosen.size} (${bytes(size)})", danger = true) { asking = true }
        }
    }
    if (asking) {
        var busy by remember { mutableStateOf(false) }
        Sheet(
            { if (!busy) asking = false },
            "Delete ${describeFiles(chosen)} (${bytes(size)}) from this phone?",
            "They're removed from this phone only. The messages stay and say the file was removed. The laptop in this chat keeps its copy.",
        ) {
            SheetButtons(if (busy) "Working…" else "Delete", danger = true, enabled = !busy, onCancel = { asking = false }) {
                busy = true
                scope.launch {
                    val bytes = withContext(Dispatchers.IO) { node.store.removeFiles(chosen.map { it.messageId }) }
                    asking = false
                    onFreed(bytes)
                }
            }
        }
    }
}

/** "1 photo and 3 videos", "2 photos, 1 video and 4 files". */
private fun describeFiles(files: List<StoredFile>): String {
    val photos = files.count { it.mimeType.startsWith("image/") }
    val videos = files.count { it.mimeType.startsWith("video/") }
    val others = files.size - photos - videos
    val words = listOf(photos to "photo", videos to "video", others to "file").filter { it.first > 0 }.map { (n, w) -> if (n == 1) "1 $w" else "$n ${w}s" }
    return if (words.size > 1) words.dropLast(1).joinToString(", ") + " and " + words.last() else words.firstOrNull() ?: "nothing"
}

/** A chat's name as its list shows it: the Lounge, the paired device's name, a paired laptop's guest's, or a group's. */
private fun chatTitle(node: Node, chatId: String): String =
    if (chatId == LOUNGE_CHAT_ID) LOUNGE_NAME
    else node.store.byId(chatId.removePrefix("pair:"))?.name ?: node.paired.guest(chatId)?.name ?: node.store.group(chatId)?.name ?: "Chat"

@Composable
private fun StorageRow(title: String, hint: String, size: Long, enabled: Boolean = true, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.5f).clickable(enabled = enabled, onClick = onClick).padding(horizontal = 24.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(hint, fontSize = 13.sp, color = colors.muted)
        }
        Spacer(Modifier.width(12.dp))
        Text(bytes(size), fontSize = 14.sp, color = colors.muted)
    }
}
