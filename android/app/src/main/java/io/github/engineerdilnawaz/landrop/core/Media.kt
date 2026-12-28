package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.graphics.BitmapFactory
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.net.Uri
import coil3.asImage
import coil3.size.pxOrElse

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
                val seconds = ((extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()?.takeIf { it > 0 }
                    ?: if (mime.startsWith("video/")) fileLengthMs(context, uri) ?: 0L else 0L) / 1000).toInt()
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
 * A fragmented MP4's length in ms. Screen recorders and web downloads write these in short pieces with no length up
 * front, so neither Android nor the player can say how long they are; but most end with an index of their pieces
 * (mfra), each track's latest piece's start time in that track's own timescale, which its header (moov) gives. The
 * last piece's own length is taken as the average gap between pieces. `read(from, count)` reads bytes of the file;
 * null when it isn't one of these, or has no index.
 */
fun fragmentedLengthMs(size: Long, read: (Long, Int) -> ByteArray?): Long? = runCatching {
    fun int(b: ByteArray, at: Int) = java.nio.ByteBuffer.wrap(b, at, 4).int.toLong() and 0xFFFFFFFFL
    fun long(b: ByteArray, at: Int) = java.nio.ByteBuffer.wrap(b, at, 8).long
    fun type(b: ByteArray, at: Int) = String(b, at + 4, 4, Charsets.ISO_8859_1)
    /** The boxes directly inside b[from, to): type, where its body starts, where it ends. */
    fun boxes(b: ByteArray, from: Int, to: Int) = sequence {
        var i = from
        while (i + 8 <= to) {
            val n = int(b, i).toInt()
            if (n < 8 || i + n > to) break
            yield(Triple(type(b, i), i + 8, i + n))
            i += n
        }
    }
    if (size < 32) return null
    val tail = read(size - 16, 16) ?: return null
    if (type(tail, 0) != "mfro") return null
    val indexSize = int(tail, 12)
    if (indexSize !in 16..MAX_MP4_INDEX_BYTES || indexSize > size) return null
    val index = read(size - indexSize, indexSize.toInt()) ?: return null
    if (type(index, 0) != "mfra") return null
    // Each track's timescale, by its id, from the header near the start: found box by box.
    var at = 0L
    var moov: ByteArray? = null
    while (moov == null) {
        if (at + 8 > size) return null
        val h = read(at, 8) ?: return null
        val n = int(h, 0)
        if (n < 8) return null
        if (type(h, 0) == "moov") moov = if (n > MAX_MP4_INDEX_BYTES) return null else read(at, n.toInt()) ?: return null
        at += n
    }
    val scales = HashMap<Long, Long>()
    for ((t, body, end) in boxes(moov, 8, moov.size)) {
        if (t != "trak") continue
        var id: Long? = null
        var scale: Long? = null
        for ((tt, b, e) in boxes(moov, body, end)) {
            if (tt == "tkhd") id = int(moov, b + if (moov[b].toInt() == 1) 20 else 12)
            if (tt == "mdia") for ((m, mb, _) in boxes(moov, b, e)) if (m == "mdhd") scale = int(moov, mb + if (moov[mb].toInt() == 1) 20 else 12)
        }
        if (id != null && scale != null && scale > 0) scales[id] = scale
    }
    var best: Long? = null
    for ((t, body, end) in boxes(index, 8, index.size)) {
        if (t != "tfra") continue
        val wide = index[body].toInt() == 1
        val scale = scales[int(index, body + 4)] ?: continue
        val sizes = int(index, body + 8).toInt()
        val count = int(index, body + 12)
        if (count < 1) continue
        val entry = (if (wide) 16 else 8) + (sizes shr 4 and 3) + 1 + (sizes shr 2 and 3) + 1 + (sizes and 3) + 1
        fun time(i: Long): Long { val at = body + 16 + (i * entry).toInt(); return if (wide) long(index, at) else int(index, at) }
        if (body + 16 + count * entry > end) continue
        val first = time(0)
        val last = time(count - 1)
        val gap = if (count > 1) (last - first) / (count - 1) else 0
        val ms = (last + gap) * 1000 / scale
        if (ms > (best ?: 0)) best = ms
    }
    best
}.getOrNull()

