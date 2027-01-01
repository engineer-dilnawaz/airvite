package io.github.engineerdilnawaz.landrop.ui

import android.content.Context
import coil3.asImage
import coil3.size.pxOrElse
import io.github.engineerdilnawaz.landrop.core.still
import io.github.engineerdilnawaz.landrop.core.readAtMost
import androidx.compose.foundation.relocation.bringIntoViewRequester
import android.net.Uri
import androidx.compose.ui.graphics.asImageBitmap
import io.github.engineerdilnawaz.landrop.core.Paired
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.shape.CircleShape
import kotlinx.coroutines.sync.withLock
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.InputStream
import java.util.zip.ZipFile

/** What LANDrop can show inside the app. Anything else asks first: another app, or Downloads ([CantShowSheet]). */
enum class Preview { Pdf, Text, Table, Zip }

private val textExts = setOf(
    "txt", "log", "md", "markdown", "json", "xml", "yaml", "yml", "toml", "ini", "conf", "env", "properties", "gradle",
    "kt", "kts", "java", "swift", "js", "mjs", "ts", "tsx", "jsx", "py", "go", "rs", "c", "h", "cpp", "hpp", "cs", "rb",
    "php", "sh", "bash", "zsh", "sql", "html", "htm", "css", "scss", "dart", "lua", "r", "gitignore", "dockerfile",
)

fun previewOf(name: String): Preview? = when (val ext = name.substringAfterLast('.', name).lowercase()) {
    "pdf" -> Preview.Pdf
    "csv", "tsv" -> Preview.Table
    "zip" -> Preview.Zip
    in textExts -> Preview.Text
    else -> null
}

fun openFile(context: Context, uri: String): InputStream? =
    // A file streamed to this phone is read from its sender, through this phone's own stream proxy: given up on if it
    // stalls longer than the proxy waits on the sender, rather than waited on for ever.
    if (uri.startsWith("http")) (java.net.URL(uri).openConnection() as java.net.HttpURLConnection).run {
        instanceFollowRedirects = false
        connectTimeout = 8_000
        readTimeout = 45_000
        inputStream
    } else context.contentResolver.openInputStream(Uri.parse(uri))

/**
 * Where readers that need a real file (PDF, ZIP) read one from: itself when it's on this phone already, so a big one
 * isn't copied whole before it opens; else its copy in the cache (cacheCopy).
 */
fun openedAt(context: Context, uri: String, name: String): File =
    uri.takeIf { it.startsWith("file:") }?.let { Uri.parse(it).path }?.let(::File)?.takeIf { it.isFile }
        ?: File(context.cacheDir, "open-${uri.hashCode()}-$name")

/** The file to read, copied into the cache first only when it isn't on this phone (see openedAt). */
suspend fun cacheCopy(context: Context, uri: String, name: String): File = withContext(Dispatchers.IO) {
    openedAt(context, uri, name).also { f ->
        if (f.exists()) return@also
        // Written aside and moved in whole, so one cut short (its sender left, the app closed) isn't kept as the file.
        val part = File(f.path + ".part")
        try {
            openFile(context, uri)!!.use { input -> part.outputStream().use { input.copyTo(it) } }
            if (!part.renameTo(f)) throw java.io.IOException("Couldn't keep it")
        } finally {
            part.delete()
        }
    }
}

/**
 * A file that stays on its sender's device, read whole from there into the cache to look at here: never kept with the
 * chat's files or put in Downloads, and gone a day later or sooner when Android clears the cache. One read already is
 * used again. `progress` is called off the main thread.
 */
suspend fun peekFile(context: Context, url: String, id: String, name: String, size: Long, progress: (Float) -> Unit): File = withContext(Dispatchers.IO) {
    val dir = File(context.cacheDir, "peek").apply { mkdirs() }
    dir.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 86_400_000 }?.forEach { it.delete() }
    val f = File(dir, "$id-" + name.replace('/', '_'))
    if (size > 0 && f.length() == size) return@withContext f
    val part = File(dir, "$id.part")
    io.github.engineerdilnawaz.landrop.core.Net.getFrom(url, "", 0) { _, input ->
        part.outputStream().use { out ->
            val buffer = ByteArray(64 * 1024)
            var have = 0L
            var told = 0L
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                have += n
                if (have > size) error("more than it said")
                out.write(buffer, 0, n)
                if (have - told > size / 50 + 1) { told = have; progress(have.toFloat() / maxOf(size, 1)) }
            }
        }
    }
    if (part.length() != size || !part.renameTo(f)) { part.delete(); error("cut short") }
    f
}

/**
 * Saves a copy into the phone's Downloads, under its own name (Android adds a number if that's taken). Off the main
 * thread; says how it went.
 */
suspend fun saveToDownloads(context: Context, uri: String, name: String): Boolean = downloadTo(context, uri, name) != null

/** Saves a file into Downloads; where it went there, to open it from, or null when it couldn't be saved. */
suspend fun downloadTo(context: Context, uri: String, name: String): Uri? =
    intoDownloads(context, name) { out -> openFile(context, uri)!!.use { it.copyTo(out) } }

/**
 * Hands a file to the app the person picks for it, through Android's chooser. Chat files are kept under their ids, where
 * no other app can read them, so `write` first puts a copy under its own name in the cache the app shares files from.
 * The copy is made off the main thread; `onFail` says when it couldn't be.
 */
