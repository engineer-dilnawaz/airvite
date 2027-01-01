package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.yield

/**
 * What LANDrop keeps on this phone, in bytes, split as the laptops' Settings → Storage splits it. Everything here is this
 * phone's own copy: the laptops in its chats keep theirs.
 */
@kotlinx.serialization.Serializable
data class StorageUse(
    val photosVideos: Long,
    val documents: Long,
    val chats: Long,
    val clipboard: Long,
    val profilePhotos: Long,
    val cache: Long,
    /** Chats with files kept here, biggest first: chat id, files, bytes. */
    val byChat: List<Triple<String, Int, Long>>,
    /** What "Delete files older than" would free, for each choice: days, files, bytes. */
    val olderThan: List<Triple<Int, Int, Long>>,
) {
    val total get() = photosVideos + documents + chats + clipboard + profilePhotos + cache
}

val STORAGE_AGES = listOf(30, 90, 180)
private const val DAY_MS = 86_400_000L

/** Measures off the main thread, so a phone with thousands of files never stalls a screen. */
suspend fun measureStorage(context: Context, store: Store): StorageUse = withContext(Dispatchers.IO) {
    val files = store.storedFiles()
    val types = files.associate { it.messageId to it.mimeType }
    var photosVideos = 0L
    var documents = 0L
    store.filesDir.walkTopDown().filter { it.isFile }.forEach { f ->
        val mime = types[f.name].orEmpty()
        if (mime.startsWith("image/") || mime.startsWith("video/")) photosVideos += f.length() else documents += f.length()
    }
    val db = context.getDatabasePath("landrop.db")
    val chats = listOf("", "-wal", "-shm", "-journal").sumOf { java.io.File(db.path + it).length() }
    val now = System.currentTimeMillis()
    StorageUse(
        photosVideos = photosVideos,
        documents = documents,
        chats = chats,
        clipboard = sizeOf(copiedDir(context)),
        profilePhotos = sizeOf(java.io.File(context.filesDir, "avatars")) + java.io.File(context.filesDir, "avatar.jpg").length(),
        cache = sizeOf(context.cacheDir),
        byChat = files.groupBy { it.chatId }.map { (chat, f) -> Triple(chat, f.size, f.sumOf { it.size }) }.sortedByDescending { it.third },
        olderThan = STORAGE_AGES.map { days -> files.filter { it.createdAt < now - days * DAY_MS }.let { Triple(days, it.size, it.sumOf { f -> f.size }) } },
    )
}

private const val LAST_USE = "storage_use"

/** The last measurement, kept so Settings → Storage shows at once, then measures again quietly; null before the first. */
fun Store.lastStorageUse(): StorageUse? = setting(LAST_USE)?.let { runCatching { wire.decodeFromString(StorageUse.serializer(), it) }.getOrNull() }

/** Measures, as [measureStorage], and keeps the result for the next time the page opens. */
suspend fun remeasureStorage(context: Context, store: Store): StorageUse = measureStorage(context, store).also {
    withContext(Dispatchers.IO) { runCatching { store.setSetting(LAST_USE, wire.encodeToString(StorageUse.serializer(), it)) } }
}

/** Files sent more than `days` ago that are kept on this phone. */
fun Store.storedOlderThan(days: Int): List<String> {
    val before = System.currentTimeMillis() - days * DAY_MS
    return storedFiles().filter { it.createdAt < before }.map { it.messageId }
}

/**
 * Empties the app's cache: pictures it made smaller, what was read of streamed files, and files readied for sharing.
 * Nothing in a chat is lost: previews are made again when next shown. The stream cache, open while the app runs, is
 * emptied through itself, so it doesn't go on counting files that are gone.
 */
suspend fun clearCache(context: Context, previews: Previews) = withContext(Dispatchers.IO) {
    StreamCache.clear()
    previews.clear()
    // Streamed files' small pictures, through Coil itself so it knows, and what it holds in memory.
    val pictures = coil3.SingletonImageLoader.get(context)
    pictures.diskCache?.clear()
    pictures.memoryCache?.clear()
    val open = StreamCache.peek() != null
    context.cacheDir.listFiles().orEmpty().filter { !(open && it.name == "streamed") && it.name != io.github.engineerdilnawaz.landrop.THUMBS_DIR }.forEach { it.deleteRecursively() }
}

private fun sizeOf(dir: java.io.File): Long = dir.walkTopDown().filter { it.isFile }.sumOf { it.length() }

/** How many files Remove old files takes at a time: each slice is a short read and write, so nothing waits on it. */
const val CLEAN_SLICE = 100

/**
 * Remove old files (Settings, "files_clean"): files others sent more than `days` ago go from this phone, a slice at a
 * time, until none is due. `due` reads only what's due, oldest first, so a run costs the same however long the history.
 * Stops if a slice comes back unchanged, rather than going round forever. Returns how many went.
 */
suspend fun cleanOldFiles(days: Int, now: Long, due: (before: Long, limit: Int) -> List<String>, remove: (List<String>) -> Unit): Int {
    if (days <= 0) return 0
    val before = now - days * DAY_MS
    var gone = 0
    var last = emptyList<String>()
    while (true) {
        val ids = due(before, CLEAN_SLICE)
        if (ids.isEmpty() || ids == last) return gone
        remove(ids)
        gone += ids.size
        if (ids.size < CLEAN_SLICE) return gone
        last = ids
        yield()
    }
}
