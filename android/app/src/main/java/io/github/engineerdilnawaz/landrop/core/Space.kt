package io.github.engineerdilnawaz.landrop.core

import java.io.File

/**
 * Room kept free on this phone, whatever comes in: a file that would leave less is not fetched or kept, and the person
 * is told. The chats save into it (a message, the database's own journal), so a storage filled by a big file never
 * leaves them unable to save, and Android itself still has room to run. As the laptops (space.ts).
 */
object Space {
    const val MARGIN_BYTES = 200L * 1024 * 1024
    const val NO_ROOM = "There's no room for it on this phone. Free up some space, then try again."

    /** Free space where `dir` is, as this app may use it; null when Android won't say. Swapped in tests. */
    var free: (File) -> Long? = { dir -> dir.usableSpace.takeIf { it > 0 } }

    /** Whether `bytes` more in `dir` leaves the margin free. A phone that won't say lets it through: writes fail safely. */
    fun hasRoom(dir: File, bytes: Long): Boolean = free(dir)?.let { it - bytes.coerceAtLeast(0) >= MARGIN_BYTES } ?: true

    /** Told when a save failed for want of room: the app's storage notice. */
    @Volatile var onFull: (() -> Unit)? = null

    /**
     * Whether `error` says storage is full: SQLite's "database or disk is full", or the system's "No space left on
     * device". A save that fails so is rolled back whole, so nothing already kept is touched; only the person is told.
     */
    fun isFull(error: Throwable): Boolean = generateSequence(error) { it.cause }.take(8).any {
        it.javaClass.name.endsWith("SQLiteFullException") || it.message?.let { m -> "No space left" in m || "ENOSPC" in m || "disk is full" in m } == true
    }

    /** Tells the person when `error`, caught where the app keeps running, was storage being full. */
    fun noticed(error: Throwable) {
        if (isFull(error)) runCatching { onFull?.invoke() }
    }
}