suspend fun openWithApp(context: Context, name: String, onFail: (String) -> Unit, write: (java.io.OutputStream) -> Unit) {
    val shared = withContext(Dispatchers.IO) {
        runCatching {
            val file = File(File(File(context.cacheDir, "share"), "open").apply { mkdirs() }, name.replace('/', '_'))
            file.outputStream().use(write)
            androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        }.getOrNull()
    } ?: return onFail("Couldn't open $name")
    // No type known (a file with no extension): any app that opens files may be offered.
    val mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "*/*"
    val view = android.content.Intent(android.content.Intent.ACTION_VIEW).setDataAndType(shared, mime).addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
    runCatching { context.startActivity(android.content.Intent.createChooser(view, "Open with").addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
        .onFailure { onFail("No app on this phone opens that") }
}

/**
 * What a tap on a file AirVite can't show asks: open it in another app on this phone, or save it to Downloads.
 * Nothing is copied anywhere until one is picked.
 */
@Composable
fun CantShowSheet(name: String, onDismiss: () -> Unit, onOpen: () -> Unit, onSave: () -> Unit) =
    Sheet(onDismiss, "AirVite can't show “$name”") {
        SheetItem("Open with another app", Ico.Share) { onDismiss(); onOpen() }
        SheetItem("Save to Downloads", Ico.Save) { onDismiss(); onSave() }
        SheetItem("Cancel", Ico.Close, onClick = onDismiss)
    }

/** Saves a long message as a .txt in Downloads, to attach where pasting that much isn't allowed. */
suspend fun saveTextToDownloads(context: Context, text: String, name: String): Boolean =
    intoDownloads(context, name) { it.write(text.toByteArray()) } != null

private suspend fun intoDownloads(context: Context, name: String, write: (java.io.OutputStream) -> Unit): Uri? = withContext(Dispatchers.IO) {
    runCatching {
        val resolver = context.contentResolver
        val mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"
        val values = android.content.ContentValues().apply {
            put(android.provider.MediaStore.Downloads.DISPLAY_NAME, name)
            put(android.provider.MediaStore.Downloads.MIME_TYPE, mime)
            put(android.provider.MediaStore.Downloads.IS_PENDING, 1)
        }
        val target = resolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!
        try {
            resolver.openOutputStream(target)!!.use(write)
            resolver.update(target, android.content.ContentValues().apply { put(android.provider.MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) {
            resolver.delete(target, null, null); throw e
        }
        target
    }.getOrNull()
}

/**
 * Saves a photo or video into the phone's Gallery, in its own LANDrop album (Pictures/LANDrop, Movies/LANDrop), under
 * its own name. Off the main thread; says how it went.
 */
suspend fun saveToGallery(context: Context, uri: String, name: String, video: Boolean): Boolean = withContext(Dispatchers.IO) {
    runCatching {
        val resolver = context.contentResolver
        val ext = name.substringAfterLast('.', "").lowercase()
        val mime = resolver.getType(android.net.Uri.parse(uri))?.takeIf { it.startsWith(if (video) "video/" else "image/") }
            ?: android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
            ?: if (video) "video/mp4" else "image/jpeg"
        val store = if (video) android.provider.MediaStore.Video.Media.EXTERNAL_CONTENT_URI else android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val values = android.content.ContentValues().apply {
            put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(android.provider.MediaStore.MediaColumns.MIME_TYPE, mime)
            put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, (if (video) "Movies" else "Pictures") + "/AirVite")
            put(android.provider.MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val target = resolver.insert(store, values)!!
        try {
            openFile(context, uri)!!.use { input -> resolver.openOutputStream(target)!!.use { input.copyTo(it) } }
            resolver.update(target, android.content.ContentValues().apply { put(android.provider.MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) {
            resolver.delete(target, null, null); throw e
        }
    }.isSuccess
}

/** A text, code, table or zip file, open full screen over the chat. Its save button puts a copy in Downloads. */
@Composable
fun FilePreview(name: String, uri: String, kind: Preview, onSave: (() -> Unit)?, onDismiss: () -> Unit) {
    BackHandler(onBack = onDismiss)
    val context = LocalContext.current
    // Read off the main thread; a big text file shows its first megabyte.
    val loaded by produceState<Any?>(null, uri) {
        value = withContext(Dispatchers.IO) {
            runCatching {
                when (kind) {
                    Preview.Text -> textSnippet(name, readText(openFile(context, uri)!!))
                    Preview.Table -> readTable(openFile(context, uri)!!, if (name.endsWith(".tsv", true)) '\t' else ',')
                    Preview.Zip -> ZipFile(cacheCopy(context, uri, name)).use { zip -> zip.entries().toList().map { ZipItem(it.name.trimEnd('/'), it.isDirectory, it.size, it.compressedSize) } }
                    Preview.Pdf -> Unit
                }
            }.getOrElse { Failed }
        }
    }
    when (val l = loaded) {
        is Snippet -> SnippetViewer(l, onSave = onSave, onDismiss = onDismiss)
        is Table -> TableView(name, l, onSave, onDismiss)
        is List<*> -> @Suppress("UNCHECKED_CAST") ZipView(name, uri, l as List<ZipItem>, onSave, onDismiss)
        else -> Column(Modifier.fillMaxSize().background(colors.panel).clickable(enabled = false) {}) {
            Header(name, subtitle = if (l == Failed) "Couldn't open it" else "Opening…", back = onDismiss) { SaveButton(onSave) }
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (l == Failed) Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("This file couldn't be read here", fontSize = 15.sp, color = colors.muted)
                    Spacer(Modifier.height(16.dp))
                    if (onSave != null) FilledAction("Save to Downloads", onClick = onSave)
                } else CircularProgressIndicator(Modifier.size(28.dp), color = colors.accent, strokeWidth = 2.5.dp)
            }
        }
    }
}

private object Failed

/** Nothing for a file that's only picked to send: it's on this phone already. */
@Composable
private fun SaveButton(onSave: (() -> Unit)?) { if (onSave != null) IconButton(onClick = onSave) { Icon(Ico.Save, "Save to Downloads", Modifier.size(22.dp), tint = colors.muted) } }

private const val MAX_TEXT = 1_000_000

private fun readText(input: InputStream): String = input.use {
    val bytes = it.readAtMost(MAX_TEXT + 1)
    val text = String(bytes, 0, minOf(bytes.size, MAX_TEXT), Charsets.UTF_8)
    if (bytes.size > MAX_TEXT) text.substringBeforeLast('\n') + "\n\n… the rest is in the file; save it to see all of it" else text
}

/** A file's words as the code viewer's snippet: JSON as its tree, Markdown formatted, the rest as code in its language. */
private fun textSnippet(name: String, text: String): Snippet {
    val ext = name.substringAfterLast('.', "").lowercase()
    val t = text.replace("\r\n", "\n")
    // What a file holds decides this, not what it's called: a .txt or .log of JSON opens as its tree too. A file
    // too big to show whole ends mid-document, so it won't parse and falls back to its words.
    if (ext != "md" && ext != "markdown") jsonSnippet(name, t)?.let { return it }
    return when (ext) {
        "json" -> Snippet(SnippetKind.Code, "JSON", name, t, "json")
        "md", "markdown" -> Snippet(SnippetKind.Markdown, "Markdown", name, t, "markdown")
        // Text that looks like JSON but doesn't parse still reads best with JSON's colours.
        "txt", "log", "env", "conf", "ini", "properties" ->
            Snippet(SnippetKind.Code, "Text", name, t, "json".takeIf { t.trimStart().firstOrNull() in setOf('{', '[') })
        else -> Snippet(SnippetKind.Code, ext.uppercase(), name, t, ext)
    }
}

/**
 * Words too long to be a message, written to a file so they can go as one instead: a whole API response or log
 * pasted in still arrives, opens in the viewer and can be saved. JSON is named so, so it opens as its tree.
 */
suspend fun textAsFile(context: Context, text: String): Paired.Pick = withContext(Dispatchers.IO) {
    val json = jsonSnippet("", text) != null
    // Its own short name: a stamp in it only makes a bubble unreadable, and the chat already shows the time.
    // The copy it is sent from is kept apart, so a second paste doesn't land on the first still going out.
    val name = "Pasted text.${if (json) "json" else "txt"}"
    val file = File(context.cacheDir, "pasted-${System.currentTimeMillis()}-$name").apply { writeText(text) }
    Paired.Pick(Uri.fromFile(file).toString(), name, file.length(), if (json) "application/json" else "text/plain", null, null)
}

/**
 * Puts a picture from a chat on the clipboard, to paste into any app. A chat file is kept under its message's id,
 * which tells another app nothing about it, so a copy under a proper name goes in the cache for that app to read.
 */
suspend fun copyPicture(context: Context, id: String, uri: String, mime: String?, name: String?): Boolean = withContext(Dispatchers.IO) {
    runCatching {
        // Types every app can read go as they are. Anything else (HEIC, AVIF, an unknown type) becomes a real JPEG:
        // named .jpg but not one inside, WhatsApp turns it down as "not a photo".
        val ext = when (mime?.lowercase()) {
            "image/jpeg", "image/jpg" -> "jpg"
            "image/png" -> "png"
            "image/gif" -> "gif"
            "image/webp" -> "webp"
            else -> null
        }
        val dir = File(File(context.cacheDir, "share"), id).apply { mkdirs() }
        val file = File(dir, "${name?.substringBeforeLast('.')?.ifBlank { null } ?: "Picture"}.${ext ?: "jpg"}")
        if (ext != null) context.contentResolver.openInputStream(Uri.parse(uri))!!.use { from -> file.outputStream().use { from.copyTo(it) } }
        else {
            val bitmap = android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(context.contentResolver, Uri.parse(uri))) { d, _, _ ->
                d.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
            }
            file.outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 92, it) }
            bitmap.recycle()
        }
        val shared = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        val clips = context.getSystemService(android.content.ClipboardManager::class.java)!!
        clips.setPrimaryClip(android.content.ClipData.newUri(context.contentResolver, file.name, shared))
        true
    }.getOrDefault(false)
}

/** The file read as JSON, laid out for its tree; null when it isn't JSON after all. */
private fun jsonSnippet(name: String, text: String): Snippet? {
    val s = text.trim()
    if (!s.startsWith("{") && !s.startsWith("[")) return null
    return runCatching {
        val laid = (if (s.startsWith("[")) org.json.JSONArray(s).toString(2) else org.json.JSONObject(s).toString(2)).replace("\\/", "/")
        Snippet(SnippetKind.Json, "JSON", name, laid, "json")
    }.getOrNull()
}

// ---------- Tables (CSV, TSV) ----------

/** [more]: more rows than are shown; [cut]: only the file's first megabyte was read, the rest is in the file. */
internal data class Table(val head: List<String>, val rows: List<List<String>>, val more: Boolean, val cut: Boolean = false)

internal const val MAX_ROWS = 5_000
private const val TABLE_REST = "… the rest is in the file; save it to see all of it"

/** The start of a table file, as the laptop reads it (table.ts readTable): a file cut short loses its last, partial line. */
internal fun readTable(input: InputStream, sep: Char): Table = input.use {
    val bytes = it.readAtMost(MAX_TEXT + 1)
    val cut = bytes.size > MAX_TEXT
    val text = String(bytes, 0, minOf(bytes.size, MAX_TEXT), Charsets.UTF_8)
    parseTable(if (cut) text.substringBeforeLast('\n') else text, sep).copy(cut = cut)
}

/** CSV as spreadsheets write it: quoted cells may hold the separator, quotes ("") and line breaks. Rows with nothing in them are left out. */
internal fun parseTable(source: String, sep: Char): Table {
    // A byte-order mark isn't part of the first heading (the laptop's TextDecoder drops it too).
    val text = source.removePrefix("\uFEFF")
    val rows = mutableListOf<List<String>>()
    var row = mutableListOf<String>()
    val cell = StringBuilder()
    var quoted = false
    var i = 0
    // The heading, the rows shown and one more, to know there are more.
    while (i < text.length && rows.size <= MAX_ROWS + 1) {
        val c = text[i]
        when {
            quoted && c == '"' && text.getOrNull(i + 1) == '"' -> { cell.append('"'); i++ }
            c == '"' -> quoted = !quoted
            !quoted && c == sep -> { row += cell.toString(); cell.clear() }
            !quoted && (c == '\n' || c == '\r') -> {
                if (c == '\r' && text.getOrNull(i + 1) == '\n') i++
                row += cell.toString(); cell.clear(); rows += row; row = mutableListOf()
            }
            else -> cell.append(c)
        }
        i++
    }
    if (cell.isNotEmpty() || row.isNotEmpty()) { row += cell.toString(); rows += row }
    val all = rows.filter { r -> r.any { it.isNotBlank() } }
    return Table(all.firstOrNull().orEmpty(), all.drop(1).take(MAX_ROWS), all.size - 1 > MAX_ROWS)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TableView(name: String, t: Table, onSave: (() -> Unit)?, onDismiss: () -> Unit) {
    BackHandler(onBack = onDismiss)
    val columns = maxOf(t.head.size, t.rows.maxOfOrNull { it.size } ?: 0)
    // Each column as wide as its longest cell (in the first rows), within limits; the row number leads.
    val natural = remember(t) {
        List(columns) { c ->
            val longest = (listOf(t.head) + t.rows.take(200)).maxOf { it.getOrNull(c)?.length ?: 0 }
            (longest * 8 + 28).coerceIn(72, 260).dp
        }
    }
    // A column of numbers lines up on the right, its heading too, as in a spreadsheet.
    val numeric = remember(t) {
        List(columns) { c ->
            val cells = t.rows.take(200).mapNotNull { it.getOrNull(c)?.trim()?.takeIf(String::isNotEmpty) }
            cells.isNotEmpty() && cells.count { it.replace(",", "").toDoubleOrNull() != null } * 10 >= cells.size * 8
        }
    }
    val numberWidth = (t.rows.size.toString().length * 9 + 24).dp
    // Narrower than the screen: its columns widen in step to fill it, so it never sits in a corner.
    val screen = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp.dp
    val widths = remember(natural, screen) {
        val total = natural.fold(0.dp) { a, w -> a + w } + numberWidth + 12.dp
        if (total >= screen || natural.isEmpty()) natural else natural.map { it * (1f + (screen - total) / (total - numberWidth - 12.dp)) }
    }
    val across = rememberScrollState()
    Column(Modifier.fillMaxSize().background(colors.panel).clickable(enabled = false) {}) {
        Header(
            name,
            subtitle = "%,d %s · %d %s".format(t.rows.size, if (t.rows.size == 1) "row" else "rows", columns, if (columns == 1) "column" else "columns") + if (t.more) " · first %,d".format(MAX_ROWS) else "",
            back = onDismiss,
        ) { SaveButton(onSave) }
        LazyColumn(Modifier.fillMaxSize().horizontalScroll(across), contentPadding = PaddingValues(bottom = 24.dp)) {
            // The header row stays on top while the rows scroll under it.
            stickyHeader {
                TableRow(t.head, widths, numeric, numberWidth, null, Modifier.background(colors.field), head = true)
            }
            itemsIndexed(t.rows) { i, r ->
                TableRow(r, widths, numeric, numberWidth, i + 1, if (i % 2 == 1) Modifier.background(colors.field.copy(alpha = 0.45f)) else Modifier)
            }
            if (t.cut) item { Text(TABLE_REST, Modifier.padding(horizontal = 12.dp, vertical = 12.dp), fontSize = 13.5.sp, color = colors.muted) }
            item { Spacer(Modifier.navigationBarsPadding()) }
        }
    }
}

@Composable
private fun TableRow(cells: List<String>, widths: List<Dp>, numeric: List<Boolean>, numberWidth: Dp, number: Int?, modifier: Modifier, head: Boolean = false) {
    Row(modifier.height(40.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            number?.toString().orEmpty(), Modifier.width(numberWidth).padding(start = 12.dp, end = 8.dp),
            fontSize = 12.sp, color = colors.muted, fontFamily = FontFamily.Monospace, maxLines = 1,
        )
        widths.forEachIndexed { c, w ->
            val v = cells.getOrNull(c).orEmpty()
            Text(
                v, Modifier.width(w).padding(horizontal = 10.dp),
                fontSize = 13.5.sp, fontWeight = if (head) FontWeight.SemiBold else FontWeight.Normal,
                color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis,
                textAlign = if (numeric[c]) androidx.compose.ui.text.style.TextAlign.End else androidx.compose.ui.text.style.TextAlign.Start,
            )
        }
        Spacer(Modifier.width(12.dp))
    }
}

// ---------- Zip ----------

private class ZipItem(val path: String, val folder: Boolean, val size: Long, val packed: Long)

/** What kind of file a name is, as a zip's contents are counted and labelled. */
private enum class ZipKind(val one: String, val many: String) {
    Photo("Photo", "Photos"), Video("Video", "Videos"), Audio("Audio", "Audio"), Document("Document", "Documents"),
    Code("Code", "Code"), Archive("Archive", "Archives"), Other("File", "Other"),
}

/** How a zip's files are ordered: by name, kind or size, each either way (named as the Sort sheet says it). */
private enum class ZipSort(val label: String, val up: String, val down: String) {
    Name("Name", "A to Z", "Z to A"), Kind("Kind", "Photos first", "Other first"), Size("Size", "Smallest first", "Largest first"),
}

/** Whether a file's name says it's a song or a recording. */
internal fun isSoundName(name: String) = kindOf(name) == ZipKind.Audio

private fun kindOf(name: String): ZipKind = when (name.substringAfterLast('.', "").lowercase()) {
    "jpg", "jpeg", "png", "gif", "webp", "heic", "bmp", "avif", "svg" -> ZipKind.Photo
    "mp4", "mov", "mkv", "webm", "avi", "3gp", "m4v" -> ZipKind.Video
    "mp3", "m4a", "aac", "wav", "flac", "ogg", "opus" -> ZipKind.Audio
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "tsv", "txt", "md", "rtf", "pages", "numbers", "key" -> ZipKind.Document
    "zip", "rar", "7z", "tar", "gz" -> ZipKind.Archive
    else -> if (previewOf(name) == Preview.Text) ZipKind.Code else ZipKind.Other
}

private val ZipKind.icon @Composable get() = when (this) {
    ZipKind.Photo -> Ico.Gallery; ZipKind.Video -> Ico.Video; ZipKind.Audio -> Ico.Music; ZipKind.Archive -> Ico.Folder
    else -> Ico.Document
}

/** Whether a file inside a zip opens here: a picture, a video, audio, a PDF, text, code or a table. */
private fun opensInZip(name: String) = kindOf(name).let { it == ZipKind.Photo || it == ZipKind.Video || it == ZipKind.Audio } ||
    previewOf(name).let { it == Preview.Text || it == Preview.Table || it == Preview.Pdf }

/**
 * What's inside a zip, like a folder: at its top, what it holds at a glance (how many files and folders, how big,
 * and of what kinds); then its folders, then its files, pictures shown as themselves. A folder opens in place (back
 * comes out of it); a picture, PDF, text, code or table inside opens here, without unpacking the rest.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ZipView(name: String, uri: String, items: List<ZipItem>, onSave: (() -> Unit)?, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val zipFile = remember(uri, name) { openedAt(context, uri, name) }
    val junk = { p: String -> p.startsWith("__MACOSX") || p.endsWith(".DS_Store") }
    // A zip that's one folder (most are) opens straight into it.
    val root = remember(items) {
        val tops = items.map { it.path.substringBefore('/') }.filter { !junk(it) }.toSet()
        tops.singleOrNull()?.takeIf { top -> items.any { it.path.startsWith("$top/") } }.orEmpty()
    }
    var path by remember { mutableStateOf(root) }
    var open by remember { mutableStateOf<Snippet?>(null) }
    var table by remember { mutableStateOf<Pair<String, Table>?>(null) }
    var pdf by remember { mutableStateOf<Pair<String, File>?>(null) }
    var picture by remember { mutableStateOf<MediaItem?>(null) }
    var sound by remember { mutableStateOf<Pair<io.github.engineerdilnawaz.landrop.core.Message, Attach.Audio>?>(null) }
    // Its songs play here, wherever it was opened from; closing it stops them.
    val player = rememberPlayer()
    /** A file inside AirVite can't show, tapped: it asks what to do with it. */
    var asking by remember { mutableStateOf<ZipItem?>(null) }
    // A kind's chip tapped: every file of that kind in the whole zip, folders aside.
    var only by remember { mutableStateOf<ZipKind?>(null) }
    var sortBy by remember { mutableStateOf(ZipSort.Name) }
    var descending by remember { mutableStateOf(false) }
    var sorting by remember { mutableStateOf(false) }
    // Back leaves a kind first, then climbs out of folders, and closes the zip from where it opened.
    val up = { if (only != null) only = null else if (path.length > root.length) path = path.substringBeforeLast('/', "") else onDismiss() }
    BackHandler(onBack = up)
    val files = remember(items) { items.filter { !it.folder && !junk(it.path) } }
    // Zips often list only files; their folders come from the paths.
    val here = remember(items, path, only, sortBy, descending) {
        val leaf = { e: ZipItem -> e.path.substringAfterLast('/').lowercase() }
        val order = when (sortBy) {
            ZipSort.Name -> compareBy(leaf)
            ZipSort.Kind -> compareBy<ZipItem>({ kindOf(leaf(it)).ordinal }, leaf)
            ZipSort.Size -> compareBy<ZipItem>({ it.size }, leaf)
        }.let { if (descending) it.reversed() else it }
        only?.let { kind -> return@remember files.filter { kindOf(leaf(it)) == kind }.sortedWith(order) }
        val prefix = if (path.isEmpty()) "" else "$path/"
        val inside = items.filter { it.path.startsWith(prefix) && it.path != path && !junk(it.path) }
        val folders = inside.map { it.path.removePrefix(prefix) }.filter { '/' in it }.map { it.substringBefore('/') }.toSet() +
            inside.filter { it.folder && '/' !in it.path.removePrefix(prefix) }.map { it.path.removePrefix(prefix) }
        val shown = inside.filter { !it.folder && '/' !in it.path.removePrefix(prefix) }
        // Folders first, by name (Z to A too when names are), then its files in the order picked.
        folders.sortedBy { it.lowercase() }.let { if (descending && sortBy == ZipSort.Name) it.reversed() else it }.map { ZipItem(prefix + it, true, 0, 0) } +
            shown.sortedWith(order)
    }
    /** One file inside, unpacked into the cache to open. */
    suspend fun unpack(e: ZipItem): File = unpackZipEntry(context, zipFile, e.path, e.size)
    fun openEntry(e: ZipItem) {
        val short = e.path.substringAfterLast('/')
        scope.launch {
            runCatching {
                when {
                    kindOf(short) == ZipKind.Photo -> unpack(e).let { f ->
                        picture = MediaItem(e.path, e.path.hashCode(), 1f, null, short.endsWith(".gif", true), short, 0L, "In $name", android.net.Uri.fromFile(f).toString())
                    }
                    kindOf(short) == ZipKind.Video -> unpack(e).let { f ->
                        picture = MediaItem(e.path, e.path.hashCode(), 16f / 9f, 0, false, short, 0L, "In $name", android.net.Uri.fromFile(f).toString())
                    }
                    kindOf(short) == ZipKind.Audio -> unpack(e).let { f ->
                        sound = io.github.engineerdilnawaz.landrop.core.Message("zip:" + e.path, "", "", "In $name", 0L, null, null, delivered = true) to
                            Attach.Audio(short, 0, e.size, android.net.Uri.fromFile(f).toString())
                    }
                    previewOf(short) == Preview.Pdf -> pdf = short to unpack(e)
                    previewOf(short) == Preview.Table -> table = short to withContext(Dispatchers.IO) {
                        readTable(unpack(e).inputStream(), if (short.endsWith(".tsv", true)) '\t' else ',')
                    }
                    else -> open = withContext(Dispatchers.IO) { textSnippet(short, readText(unpack(e).inputStream())) }
                }
            }.onFailure { toaster.show("Couldn't open $short", alert = true) }
        }
    }
    Column(Modifier.fillMaxSize().background(colors.panel).clickable(enabled = false) {}) {
        // Inside a folder: where, as a trail from the zip; each part goes straight back there.
        val opened = path.removePrefix(root).trim('/').split('/').filter { it.isNotEmpty() }
        Header(
            if (path == root) name else path.substringAfterLast('/'),
            subtitle = "Zip file",
            back = up,
            trail = if (path == root) null else ({
                PathTrail(listOf(name) + opened.dropLast(1)) { i -> path = (listOf(root).filter { it.isNotEmpty() } + opened.take(i)).joinToString("/") }
            }),
        ) { SaveButton(onSave) }
        val list = androidx.compose.foundation.lazy.rememberLazyListState()
        // Another kind or order picked while scrolled down: its first is right under the chips, not somewhere above.
        androidx.compose.runtime.LaunchedEffect(only, sortBy, descending) {
            // At the top, the chips' row (after the summary); in a folder, its first row.
            val first = if (path == root) 1 else 0
            if (list.firstVisibleItemIndex > first) list.scrollToItem(first)
        }
        Box(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(bottom = 88.dp)) {
            if (path == root) {
                item(key = "summary") { ZipSummary(files) }
                // Its kinds stay under the top bar as it all scrolls, as a chat's Media and Files tabs do.
                stickyHeader(key = "kinds") { ZipKinds(files, only) { only = if (only == it) null else it } }
            }
            if (here.isEmpty()) item { Box(Modifier.fillMaxWidth().padding(top = 80.dp), contentAlignment = Alignment.Center) { Text("Nothing in here", fontSize = 15.sp, color = colors.muted) } }
            items(here, key = { it.path }) { e ->
                val short = e.path.substringAfterLast('/')
                val opens = !e.folder && opensInZip(short)
                val count = if (e.folder) items.count { !it.folder && it.path.startsWith(e.path + "/") && !junk(it.path) } else 0
                Row(
                    Modifier.fillMaxWidth().clickable {
                        when {
                            e.folder -> path = e.path
                            opens -> openEntry(e)
                            else -> asking = e
                        }
                    }.padding(horizontal = 16.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
                        when {
                            e.folder -> Box(Modifier.size(46.dp).clip(Squircle(13.dp)).background(Color(0xFFF59E0B).copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
                                Icon(Ico.Folder, null, Modifier.size(24.dp), tint = Color(0xFFB45309))
                            }
                            kindOf(short) == ZipKind.Photo || kindOf(short) == ZipKind.Video -> ZipThumb(zipFile, e, video = kindOf(short) == ZipKind.Video)
                            else -> short.substringAfterLast('.', "").uppercase().take(4).ifEmpty { "FILE" }.let { ext -> DocPage(extColour(ext), Color.White, ext, 38.dp) }
                        }
                    }
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(short, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            if (e.folder) (if (count == 1) "1 file" else "%,d files".format(count))
                            // One kind from all over the zip: which folder each is in.
                            else "${kindOf(short).one} · ${bytes(e.size.coerceAtLeast(0))}" + (e.path.substringBeforeLast('/', "").removePrefix(root).trim('/').takeIf { only != null && it.isNotEmpty() }?.let { " · $it" } ?: ""),
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                            fontSize = 12.5.sp, color = colors.muted,
                        )
                    }
                    when {
                        e.folder -> Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
                        opens -> Icon(Ico.Eye, "Open", Modifier.size(20.dp), tint = colors.muted)
                    }
                }
            }
            item { Spacer(Modifier.navigationBarsPadding()) }
        }
        // The order, floating at the foot as an album's filter does: what it's sorted by named once it isn't by name.
        Row(
            Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 16.dp).clip(Pill).background(colors.accentFill)
                .clickable { sorting = true }.padding(horizontal = 22.dp, vertical = 13.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.Sort, null, Modifier.size(20.dp), tint = Color.White)
            Spacer(Modifier.size(8.dp))
            Text(if (sortBy == ZipSort.Name && !descending) "Sort" else "Sort · ${sortBy.label}", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
        }
        }
    }
    if (sorting) Sheet({ sorting = false }, "Sort by") {
        for (s in ZipSort.entries) RadioRow(s.label, null, sortBy == s) { sortBy = s; sorting = false }
        Text("Order", Modifier.padding(start = 20.dp, top = 12.dp, bottom = 4.dp), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.muted)
        RadioRow(sortBy.up, null, !descending) { descending = false; sorting = false }
        RadioRow(sortBy.down, null, descending) { descending = true; sorting = false }
    }
    open?.let { SnippetViewer(it) { open = null } }
    table?.let { (n, t) -> TableView(n, t, null) { table = null } }
    pdf?.let { (n, f) -> PdfReader(n, f) { pdf = null } }
    picture?.let { MediaViewer(listOf(it), 0, canSave = false, canCopy = false) { picture = null } }
    sound?.let { (m, a) -> androidx.compose.runtime.CompositionLocalProvider(LocalPlayer provides player) { AudioScreen(m, a) { player.stop(); sound = null } } }
    asking?.let { e ->
        val short = e.path.substringAfterLast('/')
        // Only that one file comes out of the zip, and only once an action is picked.
        val unpackTo: (java.io.OutputStream) -> Unit = { out -> ZipFile(zipFile).use { z -> z.getInputStream(z.getEntry(e.path)).use { it.copyTo(out) } } }
        CantShowSheet(
            short, onDismiss = { asking = null },
            onOpen = { scope.launch { openWithApp(context, short, { toaster.show(it, alert = true) }, unpackTo) } },
            onSave = { scope.launch { if (intoDownloads(context, short, unpackTo) != null) toaster.show("Saved $short to Downloads") else toaster.show("Couldn't save $short", alert = true) } },
        )
    }
}

/** A zip's contents at a glance: how many files and folders, and how big unpacked and zipped (its kinds are ZipKinds). */
@Composable
private fun ZipSummary(files: List<ZipItem>) {
    val folders = files.flatMap { f -> f.path.split('/').dropLast(1).runningReduce { a, b -> "$a/$b" } }.toSet().size
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).clip(Squircle(20.dp)).background(colors.field).padding(vertical = 16.dp)) {
        Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            DocPage(extColour("ZIP"), Color.White, "ZIP", 46.dp)
            Spacer(Modifier.width(16.dp))
            Column {
                Text(
                    (if (files.size == 1) "1 file" else "%,d files".format(files.size)) + if (folders > 0) " · " + (if (folders == 1) "1 folder" else "${folders.grouped()} folders") else "",
                    fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    "${bytes(files.sumOf { it.size.coerceAtLeast(0) })} unpacked · ${bytes(files.sumOf { it.packed.coerceAtLeast(0) })} zipped",
                    fontSize = 13.sp, color = colors.muted,
                )
            }
        }
    }
}

