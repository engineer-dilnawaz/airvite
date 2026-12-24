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

    /** Makes this message's sharp preview from `url`, where its sender serves it, unless it's made or tried already. */
    fun make(messageId: String, url: String, mime: String, size: Long) {
        if (!mime.startsWith("image/") && !mime.startsWith("video/")) return
        if (!tried.add(messageId)) return
        scope.launch(making) {
            val out = file(messageId)
            if (out.isFile) return@launch
            val screen = context.resources.displayMetrics.let { minOf(it.widthPixels, it.heightPixels) }.coerceIn(480, MAX_PREVIEW_SIDE)
            val side = when (size()) { "small" -> 480; "medium" -> minOf(960, screen); else -> screen }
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

/** Settings → Chats: how big the previews of photos and videos not here yet are made. */
const val PREVIEW_SIZE_SETTING = "preview_size"

/** A sharp preview is no wider than the screen, and never more than this. */
private const val MAX_PREVIEW_SIDE = 1440
private const val PREVIEW_QUALITY = 85
private const val PREVIEWS_AT_ONCE = 2
