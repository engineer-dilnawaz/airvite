package io.github.engineerdilnawaz.landrop.core

/**
 * Settings → Storage → Keep at most: how much of what others sent this phone (photos, videos and zip files) it keeps.
 * The same choices as the laptops. Past it, the oldest go first. Pure Kotlin, so the rule is tested on its own.
 */
const val STORAGE_CAP_SETTING = "storage_cap"
private const val MIB = 1024L * 1024
val STORAGE_CAPS: List<Long?> = listOf(500 * MIB, 1024 * MIB, 5 * 1024 * MIB, null)
val DEFAULT_STORAGE_CAP: Long = 1024 * MIB
/** While no limit is chosen, Decide later asks again after this long (or the next time the app starts). */
const val CAP_ASK_AGAIN_MS = 6 * 3_600_000L

/** The cap as kept in settings: a number of bytes, or "none"; anything else is the default. Null: no limit. */
fun storageCap(saved: String?): Long? = when (saved) {
    "none" -> null
    else -> saved?.toLongOrNull()?.takeIf { it in STORAGE_CAPS } ?: DEFAULT_STORAGE_CAP
}

fun storageCapSetting(cap: Long?): String = cap?.toString() ?: "none"

/** "500 MB", "1 GB", "5 GB" or "No limit". */
fun storageCapLabel(cap: Long?): String = when {
    cap == null -> "No limit"
    cap >= 1024 * MIB -> "${cap / (1024 * MIB)} GB"
    else -> "${cap / MIB} MB"
}

/** What counts: a photo, video or zip file someone else sent. Voice notes, other files and this phone's own don't. */
fun countsTowardCap(senderId: String, mimeType: String, name: String): Boolean {
    if (senderId == "self") return false
    val mime = mimeType.lowercase()
    return mime.startsWith("image/") || mime.startsWith("video/") || mime == "application/zip" ||
        mime == "application/x-zip-compressed" || name.lowercase().endsWith(".zip")
}

/** A counted file kept here: when it came, and whether it must stay (pinned, or open in the viewer). */
data class KeptFile(val id: String, val size: Long, val receivedAt: Long, val protected: Boolean)

sealed interface Fit {
    /** Remove these, oldest first, and the new one fits (or as close as the protected ones allow). */
    data class Remove(val ids: List<String>) : Fit
    /** Bigger than the cap on its own: it isn't kept. */
    data object TooBig : Fit
}

/**
 * Which kept files go so `incoming` bytes fit under `cap`: the oldest first, as few as it takes, never a protected one.
 * With no limit nothing goes; `incoming` 0 brings what's kept down to a lowered cap.
 */
fun fitUnderCap(kept: List<KeptFile>, incoming: Long, cap: Long?): Fit {
    if (cap == null) return Fit.Remove(emptyList())
    if (incoming > cap) return Fit.TooBig
    var total = kept.sumOf { it.size } + incoming
    val out = mutableListOf<String>()
    for (f in kept.filterNot { it.protected }.sortedBy { it.receivedAt }) {
        if (total <= cap) break
        out += f.id
        total -= f.size
    }
    return Fit.Remove(out)
}

/**
 * The files open in a viewer now, by message id: never removed to make room while they're on screen. The viewer adds
 * the one it shows and takes it off when it moves on or closes.
 */
object OpenNow {
    val ids: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()
}
