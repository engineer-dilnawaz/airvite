package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.util.Log
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import javax.crypto.Cipher
import javax.crypto.CipherInputStream
import javax.crypto.CipherOutputStream
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * What survives Android's "Clear storage": the app's own folders go with it, so LANDrop keeps a copy in the phone's
 * Documents/LANDrop. Chats, the phone's identity (so it's still the same phone to its paired devices), profile photos
 * and clipboard pictures go in one encrypted file there, rewritten soon after each change; chat files themselves live
 * in Documents/LANDrop/Files, once, hidden from the Gallery. Deleting this copy is the user's choice.
 *
 * Locked with a key inside the app: other apps reading the folder see only scrambled bytes, but anyone who takes the
 * public app apart could open a copy they got hold of. The backup lock in Settings ([BackupLock]) is the real protection.
 *
 * Android 10 needs a permission prompt to write there, so it keeps everything in the app's own folders as before.
 */
object Backup {
    private const val TAG = "LANDropBackup"
    private const val MAGIC = "LDB1"
    /** Locked with the user's recovery key (see [BackupLock]) instead of the built-in one. */
    private const val MAGIC_LOCKED = "LDB2"

    /** What [restoreFrom] says when the backup is locked and needs its recovery key. */
    const val LOCKED = "locked"
    private const val DB = "landrop.db"
    private const val PENDING = "landrop.db.restored"

    /** Android 11 and later: Documents is written to directly, no permission needed for the app's own files. */
    val available = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R

