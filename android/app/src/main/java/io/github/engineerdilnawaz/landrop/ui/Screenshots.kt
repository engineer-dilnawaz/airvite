package io.github.engineerdilnawaz.landrop.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.foundation.gestures.AnchoredDraggableState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.graphics.graphicsLayer
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The newest screenshot on this phone, to send in a tap: for when something on another app's screen needs to reach a
 * laptop now. Reading it needs the phone's permission to see photos, asked the first time it's wanted.
 */
object Screenshots {
    /** Screenshots already sent or put aside from the offer in this run of the app: each is offered once. */
    val handled: MutableSet<String> = java.util.Collections.synchronizedSet(mutableSetOf())

    /** How long after it's taken a screenshot is offered above the message box. */
    const val FRESH_MS = 10 * 60_000L

    val permission: String = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_IMAGES else Manifest.permission.READ_EXTERNAL_STORAGE

    fun allowed(context: Context) = context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    class Shot(val uri: Uri, val at: Long)

    /** The newest picture in a Screenshots folder, or null (none, or not allowed to look). */
    fun latest(context: Context): Shot? = runCatching {
        if (!allowed(context)) return null
        val images = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        context.contentResolver.query(
            images, arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DATE_ADDED),
            "${MediaStore.Images.Media.RELATIVE_PATH} LIKE ?", arrayOf("%Screenshots%"),
            "${MediaStore.Images.Media.DATE_ADDED} DESC",
        )?.use { c ->
            if (!c.moveToFirst()) null
            else Shot(android.content.ContentUris.withAppendedId(images, c.getLong(0)), c.getLong(1) * 1000)
        }
    }.getOrNull()
}

/**
 * Something just copied, to send as it is: "text", "image" or "gif", and when it was copied. What it says, or its
 * picture, only when the Copied history already noted it (reading the clipboard just to show it would make Android
 * say "pasted"); a password, never noted, shows neither.
 */
class Copied(val kind: String, val at: Long, val text: String? = null, val picture: java.io.File? = null)

/**
 * What was just captured in another app, offered above the message box: a screenshot taken in the last few minutes,
 * or something copied, whichever is newer. A tap puts it in the message, words in the box and a picture with what's
 * picked; the arrow opens it whole, words in a sheet and a picture full screen. Swiped down, it folds away to a small
 * chevron over the message box, and comes back out with a tap on it; the next thing captured stirs it. Watches for
 * new screenshots while the chat is open. Words show only when the Copied history noted them, and go into the message
 * from there, so the clipboard isn't read and Android shows no "pasted" notice; words it didn't note aren't offered.
 */
/** A note stacked with the offer over the message box: messages edited, streams stopped or shared again. A tap goes to
 * the next one; ✕ counts them all looked at. The newest of the stack is on top. */
class StackNote(val key: String, val at: Long, val icon: androidx.compose.ui.graphics.vector.ImageVector, val title: String, val onOpen: () -> Unit, val onClose: () -> Unit)

