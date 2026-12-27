package io.github.engineerdilnawaz.landrop.ui

import android.net.Uri
import android.provider.DocumentsContract
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** One thing inside a folder. */
private class Entry(val id: String, val name: String, val folder: Boolean, val size: Long, val mime: String)

/**
 * A folder sent from this phone, opened in LANDrop like the laptop's folder view: its folders first, then its files,
 * each with its type and size. A folder opens in place (back comes out of it); a file opens in the app for its kind.
 */
@Composable
fun FolderBrowser(tree: String, name: String, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val treeUri = remember(tree) { Uri.parse(tree) }
    // Where you are: the folder itself, then each folder opened inside it.
    var path by remember(tree) { mutableStateOf(listOf(DocumentsContract.getTreeDocumentId(treeUri) to name)) }
    BackHandler { if (path.size > 1) path = path.dropLast(1) else onDismiss() }
    val here = path.last()
    val entries by produceState<List<Entry>?>(null, here.first) {
        value = null
        value = withContext(Dispatchers.IO) {
            runCatching {
                val children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, here.first)
                val cols = arrayOf(
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE,
                )
                context.contentResolver.query(children, cols, null, null, null)?.use { c ->
                    buildList {
                        while (c.moveToNext()) {
                            val mime = c.getString(2) ?: ""
                            add(Entry(c.getString(0), c.getString(1) ?: "", mime == DocumentsContract.Document.MIME_TYPE_DIR, if (c.isNull(3)) 0L else c.getLong(3), mime))
                        }
                    }
                }.orEmpty().sortedWith(compareBy<Entry>({ !it.folder }, { it.name.lowercase() }))
            }.getOrDefault(emptyList())
        }
    }

    Column(Modifier.fillMaxSize().background(colors.panel).clickable(interactionSource = null, indication = null) {}) {
        val list = entries
        val folders = list?.count { it.folder } ?: 0
        val files = (list?.size ?: 0) - folders
        Header(
            here.second,
            subtitle = when {
                list == null -> "Reading…"
                list.isEmpty() -> "Empty"
                else -> listOfNotNull(
                    folders.takeIf { it > 0 }?.let { if (it == 1) "1 folder" else "${it.grouped()} folders" },
                    files.takeIf { it > 0 }?.let { if (it == 1) "1 file" else "${it.grouped()} files" },
                ).joinToString(" · ")
            },
            back = { if (path.size > 1) path = path.dropLast(1) else onDismiss() },
            // Inside a folder, as in a zip: the folders above it, each going straight back there.
            trail = if (path.size > 1) ({ PathTrail(path.dropLast(1).map { it.second }) { i -> path = path.take(i + 1) } }) else null,
        )
        if (list != null && list.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("Nothing in this folder", fontSize = 15.sp, color = colors.muted) }
        } else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
            items(list.orEmpty(), key = { it.id }) { e ->
                Row(
                    Modifier.fillMaxWidth().clickable {
                        if (e.folder) path = path + (e.id to e.name)
                        else openOutside(context, DocumentsContract.buildDocumentUriUsingTree(treeUri, e.id).toString(), e.mime) { toaster.show(it, alert = true) }
                    }.padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val ext = e.name.substringAfterLast('.', "").uppercase().take(4).ifEmpty { "FILE" }
                    if (!e.folder && ext == "ZIP") ZipIcon(44.dp)
                    else Box(
                        Modifier.size(44.dp).clip(Squircle(12.dp)).background(if (e.folder) Color(0xFFF59E0B) else extColour(ext)),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (e.folder) Icon(Ico.Folder, null, Modifier.size(22.dp), tint = Color.White)
                        else Text(ext, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(e.name, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(if (e.folder) "Folder" else bytes(e.size), fontSize = 12.5.sp, color = colors.muted)
                    }
                    if (e.folder) Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
                }
            }
            item { Spacer(Modifier.navigationBarsPadding()) }
        }
    }
}
