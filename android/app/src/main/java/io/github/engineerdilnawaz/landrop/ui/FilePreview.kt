package io.github.engineerdilnawaz.landrop.ui

import android.content.Context
import android.net.Uri
import io.github.engineerdilnawaz.landrop.core.Paired
import androidx.activity.compose.BackHandler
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

/** What LANDrop can show inside the app. Anything else is saved to Downloads instead. */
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
    // A file streamed to this phone is read from its sender, through this phone's own stream proxy.
    if (uri.startsWith("http")) java.net.URL(uri).openStream() else context.contentResolver.openInputStream(Uri.parse(uri))

/** A copy in the cache, for readers that need a real file (PDF, ZIP). */
suspend fun cacheCopy(context: Context, uri: String, name: String): File = withContext(Dispatchers.IO) {
    File(context.cacheDir, "open-${uri.hashCode()}-$name").also { f ->
        if (!f.exists()) openFile(context, uri)!!.use { input -> f.outputStream().use { input.copyTo(it) } }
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
            put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, (if (video) "Movies" else "Pictures") + "/LANDrop")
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
                    Preview.Table -> parseTable(readText(openFile(context, uri)!!), if (name.endsWith(".tsv", true)) '\t' else ',')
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
    val bytes = it.readNBytes(MAX_TEXT + 1)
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

private class Table(val head: List<String>, val rows: List<List<String>>, val more: Boolean)

private const val MAX_ROWS = 5_000

/** CSV as spreadsheets write it: quoted cells may hold the separator, quotes ("") and line breaks. */
private fun parseTable(text: String, sep: Char): Table {
    val rows = mutableListOf<List<String>>()
    var row = mutableListOf<String>()
    val cell = StringBuilder()
    var quoted = false
    var i = 0
    while (i < text.length && rows.size <= MAX_ROWS) {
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
    val columns = maxOf(t.head.size, t.rows.maxOfOrNull { it.size } ?: 0)
    // Each column as wide as its longest cell (in the first rows), within limits; the row number leads.
    val widths = remember(t) {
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
    val across = rememberScrollState()
    Column(Modifier.fillMaxSize().background(colors.panel).clickable(enabled = false) {}) {
        Header(
            name,
            subtitle = "%,d rows · %d columns".format(t.rows.size, columns) + if (t.more) " · first %,d".format(MAX_ROWS) else "",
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

/**
 * What's inside a zip, like a folder: its folders first, then its files with their sizes. A folder opens in place
 * (back comes out of it); a text or code file inside opens in the viewer, without unpacking the rest.
 */
@Composable
private fun ZipView(name: String, uri: String, items: List<ZipItem>, onSave: (() -> Unit)?, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    // A zip that's one folder (most are) opens straight into it.
    val root = remember(items) {
        val tops = items.map { it.path.substringBefore('/') }.filter { !it.startsWith("__MACOSX") && it != ".DS_Store" }.toSet()
        tops.singleOrNull()?.takeIf { top -> items.any { it.path.startsWith("$top/") } }.orEmpty()
    }
    var path by remember { mutableStateOf(root) }
    var open by remember { mutableStateOf<Snippet?>(null) }
    // Back climbs out of folders, and closes the zip from where it opened.
    val up = { if (path.length > root.length) path = path.substringBeforeLast('/', "") else onDismiss() }
    BackHandler(onBack = up)
    // Zips often list only files; their folders come from the paths.
    val here = remember(items, path) {
        val prefix = if (path.isEmpty()) "" else "$path/"
        val inside = items.filter { it.path.startsWith(prefix) && it.path != path && !it.path.startsWith("__MACOSX") && !it.path.endsWith(".DS_Store") }
        val folders = inside.map { it.path.removePrefix(prefix) }.filter { '/' in it }.map { it.substringBefore('/') }.toSet() +
            inside.filter { it.folder && '/' !in it.path.removePrefix(prefix) }.map { it.path.removePrefix(prefix) }
        val files = inside.filter { !it.folder && '/' !in it.path.removePrefix(prefix) }
        folders.sorted().map { ZipItem(prefix + it, true, 0, 0) } + files.sortedBy { it.path.lowercase() }
    }
    val files = items.filter { !it.folder }
    Column(Modifier.fillMaxSize().background(colors.panel).clickable(enabled = false) {}) {
        Header(
            if (path == root) name else path.substringAfterLast('/'),
            subtitle = if (path == root) "%,d files · %s unpacked".format(files.size, bytes(files.sumOf { it.size.coerceAtLeast(0) })) else name,
            back = up,
        ) { SaveButton(onSave) }
        if (here.isEmpty()) Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("Nothing in here", fontSize = 15.sp, color = colors.muted) }
        else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
            items(here, key = { it.path }) { e ->
                val short = e.path.substringAfterLast('/')
                val ext = short.substringAfterLast('.', "").uppercase().take(4).ifEmpty { "FILE" }
                Row(
                    Modifier.fillMaxWidth().clickable {
                        when {
                            e.folder -> path = e.path
                            previewOf(short) == Preview.Text -> scope.launch {
                                open = withContext(Dispatchers.IO) {
                                    runCatching { ZipFile(File(context.cacheDir, "open-${uri.hashCode()}-$name")).use { z -> textSnippet(short, readText(z.getInputStream(z.getEntry(e.path)))) } }.getOrNull()
                                }
                            }
                            else -> toaster.show("Save the zip to open $short")
                        }
                    }.padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(44.dp).clip(Squircle(12.dp)).background(if (e.folder) Color(0xFFF59E0B) else extColour(ext)), contentAlignment = Alignment.Center) {
                        if (e.folder) Icon(Ico.Folder, null, Modifier.size(22.dp), tint = Color.White)
                        else Text(ext, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(short, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            if (e.folder) "Folder" else bytes(e.size.coerceAtLeast(0)) + if (previewOf(short) == Preview.Text) " · tap to view" else "",
                            fontSize = 12.5.sp, color = colors.muted,
                        )
                    }
                    if (e.folder) Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
                }
            }
            item { Spacer(Modifier.navigationBarsPadding()) }
        }
    }
    open?.let { SnippetViewer(it) { open = null } }
}
