package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.clipsDir
import io.github.engineerdilnawaz.landrop.core.copyPicture
import io.github.engineerdilnawaz.landrop.core.copyText
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.Clip
import io.github.engineerdilnawaz.landrop.core.Copied
import io.github.engineerdilnawaz.landrop.core.clearCopied
import io.github.engineerdilnawaz.landrop.core.clipboardSettings
import io.github.engineerdilnawaz.landrop.core.setClipboardSettings
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.copied
import io.github.engineerdilnawaz.landrop.core.removeCopied
import java.net.URI
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * The clipboard, in two tabs. Copied: what this phone copied, kept only here, each shareable with paired devices in one
 * tap. Shared: what you and your paired devices shared, with who shared it and, for yours, who copied it. A list, or a
 * grid of square cards. Tap copies; hold for everything else.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ClipboardScreen(node: Node, go: Go, modifier: Modifier) {
    val names = query(node, emptyMap()) { node.store.paired().associate { it.id to it.name } }
    val clips = query(node, null as List<Clip>?) { node.store.clips() }
    val grid = query(node, false) { node.store.setting("clipboard_view") == "grid" }
    val copiedList = query(node, null as List<Copied>?) { node.store.copied() }
    /** Copied pictures this phone shared that are still shared: Copied id to the shared clip's id. */
    val picturesShared = query(node, emptyMap<String, String>()) {
        val mine = node.store.clips().filter { it.deviceId == "self" && it.image != null }.map { it.id }.toSet()
        node.store.copied().filter { it.image != null }.mapNotNull { c -> node.store.setting("clip_of:${c.id}")?.takeIf { it in mine }?.let { c.id to it } }.toMap()
    }
    val ui = androidx.compose.runtime.rememberCoroutineScope()
    val copies by node.paired.copies.collectAsStateWithLifecycle()
    val selfId = node.store.identity.id
    val toaster = LocalToaster.current
    var search by rememberSaveable { mutableStateOf("") }
    var tab by rememberSaveable { mutableStateOf("copied") }
    var whoCopied by remember { mutableStateOf<Clip?>(null) }
    val context = androidx.compose.ui.platform.LocalContext.current
    var holding by remember { mutableStateOf<Any?>(null) }
    /** A copied or shared clip open full screen, all of it. */
    var full by remember { mutableStateOf<Any?>(null) }
    var removing by remember { mutableStateOf<Copied?>(null) }
    val settings = query(node, io.github.engineerdilnawaz.landrop.core.ClipboardSettings()) { node.store.clipboardSettings() }

    val q = search.trim().lowercase()
    fun mine(c: Clip) = c.deviceId == selfId || c.deviceId == "self"
    val sharedTexts = clips.orEmpty().filter(::mine).map { it.text }.toSet()
    // Filters beside the search: what kind, when, and (shared) who; none picked means all.
    var kinds by remember { mutableStateOf(emptySet<ClipKind>()) }
    var since by remember { mutableStateOf(ClipSince.Any) }
    var who by remember { mutableStateOf(emptySet<String>()) }
    var filtering by remember { mutableStateOf(false) }
    val sinceAt = since.from()
    fun kept(text: String, picture: Boolean, at: Long) =
        (kinds.isEmpty() || ClipKind.of(text, picture) in kinds) && at >= sinceAt
    fun whoOf(c: Clip) = if (mine(c)) "self" else c.deviceId
    val copiedShown = copiedList.orEmpty().filter { q.isEmpty() || it.text.lowercase().contains(q) || (it.image != null && "picture image photo".contains(q)) }
        .filter { kept(it.text, it.image != null, it.at) }
    val sharedShown = clips.orEmpty().filter { q.isEmpty() || it.text.lowercase().contains(q) || (it.image != null && "picture image photo".contains(q)) }
        .filter { kept(it.text, it.image != null, it.at) && (who.isEmpty() || whoOf(it) in who) }
    val filtered = kinds.isNotEmpty() || since != ClipSince.Any || (tab == "shared" && who.isNotEmpty())

    // Who copied a clip of yours.
    fun copiersOf(c: Clip): List<Pair<String, Long>> = copies[c.id].orEmpty()
    fun copy(text: String) = copyText(context, text)
    // A picture goes back on the clipboard from this app's copy; labelled as LANDrop's so it isn't noted again.
    fun copyImage(c: Copied) {
        val file = java.io.File(io.github.engineerdilnawaz.landrop.core.copiedDir(context), c.image ?: return)
        if (!copyPicture(context, file)) toaster.show("Couldn't copy that picture")
    }
    fun imageOf(c: Copied) = c.image?.let { android.net.Uri.fromFile(java.io.File(io.github.engineerdilnawaz.landrop.core.copiedDir(context), it)).toString() }
    fun clipFile(c: Clip) = java.io.File(clipsDir(context), c.id)
    /** A shared picture, once it's on this phone. */
    fun imageOf(c: Clip) = c.image?.let { android.net.Uri.fromFile(clipFile(c)).toString() }
    fun copyShared(c: Clip) {
        if (c.image != null) {
            if (!copyPicture(context, clipFile(c))) return toaster.show("Couldn't copy that picture")
        } else copy(c.text)
        if (!mine(c)) node.paired.copiedClip(c)
    }
    fun sharePicture(c: Copied) {
        if (c.id in picturesShared.keys) return toaster.show("Already shared with your paired devices")
        val file = java.io.File(io.github.engineerdilnawaz.landrop.core.copiedDir(context), c.image ?: return)
        ui.launch { toaster.show(node.paired.shareClipPicture(file, c.id) ?: "Shared with your paired devices") }
    }
    /** This phone's shared clip that a copied entry went out as, while it's still shared. */
    fun sharedClipOf(c: Copied): Clip? =
        if (c.image != null) picturesShared[c.id]?.let { id -> clips.orEmpty().firstOrNull { it.id == id } }
        else clips.orEmpty().firstOrNull { mine(it) && it.image == null && it.text == c.text }
    fun unshare(c: Clip) {
        node.paired.unshareClip(c)
        toaster.show("Stopped sharing")
    }
    fun share(c: Copied) {
        if (c.text in sharedTexts) return toaster.show("Already shared with your paired devices")
        node.paired.shareClip(c.text)
        toaster.show("Shared with your paired devices")
    }

    Column(modifier.fillMaxSize().background(colors.panel)) {
        Header("Clipboard") {
            ViewToggle(grid) { wantGrid -> node.scope.launch { node.store.setSetting("clipboard_view", if (wantGrid) "grid" else "list") } }
            IconButton(onClick = { go.settings("clipboard") }) { Icon(Ico.Settings, "Clipboard settings", tint = colors.foreground) }
        }
        // The tabs stay in place while the list scrolls under them; the search slides away on the way down and
        // comes back on any scroll up.
        HidingBarList(Modifier.weight(1f), sticky = true, bar = {
            Tabs(
                listOf(TabItem("copied", "Copied", copiedList.orEmpty().size, Ico.Copy), TabItem("shared", "Shared", clips.orEmpty().size, Ico.Share)),
                tab, Modifier.padding(horizontal = 8.dp),
            ) { tab = it }
        }) {
        HidingBarList(Modifier.fillMaxSize(), bar = {
            Row(Modifier.padding(start = 16.dp, end = 8.dp, top = 12.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                SearchField(search, { search = it }, if (tab == "copied") "Search what you copied" else "Search what’s shared", Modifier.weight(1f))
                Box {
                    IconButton(onClick = { filtering = true }) { Icon(Ico.Filter, "Filter", tint = if (filtered) colors.accent else colors.foreground) }
                    if (filtered) Box(Modifier.align(Alignment.TopEnd).padding(top = 10.dp, end = 10.dp).size(8.dp).clip(CircleShape).background(colors.accent))
                }
            }
        }) {
            val list = androidx.compose.foundation.lazy.grid.rememberLazyGridState()
            ToTopOnRetap(go, Tab.Clipboard) { list.animateScrollToItem(0) }
            // Opened from a notification: Shared, with the clip someone copied brought into view and flashed.
            var lit by remember { mutableStateOf<String?>(null) }
            LaunchedEffect(go.landing, clips, sharedShown.size) {
                val l = go.landing as? Landing.Clip ?: return@LaunchedEffect
                tab = "shared"
                if (l.id == null) { go.landing = null; return@LaunchedEffect }
                // A search or a filter could hide it: cleared first, and this runs again on the whole list.
                if (q.isNotEmpty() || filtered) { search = ""; kinds = emptySet(); since = ClipSince.Any; who = emptySet(); return@LaunchedEffect }
                val index = sharedShown.indexOfFirst { it.id == l.id && mine(it) }
                if (index < 0) return@LaunchedEffect // not loaded yet: tried again as the clips load, until it's dropped below
                go.landing = null
                // Not tied to this effect, which starts over whenever the list changes.
                ui.launch {
                    kotlinx.coroutines.withTimeoutOrNull(1_000) { androidx.compose.runtime.snapshotFlow { list.layoutInfo.totalItemsCount }.first { it > index } }
                    list.animateScrollToItem(index)
                    lit = null
                    lit = l.id
                }
            }
            // A clip that's gone by now isn't waited for: Shared just stays as it opened.
            LaunchedEffect(go.landing) {
                val l = go.landing as? Landing.Clip ?: return@LaunchedEffect
                kotlinx.coroutines.delay(3_000)
                if (go.landing == l) go.landing = null
            }
            LazyVerticalGrid(
                GridCells.Fixed(if (grid) 2 else 1),
                Modifier.fillMaxSize().swipeTabs(listOf("copied", "shared"), tab) { tab = it },
                state = list,
                contentPadding = PaddingValues(start = if (grid) 16.dp else 0.dp, end = if (grid) 16.dp else 0.dp, top = 4.dp, bottom = BarSpace),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(if (grid) 10.dp else 0.dp),
            ) {
                if (tab == "copied") {
                    if (copiedList != null && copiedShown.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) {
                        if (q.isNotEmpty()) EmptyState(EmptyKind.Search, "Nothing found", "Nothing you copied matches “$search”.")
                        else if (filtered) EmptyState(EmptyKind.Search, "Nothing found", "Nothing you copied matches these filters.")
                        else EmptyState(EmptyKind.Clipboard, "Nothing copied yet", "Copy text in any app, then open AirVite: it’s kept here, on this phone only. Share any of it with one tap.")
                    }
                    itemsIndexed(copiedShown, key = { _, c -> c.id }) { i, c ->
                        val shared = if (c.image != null) c.id in picturesShared.keys else c.text in sharedTexts
                        val picture = imageOf(c)
                        ClipItem(
                            grid, if (picture != null) "Picture" else c.text, divider = i < copiedShown.lastIndex,
                            lead = { if (picture != null && !grid) ClipPicture(picture, Modifier.size(44.dp)) else KindTile(c.text, if (grid) 32.dp else 44.dp, onCard = grid, picture = picture != null) },
                            meta = if (shared) "Shared · ${ago(c.at)}" else ago(c.at), metaAccent = shared,
                            picture = picture,
                            onOpen = { full = c }, onCopy = { if (picture != null) copyImage(c) else copy(c.text) }, onHold = { holding = c },
                        ) {
                            // One button both ways: share it, or stop sharing it once it is.
                            RoundAction(if (shared) Ico.Unshare else Ico.Share, if (shared) "Stop sharing" else "Share with paired devices", on = shared, onCard = grid) {
                                if (shared) sharedClipOf(c)?.let(::unshare) else if (picture != null) sharePicture(c) else share(c)
                            }
                        }
                    }
                } else {
                    if (clips != null && sharedShown.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) {
                        if (q.isNotEmpty()) EmptyState(EmptyKind.Search, "Nothing found", "Nothing shared matches “$search”.")
                        else if (filtered) EmptyState(EmptyKind.Search, "Nothing found", "Nothing shared matches these filters.")
                        else EmptyState(EmptyKind.Shared, "Nothing shared yet", "Share something from Copied, or wait for a paired device to share. It shows up here.")
                    }
                    itemsIndexed(sharedShown, key = { _, c -> c.deviceId + c.id }) { i, c ->
                        val own = mine(c)
                        val who = if (own) "You" else names[c.deviceId] ?: "A paired device"
                        val by = copiersOf(c)
                        val picture = imageOf(c)
                        ClipItem(
                            grid, if (picture != null) "Picture" else c.text, divider = i < sharedShown.lastIndex,
                            lead = {
                                val size = if (grid) 32.dp else 44.dp
                                if (picture != null && !grid) ClipPicture(picture, Modifier.size(44.dp))
                                else if (own) SelfAvatar(node, size) else Avatar(who, c.deviceId, size, deviceId = c.deviceId)
                            },
                            meta = "$who · ${ago(c.at)}",
                            picture = picture,
                            onOpen = { full = c }, onCopy = { copyShared(c) }, onHold = { holding = c },
                            below = if (own) ({ CopiedBy(by, names) { whoCopied = c } }) else null,
                            lit = own && lit == c.id,
                        ) {
                            if (own) RoundAction(Ico.Unshare, "Stop sharing", on = true, onCard = grid) { unshare(c) }
                        }
                    }
                }
            }
        }
        }
    }

    // One row per filter, opening in place (one at a time) to tick what to show: as many types and people as you like.
    // Each pick applies at once, so there's nothing to confirm: Clear all, up by the title, only while something is set.
    if (filtering) Sheet({ filtering = false }, "Filter", action = {
        TextAction("Clear all", enabled = filtered) { kinds = emptySet(); since = ClipSince.Any; who = emptySet() }
    }) {
        var openRow by remember { mutableStateOf<String?>(null) }
        fun toggle(row: String) { openRow = if (openRow == row) null else row }
        FilterFold("Type", if (kinds.isEmpty()) "Everything" else ClipKind.entries.filter { it in kinds }.joinToString(", ") { it.label }, kinds.isNotEmpty(), openRow == "type", { toggle("type") }) {
            for (k in ClipKind.entries) FilterOption(k.label, k in kinds, multi = true) { kinds = if (k in kinds) kinds - k else kinds + k }
        }
        if (tab == "shared") {
            // You first, then each device that shared something here.
            val sharers = listOf("self" to "You") + clips.orEmpty().filterNot(::mine).map { it.deviceId }.distinct().map { it to (names[it] ?: "A paired device") }
            FilterFold("Shared by", if (who.isEmpty()) "Everyone" else sharers.filter { it.first in who }.joinToString(", ") { it.second }, who.isNotEmpty(), openRow == "who", { toggle("who") }) {
                for ((id, name) in sharers) FilterOption(name, id in who, multi = true) { who = if (id in who) who - id else who + id }
            }
        }
        // A span of time is one choice.
        FilterFold("When", since.label, since != ClipSince.Any, openRow == "when", { toggle("when") }) {
            for (o in ClipSince.entries) FilterOption(o.label, since == o, multi = false) { since = o }
        }
        Spacer(Modifier.height(12.dp))
    }

    when (val h = holding) {
        is Copied -> Sheet(onDismiss = { holding = null }, title = "Copied") {
            val picture = imageOf(h)
            if (picture != null) {
                ClipPicture(picture, Modifier.padding(horizontal = 24.dp).fillMaxWidth().height(200.dp).clickable { holding = null; full = h })
                Spacer(Modifier.height(8.dp))
                SheetItem("View in full", Ico.FullScreen) { holding = null; full = h }
                SheetItem("Copy", Ico.Copy) { holding = null; copyImage(h); toaster.show("Copied") }
                val shared = h.id in picturesShared
                SheetItem(if (shared) "Shared with your paired devices" else "Share with paired devices", Ico.Share, enabled = !shared) { holding = null; sharePicture(h) }
                SheetItem("Remove from this phone", Ico.Trash, danger = true) { holding = null; removing = h }
                return@Sheet
            }
            Quote(h.text) { holding = null; full = h }
            SheetItem("View in full", Ico.FullScreen) { holding = null; full = h }
            SheetItem("Copy", Ico.Copy) { holding = null; copy(h.text); toaster.show("Copied") }
            val shared = h.text in sharedTexts
            SheetItem(if (shared) "Shared with your paired devices" else "Share with paired devices", Ico.Share, enabled = !shared) { holding = null; share(h) }
            SheetItem("Remove from this phone", Ico.Trash, danger = true) { holding = null; removing = h }
        }
        is Clip -> Sheet(onDismiss = { holding = null }, title = if (mine(h)) "You shared" else "${names[h.deviceId] ?: "A paired device"} shared") {
            val picture = imageOf(h)
            if (picture != null) {
                ClipPicture(picture, Modifier.padding(horizontal = 24.dp).fillMaxWidth().height(200.dp).clickable { holding = null; full = h })
                Spacer(Modifier.height(8.dp))
            } else Quote(h.text) { holding = null; full = h }
            SheetItem("View in full", Ico.FullScreen) { holding = null; full = h }
            SheetItem("Copy", Ico.Copy) { holding = null; copyShared(h); toaster.show("Copied") }
            if (mine(h)) {
                SheetItem("See who copied it", Ico.Eye) { holding = null; whoCopied = h }
                SheetItem("Stop sharing", Ico.Unshare, danger = true) { holding = null; unshare(h) }
            }
        }
    }

    when (val f = full) {
        is Copied -> ClipFull("Copied", f.text, imageOf(f), onCopy = { if (f.image != null) copyImage(f) else copy(f.text) }) { full = null }
        is Clip -> ClipFull(if (mine(f)) "You shared" else "${names[f.deviceId] ?: "A paired device"} shared", f.text, imageOf(f), onCopy = { copyShared(f) }) { full = null }
    }


    removing?.let { c ->
        Sheet(onDismiss = { removing = null }, title = "Remove this from Copied?", subtitle = "It’s kept only on this phone, so it can’t be brought back. What you shared stays shared.") {
            // A picture shows itself, not its (empty) text.
            val picture = imageOf(c)
            if (picture != null) {
                ClipPicture(picture, Modifier.padding(horizontal = 24.dp, vertical = 4.dp).fillMaxWidth().height(160.dp))
            } else Quote(c.text)
            SheetButtons("Remove", danger = true, onCancel = { removing = null }) {
                removing = null
                node.scope.launch { node.store.removeCopied(c.id); c.image?.let { java.io.File(io.github.engineerdilnawaz.landrop.core.copiedDir(context), it).delete() } }
                toaster.show("Removed")
            }
        }
    }

    whoCopied?.let { c ->
        Sheet(onDismiss = { whoCopied = null }, title = "Who copied it") {
            val picture = imageOf(c)
            if (picture != null) ClipPicture(picture, Modifier.padding(horizontal = 24.dp, vertical = 4.dp).fillMaxWidth().height(160.dp))
            else Quote(c.text)
            val who = copiersOf(c)
            if (who.isEmpty()) Text("No one has copied it yet. Devices show up here as soon as they do.", Modifier.padding(24.dp), fontSize = 14.sp, color = colors.muted)
            else {
                Spacer(Modifier.height(8.dp))
                for ((id, at) in who.reversed()) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Avatar(names[id].orEmpty(), id, 36.dp, deviceId = id)
                        Spacer(Modifier.width(12.dp))
                        Text(names[id] ?: "A paired device", Modifier.weight(1f), fontSize = 15.sp, color = colors.foreground)
                        Text(shortTime(at), fontSize = 13.sp, color = colors.muted)
                    }
                }
            }
        }
    }
}