/** The biggest header or index of pieces read to find a fragmented MP4's length. */
private const val MAX_MP4_INDEX_BYTES = 8L * 1024 * 1024

/** A video file's length, when only its index of pieces says it (see fragmentedLengthMs). */
fun fileLengthMs(context: Context, uri: Uri): Long? = runCatching {
    context.contentResolver.openFileDescriptor(uri, "r")?.use { fd ->
        java.io.FileInputStream(fd.fileDescriptor).channel.use { ch ->
            fragmentedLengthMs(ch.size()) { from, count ->
                val buf = java.nio.ByteBuffer.allocate(count)
                var at = from
                while (buf.hasRemaining()) { val n = ch.read(buf, at); if (n <= 0) break; at += n }
                buf.array().takeIf { !buf.hasRemaining() }
            }
        }
    }
}.getOrNull()

/** The same, for one read over HTTP in ranges, as a streamed video is: its size from the first answer. */
fun streamLengthMs(url: String): Long? = runCatching {
    val total = streamSize(url) ?: return null
    fragmentedLengthMs(total) { from, count -> rangeOf(url, "$from-${minOf(total - 1, from + count - 1)}")?.first }
}.getOrNull()

/** How big a file read over HTTP in ranges is, as its server says. */
fun streamSize(url: String): Long? = runCatching { rangeOf(url, "0-0")?.second }.getOrNull()

/** One range of a file over HTTP: its bytes, and the whole file's size. */
private fun rangeOf(url: String, range: String): Pair<ByteArray, Long?>? {
    val c = java.net.URL(url).openConnection() as java.net.HttpURLConnection
    return try {
        c.instanceFollowRedirects = false
        c.connectTimeout = 8_000; c.readTimeout = 15_000
        c.setRequestProperty("Range", "bytes=$range")
        if (c.responseCode != 206) null
        else c.inputStream.use { it.readBytes() } to c.getHeaderField("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
    } finally { c.disconnect() }
}

/**
 * A photo's or video's preview: a JPEG as sharp as fits the laptops' limit for one travelling with its message (320
 * pixels a side, else smaller), as a data URL; null when it can't be made.
 */
suspend fun smallPreview(file: java.io.File, mime: String): String? = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
    runCatching {
        listOf(320, 240, 160).firstNotNullOfOrNull { side ->
            val size = android.util.Size(side, side)
            val bitmap = if (mime.startsWith("video/")) android.media.MediaMetadataRetriever().run {
                try { setDataSource(file.path); still(side, side) ?: error("no frame") } finally { release() }
            }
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
    val bitmap = pickedPicture(context, android.net.Uri.parse(uri), mime, 480) ?: return@withContext null
    previewOf(bitmap).also { bitmap.recycle() }
}

/**
 * A picked photo's or video's picture, `side` pixels on its longer side at most: a video's still as every device makes
 * it; a photo, Android's own thumbnail when it has one, else the photo decoded at that size. Null when it can't be made.
 * Call off the main thread.
 */
fun pickedPicture(context: android.content.Context, source: android.net.Uri, mime: String, side: Int): android.graphics.Bitmap? =
    (if (mime.startsWith("video/")) null else runCatching { context.contentResolver.loadThumbnail(source, android.util.Size(side, side), null) }.getOrNull())
        ?: runCatching {
            if (mime.startsWith("video/")) android.media.MediaMetadataRetriever().run {
                try { setDataSource(context, source); still(side, side) } finally { release() }
            } else android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(context.contentResolver, source)) { d, info, _ ->
                val scale = minOf(1f, side.toFloat() / maxOf(info.size.width, info.size.height))
                d.setTargetSize((info.size.width * scale).toInt().coerceAtLeast(1), (info.size.height * scale).toInt().coerceAtLeast(1))
                d.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
            }
        }.getOrNull()

/**
 * A photo's or video's picture read over HTTP from where it's kept, `side` pixels wide at most (and twice that tall): a
 * video's first frame (it reads only what it needs), a photo read whole when it's not too big. Null when it can't be.
 */
fun remoteFrame(url: String, mime: String, size: Long, side: Int): android.graphics.Bitmap? = runCatching {
    if (mime.startsWith("video/")) android.media.MediaMetadataRetriever().run {
        try {
            // The same moment as the sender's own preview, sharper.
            RangedSource(url, size).use { setDataSource(it); still(side, side * 2) }
        } finally { release() }
    } else {
        if (size !in 1..MAX_PREVIEWED_PHOTO_BYTES) return null
        val bytes = (java.net.URL(url).openConnection() as java.net.HttpURLConnection).run {
            try { instanceFollowRedirects = false; connectTimeout = 8_000; readTimeout = 15_000; inputStream.use { it.readBytes() } } finally { disconnect() }
        }
        android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(java.nio.ByteBuffer.wrap(bytes))) { d, info, _ ->
            val k = minOf(1f, side.toFloat() / info.size.width, side * 2f / info.size.height)
            d.setTargetSize((info.size.width * k).toInt().coerceAtLeast(1), (info.size.height * k).toInt().coerceAtLeast(1))
            d.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
        }
    }
}.getOrNull()

