package io.github.engineerdilnawaz.landrop.core

/**
 * What's been streamed to this phone in this run of the app, kept so the player reads it here again rather than ask
 * its sender for it twice: a seek back, or a second look, is instant. In the app's own cache folder, which only it
 * can read and Android may clear; emptied each time the app starts, so it never builds up, and capped meanwhile.
 */
object StreamCache {
    @Volatile private var cache: androidx.media3.datasource.cache.SimpleCache? = null

    fun of(context: android.content.Context): androidx.media3.datasource.cache.SimpleCache = cache ?: synchronized(this) {
        cache ?: run {
            val dir = java.io.File(context.cacheDir, "streamed").also { it.deleteRecursively() }
            androidx.media3.datasource.cache.SimpleCache(
                dir, androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor(cacheRoom(context)),
                androidx.media3.database.StandaloneDatabaseProvider(context),
            )
        }.also { cache = it }
    }

    fun peek() = cache

    /** What a run before this one read, gone at start, not only once a video plays: none of it is kept unseen. */
    fun dropOld(context: android.content.Context) = synchronized(this) {
        if (cache == null) java.io.File(context.cacheDir, "streamed").deleteRecursively()
    }

    /**
     * Everything read of one streamed file, gone: its sender stopped sharing it, so what's here of it mustn't keep
     * playing. Off the main thread, as it deletes files.
     */
    fun forget(key: String) { runCatching { cache?.removeResource(key) } }

    /** Everything read of every streamed file, gone, through the cache itself so it knows; for Clear cache. */
    fun clear() { cache?.let { c -> c.keys.toList().forEach { runCatching { c.removeResource(it) } } } }
}

private const val STREAM_CACHE_BYTES = 1024L * 1024 * 1024

/**
 * As much as the cache keeps: up to 1 GB, but no more than Android allows this app's cache on this phone, as past that
 * it empties the folder whenever space runs short, and what's been read would go from under the player.
 */
private fun cacheRoom(context: android.content.Context): Long = runCatching {
    val storage = context.getSystemService(android.os.storage.StorageManager::class.java)
    minOf(STREAM_CACHE_BYTES, storage.getCacheQuotaBytes(storage.getUuidForPath(context.cacheDir)))
}.getOrNull()?.takeIf { it > 0 } ?: STREAM_CACHE_BYTES
