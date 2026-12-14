package io.github.engineerdilnawaz.landrop.ui

import android.graphics.Bitmap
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
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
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
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File

/** An open PDF: Android's renderer, one page at a time (it allows no more), and each page's shape. */
private class Pdf(file: File) {
    private val fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    private val renderer = PdfRenderer(fd)
    private val lock = Mutex()
    val count = renderer.pageCount
    val ratios: List<Float> = List(count) { i -> renderer.openPage(i).use { it.width.toFloat() / it.height } }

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

    fun close() { runCatching { renderer.close(); fd.close() } }
}

/**
 * A PDF full screen: its pages one under another, drawn as they come into view, a "3 / 8" pill while you scroll,
 * pinch or double-tap to zoom. `file` null shows it opening.
 */
@Composable
fun PdfReader(
    name: String, file: File?, onSoon: (String) -> Unit,
    /** Off for a file that's only picked to send. */
    canShare: Boolean = true,
    onDismiss: () -> Unit,
) {
    BackHandler(onBack = onDismiss)
    val pdf = remember(file) { file?.let { runCatching { Pdf(it) }.getOrNull() } }
    DisposableEffect(pdf) { onDispose { pdf?.close() } }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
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

    Column(Modifier.fillMaxSize().background(colors.panel).clickable(enabled = false) {}) {
        Header(name, subtitle = pdf?.let { if (it.count == 1) "1 page" else "${it.count} pages" } ?: if (file == null) "Opening…" else "Couldn't open it", back = onDismiss) {
            if (canShare) IconButton(onClick = { onSoon("Sharing files") }) { Icon(Ico.Share, "Share", Modifier.size(22.dp), tint = colors.muted) }
        }
        Box(Modifier.fillMaxSize().background(colors.field)) {
            when {
                file == null -> Text("Opening…", Modifier.align(Alignment.Center), color = colors.muted, fontSize = 14.sp)
                pdf == null -> Text("This PDF can't be opened", Modifier.align(Alignment.Center), color = colors.muted, fontSize = 14.sp)
                else -> LazyColumn(
                    Modifier.fillMaxSize()
                        .pointerInput(Unit) {
                            detectTapGestures(onDoubleTap = {
                                scope.launch { if (zoom.value > 1.01f) { shiftX = 0f; zoom.animateTo(1f, spring(0.85f)) } else zoom.animateTo(2f, spring(0.85f)) }
                            })
                        }
                        .transformable(transform, canPan = { zoom.value > 1.01f })
                        .graphicsLayer { scaleX = zoom.value; scaleY = zoom.value; translationX = shiftX },
                    state = list,
                    contentPadding = PaddingValues(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    userScrollEnabled = zoom.value <= 1.01f,
                ) {
                    items(pdf.count) { i -> PdfPage(pdf, i) }
                    item { Spacer(Modifier.navigationBarsPadding()) }
                }
            }
            if (pdf != null) PagePill(pill, "$page / ${pdf.count}", Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 20.dp))
        }
    }
}

/** Which page you're on, in a dark pill that fades in while you scroll. */
@Composable
private fun PagePill(visible: Boolean, text: String, modifier: Modifier) {
    AnimatedVisibility(visible, modifier, enter = fadeIn(), exit = fadeOut()) {
        Text(
            text, Modifier.clip(Pill).background(Color.Black.copy(alpha = 0.65f)).padding(horizontal = 14.dp, vertical = 7.dp),
            fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color.White,
        )
    }
}

/** One page: white at its own shape at once, the drawing filling in when the renderer has it. */
@Composable
private fun PdfPage(pdf: Pdf, i: Int) {
    val width = with(LocalDensity.current) { (LocalConfiguration.current.screenWidthDp.dp - 24.dp).toPx() }.toInt() * 2
    val bitmap by produceState<Bitmap?>(null, pdf, i) { value = pdf.page(i, width.coerceAtMost(2400)) }
    Box(Modifier.fillMaxWidth().aspectRatio(pdf.ratios[i]).clip(Squircle(6.dp)).background(Color.White)) {
        bitmap?.let { Image(it.asImageBitmap(), "Page ${i + 1}", Modifier.fillMaxSize()) }
    }
}