/**
 * A file over HTTP for MediaMetadataRetriever, read in ranges through rangeOf, which never follows a redirect: the
 * retriever's own HTTP reader would, and a hostile device could point it at this phone's localhost or the Wi-Fi.
 * Read RANGED_PIECE at a time, as the retriever asks for a few KB at once.
 */
private class RangedSource(private val url: String, known: Long) : android.media.MediaDataSource() {
    /** Its size: as its message says, else as its server does. */
    private val total by lazy { known.takeIf { it > 0 } ?: streamSize(url) ?: -1L }
    private var pieceAt = 0L
    private var piece = ByteArray(0)

    override fun getSize() = total

    @Synchronized override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (size <= 0) return 0
        if (total in 0..position) return -1
        if (position !in pieceAt until pieceAt + piece.size) {
            val end = position + RANGED_PIECE - 1
            piece = rangeOf(url, "$position-${if (total > 0) minOf(total - 1, end) else end}")?.first ?: throw java.io.IOException("unreadable")
            pieceAt = position
            if (piece.isEmpty()) return -1
        }
        val from = (position - pieceAt).toInt()
        val n = minOf(size, piece.size - from)
        piece.copyInto(buffer, offset, from, from + n)
        return n
    }

    override fun close() { piece = ByteArray(0) }
}

private const val RANGED_PIECE = 256 * 1024

/** Nearly black all over: a fade-in's first frame, no use as a preview. */
/**
 * A video's still, made the same way on every device so a video shows the same picture everywhere: half a second in
 * (the middle of a shorter one), as the laptops' thumb.ts does; a dark one (a fade in from black) gives way to 3 s,
 * then 10 s, in, and stays if every one is dark.
 */
fun android.media.MediaMetadataRetriever.still(width: Int, height: Int): android.graphics.Bitmap? {
    val ms = extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 1000L
    var first: android.graphics.Bitmap? = null
    for (at in listOf(minOf(500L, ms / 2), 3_000L, 10_000L)) {
        if (first != null && at >= ms) break
        val frame = getScaledFrameAtTime(at * 1000, android.media.MediaMetadataRetriever.OPTION_CLOSEST, width, height) ?: continue
        if (!dark(frame)) return frame.also { first?.recycle() }
        if (first == null) first = frame else frame.recycle()
    }
    return first
}