/** A clip's words in a soft box at the top of its sheet. */
@Composable
private fun Quote(text: String, onOpen: (() -> Unit)? = null) = Text(
    text, Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).clip(Squircle(16.dp)).background(colors.field).then(if (onOpen != null) Modifier.clickable(onClick = onOpen) else Modifier).padding(14.dp),
    fontSize = 14.sp, color = colors.foreground, maxLines = 4, overflow = TextOverflow.Ellipsis,
)

/**
 * A clip full screen, all of it: words to read and select, or a picture to look at whole, with Copy. Over everything,
 * the tab bar too; back closes it.
 */
@Composable
private fun ClipFull(title: String, text: String, picture: String?, onCopy: () -> Unit, onDismiss: () -> Unit) {
    androidx.compose.ui.window.Dialog(
        onDismiss,
        androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        var copied by rememberCopied()
        DevBubbleOver()
        Column(Modifier.fillMaxSize().background(colors.panel)) {
            Header(title, subtitle = if (picture != null) "Picture" else "%,d characters".format(text.length), back = onDismiss) {
                IconButton(onClick = { onCopy(); copied = true }) { CopyTick(copied, 22.dp, colors.muted) }
            }
            if (picture != null) {
                Box(Modifier.fillMaxSize().navigationBarsPadding().padding(16.dp), contentAlignment = Alignment.Center) {
                    rememberThumbnail(picture, 2400)?.let {
                        androidx.compose.foundation.Image(it, "The copied picture", Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Fit)
                    }
                }
            } else {
                androidx.compose.foundation.text.selection.SelectionContainer {
                    Text(
                        text,
                        Modifier.fillMaxSize().verticalScroll(androidx.compose.foundation.rememberScrollState()).navigationBarsPadding().padding(20.dp),
                        fontSize = 16.sp, lineHeight = 24.sp, color = colors.foreground,
                    )
                }
            }
        }
    }
}

