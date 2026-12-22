package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.util.Log
import java.io.File

/**
 * The one-time clean start for AirVite's go-live: everything said and shared before is deleted, never carried over.
 * Settings (name, photo, appearance, preferences) and paired devices (their keys and where they're reached) stay, so
 * the paired chats carry on, empty. Runs at start before anything reads the chats, once per [DATA_GENERATION]; the
 * marker is written last, so one cut short runs again in full next start.
 */
object Wipe {
    /** Raised only to wipe everything again; nothing is ever migrated across it. */
    const val DATA_GENERATION = 1
    /** The setting holding the generation this phone's data belongs to. */
    const val MARKER = "data_generation"

    /** Chats and their messages, the Lounge, groups, clipboard history and everything tied to them. */
    val TABLES = listOf(
        "messages", "trash", "trash_at", "forgotten", "lounge_forgotten", "lounge_seen", "outbox", "reads",
        "clips", "copies", "chat_events", "groups", "group_members",
    )

    /** The kv keys that hold content (drafts, the Copied list, notes, per-message marks, the backup lock), not settings. */
    fun isContent(key: String): Boolean {
        val setting = key.removePrefix("setting.").takeIf { it != key } ?: return key == "seen_edits"
        return setting in CONTENT_SETTINGS || CONTENT_PREFIXES.any { setting.startsWith(it) }
    }

    private val CONTENT_SETTINGS = setOf(
        "copied_history", "copied_seen", "forwarded_to", "history_asks", "notes", "notes.read",
        Backup.LOCK, "restore_offer",
    )
    private val CONTENT_PREFIXES = listOf("draft:", "clip_of:", "downloaded:", "history_asked:", "stream_told:", "stream_kept:")

    /** Whether data from an earlier generation (or from before there were generations) is still here. */
    fun due(stored: String?): Boolean = (stored?.toIntOrNull() ?: 0) < DATA_GENERATION

    /**
     * Deletes the chats' files and thumbnails the app keeps in its own folders: every file in `chatFiles` but its
     * .nomedia, the folders in `whole` (the Copied pictures, shared clips, deleted-for-me files, cache) entirely.
     */
    fun deleteFiles(chatFiles: List<File>, whole: List<File>) {
        for (dir in chatFiles) dir.listFiles()?.forEach { if (it.name != ".nomedia") it.deleteRecursively() }
        for (dir in whole) dir.listFiles()?.forEach { it.deleteRecursively() }
    }

    /** At start, before the Node opens the chats. A failure is written down and the app carries on: rule one. */
    fun runOnce(context: Context) {
        try {
            Store(context).use { store ->
                if (!due(store.setting(MARKER))) return
                Log.i(TAG, "wiping data from before generation $DATA_GENERATION")
                val db = store.writableDatabase
                db.beginTransaction()
                try {
                    for (table in TABLES) db.delete(table, null, null)
                    val keys = db.rawQuery("SELECT key FROM kv", null).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
                    for (key in keys.filter(::isContent)) db.delete("kv", "key = ?", arrayOf(key))
                    db.setTransactionSuccessful()
                } finally {
                    db.endTransaction()
                }
                deleteFiles(
                    chatFiles = listOf(store.filesDir, File(context.filesDir, "chat-files")),
                    whole = listOf(
                        File(store.filesDir.parentFile ?: store.filesDir, ".trash"),
                        File(context.filesDir, "copied"), File(context.filesDir, "clips"), context.cacheDir,
                    ),
                )
                runCatching { Backup.deleteCopy() }.onFailure { Log.w(TAG, "couldn't delete the old backup", it) }
                runCatching { BackupLock.forget() }.onFailure { Log.w(TAG, "couldn't drop the backup lock's key", it) }
                store.setSetting(MARKER, DATA_GENERATION.toString())
            }
        } catch (e: Exception) {
            Log.w(TAG, "the one-time wipe failed; carrying on", e)
        }
    }

    private const val TAG = "AirViteWipe"
}
