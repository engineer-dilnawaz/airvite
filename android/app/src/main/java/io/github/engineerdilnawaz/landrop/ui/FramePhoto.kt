package io.github.engineerdilnawaz.landrop.ui

import android.content.Context
import android.graphics.ImageDecoder
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.PhotoFrame
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val FRAME = 280.dp
private const val MAX_ZOOM = 4f

/** A picked photo, turned the way the camera held it and no bigger than 1024 on its short side: enough to frame it. */
suspend fun decodeForFraming(context: Context, uri: Uri): ImageBitmap? = withContext(Dispatchers.IO) {
    runCatching {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { d, info, _ ->
            d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val short = minOf(info.size.width, info.size.height)
            if (short > 1024) d.setTargetSize(info.size.width * 1024 / short, info.size.height * 1024 / short)
        }.asImageBitmap()
    }.getOrNull()
}

/** The photo cut to [frame], for showing the result before it's saved. */
fun ImageBitmap.framed(frame: PhotoFrame): ImageBitmap {
    val r = frame.on(width, height)
    return android.graphics.Bitmap.createBitmap(asAndroidBitmap(), r.left, r.top, r.width(), r.height()).asImageBitmap()
}

/**
 * Frame a picked photo, as the laptop's crop sheet does: drag to move it, pinch or slide to zoom. The circle is what
 * everyone will see. At zoom 1 the short side just fills the frame, so there are never empty corners.
 */
@Composable
fun FramePhotoSheet(picture: ImageBitmap, onCancel: () -> Unit, onUse: (PhotoFrame) -> Unit) {
    val frame = with(LocalDensity.current) { FRAME.toPx() }
    val w = picture.width.toFloat()
    val h = picture.height.toFloat()
    val base = frame / minOf(w, h)
    var zoom by remember(picture) { mutableStateOf(1f) }
    // Where the photo's top-left sits in the frame: never past 0, never so far the photo leaves a gap.
    var offset by remember(picture) { mutableStateOf(Offset((frame - w * base) / 2, (frame - h * base) / 2)) }

    fun clamp(o: Offset, scale: Float) = Offset(o.x.coerceIn(minOf(0f, frame - w * scale), 0f), o.y.coerceIn(minOf(0f, frame - h * scale), 0f))
    /** Zoom to [next] around [at] in the frame, so what's under the fingers stays under them. */
    fun zoomTo(next: Float, at: Offset = Offset(frame / 2, frame / 2)) {
        val value = next.coerceIn(1f, MAX_ZOOM)
        val ratio = value / zoom
        offset = clamp(at - (at - offset) * ratio, base * value)
        zoom = value
    }

    Sheet(onDismiss = onCancel, title = "Frame your photo", subtitle = "Drag to move it, pinch or slide to zoom. The circle is what others see.") {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Canvas(
                Modifier.size(FRAME).clip(Squircle(24.dp)).background(colors.field).pointerInput(picture) {
                    detectTransformGestures { centroid, pan, gestureZoom, _ ->
                        if (gestureZoom != 1f) zoomTo(zoom * gestureZoom, centroid)
                        offset = clamp(offset + pan, base * zoom)
                    }
                },
            ) {
                val scale = base * zoom
                drawImage(
                    picture,
                    dstOffset = IntOffset(offset.x.toInt(), offset.y.toInt()),
                    dstSize = IntSize((w * scale).toInt() + 1, (h * scale).toInt() + 1),
                )
                // Dims everything outside the round picture.
                clipPath(Path().apply { addOval(Rect(0f, 0f, size.width, size.height)) }, ClipOp.Difference) {
                    drawRect(Color.Black.copy(alpha = 0.55f))
                }
            }
            Row(Modifier.width(FRAME).padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Zoom", fontSize = 13.sp, color = colors.muted)
                ZoomSlider(zoom, 1f..MAX_ZOOM, Modifier.weight(1f)) { zoomTo(it) }
            }
        }
        SheetButtons("Use photo", onCancel = onCancel) {
            val scale = base * zoom
            onUse(PhotoFrame(left = -offset.x / scale / w, top = -offset.y / scale / w, side = frame / scale / w))
        }
    }
}

/** A flat slider: a thin rounded track and a round thumb. Tap or drag anywhere along it. */
@Composable
private fun ZoomSlider(value: Float, range: ClosedFloatingPointRange<Float>, modifier: Modifier = Modifier, onChange: (Float) -> Unit) {
    val accent = colors.accent
    val rest = colors.divider
    val thumb = with(LocalDensity.current) { 10.dp.toPx() }
    val latest by rememberUpdatedState(onChange)
    fun valueAt(x: Float, width: Float) = range.start + ((x - thumb) / (width - 2 * thumb)).coerceIn(0f, 1f) * (range.endInclusive - range.start)
    Canvas(
        modifier.height(32.dp)
            .semantics {
                progressBarRangeInfo = ProgressBarRangeInfo(value, range)
                setProgress { latest(it.coerceIn(range.start, range.endInclusive)); true }
            }
            .pointerInput(Unit) { detectTapGestures { latest(valueAt(it.x, size.width.toFloat())) } }
            .pointerInput(Unit) { detectHorizontalDragGestures { change, _ -> change.consume(); latest(valueAt(change.position.x, size.width.toFloat())) } },
    ) {
        val y = size.height / 2
        val track = 4.dp.toPx()
        val x = thumb + (value - range.start) / (range.endInclusive - range.start) * (size.width - 2 * thumb)
        drawLine(rest, Offset(thumb, y), Offset(size.width - thumb, y), strokeWidth = track, cap = StrokeCap.Round)
        drawLine(accent, Offset(thumb, y), Offset(x, y), strokeWidth = track, cap = StrokeCap.Round)
        drawCircle(accent, thumb, Offset(x, y))
    }
}