/** A web link's host, like "figma.com", when the whole clip is one link; null for anything else. */
internal fun linkHost(text: String): String? {
    val t = text.trim()
    if (!Regex("^https?://\\S+$").matches(t)) return null
    return runCatching { URI(t).host?.removePrefix("www.") }.getOrNull()
}

/** What kind of clip it is, at a glance: a link or words. [onCard]: on a field-coloured grid card, so the panel colour. */
@Composable
private fun KindTile(text: String, size: Dp, onCard: Boolean, picture: Boolean = false) {
    val link = linkHost(text) != null
    // One look for every kind, as the text one: only the mark inside differs.
    Box(Modifier.size(size).clip(Squircle(size / 3)).background(if (onCard) colors.panel else colors.field), contentAlignment = Alignment.Center) {
        Icon(if (picture) Ico.Gallery else if (link) Ico.Link else Ico.Document, null, Modifier.size(size * 0.45f), tint = colors.muted)
    }
}

/** A round quick action beside a clip; [on] shows it already done, in the accent. [onCard]: on a grid card. */
@Composable
private fun RoundAction(icon: ImageVector, label: String, on: Boolean = false, onCard: Boolean = false, onClick: () -> Unit) {
    Box(
        Modifier.size(36.dp).clip(CircleShape).background(if (on) colors.chipOn else if (onCard) colors.panel else colors.field).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, Modifier.size(18.dp), tint = if (on) colors.chipOnInk else colors.foreground) }
}

