package io.github.engineerdilnawaz.landrop.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.runtime.LaunchedEffect
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.animation.core.tween
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.animation.togetherWith
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import io.github.engineerdilnawaz.landrop.core.Message
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Something picked to send, read once when it's picked: its name, size and type, and for pictures their shape, for
 * videos and audio their length.
 */
/** Picks over this stream where they can, Copy or not: the laptops' MAX_ATTACHMENT_BYTES. */
const val COPY_LIMIT = 500L * 1024 * 1024

data class Picked(
    val uri: String,
    val name: String,
    val size: Long,
    val mime: String,
    val ratio: Float = 4f / 3f,
    val seconds: Int = 0,
) {
    /** Too big to copy, where it can stream: it streams, as the laptops do over MAX_ATTACHMENT_BYTES. */
    val tooBigToCopy get() = size > COPY_LIMIT

    val image get() = mime.startsWith("image/")
    val video get() = mime.startsWith("video/")
    val audio get() = mime.startsWith("audio/")
    val picture get() = image || video
    /** A GIF, or a WebP that may be an animated sticker: tried as a moving picture first. */
    val moves get() = mime == "image/gif" || mime == "image/webp"
}

/**
 * What's picked in each chat and not sent yet, and whether it goes as copies or streams, kept while the app runs:
 * leaving a chat keeps them for when you're back. (What's typed is kept in the store, so it outlasts a restart; the
 * files picked can't, as the right to read them ends with the app.)
 */
object Drafts {
    val tray = androidx.compose.runtime.mutableStateMapOf<String, List<Picked>>()
    val stream = HashMap<String, Boolean>()
    /** A voice note being recorded when you left its chat: kept, stopped, to send or throw away when you're back. */
    val voice = androidx.compose.runtime.mutableStateMapOf<String, VoiceDraft>()

    /** What's kept in a chat besides its words, as the chat list says it: "Voice message (0:12)", "2 photos". */
    fun said(chatId: String): String? = listOfNotNull(
        voice[chatId]?.let { "Voice message (%d:%02d)".format(it.ms / 60000, it.ms / 1000 % 60) },
        tray[chatId]?.takeIf { it.isNotEmpty() }?.let { p ->
            val n = p.size
            when {
                p.all { it.image } -> if (n == 1) "Photo" else "${n.grouped()} photos"
                p.all { it.video } -> if (n == 1) "Video" else "${n.grouped()} videos"
                n == 1 -> p[0].name
                else -> "${n.grouped()} items"
            }
        },
    ).joinToString(" · ").ifEmpty { null }
}

/**
 * What's picked to send, as the other side's header says it while you pick (Live typing on both): "1 photo picked",
 * "3 videos picked", or "20 files picked" when they're of more than one kind. As the laptops say it.
 */
fun pickedSummary(tray: List<Picked>): String? {
    if (tray.isEmpty()) return null
    val kind = tray.map { if (it.image) "photo" else if (it.video) "video" else "file" }.distinct().singleOrNull() ?: "file"
    return "${tray.size.grouped()} $kind${if (tray.size == 1) "" else "s"} picked"
}

/**
 * A GIF or sticker put in from the keyboard is the keyboard's, readable only while it's being handed over: it's
 * opened then, and copied into the app's own keeping (off the main thread), so its preview, full screen and sending
 * all read a file that stays. Copies over a week old are cleared as new ones come.
 */
fun keepInserted(context: android.content.Context, scope: kotlinx.coroutines.CoroutineScope, uris: List<Uri>, onKept: (Uri) -> Unit, onFail: () -> Unit) {
    val opened = uris.mapNotNull { u -> runCatching { context.contentResolver.getType(u) to context.contentResolver.openInputStream(u)!! }.getOrNull() }
    if (opened.size < uris.size) onFail()
    scope.launch {
        val dir = java.io.File(context.cacheDir, "keyboard")
        for ((type, input) in opened) {
            val kept = withContext(Dispatchers.IO) {
                runCatching {
                    dir.mkdirs()
                    dir.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 7 * 86_400_000L }?.forEach { it.delete() }
                    val ext = type?.let { android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(it) } ?: "png"
                    val file = java.io.File(dir, "${java.util.UUID.randomUUID()}.$ext")
                    input.use { i -> file.outputStream().use { i.copyTo(it) } }
                    androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file)
                }.getOrNull()
            }
            if (kept != null) onKept(kept) else onFail()
        }
    }
}

