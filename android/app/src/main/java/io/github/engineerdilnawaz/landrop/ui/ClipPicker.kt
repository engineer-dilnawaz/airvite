package io.github.engineerdilnawaz.landrop.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Clip
import io.github.engineerdilnawaz.landrop.core.ClipboardSettings
import io.github.engineerdilnawaz.landrop.core.Copied
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.clipboardSettings
import io.github.engineerdilnawaz.landrop.core.clipsDir
import io.github.engineerdilnawaz.landrop.core.copied
import io.github.engineerdilnawaz.landrop.core.copiedDir
import kotlinx.coroutines.delay

/** One entry in the picker: what it says (empty for a picture), its picture file if it is one, when, and who shared it. */
private class ClipEntry(val key: String, val text: String, val picture: java.io.File?, val at: Long, val from: String?)

/**
 * The composer's Clipboard, full screen: what this phone copied, or what other devices shared with it, to search and
 * pick from. A pick goes into the composer (words into the message box, a picture among what's picked); nothing is
 * sent until Send.
 */
@Composable
fun ClipPicker(node: Node, onDismiss: () -> Unit, onText: (String) -> Unit, onPicture: (android.net.Uri) -> Unit) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    BackHandler(onBack = onDismiss)
    var tab by remember { mutableStateOf("copied") }
    var search by remember { mutableStateOf("") }
    val selfId = node.store.identity.id
    // Read off the main thread, as the Clipboard tab does; null until they're in, so no empty state flashes first.
    val settings = query(node, ClipboardSettings()) { node.store.clipboardSettings() }
    val copied = query(node, null as List<Copied>?) { node.store.copied().sortedByDescending { it.at } }
    val names = query(node, emptyMap()) { node.store.paired().associate { it.id to it.name } }
    // Shared with this phone: only other devices' clips, not what this phone shared itself. Pictures are listed only
    // once they've arrived here.
    val shared = query(node, null as List<Clip>?) { node.store.clips().filter { it.deviceId != "self" && it.deviceId != selfId }.sortedByDescending { it.at } }

    val entries = if (tab == "copied") copied?.map { c ->
        ClipEntry("c:${c.id}", c.text, c.image?.let { java.io.File(copiedDir(context), it) }, c.at, null)
    } else shared?.map { c ->
        ClipEntry("s:${c.deviceId}:${c.id}", c.text, c.image?.let { java.io.File(clipsDir(context), c.id) }, c.at, names[c.deviceId] ?: "A paired device")
    }
    val q = search.trim().lowercase()
    val shown = entries.orEmpty().filter { q.isEmpty() || it.text.lowercase().contains(q) || (it.picture != null && "picture image photo".contains(q)) }

    fun pick(e: ClipEntry) {
        onDismiss()
        val file = e.picture ?: return onText(e.text)
        // Through the app's file provider, as a copy goes back on the clipboard: it's read like any other pick.
        val uri = runCatching { androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file) }.getOrNull()
        if (uri == null || !file.isFile) toaster.show("Couldn't open that picture", alert = true) else onPicture(uri)
    }

    // Rows rise in once each, the first time they show: not again on scrolling back or searching.
    val risen = remember { mutableSetOf<String>() }
    Column(Modifier.fillMaxSize().background(colors.app).clickable(enabled = false) {}) {
        Column(Modifier.fillMaxWidth().background(colors.panel)) {
            Header("Clipboard", back = onDismiss)
            SearchField(search, { search = it }, "Search", Modifier.padding(horizontal = 16.dp))
            Segmented(listOf("copied" to "Copied", "shared" to "Shared"), tab, Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) { tab = it }
        }
        when {
            entries == null -> Spacer(Modifier.weight(1f))
            tab == "copied" && !settings.on && entries.isEmpty() -> PickerEmpty(EmptyKind.Paused, "Clipboard history is off", "Turn it on in Clipboard settings.")
            entries.isEmpty() && tab == "copied" -> PickerEmpty(EmptyKind.Clipboard, "Nothing copied yet", "What you copy shows here.")
            entries.isEmpty() -> PickerEmpty(EmptyKind.Shared, "Nothing shared with you", "Clips other devices share show here.")
            shown.isEmpty() -> PickerEmpty(EmptyKind.Search, "No matches", "")
            else -> LazyColumn(
                Modifier.fillMaxWidth().weight(1f),
                contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                itemsIndexed(shown, key = { _, e -> e.key }) { order, e ->
                    ClipRow(e, rise = risen.add(e.key), order = order) { pick(e) }
                }
                item { Spacer(Modifier.navigationBarsPadding()) }
            }
        }
    }
}

/** Centred in what's left of the screen. */
@Composable
private fun androidx.compose.foundation.layout.ColumnScope.PickerEmpty(kind: EmptyKind, title: String, body: String) =
    Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) { EmptyState(kind, title, body) }

/** A clip as a card on the panel colour: its words (or picture) and when, with who shared it. */
@Composable
private fun ClipRow(e: ClipEntry, rise: Boolean, order: Int, onClick: () -> Unit) {
    // The attach sheet's rise: one after another, 35ms apart, on the same spring.
    val pop = remember { Animatable(if (rise) 0f else 1f) }
    LaunchedEffect(Unit) {
        if (pop.value >= 1f) return@LaunchedEffect
        delay(35L * order.coerceAtMost(10))
        pop.animateTo(1f, spring(dampingRatio = 0.7f, stiffness = 380f))
    }
    val link = e.picture == null && linkHost(e.text) != null
    Row(
        Modifier.fillMaxWidth().graphicsLayer { alpha = pop.value.coerceIn(0f, 1f); translationY = (1f - pop.value) * 24.dp.toPx() }
            .clip(Squircle(18.dp)).background(colors.panel).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (e.picture != null) {
            Box(Modifier.size(56.dp).clip(Squircle(14.dp)).background(colors.field)) {
                rememberThumbnail(android.net.Uri.fromFile(e.picture).toString(), 300)?.let {
                    Image(it, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
                }
            }
            Spacer(Modifier.width(14.dp))
        } else if (link) {
            Box(Modifier.size(36.dp).clip(Squircle(12.dp)).background(colors.field), contentAlignment = Alignment.Center) {
                Icon(Ico.Link, null, Modifier.size(18.dp), tint = colors.muted)
            }
            Spacer(Modifier.width(12.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(
                if (e.picture != null) "Picture" else e.text.trim(), fontSize = 15.sp, lineHeight = 21.sp,
                fontWeight = if (e.picture != null) FontWeight.SemiBold else FontWeight.Normal,
                color = colors.foreground, maxLines = 3, overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                ago(e.at) + (e.from?.let { " · From $it" } ?: ""),
                fontSize = 12.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
