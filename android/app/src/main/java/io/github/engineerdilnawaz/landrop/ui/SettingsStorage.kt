package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.animation.core.tween
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.drawscope.clipRect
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
import androidx.compose.animation.core.animateFloat
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Fit
import io.github.engineerdilnawaz.landrop.core.KeptFile
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.STORAGE_CAPS
import io.github.engineerdilnawaz.landrop.core.STORAGE_CAP_SETTING
import io.github.engineerdilnawaz.landrop.core.fitUnderCap
import io.github.engineerdilnawaz.landrop.core.storageCap
import io.github.engineerdilnawaz.landrop.core.storageCapLabel
import io.github.engineerdilnawaz.landrop.core.storageCapSetting
import io.github.engineerdilnawaz.landrop.core.LOUNGE_NAME
import io.github.engineerdilnawaz.landrop.core.STORAGE_AGES
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.StorageUse
import io.github.engineerdilnawaz.landrop.core.StoredFile
import io.github.engineerdilnawaz.landrop.core.clearCache
import io.github.engineerdilnawaz.landrop.core.lastStorageUse
import io.github.engineerdilnawaz.landrop.core.remeasureStorage
import io.github.engineerdilnawaz.landrop.core.storedOlderThan
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The bar's parts, as the laptops' Settings → Storage colours them, each with its icon. Only fills: every word stays in the page's own ink. */
private class Part(val label: String, val color: Color?, val icon: @Composable () -> ImageVector, val size: (StorageUse) -> Long)

private val PARTS: List<Part> = listOf(
    Part("Photos & videos", null, { Ico.Gallery }, StorageUse::photosVideos),
    Part("Documents & files", Color(0xFF6366F1), { Ico.Document }, StorageUse::documents),
    Part("Chats", Color(0xFFF59E0B), { Ico.Chats }, StorageUse::chats),
    Part("Clipboard", Color(0xFFEC4899), { Ico.Clipboard }, StorageUse::clipboard),
    Part("Profile photos", Color(0xFF14B8A6), { Ico.User }, StorageUse::profilePhotos),
    Part("Cache", Color(0xFF94A3B8), { Ico.Storage }, StorageUse::cache),
)

/**
 * Asked once, while no limit is chosen and keeping new files under the default would remove some: nothing is removed
 * until a choice is made. Keeping the limit removes them at once; Decide later asks again another time.
 */
@Composable
fun StorageCapQuestion(node: Node) {
    val q by node.store.capQuestion.collectAsStateWithLifecycle()
    val question = q ?: return
    val toaster = LocalToaster.current
    val scope = rememberCoroutineScope()
    fun choose(cap: Long?) {
        node.store.answerCapQuestion()
        scope.launch {
            val removed = withContext(Dispatchers.IO) {
                node.store.setSetting(STORAGE_CAP_SETTING, storageCapSetting(cap))
                val now = node.store.keptFromOthers()
                val ids = (fitUnderCap(now, 0, cap) as? Fit.Remove)?.ids.orEmpty()
                node.store.evict(ids)
                now.filter { it.id in ids }.sumOf { it.size }
            }
            if (removed > 0) toaster.show("Freed ${bytes(removed)}")
        }
    }
    val older = "${question.files.grouped()} older ${if (question.files == 1) "one" else "ones"} (${bytes(question.bytes)})"
    Sheet(
        { node.store.answerCapQuestion() },
        "Your storage limit is ${storageCapLabel(question.cap)}",
        "Keeping new photos, videos and zip files from others means removing $older. Nothing is removed until you choose.",
    ) {
        // Wraps on a narrow phone rather than squeezing three answers onto one line.
        androidx.compose.foundation.layout.FlowRow(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            TextAction("Decide later") { node.store.answerCapQuestion() }
            TextAction("No limit") { choose(null) }
            FilledAction("Keep at most ${storageCapLabel(question.cap)}") { choose(question.cap) }
        }
    }
}

