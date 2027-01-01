package io.github.engineerdilnawaz.landrop.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Sharp previews of photos and videos not on this phone yet (a Wi-Fi Lounge file on its sender's device, a file
 * streamed here), made here from the file itself while its sender is here, as wide as the screen. The preview that
 * travels with a message must stay small to fit it, so it's blurry at a bubble's width; this one never leaves the
 * phone. Kept as a picture file in the app's cache, not in the database: Android may clear it when space runs short,
 * and the bubble then shows the small one until it's made again.
 */
/** Where a message's sharp preview is kept; it goes with the message (Store's deleteFile). */
fun previewFile(cacheDir: java.io.File, messageId: String) = java.io.File(cacheDir, "previews/$messageId.jpg")

class Previews(
    private val context: android.content.Context, private val scope: CoroutineScope,
    /** The size picked in Settings → Chats: "small", "medium" or "sharp" (null). */
    private val size: () -> String?,
    private val onMade: () -> Unit,
) {
    /** Tried in this run of the app, made or not: each is tried once. */
    private val tried = java.util.Collections.synchronizedSet(mutableSetOf<String>())
    // A few at a time, in their own lane: an album of hundreds once took every shared thread, and the chats, the
    // stream each preview reads through and the messages arriving all waited behind them.
    private val making = Dispatchers.IO.limitedParallelism(PREVIEWS_AT_ONCE)

    private fun file(messageId: String) = previewFile(context.cacheDir, messageId)

    /** Pictures whose message is gone, deleted: those of chats cleared before deleting a message took its picture too. */
    fun sweep(exists: (String) -> Boolean) {
        java.io.File(context.cacheDir, "previews").listFiles().orEmpty().forEach { if (!exists(it.name.substringBefore('.'))) it.delete() }
    }

    /** Where this message's sharp preview is, as a uri; null until it's made. */
    fun at(messageId: String): String? = file(messageId).takeIf { it.isFile }?.let { android.net.Uri.fromFile(it).toString() }

    /** This message's sharp preview, gone: its sender stopped sharing it. It may be made again once they share it again. */
    fun forget(messageId: String) {
        file(messageId).delete()
        tried.remove(messageId)
    }

    /** Every sharp preview, gone, to be made again at the size just picked in Settings. */
    fun clear() {
        java.io.File(context.cacheDir, "previews").deleteRecursively()
        tried.clear()
        onMade()
    }

    /**
     * Makes this message's sharp preview from `url`, where its sender serves it, unless it's made or tried already. With
     * `thumb` (a Lounge file: where its holder serves its picture at a size), that picture is taken as it is, a few KB
     * instead of the whole photo; a holder without one (an older LANDrop) is read from `url` as before.
     */
    fun make(messageId: String, url: String, mime: String, size: Long, ratio: Float? = null, thumb: ((Int) -> String)? = null) {
        if (!mime.startsWith("image/") && !mime.startsWith("video/")) return
        if (!tried.add(messageId)) return
        scope.launch(making) {
            val out = file(messageId)
            if (out.isFile) return@launch
            val screen = context.resources.displayMetrics.let { minOf(it.widthPixels, it.heightPixels) }.coerceIn(480, MAX_PREVIEW_SIDE)
            val side = when (size()) { "small" -> 480; "medium" -> minOf(960, screen); else -> screen }
            thumb?.let { jpegAt(it(loungeThumbPx(side, ratio))) }?.let { jpeg ->
                val made = runCatching {
                    out.parentFile?.mkdirs()
                    val part = java.io.File(out.path + ".part")
                    part.writeBytes(jpeg)
                    part.renameTo(out)
                }.getOrDefault(false)
                if (made) return@launch onMade()
            }
            val bitmap = remoteFrame(url, mime, size, side) ?: return@launch run { tried.remove(messageId); Unit }
            val made = runCatching {
                out.parentFile?.mkdirs()
                val part = java.io.File(out.path + ".part")
                part.outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, PREVIEW_QUALITY, it) }
                part.renameTo(out)
            }.getOrDefault(false)
            bitmap.recycle()
            if (made) onMade()
        }
    }
}

/**
 * A JPEG served at `url`, no bigger than a picture of a bubble's size can be (in bytes and in pixels, read from its header
 * before it's kept), taken within [THUMB_DEADLINE_MS] in all; null for anything else or none.
 */
private val deadlines by lazy { java.util.Timer("lounge-thumb-deadlines", true) }

private fun jpegAt(url: String): ByteArray? = runCatching {
    (java.net.URL(url).openConnection() as java.net.HttpURLConnection).run {
        // A holder that trickles its bytes is cut off at the deadline, however each read keeps within its timeout.
        val deadline = object : java.util.TimerTask() { override fun run() = disconnect() }.also { deadlines.schedule(it, THUMB_DEADLINE_MS) }
        try {
            instanceFollowRedirects = false
            connectTimeout = 8_000; readTimeout = 15_000
            if (responseCode != 200 || contentType?.substringBefore(';')?.trim() != "image/jpeg") return@run null
            val bytes = inputStream.use { it.readAtMost(MAX_THUMB_BYTES + 1) }
            if (bytes.size !in 3..MAX_THUMB_BYTES || bytes[0] != 0xFF.toByte() || bytes[1] != 0xD8.toByte() || bytes[2] != 0xFF.toByte()) return@run null
            val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
            android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            bytes.takeIf { bounds.outWidth in 1..MAX_PREVIEW_SIDE && bounds.outHeight in 1..MAX_PREVIEW_SIDE }
        } finally { deadline.cancel(); disconnect() }
    }
}.getOrNull()

/** The sizes a Lounge photo's or video's picture is asked for from the LANDrop holding it: the protocol's LOUNGE_THUMB_SIZES. */
val LOUNGE_THUMB_SIZES = listOf(GRID_THUMB_PX, 720, 1080, 1440)

/**
 * The size, on its longer side, to ask a Lounge picture's holder for, for a preview `side` wide of a picture shaped
 * `ratio` (width over height; an upright one is taller, up to twice its width): the largest it gives within that, as
 * the laptops ask (Medium's 960 asks 720), and never below a grid tile's.
 */
fun loungeThumbPx(side: Int, ratio: Float?): Int {
    val longer = if (ratio != null && ratio > 0f && ratio < 1f) minOf(side * 2f, side / ratio) else side.toFloat()
    return LOUNGE_THUMB_SIZES.lastOrNull { it <= longer } ?: LOUNGE_THUMB_SIZES.first()
}

/** No picture of a bubble's size is this big. */
private const val MAX_THUMB_BYTES = 4 * 1024 * 1024
/** A Lounge picture not all here this long after asking is given up on (the whole file is read instead). */
private const val THUMB_DEADLINE_MS = 20_000L

/** Settings → Chats: how big the previews of photos and videos not here yet are made. */
const val PREVIEW_SIZE_SETTING = "preview_size"

/** A sharp preview is no wider than the screen, and never more than this. */
private const val MAX_PREVIEW_SIDE = 1440
private const val PREVIEW_QUALITY = 85
private const val PREVIEWS_AT_ONCE = 2