/** How many of each kind a zip holds, a chip each; a tap shows only that kind, from all over the zip, and again everything. */
@Composable
private fun ZipKinds(files: List<ZipItem>, only: ZipKind?, onKind: (ZipKind) -> Unit) {
    val kinds = remember(files) { files.groupingBy { kindOf(it.path.substringAfterLast('/')) }.eachCount().entries.sortedBy { it.key.ordinal } }
    if (kinds.isEmpty()) return
    // Scrolled, the chips run to the screen's edges; at rest they line up with the card above.
    Row(
        Modifier.fillMaxWidth().background(colors.panel).horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(8.dp),
    ) {
        for ((kind, n) in kinds) {
            // The one on, wholly in sight: a chip half off the edge, tapped, comes all the way in.
            val bring = remember { androidx.compose.foundation.relocation.BringIntoViewRequester() }
            androidx.compose.runtime.LaunchedEffect(only == kind) { if (only == kind) bring.bringIntoView() }
            Row(
                Modifier.bringIntoViewRequester(bring).clip(Pill).background(if (only == kind) colors.accentFill else colors.field).clickable { onKind(kind) }.padding(horizontal = 12.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(kind.icon, null, Modifier.size(15.dp), tint = if (only == kind) Color.White else colors.muted)
                Spacer(Modifier.width(6.dp))
                Text("${n.grouped()} ${if (n == 1) kind.one else kind.many}", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = if (only == kind) Color.White else colors.foreground)
            }
        }
    }
}

/**
 * A photo, drawing or video in a zip, small: drawn by the app's image loader from the zip itself (ZipEntryFetcher), so
 * each is made once and shown at once again however its list is filtered, sorted or left and come back to.
 */
@Composable
private fun ZipThumb(zip: File, e: ZipItem, video: Boolean) {
    val context = LocalContext.current
    val request = remember(zip, e.path) { coil3.request.ImageRequest.Builder(context).data(ZipEntryRef(zip, e.path, e.size)).size(160)
        // As near that size as it comes (a video's frame keeps its shape): kept and used again, not made again.
        .precision(coil3.size.Precision.INEXACT).build() }
    var drawn by remember(zip, e.path) { mutableStateOf(false) }
    Box(Modifier.size(46.dp).clip(Squircle(13.dp)).background(colors.field), contentAlignment = Alignment.Center) {
        if (!drawn) Icon(if (video) Ico.Video else Ico.Gallery, null, Modifier.size(20.dp), tint = colors.muted)
        coil3.compose.AsyncImage(
            request, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop,
            onSuccess = { drawn = true },
        )
        if (video && drawn) Box(Modifier.size(22.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
            PlayMark(false, Color.White, 9.dp)
        }
    }
}

/** One file in a zip, as the image loader asks for it: its zip, where in it, and how big (so a changed one is read again). */
data class ZipEntryRef(val zip: File, val path: String, val size: Long)

/**
 * One file inside a zip, unpacked into the cache to open (or for a video's frame): once, and kept for next time. Written
 * aside and moved in whole, so a thumbnail and an open at once never leave half a file.
 */
suspend fun unpackZipEntry(context: Context, zip: File, path: String, size: Long): File = withContext(Dispatchers.IO) {
    File(context.cacheDir, "zip-${zip.path.hashCode()}-" + path.replace('/', '_')).also { out ->
        if (out.length() == size) return@also
        val part = File.createTempFile("zip-", ".part", context.cacheDir)
        try {
            ZipFile(zip).use { z -> z.getInputStream(z.getEntry(path)).use { i -> part.outputStream().use { i.copyTo(it) } } }
            if (!part.renameTo(out)) throw java.io.IOException("Couldn't keep it")
        } finally { part.delete() }
    }
}

/**
 * The image loader's way into a zip (registered in LanDropApp): a photo or drawing read from it as it is; a video's
 * frame taken from a copy unpacked aside and deleted at once (one at a time: a fast scroll doesn't unpack a dozen at
 * once), so only its small picture is kept, in memory.
 */
class ZipEntryFetcher(private val e: ZipEntryRef, private val options: coil3.request.Options) : coil3.fetch.Fetcher {
    override suspend fun fetch(): coil3.fetch.FetchResult {
        val ext = e.path.substringAfterLast('.', "").lowercase()
        val mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: if (ext == "svg") "image/svg+xml" else null
        if (mime?.startsWith("video/") == true) {
            val side = maxOf(options.size.width.pxOrElse { 160 }, options.size.height.pxOrElse { 160 })
            val frame = frames.withLock {
                withContext(Dispatchers.IO) {
                    val copy = File.createTempFile("zip-frame-", ".tmp", options.context.cacheDir)
                    try {
                        ZipFile(e.zip).use { z -> z.getInputStream(z.getEntry(e.path)).use { i -> copy.outputStream().use { i.copyTo(it) } } }
                        android.media.MediaMetadataRetriever().run { try { setDataSource(copy.path); still(side, side) } finally { release() } }
                    } finally { copy.delete() }
                }
            } ?: error("No frame")
            // Not "sampled": nothing sharper is ever made here, so the loader keeps using this one rather than asking again.
            return coil3.fetch.ImageFetchResult(frame.asImage(), isSampled = false, dataSource = coil3.decode.DataSource.DISK)
        }
        val bytes = withContext(Dispatchers.IO) { ZipFile(e.zip).use { z -> z.getInputStream(z.getEntry(e.path)).use { it.readBytes() } } }
        return coil3.fetch.SourceFetchResult(coil3.decode.ImageSource(okio.Buffer().write(bytes), okio.FileSystem.SYSTEM), mime, coil3.decode.DataSource.DISK)
    }

    class Factory : coil3.fetch.Fetcher.Factory<ZipEntryRef> {
        override fun create(data: ZipEntryRef, options: coil3.request.Options, imageLoader: coil3.ImageLoader) = ZipEntryFetcher(data, options)
    }

    /** Kept in memory by zip, place and size. */
    class Keyer : coil3.key.Keyer<ZipEntryRef> {
        override fun key(data: ZipEntryRef, options: coil3.request.Options) = "zip:${data.zip.path}:${data.path}:${data.size}"
    }

    private companion object { val frames = kotlinx.coroutines.sync.Mutex() }
}
