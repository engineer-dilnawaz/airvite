package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.util.Log
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import javax.crypto.Cipher
import javax.crypto.CipherInputStream
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * What survives Android's "Clear storage": the app's own folders go with it, so LANDrop keeps a copy in the phone's
 * Documents/LANDrop. Chats, the phone's identity (so it's still the same phone to its paired devices), profile photos
 * and clipboard pictures go in one encrypted file there, rewritten on its schedule ([BackupWork]) or when the user
 * taps Back up; chat files themselves live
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
    /** Encrypted a piece at a time ([PairCrypto.sealFile]), so it's never held in memory whole; then its plain size. */
    private const val MAGIC_PIECES = "LDB3"
    private const val MAGIC_PIECES_LOCKED = "LDB4"
    private const val PIECES_LABEL = "landrop-backup"
    /** How much of the banner's bar each step fills: the snapshot, the zip, then the encrypting. */
    private const val SNAPSHOT_SHARE = 0.1f
    private const val ZIP_SHARE = 0.45f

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
        val files = top.firstOrNull { it.dir && it.name == "Files" }?.children().orEmpty().flatMap { if (it.dir) it.children() else listOf(it) }
            .filter { it.name != ".nomedia" && !it.name.endsWith(".restoring") }
        val to = filesDir(context)
        files.forEachIndexed { i, f ->
            progress(i, files.size)
            // Copied in under a new name, the old one removed, then renamed: never two full copies for long.
            val dest = chatFile(to, f.name).also { it.parentFile?.mkdirs() }
            val part = File(dest.parentFile, "${f.name}.restoring")
            f.open().use { input -> part.outputStream().use { input.copyTo(it) } }
            f.delete()
            part.renameTo(dest)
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
        val raw = java.io.DataInputStream(input.buffered())
        val magic = ByteArray(4).also { raw.readFully(it) }
        val pieces = String(magic) == MAGIC_PIECES || String(magic) == MAGIC_PIECES_LOCKED
        val locked = when (String(magic)) {
            MAGIC, MAGIC_PIECES -> false
            MAGIC_LOCKED, MAGIC_PIECES_LOCKED -> true
            else -> throw IllegalArgumentException("not a LANDrop backup")
        }
        if (locked && recovery == null) throw Locked()
        val openWith = if (locked) BackupLock.keyFor(recovery!!) else key
        // Into a scratch folder first: a copy that fails half way changes nothing.
        val scratch = File(context.cacheDir, "restore").apply { deleteRecursively(); mkdirs() }
        val restored = File(scratch, DB)
        val zipped = File(context.cacheDir, "restore.zip").apply { delete() }
        try {
            // Written a piece at a time: opened the same way into a file, every piece checked, never held in memory whole.
            // One from before is opened in one go, as it was written.
            val plain = if (pieces) {
                val size = raw.readLong()
                zipped.outputStream().buffered().use { PairCrypto.openFile(openWith.encoded, PIECES_LABEL, size, raw, it) }
                zipped.inputStream().buffered()
            } else {
                val iv = ByteArray(12).also { raw.readFully(it) }
                CipherInputStream(raw, Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, openWith, GCMParameterSpec(128, iv)) })
            }
            ZipInputStream(plain).use { zip ->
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
        } finally {
            zipped.delete()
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
        // A copy's rows may be numbered afresh (VACUUM INTO), and search's index points at them by number: it's made
        // again from the restored messages (Store.onOpen) instead of trusted. Its version stays as it was: winding it back
        // would run upgrades it already has again, and those fail on tables and columns that are already there.
        runCatching {
            android.database.sqlite.SQLiteDatabase.openDatabase(pending.path, null, android.database.sqlite.SQLiteDatabase.OPEN_READWRITE).use {
                for (t in listOf("messages_fts_ai", "messages_fts_bu", "messages_fts_au", "messages_fts_bd")) it.execSQL("DROP TRIGGER IF EXISTS $t")
                it.execSQL("DROP TABLE IF EXISTS messages_fts")
                it.execSQL("DROP TABLE IF EXISTS search_index")
            }
        }.onFailure { Log.w(TAG, "couldn't reset search in the restored chats", it) }
        listOf("", "-wal", "-shm", "-journal").forEach { File(db.path + it).delete() }
        if (!pending.renameTo(db)) Log.w(TAG, "couldn't swap in the restored chats")
    }

    /** A backup being written, or one just finished: the banner over the app shows it. */
    sealed interface Progress {
        /** How far it is, 0 to 1. */
        data class Running(val done: Float) : Progress
        data class Done(val at: Long) : Progress
        data class Failed(val at: Long) : Progress
    }
    val progress = kotlinx.coroutines.flow.MutableStateFlow<Progress?>(null)

    /**
     * Writes the copy: a consistent snapshot of the database and the small folders, zipped, then encrypted a piece at a
     * time and swapped in whole. Encrypted in one go, Android held the whole copy in memory until the end, and a big
     * history ran the app out of memory. Whether it was written.
     */
    @Synchronized
    fun write(context: Context, store: Store): Boolean {
        if (!available || !(home.isDirectory || home.mkdirs())) return false
        // Paused, but restored from a folder handed back then: that folder clears the old copy, so the backup goes on.
        if (store.setting("backup_blocked") != null) store.setting(TREE)?.let { clearOld(context, android.net.Uri.parse(it)) }
        progress.value = Progress.Running(0f)
        // Said in whole percents: the banner needn't redraw for every piece.
        fun at(done: Float) {
            val now = (progress.value as? Progress.Running)?.done ?: 0f
            if ((done * 100).toInt() > (now * 100).toInt()) progress.value = Progress.Running(done)
        }
        val snapshot = File(context.cacheDir, "backup.db").apply { delete() }
        val zipped = File(context.cacheDir, "backup.zip").apply { delete() }
        val written = runCatching {
            store.readableDatabase.execSQL("VACUUM INTO '${snapshot.path.replace("'", "''")}'")
            at(SNAPSHOT_SHARE)
            // Locked: with the recovery key, opened from its seal. Never quietly with the built-in key instead.
            val recovery = store.setting(LOCK)?.let { BackupLock.open(it) ?: error("the backup lock's key can't be opened") }
            // Profile photos, copied and shared clipboard pictures (not half-fetched ones), under files/ as they are in the app's own folder.
            val small = listOf("avatar.jpg", "avatars", "copied", "clips").map { File(context.filesDir, it) }.filter { it.exists() }
                .flatMap { top -> top.walkTopDown().filter { it.isFile && !it.name.endsWith(".part") }.toList() }
            val total = snapshot.length() + small.sumOf { it.length() }
            var read = 0L
            ZipOutputStream(zipped.outputStream().buffered()).use { zip ->
                val buffer = ByteArray(64 * 1024)
                fun put(name: String, from: File) {
                    zip.putNextEntry(ZipEntry(name))
                    from.inputStream().use { input ->
                        while (true) {
                            val n = input.read(buffer).takeIf { it > 0 } ?: break
                            zip.write(buffer, 0, n)
                            read += n
                            at(SNAPSHOT_SHARE + ZIP_SHARE * read / maxOf(1L, total))
                        }
                    }
                    zip.closeEntry()
                }
                put(DB, snapshot)
                small.forEach { put("files/" + it.relativeTo(context.filesDir).path, it) }
            }
            snapshot.delete()
            // A new name each time: one left from before a Clear storage can't be written over.
            val temp = File(home, ".backup-${System.nanoTime()}.tmp")
            val size = zipped.length()
            var sealed = 0L
            temp.outputStream().buffered().use { raw ->
                val out = java.io.DataOutputStream(raw)
                out.write((if (recovery != null) MAGIC_PIECES_LOCKED else MAGIC_PIECES).toByteArray())
                out.writeLong(size)
                val sealWith = (recovery?.let(BackupLock::keyFor) ?: key).encoded
                zipped.inputStream().buffered().use { input ->
                    PairCrypto.sealFile(sealWith, PIECES_LABEL, size, input, out) { n -> sealed += n; at(SNAPSHOT_SHARE + ZIP_SHARE + (1 - SNAPSHOT_SHARE - ZIP_SHARE) * sealed / maxOf(1L, size)) }
                }
                out.flush()
            }
            // Always the one file. After Clear storage the old one can't be replaced until the user hands the folder back
            // (Start fresh, or the Settings note): till then the backup waits rather than leaving a second file.
            val replaced = temp.renameTo(file) || (file.delete() && temp.renameTo(file))
            // Only when it changes: a change of setting writes the backup again.
            if (replaced != (store.setting("backup_blocked") == null)) if (replaced) store.clearSetting("backup_blocked") else store.setSetting("backup_blocked", "1")
            // Extra copies an earlier version wrote beside it.
            if (replaced) home.listFiles()?.filter { it != file && (it.name.startsWith("LANDrop backup") || (it.name.startsWith(".backup-") && it != temp)) }?.forEach { it.delete() }
            temp.delete()
            replaced
        }.onFailure { Log.w(TAG, "couldn't write the backup", it) }.getOrDefault(false)
        snapshot.delete()
        zipped.delete()
        progress.value = if (written) Progress.Done(System.currentTimeMillis()) else Progress.Failed(System.currentTimeMillis())
        return written
    }

    /**
     * Chat files still in the app's own folder (from before) move to Documents/LANDrop/Files, a few at a time; ones
     * kept straight in Files (from before its folders) each go into theirs, a rename on the same disk. True once none
     * is left anywhere but its folder.
     */
    fun moveOldFiles(context: Context, to: File): Boolean {
        val old = File(context.filesDir, "chat-files")
        if (available && old != to) {
            old.listFiles()?.forEach { f ->
                runCatching {
                    val dest = chatFile(to, f.name).also { it.parentFile?.mkdirs() }
                    if (!dest.exists()) f.copyTo(dest)
                    f.delete()
                }.onFailure { Log.w(TAG, "couldn't move ${f.name}", it) }
            }
            old.delete()
        }
        to.listFiles { f -> f.isFile && f.name != ".nomedia" }?.forEach { f ->
            runCatching {
                val dest = chatFile(to, f.name).also { it.parentFile?.mkdirs() }
                if (!dest.exists() && !f.renameTo(dest)) Log.w(TAG, "couldn't move ${f.name} into its folder")
            }.onFailure { Log.w(TAG, "couldn't move ${f.name}", it) }
        }
        return !old.exists() && to.listFiles { f -> f.isFile && f.name != ".nomedia" }.isNullOrEmpty()
    }

    /** The built-in key: stops casual reading only, as said above. */
    private val key = SecretKeySpec(MessageDigest.getInstance("SHA-256").digest("LANDrop on-device backup, key 1".toByteArray()), "AES")
}