@Composable
fun SendOffer(copied: Copied?, notes: List<StackNote>, onPasteShot: (Uri) -> Unit, onPasteCopy: (words: String?) -> Unit, onView: (MediaItem) -> Unit) {
    val context = LocalContext.current
    var changed by remember { mutableIntStateOf(0) }
    var shot by remember { mutableStateOf<Screenshots.Shot?>(null) }
    DisposableEffect(context) {
        val observer = object : android.database.ContentObserver(android.os.Handler(android.os.Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) { changed++ }
        }
        runCatching { context.contentResolver.registerContentObserver(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, observer) }
        onDispose { runCatching { context.contentResolver.unregisterContentObserver(observer) } }
    }
    androidx.lifecycle.compose.LifecycleResumeEffect(Unit) { changed++; onPauseOrDispose {} }
    LaunchedEffect(changed) { shot = withContext(Dispatchers.IO) { Screenshots.latest(context) } }
    val s = shot?.takeIf { System.currentTimeMillis() - it.at < Screenshots.FRESH_MS && it.uri.toString() !in Screenshots.handled }
    val copy = copied?.takeIf { (s == null || it.at > s.at) && (it.kind != "text" || !it.text.isNullOrBlank()) }
    val showing = copy?.let { it.kind to it.at } ?: s?.let { "shot" to it.at }
    AnimatedVisibility(showing != null || notes.isNotEmpty(), enter = fadeIn(tween(160)) + expandVertically(tween(200)), exit = fadeOut(tween(120)) + shrinkVertically(tween(160))) {
        // Kept while it closes, so it doesn't empty first.
        var last by remember { mutableStateOf(showing) }
        if (showing != null) last = showing
        var lastNotes by remember { mutableStateOf(notes) }
        if (notes.isNotEmpty() || showing != null) lastNotes = notes
        val (kind, at) = last ?: ("" to 0L)
        val captured = showing != null || (notes.isEmpty() && last != null)
        // What it is, kept while it closes too.
        var lastCopy by remember { mutableStateOf(copy) }
        if (copy != null) lastCopy = copy
        val copiedFile = lastCopy?.picture.takeIf { kind != "shot" }
        val pictureUri = if (kind == "shot") s?.uri?.toString() else copiedFile?.let { Uri.fromFile(it).toString() }
        val picture = pictureUri?.let { rememberThumbnail(it, 240) }
        val words = lastCopy?.text.takeIf { kind == "text" }?.takeIf { it.isNotBlank() }
        // Its first line, enough for a sentence; the rest is in the sheet.
        val firstLine = words?.lineSequence()?.firstOrNull { it.isNotBlank() }?.trim()?.take(200)
        var reading by remember { mutableStateOf(false) }
        fun paste() { if (copy != null) onPasteCopy(words) else if (s != null) { Screenshots.handled += s.uri.toString(); changed++; onPasteShot(s.uri) } }
        // The stack, newest first: what was captured, then the notes. Swiped up or down, one at a time, as the notices
        // under the header; swiped down past the newest, it folds.
        val keys = (listOfNotNull(if (captured) "capture:$at" to at else null) + lastNotes.map { it.key to it.at }).sortedByDescending { it.second }.map { it.first }
        val newest = keys.firstOrNull()
        val pager = rememberPagerState { keys.size }
        LaunchedEffect(newest) { pager.animateScrollToPage(0) }
        // Folded until it's opened: a chat opens with only the dome showing.
        val fold = rememberFoldState(Fold.Away)
        fun view() {
            if (words != null) reading = true
            else if (picture != null && pictureUri != null) {
                val name = if (kind == "shot") "Screenshot" else if (kind == "gif") "Copied GIF" else "Copied image"
                onView(MediaItem("copied:$pictureUri", pictureUri.hashCode(), picture.width.toFloat() / picture.height.coerceAtLeast(1), null, kind == "gif", "You", at, name, pictureUri))
            }
        }
        // Sits right on the message box, its width, as one with it; its shape is drawn by the fold, which shrinks it to a
        // tab on the box. Folded, nothing of it keeps room.
        // Something newer on top comes out to be seen.
        // Edits and streams stopped have to be seen: folded, the dome keeps stirring for them until it's opened.
        Foldable(FoldEdge.Bottom, "Show offer", key = newest, attention = notes.isNotEmpty(), state = fold) {
        Row(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 4.dp).height(52.dp), verticalAlignment = Alignment.CenterVertically) {
        // Which card of how many, as the notices under the header show it.
        if (keys.size > 1) Track(keys.size, pager.currentPage + pager.currentPageOffsetFraction)
        VerticalPager(pager, Modifier.weight(1f).fillMaxHeight(), key = { keys[it] }) { i ->
        val top = keys[i]
        val note = lastNotes.firstOrNull { it.key == top }
        if (note != null) Row(
            Modifier.fillMaxSize().padding(start = if (keys.size > 1) 12.dp else 8.dp, end = 0.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(Modifier.weight(1f).clip(Squircle(14.dp)).clickable(onClickLabel = "Go to it") { note.onOpen() }, verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(44.dp).clip(Squircle(12.dp)).background(colors.bar), contentAlignment = Alignment.Center) {
                    Icon(note.icon, null, Modifier.size(20.dp), tint = colors.chipOnInk)
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(note.title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("Tap to go to it", fontSize = 12.sp, color = colors.muted, maxLines = 1)
                }
            }
            Box(Modifier.size(40.dp).clip(CircleShape).clickable { note.onClose() }, contentAlignment = Alignment.Center) {
                Icon(Ico.Close, "Dismiss", Modifier.size(18.dp), tint = colors.muted)
            }
        } else if (captured) Row(
            Modifier.fillMaxSize().padding(start = if (keys.size > 1) 12.dp else 8.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                Modifier.weight(1f).clip(Squircle(14.dp)).clickable(onClickLabel = if (words != null) "Paste into the message" else "Add to the message") { paste() },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(44.dp).clip(Squircle(12.dp)).background(colors.bar), contentAlignment = Alignment.Center) {
                    if (picture != null) Image(picture, null, Modifier.size(44.dp), contentScale = ContentScale.Crop)
                    else if (kind != "shot") Icon(if (kind == "text") Ico.Clipboard else Ico.Gallery, null, Modifier.size(20.dp), tint = colors.chipOnInk)
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(
                        when (kind) { "shot" -> "Your screenshot"; "text" -> "Text you copied"; "gif" -> "GIF you copied"; else -> "Image you copied" } + " · " + ago(at).let { if (it == "Just now") "just now" else it },
                        fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    if (firstLine != null) Text(firstLine, fontSize = 12.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            if (words != null || picture != null) Box(Modifier.size(40.dp).clip(CircleShape).clickable { view() }, contentAlignment = Alignment.Center) {
                Icon(Ico.FullScreen, if (words != null) "Read all of it" else "View the picture", Modifier.size(20.dp), tint = colors.muted)
            }
        }
        }
        }
        }
        if (reading && words != null) Sheet({ reading = false }, "Text you copied", subtitle = "%,d characters".format(words.length)) {
            androidx.compose.foundation.text.selection.SelectionContainer {
                Text(
                    words,
                    Modifier.fillMaxWidth().heightIn(max = 420.dp).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 8.dp),
                    fontSize = 16.sp, lineHeight = 24.sp, color = colors.foreground,
                )
            }
            SheetButtons("Paste into message", cancel = "Close", onCancel = { reading = false }) { reading = false; paste() }
        }
    }
}
