package io.github.engineerdilnawaz.landrop.ui

import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListLayoutInfo
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.ui.focus.focusRequester
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.coroutines.cancellation.CancellationException
import kotlin.math.ceil

/** An open PDF: Android's renderer, one page at a time (it allows no more), and each page's shape. */
private class Pdf(file: File) {
    private val fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    private val renderer = PdfRenderer(fd)
    private val lock = Mutex()
    val count = renderer.pageCount
    /** Each page's shape, A4 until it's measured: opening every page up front froze the screen on a long PDF. */
    val ratios = androidx.compose.runtime.mutableStateListOf<Float>().apply { repeat(count) { add(1f / 1.414f) } }

    /** Measures every page's shape off the main thread, a page at a time between drawings. */
    suspend fun measure() {
        for (i in 0 until count) {
            val r = lock.withLock { withContext(Dispatchers.IO) { runCatching { renderer.openPage(i).use { it.width.toFloat() / it.height } }.getOrNull() } }
            if (r != null && r > 0f) ratios[i] = r
        }
    }

    /** Page `i` drawn `width` pixels across, on white, off the main thread. */
    suspend fun page(i: Int, width: Int): Bitmap = lock.withLock {
        withContext(Dispatchers.IO) {
            renderer.openPage(i).use { p ->
                val bmp = Bitmap.createBitmap(width, (width / (p.width.toFloat() / p.height)).toInt(), Bitmap.Config.ARGB_8888)
                bmp.eraseColor(android.graphics.Color.WHITE)
                p.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                bmp
            }
        }
    }