/** One confirm: what it says will happen, and doing it. */
/** `owner`: files or content go, so the phone's fingerprint, face or screen lock is asked for first. */
private class StorageAsk(val title: String, val body: String, val action: String, val owner: Boolean = false, val run: suspend () -> Unit)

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
    var pickingAge by remember { mutableStateOf(false) }
    // The last numbers at once, then measured again quietly: they change in place, with no wait each time it opens.
    LaunchedEffect(measured) {
        if (use == null) use = withContext(Dispatchers.IO) { node.store.lastStorageUse() }
        use = remeasureStorage(context, node.store)
    }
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
        StorageShimmer()
        return
    }

    // The bars fill in as the page first shows: quick, then settling (the laptops' FILL_MOTION).
    var entered by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { entered = true }
    val fill by androidx.compose.animation.core.animateFloatAsState(
        if (entered) 1f else 0f, tween(900, easing = androidx.compose.animation.core.CubicBezierEasing(0.22f, 1f, 0.36f, 1f)), label = "storage fill",
    )

    // The total on top, with a bar of what makes it up: rounded parts with small gaps, the smallest still a sliver.
    Card(Modifier.padding(top = 4.dp)) {
        Column(Modifier.padding(20.dp)) {
            Text("On this phone", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.muted)
            Spacer(Modifier.height(4.dp))
            Text(bytes(u.total), fontSize = 34.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Text("used by AirVite", fontSize = 14.sp, color = colors.muted)
            Spacer(Modifier.height(18.dp))
            Row(
                Modifier.fillMaxWidth().height(12.dp).drawWithContent { clipRect(right = size.width * fill) { this@drawWithContent.drawContent() } },
                horizontalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                val shown = PARTS.filter { it.size(u) > 0 }
                if (shown.isEmpty()) Box(Modifier.weight(1f).fillMaxHeight().clip(Pill).background(colors.field))
                for (part in shown) {
                    val share = (part.size(u).toFloat() / u.total).coerceAtLeast(0.02f)
                    Box(Modifier.weight(share).fillMaxHeight().clip(Pill).background(part.color ?: colors.accentFill))
                }
            }
        }
    }

    // Two across, as small tiles: its icon and share on top, its size and name below.
    GroupLabel("What's using it")
    Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (row in PARTS.chunked(2)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (part in row) {
                    val size = part.size(u)
                    Column(Modifier.weight(1f).clip(Squircle(20.dp)).background(colors.bar).padding(14.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            TileIcon(part.icon(), part.color ?: colors.accentFill)
                            Spacer(Modifier.weight(1f))
                            Text(if (size > 0 && u.total > 0) share(size, u.total) else "Nothing yet", fontSize = 13.sp, color = colors.muted)
                        }
                        Spacer(Modifier.height(10.dp))
                        Text(bytes(size), fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = if (size > 0) colors.foreground else colors.muted)
                        Text(part.label, fontSize = 13.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }

    // Chats with files kept here, biggest first, each with a small bar against the biggest; tap one to pick what to remove.
    GroupLabel("Chats")
    Card {
        if (u.byChat.isEmpty()) {
            Text("No files are kept on this phone.", Modifier.padding(18.dp), fontSize = 14.sp, color = colors.muted)
        }
        val biggest = u.byChat.maxOfOrNull { it.third } ?: 0L
        u.byChat.forEachIndexed { i, (chatId, files, size) ->
            if (i > 0) InfoDivider()
            ChatStorageRow(node, chatId, if (files == 1) "1 file" else "${files.grouped()} files", size, if (biggest > 0) size.toFloat() / biggest else 0f, fill) { openChat = chatId }
        }
    }

    // Keep at most: what others sent (photos, videos, zips) kept here against the cap. Past it, the oldest go first.
    val cap = query(node, storageCap(null)) { node.store.storageCap() }
    val kept = query(node, emptyList<KeptFile>()) { node.store.keptFromOthers() }
    val keptSize = kept.sumOf { it.size }
    Card {
        ChoiceRow(
            Ico.Storage, Color(0xFF0891B2), "Keep at most", "${bytes(keptSize)} kept from others",
            STORAGE_CAPS.map { Choice(storageCapSetting(it), storageCapLabel(it)) }, storageCapSetting(cap),
        ) { picked ->
            val next = storageCap(picked)
            val going = (fitUnderCap(kept, 0, next) as? Fit.Remove)?.ids.orEmpty().toSet()
            if (going.isEmpty()) node.save { store.setSetting(STORAGE_CAP_SETTING, picked) }
            else {
                // Lowering it removes files now: say how much first.
                val size = kept.filter { it.id in going }.sumOf { it.size }
                ask = StorageAsk(
                    "Remove ${if (going.size == 1) "1 file" else "${going.size.grouped()} files"} (${bytes(size)}) from this phone?",
                    "To keep at most ${storageCapLabel(next)}, the oldest photos, videos and zip files others sent you are removed from this phone. Their messages stay and say Removed to save space.",
                    "Remove", owner = true,
                ) {
                    val removed = withContext(Dispatchers.IO) {
                        node.store.setSetting(STORAGE_CAP_SETTING, picked)
                        val now = node.store.keptFromOthers()
                        val ids = (fitUnderCap(now, 0, next) as? Fit.Remove)?.ids.orEmpty()
                        node.store.evict(ids)
                        now.filter { it.id in ids }.sumOf { it.size }
                    }
                    freed(removed)
                }
            }
        }
        // How full it is: a thin bar under the row.
        if (cap != null) Box(Modifier.padding(start = 72.dp, end = 18.dp, bottom = 16.dp).fillMaxWidth().height(6.dp).clip(Pill).background(colors.field)) {
            if (keptSize > 0) Box(Modifier.fillMaxWidth((keptSize.toFloat() / cap).coerceIn(0.02f, 1f) * fill).fillMaxHeight().clip(Pill).background(colors.accentFill))
        }
    }

    GroupLabel("Free up space")
    FreeCard(Ico.Refresh, Color(0xFF475569), "Clear cache", "Safe: nothing is lost, pictures just load a little slower once", u.cache, enabled = u.cache > 0) {
        ask = StorageAsk("Clear cache?", "This frees ${bytes(u.cache)}. Nothing is lost: chats and files stay.", "Clear cache") {
            clearCache(context, node.previews)
            toaster.show("Freed ${bytes(u.cache)}")
            again()
        }
    }
    // One card for old files: it opens a sheet to pick how old, each age with what it would free.
    val oldest = u.olderThan.maxByOrNull { it.third }
    FreeCard(
        Ico.Trash, Color(0xFFDC2626), "Delete old files",
        if (oldest == null || oldest.second == 0) "None older than ${STORAGE_AGES.first()} days" else "Pick how old: ${STORAGE_AGES.dropLast(1).joinToString(", ")} or ${STORAGE_AGES.last()} days",
        oldest?.third ?: 0L, enabled = (oldest?.second ?: 0) > 0, opens = true,
    ) { pickingAge = true }
    FreeCard(Ico.Clipboard, Color(0xFFEC4899), "Clipboard history", "Clear it in Clipboard settings", u.clipboard, opens = true) { go.back(); go.tab(Tab.Clipboard) }

    // Clearing at once, this phone's copy only: each confirmed in the sheet below, then with the phone's own lock.
    GroupLabel("Clear content")
    // Only while the Lounge is on: turning it off already clears it.
    val lounge = switchSetting(node, "lounge", false)
    Card {
        if (lounge) DangerRow(Ico.Wifi, "Clear Wi-Fi Lounge now", "Every Wi-Fi's Lounge, on this phone only") {
            ask = StorageAsk(
                "Clear the Wi-Fi Lounge?",
                "Deletes this phone's copy of the Wi-Fi Lounge on every Wi-Fi: its messages, files and thumbnails. Your chats, settings and paired devices stay. Others on the Wi-Fi keep their copies. This only affects this phone and can't be undone.",
                "Clear", owner = true,
            ) {
                try {
                    node.clearLounge()
                    toaster.show("Wi-Fi Lounge cleared")
                } catch (e: Exception) {
                    if (e is kotlinx.coroutines.CancellationException) throw e
                    toaster.show("Couldn't clear the Wi-Fi Lounge. Try again.", alert = true)
                }
                again()
            }
        }
        InfoDivider()
        DangerRow(Ico.Trash, "Clear all content now", "Chats, files, Lounge, clipboard and backups") {
            ask = StorageAsk(
                "Clear all content?",
                "Deletes every chat and message, all files, the Wi-Fi Lounge, clipboard history, drafts, the notifications list, your backup and its recovery key. Your name, photo, settings and paired devices stay. This only affects this phone and can't be undone. AirVite starts again when it's done.",
                "Clear everything", owner = true,
            ) {
                val done = withContext(Dispatchers.IO) {
                    runCatching {
                        io.github.engineerdilnawaz.landrop.core.Wipe.clearNow(context, node.store)
                        node.store.setSetting(io.github.engineerdilnawaz.landrop.core.Wipe.TOAST_AFTER_RESTART, "All content cleared")
                    }.isSuccess
                }
                // Every chat, list and connection held in memory is read again from what's left. Whatever went before a
                // failure stays gone, so it starts over either way; the toast says whether to try again.
                if (!done) runCatching { node.store.setSetting(io.github.engineerdilnawaz.landrop.core.Wipe.TOAST_AFTER_RESTART, "Some content couldn't be cleared. Try again.") }
                io.github.engineerdilnawaz.landrop.core.Wipe.restart(context)
            }
        }
    }
    Spacer(Modifier.height(12.dp))

    if (pickingAge) {
        Sheet({ pickingAge = false }, "Delete old files", "From this phone only. The messages stay and say the file was removed.") {
            for ((days, files, size) in u.olderThan) {
                SheetItem(
                    "Older than $days days", Ico.Trash, danger = files > 0, enabled = files > 0,
                    hint = if (files == 0) "None that old" else "${if (files == 1) "1 file" else "${files.grouped()} files"} · frees ${bytes(size)}",
                ) {
                    pickingAge = false
                    ask = StorageAsk(
                        "Delete ${if (files == 1) "1 file" else "${files.grouped()} files"} (${bytes(size)}) from this phone?",
                        "Every file sent more than $days days ago is removed from this phone. The messages stay and say the file was removed. The laptops in your chats keep their copies.",
                        "Delete", owner = true,
                    ) { freed(withContext(Dispatchers.IO) { node.store.removeFiles(node.store.storedOlderThan(days)) }) }
                }
            }
        }
    }

    ask?.let { a ->
        var busy by remember(a) { mutableStateOf(false) }
        Sheet({ if (!busy) ask = null }, a.title, a.body) {
            SheetButtons(if (busy) "Working…" else a.action, danger = true, enabled = !busy, onCancel = { ask = null }) {
                val go = {
                    busy = true
                    scope.launch { a.run(); ask = null }
                }
                // Backing out of the lock leaves the sheet open, to try again or cancel.
                if (a.owner) confirmIt(context, a.title) { go() } else go()
            }
        }
    }
}

/** One chat's files kept on this phone, biggest first: pick some and remove them from this phone. */
@Composable
private fun ChatFilesToFree(node: Node, chatId: String, title: String, onBack: () -> Unit, onFreed: (Long) -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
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
            if (ext == "ZIP") ZipIcon(40.dp)
            else Box(Modifier.size(40.dp).clip(Squircle(10.dp)).background(extColour(ext)), contentAlignment = Alignment.Center) {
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
            FilledAction("Delete ${chosen.size.grouped()} (${bytes(size)})", danger = true) { asking = true }
        }
    }
    if (asking) {
        var busy by remember { mutableStateOf(false) }
        val question = "Delete ${describeFiles(chosen)} (${bytes(size)}) from this phone?"
        Sheet(
            { if (!busy) asking = false },
            question,
            "They're removed from this phone only. The messages stay and say the file was removed. The laptop in this chat keeps its copy.",
        ) {
            SheetButtons(if (busy) "Working…" else "Delete", danger = true, enabled = !busy, onCancel = { asking = false }) {
                // Backing out of the lock leaves the sheet open, as Settings → Storage's other clean-ups.
                confirmIt(context, question) {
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
}

/** "1 photo and 3 videos", "2 photos, 1 video and 4 files". */
private fun describeFiles(files: List<StoredFile>): String {
    val photos = files.count { it.mimeType.startsWith("image/") }
    val videos = files.count { it.mimeType.startsWith("video/") }
    val others = files.size - photos - videos
    val words = listOf(photos to "photo", videos to "video", others to "file").filter { it.first > 0 }.map { (n, w) -> if (n == 1) "1 $w" else "${n.grouped()} ${w}s" }
    return if (words.size > 1) words.dropLast(1).joinToString(", ") + " and " + words.last() else words.firstOrNull() ?: "nothing"
}

/** A chat's name as its list shows it: the Lounge, My Notes, the paired device's name, a hosted guest's, or a group's. */
private fun chatTitle(node: Node, chatId: String): String =
    if (chatId == LOUNGE_CHAT_ID) LOUNGE_NAME
    else if (chatId == io.github.engineerdilnawaz.landrop.core.MINE_CHAT_ID) MINE_NAME
    else node.store.byId(chatId.removePrefix("pair:"))?.name ?: node.guests.guest(chatId)?.name ?: node.store.group(chatId)?.name ?: "Chat"

/** "42%", or "<1%" for a sliver. */
private fun share(part: Long, total: Long): String {
    val pct = part * 100.0 / total
    return if (pct < 1) "<1%" else "${pct.toInt()}%"
}

/** A chat with files kept here: its face, name and how many, its size, and a small bar of its share against the biggest. */
@Composable
private fun ChatStorageRow(node: Node, chatId: String, hint: String, size: Long, fraction: Float, fill: Float, onClick: () -> Unit) {
    val title = remember(chatId) { chatTitle(node, chatId) }
    val group = remember(chatId) { node.store.group(chatId) }
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        when {
            chatId == LOUNGE_CHAT_ID -> LoungeMark(44.dp)
            group != null -> GroupIconArt(group.icon, Modifier.size(44.dp))
            else -> chatId.removePrefix("pair:").let { id -> Avatar(title, node.guests.guest(chatId)?.id ?: id, 44.dp, deviceId = id) }
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.width(8.dp))
                Text(bytes(size), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            }
            Text(hint, fontSize = 13.sp, color = colors.muted)
            Spacer(Modifier.height(8.dp))
            Box(Modifier.fillMaxWidth().height(4.dp).clip(Pill).background(colors.field)) {
                Box(Modifier.fillMaxWidth(fraction.coerceIn(0.03f, 1f) * fill).fillMaxHeight().clip(Pill).background(colors.accentFill))
            }
        }
        Spacer(Modifier.width(10.dp))
        Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
    }
}

/** A row that deletes for good: its icon and name in the danger colour, a few words under it. */
@Composable
private fun DangerRow(icon: ImageVector, title: String, hint: String, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        TileIcon(icon, colors.danger)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, color = colors.danger)
            Text(hint, fontSize = 13.5.sp, lineHeight = 19.sp, color = colors.muted)
        }
    }
}

/**
 * One way to free space, as its own card: what it does, and what it would free in a pill on the right (the size alone
 * for one that only leads elsewhere). Dimmed when there's nothing to free.
 */
@Composable
private fun FreeCard(icon: ImageVector, tint: Color, title: String, hint: String, size: Long, enabled: Boolean = true, opens: Boolean = false, onClick: () -> Unit) {
    Card {
        Row(
            Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.5f).clickable(enabled = enabled, onClick = onClick).padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TileIcon(icon, tint)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(title, fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                Text(hint, fontSize = 13.5.sp, lineHeight = 19.sp, color = colors.muted)
            }
            Spacer(Modifier.width(12.dp))
            if (opens) {
                Text(bytes(size), fontSize = 14.sp, color = colors.muted)
                Spacer(Modifier.width(6.dp))
                Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
            } else if (enabled) {
                Text(
                    "Frees ${bytes(size)}", Modifier.clip(Pill).background(colors.chipOn).padding(horizontal = 12.dp, vertical = 6.dp),
                    fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk, maxLines = 1,
                )
            } else Text(bytes(size), fontSize = 14.sp, color = colors.muted)
        }
    }
}

