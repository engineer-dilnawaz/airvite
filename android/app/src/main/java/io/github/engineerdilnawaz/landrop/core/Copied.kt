package io.github.engineerdilnawaz.landrop.core

import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import java.util.UUID
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer

/**
 * Something this phone copied, kept only here: the Clipboard tab's Copied list. Never sent unless shared. A copied
 * picture keeps its own copy in this app's files (`image`, a name under [copiedDir]); the app it came from only lends
 * it for a moment.
 */
@Serializable data class Copied(val id: String, val text: String, val at: Long, val image: String? = null, val sha256: String? = null)

/** Where copied pictures are kept. */
fun copiedDir(context: Context) = java.io.File(context.filesDir, "copied").apply { mkdirs() }

/** Where shared clipboard pictures are kept, one per clip id: this phone's own, and those paired devices shared. */
fun clipsDir(context: Context) = java.io.File(context.filesDir, "clips").apply { mkdirs() }

/**
 * Puts a picture on the clipboard for any app to paste (they're let read it through this app's file provider). It's
 * labelled as LANDrop's, so the Copied list doesn't note it again, and nothing is read back, so Android shows no
 * "pasted" notice. False when it couldn't.
 */
fun copyPicture(context: Context, file: java.io.File): Boolean = runCatching {
    val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file)
    val manager = context.getSystemService(ClipboardManager::class.java) ?: return false
    manager.setPrimaryClip(android.content.ClipData.newUri(context.contentResolver, INCOMING_LABEL, uri))
    true
}.getOrDefault(false)

/** The biggest side a picture made smaller to share keeps, as on the laptops. */
private const val MAX_PICTURE_SIDE = 4096

/**
 * A copied picture ready to share, with its kind: as it is when it's a PNG or JPEG of at most MAX_CLIP_PICTURE_BYTES,
 * else decoded smaller (no side over MAX_PICTURE_SIDE) and saved as a JPEG. Null when it can't be read, or still
 * doesn't fit. Slow for a big picture: call it off the main thread.
 */
fun shareablePicture(file: java.io.File): Pair<ByteArray, String>? = runCatching {
    val head = ByteArray(8).let { b -> b.copyOf(file.inputStream().use { it.read(b) }.coerceAtLeast(0)) }
    val png = head.size == 8 && head[0] == 0x89.toByte() && head[1] == 'P'.code.toByte() && head[2] == 'N'.code.toByte() && head[3] == 'G'.code.toByte()
    val jpeg = head.size >= 3 && head[0] == 0xFF.toByte() && head[1] == 0xD8.toByte() && head[2] == 0xFF.toByte()
    if ((png || jpeg) && file.length() <= MAX_CLIP_PICTURE_BYTES) return@runCatching file.readBytes() to (if (png) "image/png" else "image/jpeg")
    val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
    android.graphics.BitmapFactory.decodeFile(file.path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > MAX_PICTURE_SIDE) sample *= 2
    val bitmap = android.graphics.BitmapFactory.decodeFile(file.path, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample }) ?: return@runCatching null
    try {
        for (quality in listOf(85, 60)) {
            val out = java.io.ByteArrayOutputStream()
            bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, quality, out)
            if (out.size() <= MAX_CLIP_PICTURE_BYTES) return@runCatching out.toByteArray() to "image/jpeg"
        }
        null
    } finally {
        bitmap.recycle()
    }
}.getOrNull()

private const val MAX_IMAGE = 25L * 1024 * 1024

private const val KEY = "copied_history"
/** The most kept whatever the setting, as on the laptops. */
private const val MAX_COPIED = 1000
private const val DAY_MS = 24 * 60 * 60 * 1000L
private val listOf = ListSerializer(Copied.serializer())

/** What to share as soon as it's copied: whole links, emails, phone numbers, colour codes, or text with these words. */
@Serializable
data class AutoShare(
    val links: Boolean = false, val emails: Boolean = false, val phones: Boolean = false, val colors: Boolean = false,
    val words: List<String> = emptyList(),
)

/** The Clipboard tab's settings, the laptops' own (apps/desktop/src/clipboard-history.ts) with their defaults. */
@Serializable
data class ClipboardSettings(
    val on: Boolean = true,
    /** History is limited by age ("days") or by number of entries ("count"): whichever was picked. */
    val keepBy: String = "days",
    val keepDays: Int = 7,
    val keepItems: Int = 200,
    val autoShare: AutoShare = AutoShare(),
)