    /** LANDrop Test (-PtestApp) keeps its own folder, so it never sees, restores or overwrites the real app's backup. */
    private val name = if (io.github.engineerdilnawaz.landrop.BuildConfig.APPLICATION_ID.endsWith(".test")) "LANDrop Test" else "LANDrop"
    private val home get() = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), name)
    private val file get() = File(home, "LANDrop backup.ldb")

    /** Where chat files are kept: Documents/LANDrop/Files, or the app's own folder on Android 10. */
    fun filesDir(context: Context): File {
        if (!available) return File(context.filesDir, "chat-files").apply { mkdirs() }
        val dir = File(home, "Files")
        // Hidden from the Gallery and music apps: they're the chats' files, not the phone's photos.
        if (!dir.exists() && dir.mkdirs()) runCatching { File(dir, ".nomedia").createNewFile() }
        return dir.takeIf { it.isDirectory } ?: File(context.filesDir, "chat-files").apply { mkdirs() }
    }

    /** Documents/LANDrop, for the system's folder picker to open at. */
    val folder: android.net.Uri = android.provider.DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Documents/$name")

    /** Deletes this app's backup copy in Documents/LANDrop (and any half-written one) written before `before`; its chat files are left to the caller. */
    fun deleteCopy(before: Long) {
        (listOf(file) + home.listFiles { f -> f.name.startsWith(".backup-") }.orEmpty()).filter { it.lastModified() < before }.forEach { it.delete() }
    }

    /** A backup in Documents/LANDrop: seen even when it can't be opened yet. */
    fun exists() = available && file.exists()

    /** When the backup was last written, and its size: shown on the Restore screen. */
    fun saved(): Pair<Long, Long>? = file.takeIf { exists() }?.let { it.lastModified() to it.length() }

    /** A file in the folder the user handed back. */
    private class Item(val name: String, val dir: Boolean, val modified: Long, val open: () -> java.io.InputStream, val delete: () -> Unit, val children: () -> List<Item>)

    private fun items(context: Context, tree: android.net.Uri): List<Item> {
        val resolver = context.contentResolver
        fun children(docId: String): List<Item> =
            resolver.query(
                DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId),
                arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_LAST_MODIFIED),
                null, null, null,
            )?.use { c ->
                generateSequence {
                    if (!c.moveToNext()) return@generateSequence null
                    val id = c.getString(0)
                    val uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)
                    Item(c.getString(1), c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR, c.getLong(3), { resolver.openInputStream(uri)!! }, { DocumentsContract.deleteDocument(resolver, uri) }, { children(id) })
                }.toList()
            }.orEmpty()
        return children(DocumentsContract.getTreeDocumentId(tree))
    }

    private fun isBackup(it: Item) = !it.dir && (it.name.startsWith("LANDrop backup") || it.name.startsWith(".backup-"))

    /**
     * Start fresh, or a backup paused: the old copy, no longer the app's own after Clear storage, is removed through the
     * folder the user handed back, so the next backup takes its place. Whether it worked.
     */
    fun clearOld(context: Context, tree: android.net.Uri): Boolean = runCatching {
        items(context, tree).filter(::isBackup).forEach { it.delete() }
        !file.exists()
    }.getOrElse { Log.w(TAG, "couldn't remove the old backup", it); false }

    /**
     * After Clear storage (or a reinstall) Android no longer counts LANDrop's own files as its own, so it can open them
     * only once the user hands the folder back through the system's picker. Null when done, otherwise words saying why not.
     */
    fun restoreFrom(context: Context, tree: android.net.Uri, recovery: String?, progress: (done: Int, of: Int) -> Unit): String? {
        val failed = runCatching { items(context, tree) }
            .fold({ restore(context, it, recovery, progress) }, { Log.w(TAG, "couldn't open the folder", it); "Couldn't open that folder." })
        if (failed == null) keepFolder(context, tree)
        return failed
    }

    /** The setting holding the folder handed back at Restore, kept so the backup goes on there without asking again. */
    private const val TREE = "backup_tree"

    /**
     * Restored: the backup stays on in the same folder. The folder's permission is kept past restarts and saved in the
     * restored chats, and a "paused" carried over from the copy is dropped, so newer chats are backed up from the start.
     */
    private fun keepFolder(context: Context, tree: android.net.Uri) = runCatching {
        context.contentResolver.takePersistableUriPermission(tree, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        android.database.sqlite.SQLiteDatabase.openDatabase(context.getDatabasePath(PENDING).path, null, android.database.sqlite.SQLiteDatabase.OPEN_READWRITE).use {
            it.execSQL("DELETE FROM kv WHERE key = 'setting.backup_blocked'")
            it.execSQL("INSERT OR REPLACE INTO kv (key, value) VALUES ('setting.$TREE', ?)", arrayOf(tree.toString()))
        }
    }.onFailure { Log.w(TAG, "couldn't keep the backup folder", it) }

    /**
     * The chats are unpacked for the next start, and each chat file is copied back in as the app's own, so they stay
     * readable without the folder being handed back again.
     */
    private fun restore(context: Context, top: List<Item>, recovery: String?, progress: (done: Int, of: Int) -> Unit): String? = runCatching {
        // The newest copy: earlier versions could leave more than one.
        val backup = top.filter { !it.dir && it.name.startsWith("LANDrop backup") && it.name.endsWith(".ldb") }.maxByOrNull { it.modified }
            ?: return "There's no AirVite backup in that folder. Pick Documents/LANDrop."
        backup.open().use { unpack(context, it, context.getDatabasePath(PENDING), recovery) }
        val files = top.firstOrNull { it.dir && it.name == "Files" }?.children().orEmpty().filter { it.name != ".nomedia" && !it.name.endsWith(".restoring") }
        val to = filesDir(context)
        files.forEachIndexed { i, f ->
            progress(i, files.size)
            // Copied in under a new name, the old one removed, then renamed: never two full copies for long.
            val part = File(to, "${f.name}.restoring")
            f.open().use { input -> part.outputStream().use { input.copyTo(it) } }
            f.delete()
            part.renameTo(File(to, f.name))
        }
        // All of them go, the one just read too: it's no longer the app's own and couldn't be replaced, and what was in it
        // is unpacked here now, so the next backup (from the restored chats) takes its place.
        top.filter(::isBackup).forEach { runCatching { it.delete() } }
        progress(files.size, files.size)
        null
    }.getOrElse {
        when (it) {
            is Locked -> LOCKED
            is WrongKey -> "That recovery key doesn't open this backup. Check it and try again."
            else -> { Log.w(TAG, "couldn't restore", it); "Couldn't restore: ${it.message ?: "the copy couldn't be read"}" }
        }
    }

    private class Locked : Exception()
    private class WrongKey : Exception()

    /**
     * Unpacks a backup: its database to [db] (swapped in at the next start), its small folders into the app's own. A
     * locked one needs its [recovery] key, which is sealed again here with this install's vault, so backups go on locked.
     */
    private fun unpack(context: Context, input: java.io.InputStream, db: File, recovery: String?) {
        val raw = input.buffered()
        val magic = ByteArray(4).also { raw.read(it) }
        val locked = when (String(magic)) {
            MAGIC -> false
            MAGIC_LOCKED -> true
            else -> throw IllegalArgumentException("not a LANDrop backup")
        }
        if (locked && recovery == null) throw Locked()
        val iv = ByteArray(12).also { raw.read(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, if (locked) BackupLock.keyFor(recovery!!) else key, GCMParameterSpec(128, iv)) }
        // Into a scratch folder first: a copy that fails half way changes nothing.
        val scratch = File(context.cacheDir, "restore").apply { deleteRecursively(); mkdirs() }
        val restored = File(scratch, DB)
        try {
            ZipInputStream(CipherInputStream(raw, cipher)).use { zip ->
                generateSequence { zip.nextEntry }.forEach { entry ->
                    val out = File(scratch, entry.name).canonicalFile
                    require(out.path.startsWith(scratch.canonicalPath)) { "bad entry" }
                    out.parentFile?.mkdirs()
                    out.outputStream().use { zip.copyTo(it) }
                }
            }
            require(restored.exists()) { "no chats in it" }
        } catch (e: Exception) {
            scratch.deleteRecursively()
            // A wrong key fails the check that ends every encrypted copy, so nothing unchecked is ever used.
            throw if (locked) WrongKey() else e
        }
        db.parentFile?.mkdirs()
        restored.copyTo(db, overwrite = true)
        if (locked) android.database.sqlite.SQLiteDatabase.openDatabase(db.path, null, android.database.sqlite.SQLiteDatabase.OPEN_READWRITE).use {
            it.execSQL("INSERT OR REPLACE INTO kv (key, value) VALUES ('setting.$LOCK', ?)", arrayOf(BackupLock.seal(recovery!!)))
        }
        File(scratch, "files").listFiles()?.forEach { it.copyRecursively(File(context.filesDir, it.name), overwrite = true) }
        scratch.deleteRecursively()
    }

    /** The setting holding the sealed recovery key while the lock is on. */
    const val LOCK = "backup_lock"

    /** At start, before the database opens: a restored copy waiting is swapped in for the fresh one. */
    fun swapInRestored(context: Context) {
        val pending = context.getDatabasePath(PENDING).takeIf { it.exists() } ?: return
        val db = context.getDatabasePath(DB)
        listOf("", "-wal", "-shm", "-journal").forEach { File(db.path + it).delete() }
        if (!pending.renameTo(db)) Log.w(TAG, "couldn't swap in the restored chats")
    }

    /** Writes the copy: a consistent snapshot of the database and the small folders, encrypted, swapped in whole. */
    @Synchronized
    fun write(context: Context, store: Store) {
        if (!available || !(home.isDirectory || home.mkdirs())) return
        // Paused, but restored from a folder handed back then: that folder clears the old copy, so the backup goes on.
        if (store.setting("backup_blocked") != null) store.setting(TREE)?.let { clearOld(context, android.net.Uri.parse(it)) }
        runCatching {
            val snapshot = File(context.cacheDir, "backup.db").apply { delete() }
            store.readableDatabase.execSQL("VACUUM INTO '${snapshot.path.replace("'", "''")}'")
            // Locked: with the recovery key, opened from its seal. Never quietly with the built-in key instead.
            val recovery = store.setting(LOCK)?.let { BackupLock.open(it) ?: error("the backup lock's key can't be opened") }
            val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, recovery?.let(BackupLock::keyFor) ?: key, GCMParameterSpec(128, iv)) }
            // A new name each time: one left from before a Clear storage can't be written over.
            val temp = File(home, ".backup-${System.nanoTime()}.tmp")
            temp.outputStream().buffered().use { raw ->
                raw.write((if (recovery != null) MAGIC_LOCKED else MAGIC).toByteArray())
                raw.write(iv)
                ZipOutputStream(CipherOutputStream(raw, cipher)).use { zip ->
                    fun put(name: String, from: File) {
                        zip.putNextEntry(ZipEntry(name))
                        from.inputStream().use { it.copyTo(zip) }
                        zip.closeEntry()
                    }
                    put(DB, snapshot)
                    // Profile photos, copied and shared clipboard pictures (not half-fetched ones), under files/ as they are in the app's own folder.
                    listOf("avatar.jpg", "avatars", "copied", "clips").map { File(context.filesDir, it) }.filter { it.exists() }.forEach { top ->
                        top.walkTopDown().filter { it.isFile && !it.name.endsWith(".part") }.forEach { put("files/" + it.relativeTo(context.filesDir).path, it) }
                    }
                }
            }
            snapshot.delete()
            // Always the one file. After Clear storage the old one can't be replaced until the user hands the folder back
            // (Start fresh, or the Settings note): till then the backup waits rather than leaving a second file.
            val replaced = temp.renameTo(file) || (file.delete() && temp.renameTo(file))
            // Only when it changes: a change of setting writes the backup again.
            if (replaced != (store.setting("backup_blocked") == null)) if (replaced) store.clearSetting("backup_blocked") else store.setSetting("backup_blocked", "1")
            // Extra copies an earlier version wrote beside it.
            if (replaced) home.listFiles()?.filter { it != file && (it.name.startsWith("LANDrop backup") || (it.name.startsWith(".backup-") && it != temp)) }?.forEach { it.delete() }
            temp.delete()
        }.onFailure { Log.w(TAG, "couldn't write the backup", it) }
    }

    /** Chat files still in the app's own folder (from before) move to Documents/LANDrop/Files, a few at a time. */
    fun moveOldFiles(context: Context, to: File) {
        val old = File(context.filesDir, "chat-files")
        if (!available || old == to) return
        old.listFiles()?.forEach { f ->
            runCatching {
                val dest = File(to, f.name)
                if (!dest.exists()) f.copyTo(dest)
                f.delete()
            }.onFailure { Log.w(TAG, "couldn't move ${f.name}", it) }
        }
        old.delete()
    }

    /** The built-in key: stops casual reading only, as said above. */
    private val key = SecretKeySpec(MessageDigest.getInstance("SHA-256").digest("LANDrop on-device backup, key 1".toByteArray()), "AES")
}