/**
 * The first measuring, before any numbers were ever kept: the page's shape in grey, a soft light sweeping across it,
 * so the real page takes its place unmoved. After that the last numbers show at once.
 */
@Composable
private fun StorageShimmer() {
    val sweep by androidx.compose.animation.core.rememberInfiniteTransition(label = "measuring")
        .animateFloat(-1f, 2f, androidx.compose.animation.core.infiniteRepeatable(tween(1400, easing = androidx.compose.animation.core.LinearEasing)), label = "sweep")
    val glow = if (colors.dark) Color.White.copy(alpha = 0.06f) else Color.White.copy(alpha = 0.5f)
    val block = @Composable { w: Float, h: androidx.compose.ui.unit.Dp ->
        Box(
            Modifier.fillMaxWidth(w).height(h).clip(androidx.compose.foundation.shape.RoundedCornerShape(8.dp)).background(colors.field).drawWithContent {
                val x = size.width * sweep
                drawRect(androidx.compose.ui.graphics.Brush.linearGradient(listOf(Color.Transparent, glow, Color.Transparent), start = androidx.compose.ui.geometry.Offset(x - size.width / 2, 0f), end = androidx.compose.ui.geometry.Offset(x + size.width / 2, size.height)))
            },
        )
    }
    Column(Modifier.semantics { contentDescription = "Measuring" }) {
        Card(Modifier.padding(top = 4.dp)) {
            Column(Modifier.padding(20.dp)) {
                block(0.3f, 12.dp); Spacer(Modifier.height(10.dp))
                block(0.5f, 28.dp); Spacer(Modifier.height(16.dp))
                block(1f, 14.dp)
            }
        }
        Spacer(Modifier.height(16.dp))
        Card {
            Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                repeat(4) { i ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(36.dp).clip(androidx.compose.foundation.shape.RoundedCornerShape(10.dp)).background(colors.field))
                        Spacer(Modifier.width(14.dp))
                        Column(Modifier.weight(1f)) { block(0.55f - i * 0.06f, 12.dp); Spacer(Modifier.height(8.dp)); block(0.3f, 10.dp) }
                    }
                }
            }
        }
    }
}