private fun dark(bitmap: android.graphics.Bitmap): Boolean {
    val small = android.graphics.Bitmap.createScaledBitmap(bitmap, 16, 16, true)
    var sum = 0L
    for (x in 0 until 16) for (y in 0 until 16) { val c = small.getPixel(x, y); sum += (c shr 16 and 0xFF) + (c shr 8 and 0xFF) + (c and 0xFF) }
    if (small != bitmap) small.recycle()
    return sum / (16 * 16 * 3) < 24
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

/** A video's picture for Coil: the same still every device makes (still()), not Coil's own first frame. */
class VideoStillDecoder(private val source: coil3.decode.ImageSource, private val options: coil3.request.Options) : coil3.decode.Decoder {
    override suspend fun decode(): coil3.decode.DecodeResult? {
        val side = maxOf(options.size.width.pxOrElse { 1080 }, options.size.height.pxOrElse { 1080 })
        val bitmap = android.media.MediaMetadataRetriever().run {
            try {
                when (val m = source.metadata) {
                    is coil3.decode.ContentMetadata -> m.assetFileDescriptor.let { setDataSource(it.fileDescriptor, it.startOffset, it.length) }
                    else -> setDataSource(source.file().toFile().path)
                }
                still(side, side)
            } finally { release() }
        } ?: return null
        return coil3.decode.DecodeResult(bitmap.asImage(), isSampled = true)
    }

    class Factory : coil3.decode.Decoder.Factory {
        override fun create(result: coil3.fetch.SourceFetchResult, options: coil3.request.Options, imageLoader: coil3.ImageLoader) =
            if (result.mimeType?.startsWith("video/") == true || (result.mimeType == null && looksLikeVideo(result.source))) VideoStillDecoder(result.source, options) else null

        /**
         * A file with no type to go by (one kept here under its message's id): a video by how it starts, an MP4 or
         * QuickTime box ("ftyp", but not a HEIC or AVIF photo's, which start the same) or a WebM or Matroska header.
         */
        private fun looksLikeVideo(source: coil3.decode.ImageSource): Boolean = runCatching {
            val head = source.source().peek().readByteArray(12)
            val box = String(head, 4, 4, Charsets.ISO_8859_1)
            val brand = String(head, 8, 4, Charsets.ISO_8859_1)
            (box == "ftyp" && brand !in PHOTO_BRANDS) || (head[0] == 0x1A.toByte() && head[1] == 0x45.toByte() && head[2] == 0xDF.toByte() && head[3] == 0xA3.toByte())
        }.getOrDefault(false)

        private val PHOTO_BRANDS = setOf("heic", "heix", "hevc", "heim", "heis", "mif1", "msf1", "avif", "avis")
    }
}

/**
 * A drawing (SVG) on a backing, as the laptops' tiles show it: white, or black for a light drawing white would hide.
 * Only how it's shown here; the file is never changed.
 */
class BackedSvgDecoder(private val drawing: coil3.decode.Decoder) : coil3.decode.Decoder {
    override suspend fun decode(): coil3.decode.DecodeResult? {
        val result = drawing.decode() ?: return null
        val art = (result.image as? coil3.BitmapImage)?.bitmap ?: return result
        val readable = if (art.config == android.graphics.Bitmap.Config.HARDWARE) art.copy(android.graphics.Bitmap.Config.ARGB_8888, false) else art
        val backed = android.graphics.Bitmap.createBitmap(readable.width, readable.height, android.graphics.Bitmap.Config.ARGB_8888)
        android.graphics.Canvas(backed).apply {
            drawColor(if (isLight(readable)) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
            drawBitmap(readable, 0f, 0f, null)
        }
        return coil3.decode.DecodeResult(backed.asImage(), result.isSampled)
    }

    /** Whether what's drawn is mostly light, from a grid of points across it; a blank one isn't. */
    private fun isLight(art: android.graphics.Bitmap): Boolean {
        var drawn = 0
        var light = 0.0
        for (y in 0 until 32) for (x in 0 until 32) {
            val c = art.getPixel(x * art.width / 32, y * art.height / 32)
            if (android.graphics.Color.alpha(c) < 128) continue
            drawn++
            light += (0.2126 * android.graphics.Color.red(c) + 0.7152 * android.graphics.Color.green(c) + 0.0722 * android.graphics.Color.blue(c)) / 255
        }
        return drawn > 0 && light / drawn > 0.7
    }

    class Factory(private val svg: coil3.svg.SvgDecoder.Factory = coil3.svg.SvgDecoder.Factory()) : coil3.decode.Decoder.Factory {
        override fun create(result: coil3.fetch.SourceFetchResult, options: coil3.request.Options, imageLoader: coil3.ImageLoader) =
            svg.create(result, options, imageLoader)?.let(::BackedSvgDecoder)
    }
}