/** The ways to pick: the gallery, the camera (photo or video), the file manager. */
class Pickers(
    val gallery: () -> Unit,
    val photo: () -> Unit,
    val video: () -> Unit,
    val files: () -> Unit,
    /** Every file in a folder, read through one permission for all of it. */
    val folder: () -> Unit,
    /** Something already on this phone (a copied image): described and added like a pick. */
    val adopt: (Uri) -> Unit,
)

/** The system's own pickers, wired to hand back what was chosen, already described. */
@Composable
fun rememberPickers(
    onPicked: (List<Picked>) -> Unit, onFail: (String) -> Unit,
    /** How many picked files are being read (0: a folder, not yet counted), so the tray shows their places; null once done. */
    onReading: (Int?) -> Unit = {},
): Pickers {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    /** Says files are being read, only once it's taking a moment: a photo or two is in the tray before anything shows. */
    fun readingSoon(count: Int, now: Boolean = false) = scope.launch { if (!now) delay(READING_SHOWN_AFTER_MS); onReading(count) }
    fun describe(uris: List<Uri>, pasted: Boolean = false, shown: Boolean = false) {
        if (uris.isEmpty()) return
        val reading = readingSoon(uris.size, now = shown)
        scope.launch {
            val picked = withContext(Dispatchers.IO) { uris.mapNotNull { describeFile(context, it) } }
                // A paste comes with whatever name the other app gave its copy (often a long number): name it plainly.
                .map { p -> if (!pasted) p else p.copy(name = (if (p.mime == "image/gif") "Pasted GIF" else "Pasted image") + p.name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }) }
            reading.cancel()
            if (picked.isEmpty()) onFail("Couldn't read that") else onPicked(picked)
            onReading(null)
        }
    }
    // As many as the phone's picker allows (Android's photo picker: usually 100); Files has no limit.
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { describe(it) }
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { describe(it) }
    // A folder: kept readable past restarts by one permission for all of it, where Android keeps only 512 picked one by
    // one, so a big pick streamed from here still plays after the app restarts.
    val folder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { tree ->
        if (tree == null) return@rememberLauncherForActivityResult
        runCatching { context.contentResolver.takePersistableUriPermission(tree, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        val reading = readingSoon(0)
        scope.launch {
            val uris = withContext(Dispatchers.IO) { filesIn(context, tree) }
            // Already showing: it goes on showing, now with how many.
            val shown = !reading.isActive
            reading.cancel()
            if (uris.isEmpty()) { onReading(null); onFail("Nothing to send in that folder") } else describe(uris, shown = shown)
        }
    }
    // LANDrop's own camera, which saves selfies as they were seen; it gives back the file it took, or nothing.
    val camera = rememberLauncherForActivityResult(CameraActivity.Take()) { uri -> uri?.let { describe(listOf(it)) } }
    // It needs the camera; a video also wants the microphone for its sound, and goes silent without it.
    val pending = remember { arrayOfNulls<() -> Unit>(1) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted[Manifest.permission.CAMERA] == true || ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) pending[0]?.invoke()
        else onFail("Allow the camera in Settings to take photos here")
        pending[0] = null
    }
    fun withCamera(video: Boolean, go: () -> Unit) {
        val wanted = listOfNotNull(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO.takeIf { video })
            .filter { ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED }
        if (wanted.isEmpty()) go() else { pending[0] = go; permission.launch(wanted.toTypedArray()) }
    }
    return remember {
        Pickers(
            gallery = { gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) },
            photo = { withCamera(video = false) { camera.launch(false) } },
            video = { withCamera(video = true) { camera.launch(true) } },
            files = { files.launch(arrayOf("*/*")) },
            folder = { folder.launch(null) },
            adopt = { describe(listOf(it), pasted = true) },
        )
    }
}

