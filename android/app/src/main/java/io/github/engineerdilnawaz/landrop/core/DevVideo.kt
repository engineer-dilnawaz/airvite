package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

/** Below this a phone's screen stops being readable, small as the picture is. */
private const val MIN_BITRATE = 150_000
/** Above this a screen recording looks no better. */
private const val MAX_BITRATE = 1_200_000
/** The recording's shorter side once shrunk: words on a phone's screen still read. */
private const val SHORT_SIDE = 480

/** Why a video couldn't be kept, in words for the person who picked it. */
class VideoProblem(message: String) : Exception(message)

private fun mb(n: Long) = "%.1f MB".format(n / 1_000_000.0)

/**
 * A screen recording from the gallery, made small enough to go with an issue: at most [maxBytes], without its sound,
 * its shorter side 480. One that's already small enough is kept as it is. Returns the kept file's name, or a
 * [VideoProblem] saying why not (too long, can't be read). [progress] goes from 0 to 1 while it shrinks.
 */
suspend fun keepVideo(context: Context, uri: Uri, maxBytes: Long, progress: (Float) -> Unit): Result<String> {
    val out = DevLog.video("${UUID.randomUUID()}.mp4")
    return try {
        out.parentFile?.mkdirs()
        val resolver = context.contentResolver
        val size = withContext(Dispatchers.IO) {
            runCatching { resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { if (it.moveToFirst()) it.getLong(0) else null } }.getOrNull() ?: -1L
        }
        val (ms, shortSide) = withContext(Dispatchers.IO) {
            MediaMetadataRetriever().run {
                try {
                    setDataSource(context, uri)
                    val ms = extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                    val w = extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                    val h = extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                    ms to minOf(w, h)
                } finally { release() }
            }
        }
        if (ms <= 0) throw VideoProblem("Couldn't read that video")
        if (size in 1..maxBytes && resolver.getType(uri) == "video/mp4") {
            withContext(Dispatchers.IO) { resolver.openInputStream(uri)?.use { input -> out.outputStream().use { input.copyTo(it) } } ?: throw VideoProblem("Couldn't read that video") }
            return Result.success(out.name)
        }
        // A little under the most, for the file's own headings and an encoder that overshoots.
        val seconds = ms / 1000.0
        val bitrate = (maxBytes * 8 * 0.85 / seconds).toInt().coerceAtMost(MAX_BITRATE)
        if (bitrate < MIN_BITRATE) {
            val fits = (maxBytes * 8 * 0.85 / MIN_BITRATE).toInt()
            throw VideoProblem("That recording is ${seconds.toInt()} seconds long. About $fits seconds fit: trim it in Gallery first.")
        }
        val side = if (shortSide in 1 until SHORT_SIDE) shortSide else SHORT_SIDE
        withContext(Dispatchers.Main) { shrink(context, uri, out, bitrate, side, progress) }
        val made = out.length()
        if (made > maxBytes) throw VideoProblem("It's still ${mb(made)} after shrinking, more than ${mb(maxBytes)}. Trim it shorter.")
        Result.success(out.name)
    } catch (stop: CancellationException) {
        out.delete()
        throw stop
    } catch (error: Throwable) {
        out.delete()
        Result.failure(if (error is VideoProblem) error else VideoProblem("Couldn't shrink that video"))
    }
}

/** Re-encodes the video small with Media3's Transformer; runs on the main thread, which hears how it's going. */
private suspend fun shrink(context: Context, uri: Uri, out: File, bitrate: Int, side: Int, progress: (Float) -> Unit) = coroutineScope {
    val done = CompletableDeferred<Unit>()
    val encoder = DefaultEncoderFactory.Builder(context)
        .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(bitrate).build())
        .build()
    val transformer = Transformer.Builder(context)
        .setVideoMimeType(MimeTypes.VIDEO_H264)
        .setEncoderFactory(encoder)
        .addListener(object : Transformer.Listener {
            override fun onCompleted(composition: Composition, exportResult: ExportResult) { done.complete(Unit) }
            override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) { done.completeExceptionally(exportException) }
        })
        .build()
    val item = EditedMediaItem.Builder(MediaItem.fromUri(uri))
        .setRemoveAudio(true)
        .setEffects(Effects(emptyList(), listOf(Presentation.createForShortSide(side))))
        .build()
    transformer.start(item, out.path)
    val ticker = launch {
        val holder = ProgressHolder()
        while (isActive) {
            if (transformer.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) progress(holder.progress / 100f)
            delay(200)
        }
    }
    try { done.await() } finally {
        ticker.cancel()
        if (!done.isCompleted) runCatching { transformer.cancel() }
    }
}
