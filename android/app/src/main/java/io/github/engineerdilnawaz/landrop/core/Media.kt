package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.graphics.BitmapFactory
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.net.Uri

/** How a picture or a recording is drawn: its width over height, and how long it plays. */
data class Measured(val ratio: Float?, val seconds: Int?)

/** EXIF orientations that turn a photo a quarter turn, so it shows with its width and height swapped. */
private val quarterTurns = setOf(
    ExifInterface.ORIENTATION_ROTATE_90, ExifInterface.ORIENTATION_ROTATE_270, ExifInterface.ORIENTATION_TRANSPOSE, ExifInterface.ORIENTATION_TRANSVERSE,
)

/** Reads a photo's size, or a video's or recording's size and length, without decoding it. */
fun measure(context: Context, uri: Uri, mime: String): Measured = runCatching {
    when {
        mime.startsWith("image/") -> context.contentResolver.openInputStream(uri)?.use { input ->
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeStream(input, null, bounds)
            // A camera's photo is often kept sideways with a note to turn it, and it's shown turned: so is its shape.
            val turned = context.contentResolver.openInputStream(uri)?.use { exif ->
                ExifInterface(exif).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) in quarterTurns
            } == true
            val (w, h) = if (turned) bounds.outHeight to bounds.outWidth else bounds.outWidth to bounds.outHeight
            Measured(if (w > 0 && h > 0) w.toFloat() / h else null, null)
        }
        mime.startsWith("video/") || mime.startsWith("audio/") -> MediaMetadataRetriever().run {
            try {
                setDataSource(context, uri)
                val seconds = ((extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L) / 1000).toInt()
                val w = extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toFloatOrNull()
                val h = extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toFloatOrNull()
                val turned = extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull()?.let { it % 180 != 0 } == true
                Measured(if (w != null && h != null && w > 0 && h > 0) (if (turned) h / w else w / h) else null, seconds)
            } finally { release() }
        }
        else -> null
    }
}.getOrNull() ?: Measured(null, null)

/**
 * A photo's or video's preview: a JPEG as sharp as fits the laptops' limit for one travelling with its message (320
 * pixels a side, else smaller), as a data URL; null when it can't be made.
 */
suspend fun smallPreview(file: java.io.File, mime: String): String? = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
    runCatching {
        listOf(320, 240, 160).firstNotNullOfOrNull { side ->
            val size = android.util.Size(side, side)
            val bitmap = if (mime.startsWith("video/")) android.media.ThumbnailUtils.createVideoThumbnail(file, size, null)
            else android.media.ThumbnailUtils.createImageThumbnail(file, size, null)
            try {
                listOf(75, 60, 45).firstNotNullOfOrNull { quality ->
                    val out = java.io.ByteArrayOutputStream()
                    bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, quality, out)
                    validThumb("data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP))
                }
            } finally { bitmap.recycle() }
        }
    }.getOrNull()
}

/**
 * The preview of a file streamed from where it was picked (never copied in): sharp enough to stand in for it, 480 px
 * across, as the others only get the file when they play it. Android's own thumbnail when it has one, else the
 * picture or the video's frame decoded here; smaller if that doesn't fit.
 */
suspend fun streamPreview(context: android.content.Context, uri: String, mime: String): String? = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
    val source = android.net.Uri.parse(uri)
    val bitmap = runCatching { context.contentResolver.loadThumbnail(source, android.util.Size(480, 480), null) }.getOrNull()
        ?: runCatching {
            if (mime.startsWith("video/")) android.media.MediaMetadataRetriever().run {
                try { setDataSource(context, source); getScaledFrameAtTime(0, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 480, 480) } finally { release() }
            } else android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(context.contentResolver, source)) { d, info, _ ->
                val scale = minOf(1f, 480f / maxOf(info.size.width, info.size.height))
                d.setTargetSize((info.size.width * scale).toInt().coerceAtLeast(1), (info.size.height * scale).toInt().coerceAtLeast(1))
                d.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
            }
        }.getOrNull()
        ?: return@withContext null
    previewOf(bitmap).also { bitmap.recycle() }
}

/** A stream preview of `bitmap` (about 480 px), as a data URL that fits with its message; smaller if it must be. */
fun previewOf(bitmap: android.graphics.Bitmap): String? =
    runCatching {
        listOf(1f, 0.66f).firstNotNullOfOrNull { scale ->
            val sized = if (scale == 1f) bitmap else android.graphics.Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).toInt().coerceAtLeast(1), (bitmap.height * scale).toInt().coerceAtLeast(1), true)
            try {
                listOf(80, 65, 50, 35).firstNotNullOfOrNull { quality ->
                    val out = java.io.ByteArrayOutputStream()
                    sized.compress(android.graphics.Bitmap.CompressFormat.JPEG, quality, out)
                    validThumb("data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP), MAX_STREAM_THUMB_LENGTH)
                }
            } finally { if (sized !== bitmap) sized.recycle() }
        }
    }.getOrNull()