/** Every file in a picked folder and the folders inside it, each read through the folder's own permission. */
private fun filesIn(context: Context, tree: Uri): List<Uri> = buildList {
    val folders = ArrayDeque(listOf(DocumentsContract.getTreeDocumentId(tree)))
    while (folders.isNotEmpty()) {
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, folders.removeFirst())
        runCatching {
            context.contentResolver.query(children, arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_MIME_TYPE), null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    if (c.getString(1) == DocumentsContract.Document.MIME_TYPE_DIR) folders.add(c.getString(0))
                    else add(DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0)))
                }
            }
        }
    }
}

/** How long picked files are read before the tray shows their places. */
private const val READING_SHOWN_AFTER_MS = 150L

/** How many files picked one by one Android keeps readable past a restart, for each app. */
private const val KEPT_PICKS = 512

/** A file to send; a folder (only zipped ones go) is left out. */
internal fun describeFile(context: Context, uri: Uri): Picked? = runCatching {
    val resolver = context.contentResolver
    var name = uri.lastPathSegment ?: "File"
    var size = 0L
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
            c.getString(0)?.let { name = it }
            if (!c.isNull(1)) size = c.getLong(1)
        }
    }
    // A provider that doesn't know what it holds (Downloads and some file managers say "application/octet-stream" of a
    // HEIC or a photo) goes by its name, as the laptops' browsers do: a photo or video then shows as one, without its name.
    val given = resolver.getType(uri)?.takeUnless { it == "application/octet-stream" }
    val mime = given ?: android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"
    if (mime == DocumentsContract.Document.MIME_TYPE_DIR) return@runCatching null
    val measured = io.github.engineerdilnawaz.landrop.core.measure(context, uri, mime)
    Picked(uri.toString(), name, size, mime, measured.ratio ?: 4f / 3f, measured.seconds ?: 0)
}.getOrNull()

/**
 * What's picked, inside the composer above the words, as the laptop's tray: how many and how big, Clear all, and one small card each,
 * each with its own ✕. A long one shows as many as fit, then View all, where more are added and some removed. Where files can stream, a
 * sideways swipe across the tray picks Copy or Stream.
 */
@Composable
fun PickedTray(
    items: List<Picked>, onRemove: (Int) -> Unit, onClear: () -> Unit, onOpen: (Int) -> Unit, onViewAll: () -> Unit,
    /** Where files can stream: whether these go streamed, and the choice changing it. */
    streaming: Pair<Boolean, (Boolean) -> Unit>? = null,
    /** Picked files being read (0: a folder not yet counted): with nothing picked yet, their places shimmer. */
    reading: Int? = null,
) {
    val waiting = items.isEmpty() && reading != null
    Column(Modifier.fillMaxWidth().then(streaming?.let { Modifier.swipeToChoose(it.second) } ?: Modifier).padding(top = 12.dp, bottom = 2.dp)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                when {
                    !waiting -> "${items.size.grouped()} ${if (items.size == 1) "item" else "items"} · ${bytes(items.sumOf { it.size })}"
                    reading == 0 -> "Reading the folder…"
                    else -> "Reading ${reading!!.grouped()} ${if (reading == 1) "item" else "items"}…"
                },
                Modifier.weight(1f), fontSize = 13.sp, color = colors.muted,
            )
            if (items.size > 1) Text(
                "Clear all", Modifier.clip(Pill).clickable(onClick = onClear).padding(horizontal = 8.dp, vertical = 4.dp),
                fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk,
            )
        }
        streaming?.let { (on, choose) ->
            Spacer(Modifier.size(10.dp))
            SendWayRow(items, on, choose)
        }
        Spacer(Modifier.size(8.dp))
        // As many cards as fit across, the last one View all when there are more: nothing to scroll, so a swipe here
        // is free to flip Copy / Stream.
        androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
            val fit = ((maxWidth + 8.dp) / 84.dp).toInt().coerceAtLeast(2)
            // Still being read: their places, each a card's size, the light sweeping across them, until they're here.
            if (waiting) return@BoxWithConstraints Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                repeat(reading!!.takeIf { it > 0 }?.coerceAtMost(fit) ?: fit) { Box(Modifier.size(76.dp).pickedFrame(14.dp).background(if (colors.dark) colors.panel else colors.field)) { PictureLoading() } }
            }
            val shown = if (items.size > fit) items.take(fit - 1) else items
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                shown.forEachIndexed { i, p -> PickedCard(p, onOpen = { onOpen(i) }) { onRemove(i) } }
                // The next one shows through, darkened under how many more there are and View all, all inside the card.
                if (shown.size < items.size) Box(Modifier.size(76.dp).pickedFrame(14.dp).clickable(onClickLabel = "View all", onClick = onViewAll)) {
                    PickedFace(items[shown.size], Modifier.matchParentSize())
                    Column(Modifier.matchParentSize().background(Color.Black.copy(alpha = 0.7f)), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("+${(items.size - shown.size).grouped()}", fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
                        Text("View all", fontSize = 11.sp, fontWeight = FontWeight.Medium, color = Color.White.copy(alpha = 0.85f))
                    }
                }
            }
        }
    }
}

