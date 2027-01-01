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
}