val KEEP_DAYS = listOf(7, 15, 30)
val KEEP_ITEMS = listOf(200, 500, 1000)
const val MAX_WORDS = 20
const val MAX_WORD_LENGTH = 40

fun Store.clipboardSettings(): ClipboardSettings =
    setting("clipboard_settings")?.let { runCatching { wire.decodeFromString(ClipboardSettings.serializer(), it) }.getOrNull() } ?: ClipboardSettings()

/** Saves the settings and drops what they no longer keep, pictures' files with them. */
fun Store.setClipboardSettings(settings: ClipboardSettings, dir: java.io.File) {
    setSetting("clipboard_settings", wire.encodeToString(ClipboardSettings.serializer(), settings))
    setCopied(copied(), dir)
}

/**
 * The laptops' patterns. Each matches the whole copied text, so copying a paragraph that mentions a link doesn't
 * share the paragraph; only copying the link itself does.
 */
private val patterns = mapOf<(AutoShare) -> Boolean, Regex>(
    { a: AutoShare -> a.links } to Regex("""^(?:https?://|www\.)\S+$""", RegexOption.IGNORE_CASE),
    { a: AutoShare -> a.emails } to Regex("""^[^\s@]+@[^\s@]+\.[^\s@]{2,}$"""),
    // With a country code (+), 7 to 15 digits; without, 10 to 15, so dates and short codes don't count.
    { a: AutoShare -> a.phones } to Regex("""^(?:\+(?:[\s().-]*\d){7,15}|(?:[\s().-]*\d){10,15})[\s().-]*$"""),
    { a: AutoShare -> a.colors } to Regex("""^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\([^)]{3,40}\))$""", RegexOption.IGNORE_CASE),
)

/** Whether this text should be shared as soon as it's copied. Words match whole, any case: "invoice" matches "Invoice #42". */
fun shouldAutoShare(text: String, rules: AutoShare): Boolean {
    val t = text.trim()
    if (patterns.any { (on, re) -> on(rules) && re.matches(t) }) return true
    if (rules.words.isEmpty()) return false
    val any = rules.words.joinToString("|") { Regex.escape(it) }
    return Regex("""(?:^|[^\p{L}\p{N}])(?:$any)(?:$|[^\p{L}\p{N}])""", RegexOption.IGNORE_CASE).containsMatchIn(t)
}

/** What this phone copied, newest first. */
fun Store.copied(): List<Copied> = setting(KEY)?.let { runCatching { wire.decodeFromString(listOf, it) }.getOrNull() }.orEmpty()
    // A recovery key is never kept, even one noted before this rule: it's gone the next time the list is saved.
    .filter { BackupLock.findKey(it.text) == null }

/** Keeps what the settings say (by age or by count); a dropped picture's file goes too when [dir] is given. */
private fun Store.setCopied(items: List<Copied>, dir: java.io.File? = null) {
    val s = clipboardSettings()
    val now = System.currentTimeMillis()
    val kept = (if (s.keepBy == "days") items.filter { now - it.at < s.keepDays * DAY_MS } else items.take(s.keepItems)).take(MAX_COPIED)
    val dropped = items - kept.toSet()
    if (dir != null) dropped.forEach { c -> c.image?.let { java.io.File(dir, it).delete() } }
    forgetShares(dropped)
    setSetting(KEY, wire.encodeToString(listOf, kept))
}

/** Adds text to the top; copying the same words again just moves them up, with when they were copied now. */
fun Store.addCopied(text: String) {
    val now = copied()
    if (now.firstOrNull()?.text == text) return setCopied(listOf(now.first().copy(at = System.currentTimeMillis())) + now.drop(1))
    setCopied(listOf(Copied(UUID.randomUUID().toString(), text, System.currentTimeMillis())) + now.filter { it.text != text })
}

/** Adds a picture (already saved under [copiedDir]) to the top; copying the same picture again just moves it up, as on the laptops. */
fun Store.addCopiedImage(file: java.io.File) {
    val sha = runCatching {
        val digest = java.security.MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) { val n = input.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) }
        }
        io.github.engineerdilnawaz.landrop.crypto.PairCrypto.hex(digest.digest())
    }.getOrNull()
    val now = copied()
    val same = sha?.let { s -> now.firstOrNull { it.sha256 == s } }
    if (same != null) {
        file.delete()
        return setCopied(listOf(same.copy(at = System.currentTimeMillis())) + (now - same))
    }
    setCopied(listOf(Copied(UUID.randomUUID().toString(), "", System.currentTimeMillis(), file.name, sha)) + now)
}