/** A picked item's shape: rounded, flat, with nothing drawn round it (the app draws no borders). */
@Composable
internal fun Modifier.pickedFrame(round: androidx.compose.ui.unit.Dp): Modifier = clip(Squircle(round))

/** A sideways swipe anywhere on it picks Copy / Stream: right to Stream, left to Copy. */
@Composable
private fun Modifier.swipeToChoose(choose: (Boolean) -> Unit): Modifier {
    val reach = with(androidx.compose.ui.platform.LocalDensity.current) { 32.dp.toPx() }
    val currentChoose by androidx.compose.runtime.rememberUpdatedState(choose)
    // Watched before what's inside (a grid that scrolls, tiles that tap) sees the touch: a mostly sideways one flips the
    // choice and is kept from them; any other is left alone.
    return pointerInput(Unit) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = androidx.compose.ui.input.pointer.PointerEventPass.Initial)
            var dx = 0f
            var dy = 0f
            while (true) {
                val event = awaitPointerEvent(androidx.compose.ui.input.pointer.PointerEventPass.Initial)
                val change = event.changes.firstOrNull { it.id == down.id } ?: break
                if (!change.pressed) break
                val step = change.positionChange()
                dx += step.x
                dy += step.y
                if (kotlin.math.abs(dy) > reach) break
                if (kotlin.math.abs(dx) > reach && kotlin.math.abs(dx) > 2 * kotlin.math.abs(dy)) {
                    currentChoose(dx > 0)
                    // The rest of this touch is the swipe's.
                    while (true) {
                        val rest = awaitPointerEvent(androidx.compose.ui.input.pointer.PointerEventPass.Initial)
                        rest.changes.forEach { it.consume() }
                        if (rest.changes.none { it.pressed }) break
                    }
                    break
                }
            }
        }
    }
}

