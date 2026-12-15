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
 * public app apart could open a copy they got hold of. A passphrase of the user's own is the real protection (to come).
 *
 * Android 10 needs a permission prompt to write there, so it keeps everything in the app's own folders as before.
 */
object Backup {
    private const val TAG = "LANDropBackup"
    private const val MAGIC = "LDB1"
    private const val DB = "landrop.db"
    private const val PENDING = "landrop.db.restored"

    /** Android 11 and later: Documents is written to directly, no permission needed for the app's own files. */
    val available = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R

    private val home get() = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "LANDrop")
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
    val folder: android.net.Uri = android.provider.DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Documents/LANDrop")

    /**
     * After Clear storage (or a reinstall) Android no longer counts LANDrop's own files as its own, so it can't open
     * them until the user hands the folder back once, through the system's picker. Then: the chats are unpacked for
     * the next start, and each chat file is copied back in as the app's own. Null when done, otherwise words saying why not.
     */
    fun restoreFrom(context: Context, tree: android.net.Uri, progress: (done: Int, of: Int) -> Unit): String? = runCatching {
        val resolver = context.contentResolver
        data class Doc(val id: String, val name: String, val mime: String, val modified: Long)
        fun children(docId: String): List<Doc> =
            resolver.query(
                DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId),
                arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_LAST_MODIFIED),
                null, null, null,
            )?.use { c -> generateSequence { if (c.moveToNext()) Doc(c.getString(0), c.getString(1), c.getString(2), c.getLong(3)) else null }.toList() }.orEmpty()
        val top = children(DocumentsContract.getTreeDocumentId(tree))
        // The newest copy: there can be more than one after an earlier Clear storage.
        val backup = top.filter { it.name.startsWith("LANDrop backup") && it.name.endsWith(".ldb") }.maxByOrNull { it.modified }
            ?: return "There's no LANDrop backup in that folder. Pick Documents/LANDrop."
        resolver.openInputStream(DocumentsContract.buildDocumentUriUsingTree(tree, backup.id))!!.use { unpack(context, it, context.getDatabasePath(PENDING)) }
        val files = top.firstOrNull { it.name == "Files" && it.mime == DocumentsContract.Document.MIME_TYPE_DIR }?.let { children(it.id) }.orEmpty().filter { it.name != ".nomedia" && !it.name.endsWith(".restoring") }
        val to = filesDir(context)
        files.forEachIndexed { i, (id, name) ->
            progress(i, files.size)
            // Copied in under a new name, the old one removed, then renamed: never two full copies for long.
            val doc = DocumentsContract.buildDocumentUriUsingTree(tree, id)
            val part = File(to, "$name.restoring")
            resolver.openInputStream(doc)!!.use { input -> part.outputStream().use { input.copyTo(it) } }
            DocumentsContract.deleteDocument(resolver, doc)
            part.renameTo(File(to, name))
        }
        // Older copies and half-written ones, left from before, can be removed now the folder's been handed back.
        top.filter { it.id != backup.id && (it.name.startsWith("LANDrop backup") || it.name.startsWith(".backup-")) }
            .forEach { runCatching { DocumentsContract.deleteDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, it.id)) } }
        progress(files.size, files.size)
        null
    }.getOrElse { Log.w(TAG, "couldn't restore", it); "Couldn't restore: ${it.message ?: "the copy couldn't be read"}" }

    /** Unpacks a backup: its database to [db] (swapped in at the next start), its small folders into the app's own. */
    private fun unpack(context: Context, input: java.io.InputStream, db: File) {
        val raw = input.buffered()
        val magic = ByteArray(4).also { raw.read(it) }
        require(String(magic) == MAGIC) { "not a LANDrop backup" }
        val iv = ByteArray(12).also { raw.read(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv)) }
        // Into a scratch folder first: a copy that fails half way changes nothing.
        val scratch = File(context.cacheDir, "restore").apply { deleteRecursively(); mkdirs() }
        ZipInputStream(CipherInputStream(raw, cipher)).use { zip ->
            generateSequence { zip.nextEntry }.forEach { entry ->
                val out = File(scratch, entry.name).canonicalFile
                require(out.path.startsWith(scratch.canonicalPath)) { "bad entry" }
                out.parentFile?.mkdirs()
                out.outputStream().use { zip.copyTo(it) }
            }
        }
        val restored = File(scratch, DB)
        require(restored.exists()) { "no chats in it" }
        db.parentFile?.mkdirs()
        restored.copyTo(db, overwrite = true)
        File(scratch, "files").listFiles()?.forEach { it.copyRecursively(File(context.filesDir, it.name), overwrite = true) }
        scratch.deleteRecursively()
    }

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
        runCatching {
            val snapshot = File(context.cacheDir, "backup.db").apply { delete() }
            store.readableDatabase.execSQL("VACUUM INTO '${snapshot.path.replace("'", "''")}'")
            val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv)) }
            // A new name each time: one left from before a Clear storage can't be written over.
            val temp = File(home, ".backup-${System.nanoTime()}.tmp")
            temp.outputStream().buffered().use { raw ->
                raw.write(MAGIC.toByteArray())
                raw.write(iv)
                ZipOutputStream(CipherOutputStream(raw, cipher)).use { zip ->
                    fun put(name: String, from: File) {
                        zip.putNextEntry(ZipEntry(name))
                        from.inputStream().use { it.copyTo(zip) }
                        zip.closeEntry()
                    }
                    put(DB, snapshot)
                    // Profile photos and clipboard pictures, under files/ as they are in the app's own folder.
                    listOf("avatar.jpg", "avatars", "copied").map { File(context.filesDir, it) }.filter { it.exists() }.forEach { top ->
                        top.walkTopDown().filter { it.isFile }.forEach { put("files/" + it.relativeTo(context.filesDir).path, it) }
                    }
                }
            }
            snapshot.delete()
            // After Clear storage the old copy isn't the app's own any more and can't be replaced: a new one goes beside
            // it, and a restore takes the newest.
            val target = File(home, store.setting("backup_name") ?: file.name)
            if (!temp.renameTo(target) && !(target.delete() && temp.renameTo(target))) {
                val beside = File(home, "LANDrop backup ${System.currentTimeMillis()}.ldb")
                if (temp.renameTo(beside)) store.setSetting("backup_name", beside.name)
            }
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