fun Store.removeCopied(id: String) {
    forgetShares(copied().filter { it.id == id })
    setCopied(copied().filter { it.id != id })
}

/** Which shared picture each Copied picture became (see Paired.shareClipPicture): gone with the entry. What's shared stays. */
private fun Store.forgetShares(gone: List<Copied>) {
    for (c in gone) if (c.image != null) clearSetting("clip_of:${c.id}")
}

/** Clears the whole Copied list, pictures' files with it. */
fun Store.clearCopied(dir: java.io.File) {
    copied().forEach { c -> c.image?.let { java.io.File(dir, it).delete() } }
    forgetShares(copied())
    setSetting(KEY, wire.encodeToString(listOf, emptyList()))
}

/**
 * Notes what's on the clipboard now, if it's new. Android lets only the app on screen read the clipboard, so this
 * runs when LANDrop gains focus and while it's open. Only the description is read until something new was copied, so
 * Android's "pasted from your clipboard" notice doesn't show every time. Passwords (marked sensitive) and what
 * LANDrop itself put there from a paired device are left out, and nothing at all while history is off. Returns the
 * text it noted, for sharing it automatically.
 */
fun captureClipboard(context: Context, store: Store): String? {
    val manager = context.getSystemService(ClipboardManager::class.java) ?: return null
    val description = manager.primaryClipDescription ?: return null
    val stamp = description.timestamp.toString()
    if (store.setting("copied_seen") == stamp) return null
    store.setSetting("copied_seen", stamp)
    if (!store.clipboardSettings().on) return null
    if (description.label == INCOMING_LABEL) return null
    // Marked sensitive (a password, a recovery key): never kept. Read on older Android too, for LANDrop's own copies.
    if (description.extras?.getBoolean("android.content.extra.IS_SENSITIVE") == true) return null
    // Copied in LANDrop: its words are in the description, so the clipboard itself is never read.
    description.extras?.getString(OWN_TEXT)?.trim()?.takeIf { it.isNotEmpty() }?.let { if (BackupLock.findKey(it) != null) return null; store.addCopied(it); return it }
    val item = manager.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0) ?: return null
    // A picture: a copy of it is kept here (up to 25 MB), since the app that copied it may not lend it again.
    if (description.hasMimeType("image/*")) {
        val uri = item.uri ?: return null
        runCatching {
            val ext = android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(context.contentResolver.getType(uri) ?: "image/png") ?: "png"
            val file = java.io.File(copiedDir(context), "${UUID.randomUUID()}.$ext")
            context.contentResolver.openInputStream(uri)!!.use { input ->
                file.outputStream().use { out ->
                    val buffer = ByteArray(64 * 1024)
                    var total = 0L
                    while (true) {
                        val n = input.read(buffer); if (n < 0) break
                        total += n; if (total > MAX_IMAGE) { file.delete(); return null }
                        out.write(buffer, 0, n)
                    }
                }
            }
            store.addCopiedImage(file)
        }
        return null
    }
    val text = item.coerceToText(context)?.toString()?.trim()
    if (text.isNullOrEmpty()) return null
    // A backup's recovery key (copied back from where it was saved, not marked sensitive there): never kept.
    if (BackupLock.findKey(text) != null) return null
    store.addCopied(text)
    return text
}

/** Where LANDrop's own copies carry their words, in the copy's description, which can be read without a "pasted" notice. */
private const val OWN_TEXT = "io.github.engineerdilnawaz.landrop.text"

/**
 * Copies words from LANDrop itself. The words ride in the copy's description too, so the history notes them without
 * reading the clipboard back, which Android would announce as "LANDrop pasted from your clipboard".
 */
fun copyText(context: Context, text: String, label: String = "LANDrop copy") {
    val clip = android.content.ClipData.newPlainText(label, text)
    clip.description.extras = android.os.PersistableBundle().apply { putString(OWN_TEXT, text) }
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(clip)
}

/** The clipboard label LANDrop gives what a paired device shared. */
const val INCOMING_LABEL = "LANDrop"