/** Copy or Stream for everything picked, with one line saying what that means. */
@Composable
private fun SendWayRow(items: List<Picked>, on: Boolean, choose: (Boolean) -> Unit, ground: Color = if (colors.dark) colors.panel else colors.field) {
    // Everything picked too big to copy: it streams, and Copy can't be chosen.
    val only = items.isNotEmpty() && items.all { it.tooBigToCopy }
    // Android keeps only 512 files picked one by one readable past a restart; a picked folder keeps all of it.
    val tooManyLoose = remember(items) { items.count { !DocumentsContract.isTreeUri(Uri.parse(it.uri)) } > KEPT_PICKS }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        SendWay(on || only, choose, ground, copyOff = only)
        Spacer(Modifier.size(10.dp))
        // One line, the same height either way, so the composer never jumps.
        val note = when {
            (on || only) && tooManyLoose -> "Over $KEPT_PICKS files: use Folder"
            only -> "Too big to copy"
            on -> "Plays from this phone"
            items.any { it.tooBigToCopy } -> "Over ${bytes(COPY_LIMIT)} streams"
            else -> "Theirs to keep"
        }
        androidx.compose.animation.Crossfade(note, Modifier.weight(1f), animationSpec = tween(220), label = "send way note") { said ->
            Text(said, fontSize = 12.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** Copy or Stream, for everything picked: a small pill whose lit half slides to the way they go. */
@Composable
private fun SendWay(stream: Boolean, choose: (Boolean) -> Unit, ground: Color, copyOff: Boolean = false) {
    val density = androidx.compose.ui.platform.LocalDensity.current
    // Each half's width, measured, so the lit pill can slide under whichever is chosen.
    var widths by remember { mutableStateOf(listOf(0, 0)) }
    val at = if (stream) widths[0] else 0
    // Where it first shows it's already in place; it slides only when the choice changes.
    var placed by remember { mutableStateOf(false) }
    LaunchedEffect(widths) { if (widths.all { it > 0 }) { androidx.compose.runtime.withFrameNanos { }; placed = true } }
    val motion = if (placed) androidx.compose.animation.core.spring<Int>(dampingRatio = 0.8f, stiffness = androidx.compose.animation.core.Spring.StiffnessMediumLow) else androidx.compose.animation.core.snap()
    val slide by androidx.compose.animation.core.animateIntAsState(at, motion, label = "send way at")
    val wide by androidx.compose.animation.core.animateIntAsState(widths[if (stream) 1 else 0], motion, label = "send way width")
    Box(Modifier.clip(Pill).background(ground).padding(3.dp)) {
        if (wide > 0) Box(Modifier.matchParentSize()) {
            Box(Modifier.offset { androidx.compose.ui.unit.IntOffset(slide, 0) }.width(with(density) { wide.toDp() }).fillMaxHeight().clip(Pill).background(colors.accentFill))
        }
        Row {
            for ((i, way) in listOf(false to ("Copy" to Ico.Upload), true to ("Stream" to Ico.Stream)).withIndex()) {
                val (isStream, look) = way
                val on = isStream == stream
                val off = copyOff && !isStream
                val ink by androidx.compose.animation.animateColorAsState(if (on) Color.White else if (off) colors.muted.copy(alpha = 0.4f) else colors.muted, label = "send way ink")
                Row(
                    Modifier.onSizeChanged { size -> if (widths[i] != size.width) widths = widths.toMutableList().also { it[i] = size.width } }
                        .clip(Pill).clickable(enabled = !off, onClickLabel = if (isStream) "Stream from here" else "Send a copy") { choose(isStream) }
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(look.second, null, Modifier.size(15.dp), tint = ink)
                    Spacer(Modifier.size(6.dp))
                    Text(look.first, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = ink)
                }
            }
        }
    }
}

/** A picked file's face, filling its box: the picture itself, or its kind. */
@Composable
private fun PickedFace(p: Picked, modifier: Modifier) {
    Box(modifier.background(if (colors.dark) colors.panel else colors.field)) {
        when {
            p.picture -> {
                // A GIF or an animated sticker plays, as in the chat; anything else shows its picture.
                val moving = if (p.moves) rememberAnimated(p.uri) else null
                if (moving != null) Animated(moving, Modifier.matchParentSize())
                else rememberThumbnail(p.uri, 512)?.let {
                    androidx.compose.foundation.Image(it, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
                }
                // A video shows its play mark, not its length.
                if (p.video) Box(Modifier.align(Alignment.Center).size(32.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
                    PlayMark(playing = false, Color.White, 13.dp)
                }
            }
            else -> {
                val ext = p.name.substringAfterLast('.', "").uppercase().take(4).ifEmpty { "FILE" }
                if (ext == "ZIP" && !p.audio) ZipIcon(40.dp, Modifier.align(Alignment.Center))
                else Box(Modifier.align(Alignment.Center).size(40.dp).clip(Squircle(11.dp)).background(extColour(ext)), contentAlignment = Alignment.Center) {
                    if (p.audio) Icon(Ico.Sound, null, Modifier.size(20.dp), tint = Color.White)
                    else Text(ext, fontSize = 10.sp, fontWeight = FontWeight.Bold, color = Color.White)
                }
            }
        }
    }
}

@Composable
private fun PickedCard(p: Picked, onOpen: () -> Unit, onRemove: () -> Unit) {
    Column(Modifier.width(76.dp)) {
        Box(Modifier.size(76.dp).pickedFrame(14.dp).clickable(onClick = onOpen)) {
            PickedFace(p, Modifier.matchParentSize())
            Box(
                Modifier.align(Alignment.TopEnd).padding(4.dp).size(22.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)).clickable(onClick = onRemove),
                contentAlignment = Alignment.Center,
            ) { Icon(Ico.Close, "Remove ${p.name}", Modifier.size(13.dp), tint = Color.White) }
        }
        // A photo or video shows itself; only other files need their name.
        if (!p.picture) {
            Spacer(Modifier.size(4.dp))
            Text(
                p.name,
                fontSize = 11.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * Opens picked item `i`: a photo or video in [PickedViewer] (through `view`), what LANDrop can show (text, PDF, tables, zips)
 * through `preview`, anything else in the app for its kind.
 */
fun openPicked(context: Context, items: List<Picked>, i: Int, onFail: (String) -> Unit, preview: (Picked, Preview) -> Unit, view: () -> Unit) {
    val p = items.getOrNull(i) ?: return
    val kind = previewOf(p.name)
    when {
        p.picture -> view()
        kind != null -> preview(p, kind)
        else -> openOutside(context, p.uri, p.mime, onFail)
    }
}

/** The picked photos and videos full screen, from picked item `at`, swiping through the others; no Save, they're on this phone. */
@Composable
fun PickedViewer(items: List<Picked>, at: Int, onDismiss: () -> Unit) {
    val now = remember { System.currentTimeMillis() }
    val media = remember(items) { items.withIndex().filter { it.value.picture } }
    MediaViewer(
        media.map { (i, p) -> MediaItem("${p.uri}#$i", p.uri.hashCode(), p.ratio, if (p.video) p.seconds else null, p.moves, "You", now, p.name, p.uri) },
        media.indexOfFirst { it.index == at }.coerceAtLeast(0), canSave = false, onDismiss = onDismiss,
    )
}

/**
 * One picked item in the grid, a rounded square: a photo or video fills it, any other file shows its type's page on a
 * wash of its colour. Its own ✕ removes it at once; while picking, a mark shows instead.
 */
@Composable
internal fun PickedTile(p: Picked, mark: Boolean?, onRemove: () -> Unit, onTap: () -> Unit, onLong: () -> Unit) {
    Box(Modifier.aspectRatio(1f).pickedFrame(16.dp).combinedClickable(onLongClick = onLong, onClick = onTap)) {
        if (p.picture) PickedFace(p, Modifier.matchParentSize())
        else {
            // Any other file: its page, large, on a wash of its type's colour. No name or size on the tile; the name is
            // read aloud, and shows when it's opened.
            val ext = p.name.substringAfterLast('.', "").uppercase().take(4).ifEmpty { "FILE" }
            val tint = extColour(ext)
            Box(
                Modifier.matchParentSize().background(colors.panel).background(tint.copy(alpha = if (colors.dark) 0.18f else 0.12f))
                    .semantics { contentDescription = p.name },
                contentAlignment = Alignment.Center,
            ) {
                if (p.audio) Box(Modifier.size(60.dp).clip(Squircle(18.dp)).background(tint), contentAlignment = Alignment.Center) {
                    Icon(Ico.Sound, null, Modifier.size(28.dp), tint = Color.White)
                }
                else DocPage(tint, Color.White, ext, 56.dp)
            }
        }
        // ✕ and the select mark fade into each other.
        androidx.compose.animation.Crossfade(mark != null, Modifier.align(Alignment.TopEnd).padding(6.dp), animationSpec = tween(180), label = "tile mark") { selecting ->
            if (selecting) PickMark(mark == true)
            else Box(
                Modifier.size(26.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)).clickable(onClick = onRemove),
                contentAlignment = Alignment.Center,
            ) { Icon(Ico.Close, "Remove ${p.name}", Modifier.size(14.dp), tint = Color.White) }
        }
    }
}

/**
 * Everything picked, full screen, three across: a tap opens one (photos, videos and what LANDrop can show here, else in its own app), each
 * tile's ✕ removes it, Add more opens the photo picker, and Select (or press and hold one) marks some to remove, All marking them all and
 * Cancel none.
 */
@Composable
fun PickedGrid(
    items: List<Picked>, onRemove: (Set<Int>) -> Unit, onAdd: () -> Unit, onPreview: (Picked, Preview) -> Unit,
    /** As the tray's: whether these go streamed, and the choice changing it; null where files can't stream. */
    streaming: Pair<Boolean, (Boolean) -> Unit>? = null,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    var picked by remember { mutableStateOf<Set<Int>?>(null) }
    var viewing by remember { mutableStateOf<Int?>(null) }
    BackHandler { if (picked != null) picked = null else onDismiss() }
    fun toggle(i: Int) { picked = picked.orEmpty().let { if (i in it) it - i else it + i } }
    fun open(i: Int) = openPicked(context, items, i, onFail = { toaster.show(it, alert = true) }, preview = onPreview) { viewing = i }
    val selecting = picked != null
    val chosen = picked.orEmpty()
    Box(Modifier.fillMaxSize()) {
    WallpaperGrid(
        selecting,
        Modifier.then(if (streaming != null && picked == null && viewing == null) Modifier.swipeToChoose(streaming.second) else Modifier),
        header = { picking ->
            if (picking) SelectingHeader(chosen.size, chosen.size == items.size, onAll = { picked = if (it) items.indices.toSet() else emptySet() }) { picked = null }
            else Header("Attached", subtitle = "${items.size.grouped()} ${if (items.size == 1) "item" else "items"} · ${bytes(items.sumOf { it.size })}", back = onDismiss) {
                Text(
                    "Select", Modifier.clip(Pill).clickable { picked = emptySet() }.padding(horizontal = 12.dp, vertical = 8.dp),
                    fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground,
                )
            }
        },
        footer = { picking ->
            if (!picking) GridButton(Ico.Add, "Add more", onClick = onAdd)
            else GridButton(Ico.Trash, if (chosen.isEmpty()) "Remove" else "Remove ${chosen.size.grouped()}", danger = true, enabled = chosen.isNotEmpty()) { onRemove(chosen); picked = null }
        },
    ) {
        // Copy / Stream on the wallpaper, above the items; only the header is white. Dimmed, not gone, while selecting.
        if (streaming != null) item(key = "way", span = { androidx.compose.foundation.lazy.grid.GridItemSpan(maxLineSpan) }) {
            val dim by androidx.compose.animation.core.animateFloatAsState(if (selecting) 0.35f else 1f, tween(180), label = "send way dim")
            Box(Modifier.padding(bottom = 4.dp).graphicsLayer { alpha = dim }) {
                SendWayRow(items, streaming.first, { if (!selecting) streaming.second(it) }, ground = colors.panel)
            }
        }
        items(items.size, key = { "${items[it].uri}#$it" }) { i ->
            PickedTile(
                items[i], mark = if (selecting) i in chosen else null,
                onRemove = { onRemove(setOf(i)) },
                onTap = { if (picked != null) toggle(i) else open(i) },
                onLong = { if (picked == null) picked = setOf(i) else toggle(i) },
            )
        }
    }
    viewing?.let { PickedViewer(items, it) { viewing = null } }
    }
}

/** Opens something on this phone in the app that handles its kind, or says nothing can. */
fun openOutside(context: Context, uri: String, mime: String?, onFail: (String) -> Unit) {
    val intent = android.content.Intent(android.content.Intent.ACTION_VIEW)
        .setDataAndType(Uri.parse(uri), mime ?: context.contentResolver.getType(Uri.parse(uri)) ?: "*/*")
        .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
    try { context.startActivity(intent) } catch (_: android.content.ActivityNotFoundException) { onFail("No app on this phone opens that") }
}


/**
 * A full-screen grid on the chat's wallpaper, as Attached and an album share: a white header and a full-width button
 * at the foot, each fading to its selecting look, and the grid three across in between, running under both.
 */
@Composable
internal fun WallpaperGrid(
    selecting: Boolean, modifier: Modifier = Modifier,
    /** A round button back to the top, once scrolled a couple of rows down, as the chat's back to the newest. */
    toTop: Boolean = false,
    /** Readies the item at this place before it scrolls in: called for the next few rows the way it's going. */
    ahead: ((index: Int) -> Unit)? = null,
    header: @Composable (selecting: Boolean) -> Unit,
    footer: @Composable (selecting: Boolean) -> Unit,
    grid: androidx.compose.foundation.lazy.grid.LazyGridScope.() -> Unit,
) {
    val density = androidx.compose.ui.platform.LocalDensity.current
    // The header's and the button's heights: the grid starts and ends clear of them.
    var top by remember { mutableStateOf(0) }
    var bottom by remember { mutableStateOf(0) }
    Box(Modifier.fillMaxSize().clickable(enabled = false) {}.then(modifier)) {
        ChatWallpaper(LocalLook.current.wallpaper, Modifier.fillMaxSize())
        // Selecting swaps the header and the button under a quick fade; nothing else moves.
        val fade = androidx.compose.animation.fadeIn(tween(180)) togetherWith androidx.compose.animation.fadeOut(tween(140))
        val state = androidx.compose.foundation.lazy.grid.rememberLazyGridState()
        // A few rows ahead the way it's scrolling, read as it moves: by the time a row comes in, its pictures are ready.
        // Each place is asked for once per pass, never again on every frame of a fling.
        if (ahead != null) androidx.compose.runtime.LaunchedEffect(state) {
            var before = -1
            var asked = IntRange.EMPTY
            androidx.compose.runtime.snapshotFlow { state.layoutInfo.visibleItemsInfo.let { (it.firstOrNull()?.index ?: 0) to (it.lastOrNull()?.index ?: -1) } }
                .collect { (first, last) ->
                    val down = first >= before
                    before = first
                    val want = if (down) last + 1..last + GRID_AHEAD else (first - GRID_AHEAD).coerceAtLeast(0)..first - 1
                    for (i in want) if (i !in asked) ahead(i)
                    asked = want
                }
        }
        LazyVerticalGrid(
            GridCells.Fixed(3), Modifier.fillMaxSize(), state,
            contentPadding = with(density) { PaddingValues(start = 12.dp, end = 12.dp, top = top.toDp() + 12.dp, bottom = bottom.toDp() + 12.dp) },
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp),
            content = grid,
        )
        androidx.compose.animation.AnimatedContent(selecting, Modifier.fillMaxWidth().background(colors.panel).onSizeChanged { top = it.height }, transitionSpec = { fade }, label = "grid header") { header(it) }
        androidx.compose.animation.AnimatedContent(
            selecting, Modifier.align(Alignment.BottomCenter).fillMaxWidth().onSizeChanged { bottom = it.height }.navigationBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp),
            transitionSpec = { fade }, label = "grid button",
        ) { footer(it) }
        if (toTop) {
            val scope = androidx.compose.runtime.rememberCoroutineScope()
            val down by remember { androidx.compose.runtime.derivedStateOf { state.firstVisibleItemIndex >= 6 } }
            androidx.compose.animation.AnimatedVisibility(
                down, Modifier.align(Alignment.BottomEnd).padding(end = 12.dp, bottom = with(density) { bottom.toDp() } + 4.dp),
                enter = androidx.compose.animation.fadeIn(tween(200)) + androidx.compose.animation.scaleIn(tween(200), initialScale = 0.8f),
                exit = androidx.compose.animation.fadeOut(tween(160)) + androidx.compose.animation.scaleOut(tween(160), targetScale = 0.8f),
            ) {
                ToNewest(0, up = true) {
                    scope.launch {
                        // From far down, land near the top first, then glide the rest.
                        if (state.firstVisibleItemIndex > 60) state.scrollToItem(30)
                        state.animateScrollToItem(0)
                    }
                }
            }
        }
    }
}

/** How many places a grid readies ahead of where it's scrolling: four rows of three. */
private const val GRID_AHEAD = 12

/** The header while picking: how many, Select all (marked while every one is) and Cancel. */
@Composable
internal fun SelectingHeader(count: Int, all: Boolean, onAll: (Boolean) -> Unit, onCancel: () -> Unit) =
    Header(if (count == 0) "Select items" else "${count.grouped()} selected") {
        Row(
            Modifier.clip(Pill).clickable { onAll(!all) }.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PickMark(all)
            Spacer(Modifier.width(8.dp))
            Text("Select all", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        }
        Text(
            "Cancel", Modifier.clip(Pill).clickable(onClick = onCancel).padding(horizontal = 12.dp, vertical = 8.dp),
            fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground,
        )
    }

/** The full-width button at a grid's foot: solid accent, or white with red words for one that removes. */
@Composable
internal fun GridButton(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, danger: Boolean = false, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val ink by androidx.compose.animation.animateColorAsState(
        (if (danger) colors.danger else Color.White).copy(alpha = if (enabled) 1f else 0.4f), label = "grid button ink",
    )
    Row(
        modifier.fillMaxWidth().clip(Pill).background(if (danger) colors.panel else colors.accentFill).clickable(enabled = enabled, onClick = onClick).padding(vertical = 13.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(20.dp), tint = ink)
        Spacer(Modifier.size(8.dp))
        Text(label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = ink)
    }
}