    /**
     * Part of page `i` drawn sharp at `zoom`: the page laid out `boxW` × `boxH` px, the part from (`left`, `top`) in
     * those px, drawn into a `w` × `h` bitmap (screen pixels). Only what's on screen, so never more than a screenful.
     */
    suspend fun tile(i: Int, boxW: Float, boxH: Float, zoom: Float, left: Float, top: Float, w: Int, h: Int): Bitmap = lock.withLock {
        withContext(Dispatchers.IO) {
            renderer.openPage(i).use { p ->
                val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                bmp.eraseColor(android.graphics.Color.WHITE)
                val m = Matrix().apply { setScale(boxW * zoom / p.width, boxH * zoom / p.height); postTranslate(-left * zoom, -top * zoom) }
                p.render(bmp, null, m, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                bmp
            }
        }
    }

    fun close() { runCatching { renderer.close(); fd.close() } }
}

/**
 * A PDF full screen: its pages one under another, drawn as they come into view, a "3 / 8" pill while you scroll,
 * pinch or double-tap to zoom. `file` null shows it opening.
 */
@Composable
fun PdfReader(
    name: String, file: File?,
    /** Off for a file that's only picked to send. */
    canShare: Boolean = true,
    onDismiss: () -> Unit,
) {
    BackHandler(onBack = onDismiss)
    val pdf = remember(file) { file?.let { runCatching { Pdf(it) }.getOrNull() } }
    DisposableEffect(pdf) { onDispose { pdf?.close() } }
    LaunchedEffect(pdf) { runCatching { pdf?.measure() } }
    // A tap hides the bar for reading, and brings it back.
    var chrome by remember { mutableStateOf(true) }
    var jumping by remember { mutableStateOf(false) }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    // Shared under its own name (the copy here is kept under the message's id), through Android's share sheet.
    val share = { f: File ->
        scope.launch {
            runCatching {
                val named = kotlinx.coroutines.withContext(Dispatchers.IO) {
                    File(context.cacheDir, "share/${name.substringAfterLast('/')}").also { it.parentFile?.mkdirs(); f.copyTo(it, overwrite = true) }
                }
                val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", named)
                val send = android.content.Intent(android.content.Intent.ACTION_SEND).setType("application/pdf")
                    .putExtra(android.content.Intent.EXTRA_STREAM, uri).addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                context.startActivity(android.content.Intent.createChooser(send, "Share $name"))
            }.onFailure { toaster.show("Couldn't share it", alert = true) }
        }
    }
    val page = list.firstVisibleItemIndex + 1
    // The page pill shows while scrolling and a moment after.
    var pill by remember { mutableStateOf(true) }
    LaunchedEffect(list) {
        snapshotFlow { list.isScrollInProgress }.collect { moving -> if (moving) pill = true else { delay(1500); pill = false } }
    }
    val zoom = remember { Animatable(1f) }
    var shiftX by remember { mutableStateOf(0f) }
    val widthPx = with(LocalDensity.current) { LocalConfiguration.current.screenWidthDp.dp.toPx() }
    val transform = rememberTransformableState { z, move, _ ->
        scope.launch { zoom.snapTo((zoom.value * z).coerceIn(1f, 4f)) }
        val room = widthPx * (zoom.value - 1f) / 2f
        shiftX = (shiftX + move.x).coerceIn(-room, room)
        list.dispatchRawDelta(-move.y / zoom.value)
    }
    val zoomed by remember { derivedStateOf { zoom.value > 1.01f } }
    // Zoomed in, once it settles, the part of each page on screen is drawn again at the zoomed size, so text stays
    // crisp at 4×; a new move cancels a drawing still on its way, zooming out drops them.
    var tiles by remember { mutableStateOf<Map<Int, SharpTile>>(emptyMap()) }
    val margin = with(LocalDensity.current) { 12.dp.toPx() }
    LaunchedEffect(pdf) {
        if (pdf == null) return@LaunchedEffect
        snapshotFlow {
            View(zoom.value, shiftX, list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset,
                transform.isTransformInProgress || list.isScrollInProgress || zoom.isRunning)
        }.collectLatest { v ->
            if (v.zoom <= 1.01f) { if (tiles.isNotEmpty()) tiles = emptyMap(); return@collectLatest }
            if (v.moving) return@collectLatest
            delay(150)
            tiles = try { sharpTiles(pdf, list.layoutInfo, v.zoom, v.shiftX, margin) } catch (e: CancellationException) { throw e } catch (_: Throwable) { emptyMap() }
        }
    }

    Column(Modifier.fillMaxSize().background(colors.panel).clickable(enabled = false) {}) {
        AnimatedVisibility(chrome, enter = androidx.compose.animation.expandVertically() + fadeIn(), exit = androidx.compose.animation.shrinkVertically() + fadeOut()) {
            Header(name, subtitle = pdf?.let { if (it.count == 1) "1 page" else "${it.count.grouped()} pages" } ?: if (file == null) "Opening…" else "Couldn't open it", back = onDismiss) {
                if (canShare && file != null) IconButton(onClick = { share(file) }) { Icon(Ico.Share, "Share", Modifier.size(22.dp), tint = colors.muted) }
            }
        }
        Box(Modifier.fillMaxSize().background(colors.field)) {
            when {
                file == null -> Text("Opening…", Modifier.align(Alignment.Center), color = colors.muted, fontSize = 14.sp)
                pdf == null -> Text("This PDF can't be opened", Modifier.align(Alignment.Center), color = colors.muted, fontSize = 14.sp)
                else -> LazyColumn(
                    Modifier.fillMaxSize()
                        .pointerInput(Unit) {
                            detectTapGestures(onTap = { chrome = !chrome }, onDoubleTap = { at ->
                                // In, toward the tapped point (it stays under the finger, as in the photo viewer); out, back to 1×.
                                val f = at - Offset(size.width / 2f, size.height / 2f)
                                scope.launch {
                                    if (zoom.value > 1.01f) { shiftX = 0f; zoom.animateTo(1f, spring(0.85f)) }
                                    else {
                                        var was = zoom.value
                                        zoom.animateTo(2f, spring(0.85f)) {
                                            val z = value
                                            val room = widthPx * (z - 1f).coerceAtLeast(0f) / 2f
                                            shiftX = (f.x - (f.x - shiftX) * z / was).coerceIn(-room, room)
                                            list.dispatchRawDelta(f.y / was - f.y / z)
                                            was = z
                                        }
                                    }
                                }
                            })
                        }
                        .transformable(transform, canPan = { zoom.value > 1.01f })
                        .graphicsLayer { scaleX = zoom.value; scaleY = zoom.value; translationX = shiftX },
                    state = list,
                    contentPadding = PaddingValues(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    userScrollEnabled = !zoomed,
                ) {
                    items(pdf.count) { i -> PdfPage(pdf, i, tiles[i]) }
                    item { Spacer(Modifier.navigationBarsPadding()) }
                }
            }
            // With the bar up the pill stays, to tap and jump to a page; while reading it shows only as you scroll.
            if (pdf != null) PagePill(pill || (chrome && pdf.count > 1), "${page.grouped()} / ${pdf.count.grouped()}", Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 20.dp)) {
                if (pdf.count > 1) jumping = true
            }
        }
    }
    if (jumping && pdf != null) JumpSheet(pdf.count, page, { jumping = false }) { to ->
        jumping = false
        scope.launch { shiftX = 0f; zoom.snapTo(1f); list.scrollToItem(to - 1) }
    }
}

/** Go to a page: its number typed, Go on the keyboard or the button. */
@Composable
private fun JumpSheet(count: Int, current: Int, onDismiss: () -> Unit, onGo: (Int) -> Unit) {
    var typed by remember { mutableStateOf("") }
    val to = typed.toIntOrNull()?.takeIf { it in 1..count }
    val focus = remember { androidx.compose.ui.focus.FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    Sheet(onDismiss, "Go to page", "1 to ${count.grouped()} · you're on ${current.grouped()}") {
        Column(Modifier.padding(horizontal = 24.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            androidx.compose.foundation.text.BasicTextField(
                typed, { v -> typed = v.filter(Char::isDigit).take(count.toString().length) },
                Modifier.fillMaxWidth().clip(Squircle(18.dp)).background(colors.field).padding(horizontal = 20.dp, vertical = 16.dp).focusRequester(focus),
                textStyle = androidx.compose.ui.text.TextStyle(fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground),
                singleLine = true,
                cursorBrush = androidx.compose.ui.graphics.SolidColor(colors.accent),
                keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Number, imeAction = androidx.compose.ui.text.input.ImeAction.Go),
                keyboardActions = androidx.compose.foundation.text.KeyboardActions(onGo = { to?.let(onGo) }),
                decorationBox = { inner -> Box { if (typed.isEmpty()) Text("Page number", fontSize = 22.sp, color = colors.muted); inner() } },
            )
            BigButton("Go", enabled = to != null) { to?.let(onGo) }
        }
    }
}

/** Which page you're on, in a dark pill that fades in while you scroll. */
@Composable
private fun PagePill(visible: Boolean, text: String, modifier: Modifier, onClick: () -> Unit) {
    AnimatedVisibility(visible, modifier, enter = fadeIn(), exit = fadeOut()) {
        Text(
            text, Modifier.clip(Pill).background(Color.Black.copy(alpha = 0.65f)).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 7.dp),
            fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color.White,
        )
    }
}

/** One page: white at its own shape at once, the drawing filling in when the renderer has it. */
@Composable
private fun PdfPage(pdf: Pdf, i: Int, tile: SharpTile?) {
    // A little over the screen's width, sharp enough to zoom into: at twice it, a page took ~30 MB and a long PDF
    // could run the app out of memory.
    val width = (with(LocalDensity.current) { (LocalConfiguration.current.screenWidthDp.dp - 24.dp).toPx() } * 1.5f).toInt()
    val bitmap by produceState<Bitmap?>(null, pdf, i) { value = runCatching { pdf.page(i, width.coerceAtMost(1800)) }.getOrNull() }
    Box(Modifier.fillMaxWidth().aspectRatio(pdf.ratios[i]).clip(Squircle(6.dp)).background(Color.White).drawWithContent {
        drawContent()
        // The sharp part over the page, in the page's own px: the zoom scales it back up to one pixel per pixel.
        if (tile != null) translate(tile.left, tile.top) { scale(1f / tile.zoom, Offset.Zero) { drawImage(tile.image) } }
    }) {
        bitmap?.let { Image(it.asImageBitmap(), "Page ${i + 1}", Modifier.fillMaxSize()) }
    }
}

/** A sharp drawing of the part of a page on screen, placed at (`left`, `top`) in the page's px, drawn at `zoom`. */
private class SharpTile(val image: ImageBitmap, val left: Float, val top: Float, val zoom: Float)

/** Where the reader is: what's on screen, and whether it's still moving. */
private data class View(val zoom: Float, val shiftX: Float, val first: Int, val offset: Int, val moving: Boolean)

/**
 * The on-screen part of each visible page, drawn at `zoom`. The list is scaled about its centre and moved
 * `shiftX` across; `margin` is the list's padding either side of a page. Together the parts are at most a screenful.
 */
private suspend fun sharpTiles(pdf: Pdf, info: LazyListLayoutInfo, zoom: Float, shiftX: Float, margin: Float): Map<Int, SharpTile> {
    val vw = info.viewportSize.width.toFloat()
    val vh = info.viewportSize.height.toFloat()
    val boxW = vw - 2 * margin
    // Already as sharp as the page's own drawing (1.5× its width, at most 1800 px): nothing to add.
    if (boxW <= 0f || zoom * boxW <= minOf(boxW * 1.5f, 1800f)) return emptyMap()
    val cx = vw / 2f
    val cy = vh / 2f
    // The screen, in the list's own unscaled px.
    val left = cx + (-shiftX - cx) / zoom
    val right = cx + (vw - shiftX - cx) / zoom
    val top = cy - cy / zoom
    val bottom = cy + (vh - cy) / zoom
    val out = HashMap<Int, SharpTile>()
    for (item in info.visibleItemsInfo) {
        if (item.index >= pdf.count) continue
        val y0 = (item.offset - info.viewportStartOffset).toFloat()
        val boxH = item.size.toFloat()
        val lx = maxOf(left, margin) - margin
        val rx = minOf(right, margin + boxW) - margin
        val ly = maxOf(top, y0) - y0
        val ry = minOf(bottom, y0 + boxH) - y0
        if (rx - lx < 1f || ry - ly < 1f) continue
        val w = ceil((rx - lx) * zoom).toInt().coerceAtLeast(1)
        val h = ceil((ry - ly) * zoom).toInt().coerceAtLeast(1)
        out[item.index] = SharpTile(pdf.tile(item.index, boxW, boxH, zoom, lx, ly, w, h).asImageBitmap(), lx, ly, zoom)
    }
    return out
}