/**
 * One clip, as a list row (lead, words, when, actions, a hairline under it) or a square grid card (lead and when on
 * top, words in the middle, actions at the foot). Tapping opens it in full, with Copy there; the copy button copies it
 * at once, with its tick; holding opens more.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ClipItem(
    grid: Boolean, text: String, divider: Boolean, lead: @Composable () -> Unit, meta: String, metaAccent: Boolean = false,
    picture: String? = null,
    onOpen: () -> Unit, onCopy: () -> Unit, onHold: () -> Unit, below: (@Composable () -> Unit)? = null, lit: Boolean = false,
    actions: @Composable () -> Unit = {},
) {
    val haptics = LocalHapticFeedback.current
    // Flashed and faded when a notification brings you to it, as a device on Devices is.
    val flash = remember { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(lit) { if (lit) { flash.snapTo(1f); flash.animateTo(0f, androidx.compose.animation.core.tween(1400)) } }
    val wash = colors.accent.copy(alpha = 0.18f * flash.value)
    var copied by rememberCopied()
    val press = Modifier.combinedClickable(onLongClick = { haptics.performHapticFeedback(HapticFeedbackType.LongPress); onHold() }, onClick = onOpen)
    val host = linkHost(text)
    val words = @Composable { lines: Int, modifier: Modifier ->
        Text(text, modifier, fontSize = 15.sp, lineHeight = 21.sp, color = if (host != null) colors.link else colors.foreground, maxLines = lines, overflow = TextOverflow.Ellipsis)
    }
    val metaLine = @Composable {
        Text(
            if (host != null) "$host · $meta" else meta, fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
            color = if (metaAccent) colors.chipOnInk else colors.muted, fontWeight = if (metaAccent) FontWeight.Medium else FontWeight.Normal,
        )
    }
    val copyButton = @Composable {
        Box(Modifier.size(36.dp).clip(CircleShape).background(colors.field).clickable { onCopy(); copied = true }, contentAlignment = Alignment.Center) {
            CopyTick(copied, 18.dp, colors.foreground)
        }
    }
    if (grid) {
        Column(Modifier.fillMaxWidth().aspectRatio(1f).clip(Squircle(24.dp)).background(colors.field).background(wash).then(press).padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                lead()
                Spacer(Modifier.width(8.dp))
                Box(Modifier.weight(1f)) { metaLine() }
            }
            Spacer(Modifier.height(10.dp))
            // A picture fills the card's middle; words show four lines.
            if (picture != null) {
                ClipPicture(picture, Modifier.weight(1f).fillMaxWidth())
                Spacer(Modifier.height(10.dp))
            } else words(4, Modifier.weight(1f))
            // Who copied it gets its own line, so the buttons never squeeze it into a column of single words.
            if (below != null) {
                below()
                Spacer(Modifier.height(8.dp))
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically) {
                actions()
                // On the field-coloured card, the copy button sits on the panel colour.
                Box(Modifier.size(36.dp).clip(CircleShape).background(colors.panel).clickable { onCopy(); copied = true }, contentAlignment = Alignment.Center) {
                    CopyTick(copied, 18.dp, colors.foreground)
                }
            }
        }
        return
    }
    Column {
        Row(Modifier.fillMaxWidth().background(wash).then(press).padding(start = 20.dp, end = 16.dp, top = 14.dp, bottom = 14.dp), verticalAlignment = Alignment.Top) {
            lead()
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                words(3, Modifier)
                Spacer(Modifier.height(6.dp))
                metaLine()
                if (below != null) {
                    Spacer(Modifier.height(8.dp))
                    below()
                }
            }
            Spacer(Modifier.width(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                actions()
                copyButton()
            }
        }
        // A hairline from where the words start, between rows but not after the last.
        if (divider) Box(Modifier.fillMaxWidth().padding(start = 78.dp, end = 16.dp).height(1.dp).background(colors.divider))
    }
}

/** A copied picture, cropped to fill, on the field colour while it loads. */
@Composable
private fun ClipPicture(uri: String, modifier: Modifier) {
    Box(modifier.clip(Squircle(14.dp)).background(colors.field)) {
        rememberThumbnail(uri, 600)?.let {
            androidx.compose.foundation.Image(it, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
        }
    }
}


/** Who copied what you shared: their faces overlapping and how many, or that no one has yet. Tap for the list. */
@Composable
private fun CopiedBy(by: List<Pair<String, Long>>, names: Map<String, String>, onClick: () -> Unit) {
    Row(Modifier.clip(Pill).clickable(onClick = onClick).padding(end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        if (by.isEmpty()) {
            Icon(Ico.Eye, null, Modifier.size(15.dp), tint = colors.muted)
            Spacer(Modifier.width(6.dp))
            Text("Not copied yet", fontSize = 12.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            return@Row
        }
        val faces = by.map { it.first }.distinct().take(3)
        Box(Modifier.width((22 + 14 * (faces.size - 1)).dp).height(22.dp)) {
            faces.forEachIndexed { i, id ->
                // A ring of the panel's colour keeps each face apart where they overlap, without a border.
                Box(Modifier.offset(x = (14 * i).dp).size(22.dp).clip(CircleShape).background(colors.panel).padding(1.5.dp)) {
                    Avatar(names[id].orEmpty(), id, 19.dp, deviceId = id)
                }
            }
        }
        Spacer(Modifier.width(6.dp))
        val count = by.map { it.first }.distinct().size
        Text("Copied by ${if (count == 1) names[faces[0]] ?: "1 device" else "${count.grouped()} devices"}", fontSize = 12.5.sp, color = colors.chipOnInk, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** List or grid, as two icons in a pill; the chosen one sits on a panel-coloured squircle. Share links uses it too. */
@Composable
internal fun ViewToggle(grid: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.padding(end = 4.dp).clip(Pill).background(colors.field).padding(3.dp)) {
        ToggleIcon(Ico.List, "List", !grid) { onChange(false) }
        ToggleIcon(Ico.Grid, "Grid", grid) { onChange(true) }
    }
}

@Composable
private fun ToggleIcon(icon: ImageVector, label: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.size(34.dp).clip(Pill).background(if (on) colors.panel else colors.field).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, Modifier.size(18.dp), tint = if (on) colors.foreground else colors.muted) }
}

/** What a clipboard entry is, for the filter. */
private enum class ClipKind(val label: String) {
    Text("Text"), Link("Links"), Picture("Pictures");
    companion object { fun of(text: String, picture: Boolean) = if (picture) Picture else if (linkHost(text) != null) Link else Text }
}

/** How far back the filter looks: today from midnight, or the last few days. */
private enum class ClipSince(val label: String, val days: Int?) {
    Any("Any time", null), Today("Today", 0), Week("Last 7 days", 7), Month("Last 30 days", 30);
    fun from(): Long {
        val d = days ?: return 0L
        return java.util.Calendar.getInstance().apply {
            set(java.util.Calendar.HOUR_OF_DAY, 0); set(java.util.Calendar.MINUTE, 0); set(java.util.Calendar.SECOND, 0); set(java.util.Calendar.MILLISECOND, 0)
            add(java.util.Calendar.DAY_OF_YEAR, -d)
        }.timeInMillis
    }
}

/** A filter that opens in place: its name and what it's set to, the choices under it while open. */
@Composable
private fun FilterFold(label: String, summary: String, set: Boolean, open: Boolean, onToggle: () -> Unit, content: @Composable () -> Unit) {
    val turn by androidx.compose.animation.core.animateFloatAsState(if (open) 180f else 0f, label = "fold")
    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).fillMaxWidth().clip(Squircle(18.dp)).background(colors.field)) {
        Row(Modifier.fillMaxWidth().clickable(onClick = onToggle).padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(label, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
            Spacer(Modifier.width(12.dp))
            Text(
                summary, Modifier.weight(1f), fontSize = 14.sp, textAlign = androidx.compose.ui.text.style.TextAlign.End,
                color = if (set) colors.foreground else colors.muted, fontWeight = if (set) FontWeight.Medium else FontWeight.Normal,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.width(6.dp))
            Icon(Ico.ArrowDown, null, Modifier.size(16.dp).rotate(turn), tint = colors.muted)
        }
        androidx.compose.animation.AnimatedVisibility(
            open,
            enter = androidx.compose.animation.expandVertically() + androidx.compose.animation.fadeIn(),
            exit = androidx.compose.animation.shrinkVertically() + androidx.compose.animation.fadeOut(),
        ) { Column(Modifier.padding(bottom = 6.dp)) { content() } }
    }
}

/** One choice in an open filter: a tick box for those that add up, a round one for a single pick. */
@Composable
private fun FilterOption(text: String, on: Boolean, multi: Boolean, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(20.dp).clip(if (multi) Squircle(6.dp) else CircleShape).background(if (on) colors.accentFill else colors.panel),
            contentAlignment = Alignment.Center,
        ) {
            if (on) { if (multi) Icon(Ico.Tick, null, Modifier.size(13.dp), tint = Color.White) else Box(Modifier.size(8.dp).clip(CircleShape).background(Color.White)) }
        }
        Spacer(Modifier.width(12.dp))
        Text(text, Modifier.weight(1f), fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
