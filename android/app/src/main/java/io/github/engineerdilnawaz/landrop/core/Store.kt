package io.github.engineerdilnawaz.landrop.core

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.serialization.encodeToString

/** A device this phone is paired with. */
data class PairedDevice(
    val id: String,
    val name: String,
    val publicKey: String,
    /** Where it answered last; null until it's been heard. */
    val url: String?,
    val lastSeen: Long?,
    val unpaired: Boolean,
    val face: String?,
    /** When it was paired: where a chat with nothing said yet sits in the list. */
    val pairedAt: Long,
    /** Unpaired and taken off Devices by this phone's person, until the two pair again. Its chat stays. */
    val removed: Boolean = false,
)

/** A message in a paired chat. This phone's own are stored as sent by "self". */
data class Message(
    val id: String,
    val chatId: String,
    val senderId: String,
    val senderName: String,
    val createdAt: Long,
    val text: String?,
    val replyTo: ReplyTo?,
    /** This phone's own: the other device has it (it left the outbox). */
    val delivered: Boolean,
    val attachment: Attachment? = null,
    /** Removed for everyone: what it said and carried is gone, and it shows as "This message was deleted". */
    val deleted: Boolean = false,
    /** Its sender changed what it says, last at this time: it shows "Edited". */
    val editedAt: Long? = null,
    /**
     * The Wi-Fi Lounge: which Wi-Fi it was said or heard on (its router's address and size, or "hotspot"), for the
     * Lounge's filter chips. Null for one from before they were kept, and for every other chat.
     */
    val network: String? = null,
    /** Sent in one pick with others: they share this id and show as one album. Older messages have none and are grouped by time. */
    val albumId: String? = null,
    /** How many its album holds, as its sender said with its first: the album shows whole while the rest arrive. */
    val albumCount: Int? = null,
    /** Who reacted with what, oldest first: read with a chat's page (Store.bubbles), never stored on the row. */
    val reactions: List<Reaction> = emptyList(),
    /** This phone's own: the device it went to refused it (400), so it isn't waiting any more; Send again tries once more. */
    val refused: Boolean = false,
    /** A call's row (Calls): written here when the call ends, never sent; no words, file or album. */
    val call: CallRecord? = null,
)

/**
 * A message's file, as the laptops keep one: "uploading" until its bytes are here and match `sha256` (this phone's
 * own: until they're copied in), then "ready"; "failed" when this phone's own couldn't be read. `source` is where this
 * phone's own came from, to try again; `ratio` and `seconds` are worked out here, for drawing it, and never sent.
 * "removed" when it was removed from this phone to free up space: its name and type stay, its bytes are gone;
 * "evicted" the same, done to stay under Settings → Storage → Keep at most.
 */
/** A chat's messages, and how many are photos, videos and other files. */
data class ChatCounts(val messages: Int, val photos: Int, val videos: Int, val files: Int, val links: Int = 0)

/** A chat info's tabs, each read a page at a time (Store.infoPage). */
enum class InfoTab { Media, Files, Links }

/** How many links a message's words hold, as its info's Links tab lists them. */
internal fun linkCount(text: String?): Int = if (text == null) 0 else io.github.engineerdilnawaz.landrop.ui.urlPattern.findAll(text).count()

data class Attachment(
    val name: String,
    val size: Long,
    val mimeType: String,
    val sha256: String?,
    val status: String,
    val source: String? = null,
    val ratio: Float? = null,
    val seconds: Int? = null,
    /** A Wi-Fi Lounge file: when its sender stops offering it. */
    val expiresAt: Long? = null,
    /** A Lounge file kept on another LANDrop: that one's id. Null for this phone's own and every other file. */
    val holder: String? = null,
    /** A Lounge file someone here asked for: fetched the moment its holder is heard. */
    val wanted: Boolean = false,
    /** A Lounge file its sender stopped sharing. */
    val stopped: Boolean = false,
    /** A Lounge photo's or video's small preview from its sender, a JPEG data URL: shown until it's fetched. */
    val thumb: String? = null,
) {
    val ready get() = status == "ready"
    /** Streamed: kept on its sender's phone, played and saved from there while it's here. */
    val live get() = status == "live"
    /** A Lounge file no longer offered: stopped, or past its end. */
    val ended get() = stopped || (expiresAt != null && expiresAt <= System.currentTimeMillis())
    /** Removed from this phone: by its person to free up space, or "evicted" to stay under Keep at most. */
    val removed get() = status == "removed" || status == "evicted"
    val evicted get() = status == "evicted"
}

/** Someone on another LANDrop who saw one of this phone's own Lounge messages: their id, their name, and when first. */
data class LoungeViewer(val id: String, val name: String, val at: Long)

/** A file kept on this phone, as Settings → Storage lists it. */
data class StoredFile(val messageId: String, val chatId: String, val name: String, val mimeType: String, val size: Long, val createdAt: Long)

/** A shared clip: words, or a picture ([image], with empty text) kept under clipsDir by its id once it's here. */
data class Clip(val id: String, val text: String, val at: Long, val deviceId: String, val image: WireClipImage? = null)

/**
 * A pairing starting or ending, or a request for chat history, as the chat shows it among the messages; the same kinds
 * as the laptops' PairEvent. A history request is one event at the time it was asked, whose kind follows its answer.
 */
data class ChatEvent(val kind: String, val at: Long, val count: Int? = null)

/** Search in a chat counts its matches up to this; past it, "999+", and each step reads on to the next instead. */
const val SEARCH_CAP = 1000

/**
 * The messages table's `delivered` column: this phone's own still waiting (0), delivered (1), or refused by the device it
 * went to (-1). Refused is its own value so it reads as neither waiting (it would sit on the clock as if it could still
 * go) nor delivered, and survives a restart.
 */
private const val WAITING = 0
private const val DELIVERED = 1
private const val REFUSED = -1
internal fun deliveryColumn(delivered: Boolean, refused: Boolean) = when { delivered -> DELIVERED; refused -> REFUSED; else -> WAITING }
internal fun deliveryOf(column: Int): Pair<Boolean, Boolean> = (column == DELIVERED) to (column == REFUSED)
/** How many messages from before search had its index are indexed in one go: a few milliseconds a slice. */
private const val SEARCH_INDEX_SLICE = 5000L
/** How many rows of messages from before kept counts are looked at for links in one short transaction (buildKeptCounts). */
private const val KEPT_COUNTS_SLICE = 20000L
/** Scripts written without spaces between words: the index can't tell their words apart. */
private val UNSPACED = setOf(Character.UnicodeScript.HAN, Character.UnicodeScript.HIRAGANA, Character.UnicodeScript.KATAKANA, Character.UnicodeScript.HANGUL, Character.UnicodeScript.THAI)
private val WORD = Regex("[\\p{L}\\p{N}]+")
private val MARKS = Regex("\\p{Mn}+")

/** `text`'s words as the search index takes them: letters and digits, any case, accents dropped. */
internal fun searchWords(text: String): List<String> =
    WORD.findAll(MARKS.replace(java.text.Normalizer.normalize(text.lowercase(java.util.Locale.ROOT), java.text.Normalizer.Form.NFD), "")).map { it.value }.toList()

/** `q` anywhere in a message's words, for LIKE (any case). */
private fun likeOf(q: String) = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"

/** Albums bigger than this are read on a chat's page only as far as their bubble draws (see Store.bubbles). */
const val WHOLE_ALBUM_MAX = 50
/** How many of an album's tiles its bubble draws. */
const val ALBUM_SHOWN = 4

/** Where a bubble sits in its chat: when its last message came, and that message's row, which breaks ties. */
data class BubbleAt(val at: Long, val row: Long)

/**
 * One bubble of a chat (Store.bubbles): a message, or an album sent with its id, whose messages come together, oldest
 * first; a big album's only as far as its bubble draws, with `rest` summing up the others.
 */
class Bubble(val key: String, val at: BubbleAt, val messages: List<Message>, val rest: AlbumRest?)

/**
 * A big album on a chat's page, past the few of its messages the page holds: every message's id (what deleting or
 * forwarding it acts on), how many there are, how many are here, whether all were delivered, how many are streamed,
 * and how many of those were stopped.
 */
class AlbumRest(val ids: List<String>, val count: Int, val ready: Int, val delivered: Boolean, val streams: Int, val stoppedStreams: Int)

/** What a chat page gives a preview as, before its message's id: read with Store.thumb when it's drawn. */
const val THUMB_REF = "thumb:"

/** Said as the chat that changed when it could be any of them (Store.chatChanges). */
private const val ALL_CHATS = "*"
/**
 * Where a chat file (or one coming in, "<id>.part") is kept in `dir`: in a folder named by the first two characters
 * of its name. In one folder for all of them, each new file took longer to add as it filled (Android's shared
 * storage: ~4 ms a photo at first, ~55 ms at 32,000), so no folder holds more than a share of them.
 */
fun chatFile(dir: java.io.File, name: String) = java.io.File(java.io.File(dir, name.take(2).lowercase()), name)

/** A kv value up to this long is kept in memory; a longer one (the Copied list) is read when asked for. */
private const val KV_SMALL = 1024

/**
 * A history SQLite finds damaged is put aside as landrop.db.damaged (its journal beside it), not deleted as Android's
 * own handler would: a fresh one starts, offering the backup if there is one, and the old one stays for recovery.
 */
private object KeepDamaged : android.database.DatabaseErrorHandler {
    override fun onCorruption(db: android.database.sqlite.SQLiteDatabase) {
        val path = db.path
        runCatching { android.util.Log.e("LANDrop", "history damaged, put aside: $path") }
        runCatching { db.close() }
        if (path == ":memory:") return
        for (end in listOf("", "-wal", "-journal")) runCatching { java.io.File(path + end).renameTo(java.io.File("$path.damaged$end")) }
        runCatching { java.io.File("$path-shm").delete() }
    }
}

/**
 * Everything this phone keeps, in one SQLite database: its identity, its name and settings, paired devices and their
 * chats, the outbox of news still to deliver, and what's been read. The phone's own counterpart of a laptop's
 * contacts.db. Every change bumps `changes`, which the screens watch to read again.
 */
class Store(context: Context) : SQLiteOpenHelper(context, "landrop.db", null, 30, KeepDamaged), PeerStore {
    /** Where the chats' files are kept, one per message, named by its id: Documents/LANDrop/Files (see [Backup]). */
    val filesDir = Backup.filesDir(context)
    val cacheDir: java.io.File = context.cacheDir
    private val appContext = context.applicationContext

    // Reads don't wait behind writes, nor writes behind reads: files pouring in and the screens showing them go together.
    init { setWriteAheadLoggingEnabled(true) }
    private val oldFiles = java.io.File(context.filesDir, "chat-files")
    /** A message's file, found where it was kept before while those are still moving over. */
    fun file(messageId: String): java.io.File = chatFile(filesDir, messageId).let { now ->
        if (filesSettled || now.exists()) return now
        // From before the folders, or from the app's own folder: until they're moved over (Backup.moveOldFiles).
        listOf(java.io.File(filesDir, messageId), java.io.File(oldFiles, messageId)).firstOrNull { it.exists() } ?: now
    }
    /**
     * Set once every file from before is in its folder: from then a file's place is known without asking the disk,
     * which costs ~0.1 ms a time on shared storage (300 ms to open an album of 3,000).
     */
    @Volatile var filesSettled = false
    /** A message's file while it's coming in, beside where it'll be kept. */
    fun partFile(messageId: String): java.io.File = chatFile(filesDir, "$messageId.part").also { it.parentFile?.mkdirs() }

    private val _changes = MutableStateFlow(0L)
    val changes: StateFlow<Long> = _changes
    private val chatCounts = MutableStateFlow<Map<String, Long>>(emptyMap())

    /** Something stored changed; with `chats`, those chats' messages too ([ALL_CHATS]: any chat's). */
    private fun changed(vararg chats: String?) {
        if (quiet) return
        _changes.value++
        val changedChats = chats.filterNotNull()
        if (changedChats.isNotEmpty()) chatCounts.update { counts -> counts + changedChats.associateWith { (counts[it] ?: 0) + 1 } }
    }

    /**
     * Counts each change to a chat's messages (and to every chat's at once): an open chat reads its pages again on this
     * alone, as reading them on every write anywhere read a chat of a million again with each file coming into another.
     */
    fun chatChanges(chatId: String): Flow<Long> = chatCounts.map { (it[chatId] ?: 0) + (it[ALL_CHATS] ?: 0) }.distinctUntilChanged()

    /** The chat a message is in, to say which chat changed; null when it isn't here. */
    private fun chatOf(id: String): String? =
        readableDatabase.rawQuery("SELECT chat_id FROM messages WHERE id = ?", arrayOf(id)).use { if (it.moveToFirst()) it.getString(0) else null }
    @Volatile private var quiet = false

    /** Many writes as one (test data): in a single transaction, said changed once, at the end, for every chat. */
    fun batch(block: () -> Unit) {
        val db = writableDatabase
        // One inside another is said changed with the outer one, at its end.
        val was = quiet
        quiet = true
        db.beginTransaction()
        try { block(); db.setTransactionSuccessful() } finally { db.endTransaction(); quiet = was; changed(ALL_CHATS) }
    }
    /** Something read alongside the store changed (the phone's own name): whatever shows it reads again. */
    fun touch() = changed()

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        // A brand-new start (a new install, or after Clear storage): offer to restore from Documents/LANDrop once.
        if (Backup.available) db.execSQL("INSERT INTO kv (key, value) VALUES ('setting.restore_offer', 'pending')")
        db.execSQL(
            """CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, public_key TEXT NOT NULL, url TEXT,
               last_seen INTEGER, unpaired INTEGER NOT NULL DEFAULT 0, face TEXT, paired_at INTEGER NOT NULL)""",
        )
        db.execSQL(
            """CREATE TABLE messages (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_name TEXT NOT NULL,
               created_at INTEGER NOT NULL, text TEXT, reply_to TEXT, delivered INTEGER NOT NULL DEFAULT 0, vouch TEXT, vouch_sent_at INTEGER)""",
        )
        db.execSQL("CREATE INDEX messages_chat ON messages (chat_id, created_at)")
        addAttachmentColumns(db)
        addDeletedColumn(db)
        addChatEvents(db)
        db.execSQL("CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT NOT NULL, event TEXT NOT NULL, message_id TEXT)")
        db.execSQL("CREATE TABLE reads (chat_id TEXT NOT NULL, device_id TEXT NOT NULL, up_to INTEGER NOT NULL, PRIMARY KEY (chat_id, device_id))")
        db.execSQL("CREATE TABLE nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL)")
        db.execSQL("CREATE TABLE clips (id TEXT PRIMARY KEY, text TEXT NOT NULL, at INTEGER NOT NULL, device_id TEXT NOT NULL)")
        addRoutes(db)
        addEditedColumn(db)
        addLoungeFileColumns(db)
        addThumbColumn(db)
        addCopies(db)
        addLoungeNetworkColumn(db)
        addLoungeSeen(db)
        addGroups(db)
        addClipPictures(db)
        addLoungeSigned(db)
        addForgotten(db)
        addAlbumColumn(db, "messages")
        addAlbumCountColumn(db, "messages")
        addTrash(db)
        addAlbumIndex(db)
        addEditedIndex(db)
        addLookupIndexes(db)
        addSearchIndex(db)
        addKeptCounts(db)
        addCleanIndex(db)
        addShares(db)
        addReactions(db)
        addShareEdits(db)
        addParked(db)
        for (table in listOf("messages", "trash")) addCallColumn(db, table)
    }

    /** A restored backup comes without its search index (Backup.swapInRestored): made again here, then filled in the background. */
    override fun onOpen(db: SQLiteDatabase) {
        super.onOpen(db)
        if (db.isReadOnly) return
        val missing = db.rawQuery("SELECT 1 FROM sqlite_master WHERE name = 'messages_fts'", null).use { !it.moveToFirst() }
        if (!missing) return
        db.beginTransaction()
        try {
            addSearchIndex(db)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) addAttachmentColumns(db)
        if (oldVersion < 3) addDeletedColumn(db)
        if (oldVersion < 4) {
            addChatEvents(db)
            // Devices paired before the chat kept these get their pairing noted when it happened.
            db.execSQL("INSERT INTO chat_events (id, device_id, kind, at) SELECT 'paired:' || id || ':' || paired_at, id, 'paired', paired_at FROM devices")
        }
        if (oldVersion < 5) addRoutes(db)
        // When the sender said it sent a message, if that was later than it got here: its word that it sent it covers that time.
        if (oldVersion < 6) db.execSQL("ALTER TABLE messages ADD COLUMN vouch_sent_at INTEGER")
        if (oldVersion < 7) addEditedColumn(db)
        if (oldVersion < 8) addLoungeFileColumns(db)
        if (oldVersion < 9) addThumbColumn(db)
        if (oldVersion < 10) addCopies(db)
        // Existing Lounge messages stay, untagged: they show under All only.
        if (oldVersion < 11) addLoungeNetworkColumn(db)
        if (oldVersion < 12) addLoungeSeen(db)
        // Only new tables: every chat, message and pairing from before stays as it was.
        if (oldVersion < 13) addGroups(db)
        if (oldVersion < 14) addClipPictures(db)
        // New columns and a new table only: every Lounge message from before stays, unsigned, as it was.
        if (oldVersion < 15) addLoungeSigned(db)
        if (oldVersion < 16) addForgotten(db)
        // New tables only: messages deleted for me before this are gone for good, as they were.
        if (oldVersion < 17) addTrash(db)
        // Messages from before have none and are grouped by sender and time, as they were.
        if (oldVersion < 18) for (table in listOf("messages", "trash")) addAlbumColumn(db, table)
        if (oldVersion < 19) addAlbumIndex(db)
        // Albums from before have none: they're as big as what's here of them, as they were.
        if (oldVersion < 20) for (table in listOf("messages", "trash")) addAlbumCountColumn(db, table)
        if (oldVersion < 21) addEditedIndex(db)
        if (oldVersion < 22) addLookupIndexes(db)
        // The messages from before are indexed in the background (buildSearchIndex); search reads them all until then.
        if (oldVersion < 23) addSearchIndex(db)
        // Every chat counted once, its links too, then kept by the database as messages come, change and go.
        if (oldVersion < 24) addKeptCounts(db)
        if (oldVersion < 25) addCleanIndex(db)
        // Share links (Shares): each link, its files (where they're read from, never copied), who asked and who opened it.
        if (oldVersion < 26) addShares(db)
        // A new table only: every message from before has no reactions.
        if (oldVersion < 27) addReactions(db)
        // Links from before last as long as they were given; their viewers from before have no name (shown as their device).
        if (oldVersion < 28) addShareEdits(db)
        // A new column only: everything waiting from before still goes.
        if (oldVersion < 29) addParked(db)
        // A new column only: no call has a row from before.
        if (oldVersion < 30) for (table in listOf("messages", "trash")) addCallColumn(db, table)
    }

    /**
     * Which tab of its chat's info a message is in, as SQL on row `r` (new, old, or none): 1 a photo and 2 a video
     * (Media), 3 another file (Files), 0 none, by what's stored, as listed() sorts them. The same words make the
     * indexes the tabs are read through and the kept counts, so the tabs, their counts and the chips always agree.
     * What it can't know from the row: whether a streamed file's sender is here now, and whether a Lounge file has
     * passed its end; those count as they were sent.
     */
    private fun kindOf(r: String = ""): String {
        val c = if (r.isEmpty()) "" else "$r."
        val media = "(lower(${c}att_mime) LIKE 'image/%' OR lower(${c}att_mime) LIKE 'video/%')"
        val picture = "CASE WHEN lower(${c}att_mime) LIKE 'video/%' THEN 2 ELSE 1 END"
        val theirs = "${c}sender_id != 'self'"
        return "(CASE WHEN ${c}deleted != 0 OR ${c}att_name IS NULL OR ${c}att_status IS NULL OR ${c}att_status = 'removed' OR ${c}att_status = 'evicted' THEN 0 " +
            "WHEN NOT (${c}att_status = 'ready' OR ${c}att_status = 'live' OR (${c}lounge_holder IS NOT NULL AND $media)) THEN 0 " +
            // Streamed to this phone: a photo or video while it can be shown, its preview kept or its sender sharing it.
            "WHEN $theirs AND ${c}att_status = 'live' THEN (CASE WHEN $media AND (${c}att_thumb IS NOT NULL OR ${c}lounge_stopped IS NOT 1) THEN $picture ELSE 3 END) " +
            // A Lounge file not here yet: a photo or video until its sender stops sharing it.
            "WHEN $theirs AND ${c}lounge_holder IS NOT NULL AND ${c}att_status != 'ready' THEN (CASE WHEN $media AND ${c}lounge_stopped IS NOT 1 THEN $picture ELSE 3 END) " +
            "WHEN $media THEN $picture ELSE 3 END)"
    }
    private val mediaWhere by lazy { "${kindOf()} BETWEEN 1 AND 2" }
    private val filesWhere by lazy { "${kindOf()} = 3" }
    private val linksWhere = "link_count > 0 AND deleted = 0"

    /**
     * Each chat's counts (ChatCounts), kept by the database as its messages come, change and go, so its info reads one
     * row however long the chat: counting them each time it opened grew with it. Links are counted as messages are
     * written (link_count), the database having no way to look for them itself. Only the table and its triggers are
     * made here, at once: what's there from before is filled in, indexed and counted in the background
     * (buildKeptCounts), a slice at a time, as search's index is; reading the whole history here froze the phone's first
     * start for seconds. Done again whole when a restored backup comes back an older version.
     */
    private fun addKeptCounts(db: SQLiteDatabase) {
        for (table in listOf("messages", "trash")) {
            val has = db.rawQuery("PRAGMA table_info($table)", null).use { c -> buildSet { while (c.moveToNext()) add(c.getString(1)) } }
            if ("link_count" !in has) db.execSQL("ALTER TABLE $table ADD COLUMN link_count INTEGER")
        }
        for (t in listOf("chat_counts_added", "chat_counts_removed", "chat_counts_changed")) db.execSQL("DROP TRIGGER IF EXISTS $t")
        for (i in listOf("messages_media", "messages_other", "messages_links")) db.execSQL("DROP INDEX IF EXISTS $i")
        db.execSQL("DROP TABLE IF EXISTS chat_counts")
        db.execSQL("CREATE TABLE chat_counts (chat_id TEXT PRIMARY KEY, messages INTEGER NOT NULL DEFAULT 0, photos INTEGER NOT NULL DEFAULT 0, videos INTEGER NOT NULL DEFAULT 0, files INTEGER NOT NULL DEFAULT 0, links INTEGER NOT NULL DEFAULT 0)")
        // One message's part, added (+) or taken away (-). Android 10's SQLite has no UPDATE … FROM nor upsert.
        fun apply(r: String, sign: Char) = "UPDATE chat_counts SET messages = messages $sign ($r.deleted = 0), " +
            "photos = photos $sign (${kindOf(r)} = 1), videos = videos $sign (${kindOf(r)} = 2), files = files $sign (${kindOf(r)} = 3), " +
            "links = links $sign (CASE WHEN $r.deleted = 0 THEN COALESCE($r.link_count, 0) ELSE 0 END) WHERE chat_id = $r.chat_id;"
        val watched = "chat_id, deleted, att_name, att_status, att_mime, att_thumb, lounge_holder, lounge_stopped, sender_id, link_count"
        db.execSQL("CREATE TRIGGER chat_counts_added AFTER INSERT ON messages BEGIN INSERT OR IGNORE INTO chat_counts (chat_id) VALUES (new.chat_id); ${apply("new", '+')} END")
        db.execSQL("CREATE TRIGGER chat_counts_removed AFTER DELETE ON messages BEGIN ${apply("old", '-')} END")
        db.execSQL("CREATE TRIGGER chat_counts_changed AFTER UPDATE OF $watched ON messages BEGIN ${apply("old", '-')} INSERT OR IGNORE INTO chat_counts (chat_id) VALUES (new.chat_id); ${apply("new", '+')} END")
        // What's left to build: links in rows up to `top` (messages) and `trash_top`, filled up to `upto` / `trash_upto`;
        // then the tabs' indexes (step 1); then each chat counted afresh, in order, after `chat` (step 2). Gone once built.
        db.execSQL("DROP TABLE IF EXISTS kept_counts_build")
        db.execSQL("CREATE TABLE kept_counts_build (step INTEGER NOT NULL, top INTEGER NOT NULL, upto INTEGER NOT NULL, trash_top INTEGER NOT NULL, trash_upto INTEGER NOT NULL, chat TEXT)")
        db.execSQL("INSERT INTO kept_counts_build SELECT 0, (SELECT COALESCE(MAX(rowid), 0) FROM messages), 0, (SELECT COALESCE(MAX(rowid), 0) FROM trash), 0, NULL")
        keptCountsBuilt = false
    }

    /**
     * Search in a chat by word (searchCount, searchStep): an index of every message's words, kept by the database itself
     * as messages come, change and go, so a search looks its words up instead of reading every message. The messages
     * there before it are indexed in the background, a slice at a time (buildSearchIndex): `top` is the newest of them,
     * `upto` how far it's got. Only messages already indexed, or newer than those, are kept in step meanwhile.
     */
    private fun addSearchIndex(db: SQLiteDatabase) {
        // External content: the index points at messages.text by rowid and holds no copy of it. No ranking table (matchinfo=fts3).
        db.execSQL("CREATE VIRTUAL TABLE messages_fts USING fts4(text, content=\"messages\", tokenize=unicode61, matchinfo=fts3)")
        db.execSQL("CREATE TABLE search_index (top INTEGER NOT NULL, upto INTEGER NOT NULL)")
        db.execSQL("INSERT INTO search_index (top, upto) SELECT COALESCE(MAX(rowid), 0), 0 FROM messages")
        fun kept(row: String) = "($row.rowid > (SELECT top FROM search_index) OR $row.rowid <= (SELECT upto FROM search_index)) AND $row.text IS NOT NULL"
        db.execSQL("CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages WHEN ${kept("new")} BEGIN INSERT INTO messages_fts (docid, text) VALUES (new.rowid, new.text); END")
        db.execSQL("CREATE TRIGGER messages_fts_bu BEFORE UPDATE OF text ON messages WHEN ${kept("old")} BEGIN DELETE FROM messages_fts WHERE docid = old.rowid; END")
        db.execSQL("CREATE TRIGGER messages_fts_au AFTER UPDATE OF text ON messages WHEN ${kept("new")} BEGIN INSERT INTO messages_fts (docid, text) VALUES (new.rowid, new.text); END")
        db.execSQL("CREATE TRIGGER messages_fts_bd BEFORE DELETE ON messages WHEN ${kept("old")} BEGIN DELETE FROM messages_fts WHERE docid = old.rowid; END")
    }

    /** A call's row (Message.call), as CallRecord.encode keeps it. */
    private fun addCallColumn(db: SQLiteDatabase, table: String) = db.execSQL("ALTER TABLE $table ADD COLUMN call TEXT")

    /** How many a message's album holds, as its sender said (Message.albumCount). */
    private fun addAlbumCountColumn(db: SQLiteDatabase, table: String) = db.execSQL("ALTER TABLE $table ADD COLUMN album_count INTEGER")

    /** A big album is read on its own (Store.bubbles, albumMessages), not by scanning every message. */
    private fun addAlbumIndex(db: SQLiteDatabase) = db.execSQL("CREATE INDEX messages_album ON messages (album_id, created_at) WHERE album_id IS NOT NULL")

    /** A chat's edited messages, in order (unseenEdits), read among the edits alone: scanning the whole chat took 387 ms at two million. */
    private fun addEditedIndex(db: SQLiteDatabase) = db.execSQL("CREATE INDEX IF NOT EXISTS messages_edited ON messages (chat_id, created_at) WHERE edited_at IS NOT NULL")

    /**
     * What's looked up on opening a chat, on each change and in the background, each read among the few it's about:
     * walking whole chats for them held page reads up for a quarter of a second at two million messages. The queries
     * name their index (INDEXED BY) where another would also do: without statistics SQLite once picked the wrong one.
     */
    private fun addLookupIndexes(db: SQLiteDatabase) {
        // Files still to come (waitingFiles), streamed here (streamedFrom), and this phone's own not yet sent (unsentSources).
        db.execSQL("CREATE INDEX IF NOT EXISTS messages_uploading ON messages (chat_id, created_at) WHERE att_status = 'uploading'")
        db.execSQL("CREATE INDEX IF NOT EXISTS messages_live ON messages (sender_id) WHERE att_status = 'live'")
        db.execSQL("CREATE INDEX IF NOT EXISTS messages_unsent ON messages (sender_id) WHERE att_status IN ('uploading', 'failed', 'live')")
        // Files kept here, biggest first (storedFiles, keptFromOthers on each file that comes).
        db.execSQL("CREATE INDEX IF NOT EXISTS messages_ready ON messages (att_size) WHERE att_status = 'ready'")
        // Others' messages: unread counts and how far a chat is read, past any number of this phone's own.
        db.execSQL("CREATE INDEX IF NOT EXISTS messages_theirs ON messages (chat_id, created_at) WHERE sender_id != 'self'")
        db.execSQL("CREATE INDEX IF NOT EXISTS messages_vouch_sent ON messages (chat_id, created_at) WHERE vouch_sent_at IS NOT NULL")
        // The Lounge: who signed (loungeSelfSigned), and its Wi-Fis and a page of one (loungeNetworks, bubbles).
        db.execSQL("CREATE INDEX IF NOT EXISTS messages_signer ON messages (lounge_signer, sender_id) WHERE lounge_signer IS NOT NULL")
        db.execSQL("CREATE INDEX IF NOT EXISTS messages_lounge ON messages (chat_id, lounge_network, created_at) WHERE lounge_network IS NOT NULL")
    }

    /** Others' files kept here, oldest first: Remove old files reads only those due (dueToClean), never every file. */
    private fun addCleanIndex(db: SQLiteDatabase) =
        db.execSQL("CREATE INDEX IF NOT EXISTS messages_clean ON messages (created_at) WHERE att_status = 'ready' AND deleted = 0 AND sender_id != 'self'")

    /** The pick a message was sent in (Message.albumId). */
    private fun addAlbumColumn(db: SQLiteDatabase, table: String) = db.execSQL("ALTER TABLE $table ADD COLUMN album_id TEXT")

    /**
     * Messages deleted for me, kept TRASH_KEEP_MS so they can be put back: a copy of each row as it was (the same
     * columns as messages; a column added to messages later is put back empty), and when and from which chat.
     */
    private fun addTrash(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE trash AS SELECT * FROM messages WHERE 0")
        db.execSQL("CREATE TABLE trash_at (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, at INTEGER NOT NULL)")
    }

    /** Messages this phone's person deleted for themselves in a chat: a resend or a history can't bring them back. */
    private fun addForgotten(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE forgotten (id TEXT PRIMARY KEY)")
    }

    /**
     * A Lounge message heard from another LANDrop, signed: who signed it (only they may change or delete it), and the
     * card as last signed, passed on as it is so every LANDrop can check it. And the Lounge messages this phone's person
     * deleted for themselves, so another LANDrop handing them over again doesn't bring them back.
     */
    private fun addLoungeSigned(db: SQLiteDatabase) {
        db.execSQL("ALTER TABLE messages ADD COLUMN lounge_signer TEXT")
        db.execSQL("ALTER TABLE messages ADD COLUMN lounge_card TEXT")
        db.execSQL("CREATE TABLE lounge_forgotten (id TEXT PRIMARY KEY, at INTEGER NOT NULL)")
    }

    /** A shared picture's kind, size and checksum; text clips leave them empty. */
    private fun addClipPictures(db: SQLiteDatabase) {
        db.execSQL("ALTER TABLE clips ADD COLUMN image_type TEXT")
        db.execSQL("ALTER TABLE clips ADD COLUMN image_size INTEGER")
        db.execSQL("ALTER TABLE clips ADD COLUMN image_sha256 TEXT")
    }

    /** Groups of paired devices (see [Groups]): each group, and everyone who's in it or left it. */
    private fun addGroups(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, created_by TEXT NOT NULL,
               created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)""",
        )
        db.execSQL(
            """CREATE TABLE group_members (group_id TEXT NOT NULL, device_id TEXT NOT NULL, name TEXT, left_at INTEGER,
               PRIMARY KEY (group_id, device_id))""",
        )
    }

    /**
     * Who on other LANDrops has seen this phone's own Lounge messages, and when first; and which of the others' messages
     * this phone already said it saw, so it says so once.
     */
    private fun addLoungeSeen(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE lounge_seen (message_id TEXT NOT NULL, viewer_id TEXT NOT NULL, viewer_name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (message_id, viewer_id))")
        db.execSQL("ALTER TABLE messages ADD COLUMN lounge_seen_told INTEGER")
    }

    /** Which Wi-Fi a Lounge message was said or heard on. */
    private fun addLoungeNetworkColumn(db: SQLiteDatabase) = db.execSQL("ALTER TABLE messages ADD COLUMN lounge_network TEXT")

    /** Which Wi-Fi this phone is on now, as Lounge messages are tagged with; null when it can't tell. Set by Node. */
    @Volatile var loungeNetwork: () -> String? = { null }

    /**
     * A Wi-Fi Lounge file: when its sender stops offering it, the LANDrop that holds it (unset: this phone), whether
     * someone here asked for it, and whether its sender stopped sharing it.
     */
    private fun addLoungeFileColumns(db: SQLiteDatabase) {
        for (column in listOf("att_expires_at INTEGER", "lounge_holder TEXT", "att_wanted INTEGER", "lounge_stopped INTEGER")) {
            db.execSQL("ALTER TABLE messages ADD COLUMN $column")
        }
    }

    /** Each time a paired device copied one of this phone's messages, for Message info. */
    private fun addCopies(db: SQLiteDatabase) =
        db.execSQL("CREATE TABLE copies (message_id TEXT NOT NULL, device_id TEXT NOT NULL, at INTEGER NOT NULL)")

    /** A Lounge photo's or video's small preview. */
    private fun addThumbColumn(db: SQLiteDatabase) = db.execSQL("ALTER TABLE messages ADD COLUMN att_thumb TEXT")

    /** When its sender last changed what a message says. */
    private fun addEditedColumn(db: SQLiteDatabase) = db.execSQL("ALTER TABLE messages ADD COLUMN edited_at INTEGER")

    /** Every address each paired device was found at, on which Wi-Fi and how, for the peer directory. */
    private fun addRoutes(db: SQLiteDatabase) = db.execSQL(
        """CREATE TABLE routes (device_id TEXT NOT NULL, url TEXT NOT NULL, network TEXT NOT NULL, source TEXT NOT NULL,
           seen_at INTEGER NOT NULL, worked_at INTEGER, PRIMARY KEY (device_id, url, network))""",
    )

    /**
     * Share links (see [Shares]): each link with its key (only in the link after `#`, kept here to open its viewers'
     * hellos), its files in order with the content URI each is read from (a persisted read grant, never a copy), the
     * private links' requests by who asked (a pass hash or a per-connection id), and who it was shown to (its views).
     */
    private fun addShares(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE shares (id TEXT PRIMARY KEY, share_key TEXT NOT NULL, text TEXT NOT NULL, private INTEGER NOT NULL,
               until INTEGER, created_at INTEGER NOT NULL, stopped_at INTEGER)""",
        )
        db.execSQL(
            """CREATE TABLE share_files (share_id TEXT NOT NULL, id TEXT NOT NULL, idx INTEGER NOT NULL, name TEXT NOT NULL,
               size INTEGER NOT NULL, mime TEXT NOT NULL, ratio REAL, seconds INTEGER, uri TEXT NOT NULL, PRIMARY KEY (share_id, id))""",
        )
        db.execSQL("CREATE INDEX share_files_order ON share_files (share_id, idx)")
        db.execSQL(
            """CREATE TABLE share_requests (share_id TEXT NOT NULL, who TEXT NOT NULL, name TEXT NOT NULL, ua TEXT NOT NULL,
               state TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (share_id, who))""",
        )
        db.execSQL("CREATE TABLE share_views (share_id TEXT NOT NULL, who TEXT NOT NULL, PRIMARY KEY (share_id, who))")
    }

    /**
     * Share links made editable: how long each was given (`lasts`, null = until stopped), so a new end counts from when
     * it's changed and Use again gives the same length; and each view's name, browser and when, for "Opened by".
     */
    /** What a paired device refused (400), kept off the queue rather than dropped, so Send again can try it once more. */
    private fun addParked(db: SQLiteDatabase) = db.execSQL("ALTER TABLE outbox ADD COLUMN parked INTEGER NOT NULL DEFAULT 0")

    private fun addShareEdits(db: SQLiteDatabase) {
        db.execSQL("ALTER TABLE shares ADD COLUMN lasts INTEGER")
        db.execSQL("UPDATE shares SET lasts = until - created_at WHERE until IS NOT NULL")
        db.execSQL("ALTER TABLE share_views ADD COLUMN name TEXT")
        db.execSQL("ALTER TABLE share_views ADD COLUMN ua TEXT")
        db.execSQL("ALTER TABLE share_views ADD COLUMN at INTEGER")
    }

    /**
     * Reactions (see [Reaction]): one row per person per message, newest `at` kept; a removal stays as a null emoji so
     * an older one arriving late can't bring it back. Read by message id with a page (the key's index), never by
     * scanning. A message's go with it, by the database itself: deleted from here, or deleted for everyone.
     */
    private fun addReactions(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE reactions (message_id TEXT NOT NULL, \"by\" TEXT NOT NULL, emoji TEXT, at INTEGER NOT NULL, PRIMARY KEY (message_id, \"by\"))")
        db.execSQL("CREATE TRIGGER reactions_gone AFTER DELETE ON messages BEGIN DELETE FROM reactions WHERE message_id = old.id; END")
        db.execSQL("CREATE TRIGGER reactions_deleted AFTER UPDATE OF deleted ON messages WHEN new.deleted != 0 BEGIN DELETE FROM reactions WHERE message_id = new.id; END")
    }

    private fun addChatEvents(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE chat_events (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, count INTEGER)")
        db.execSQL("CREATE INDEX chat_events_device ON chat_events (device_id, at)")
    }

    /** Removed for everyone: the row stays, emptied, so the chat can say a message was deleted and nothing brings it back. */
    private fun addDeletedColumn(db: SQLiteDatabase) = db.execSQL("ALTER TABLE messages ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0")

    private fun addAttachmentColumns(db: SQLiteDatabase) {
        for (column in listOf("att_name TEXT", "att_size INTEGER", "att_mime TEXT", "att_sha256 TEXT", "att_status TEXT", "att_source TEXT", "att_ratio REAL", "att_seconds INTEGER")) {
            db.execSQL("ALTER TABLE messages ADD COLUMN $column")
        }
    }

    // ---------- Identity and settings ----------

    // Settings, names and marks are asked for all the time, from the screen too: the small ones are read in one go the
    // first time any is asked for and answered from memory after, so a screen never waits on the database for one. A big
    // value (the Copied list) is only noted as there and read when asked. Every write goes through put/drop, so memory
    // and the table never differ; a write straight to the table (Wipe) calls forgetKv().
    private val kvLock = Any()
    private var kvSmall: HashMap<String, String>? = null
    private val kvBig = HashSet<String>()

    private fun kv(): HashMap<String, String> = kvSmall ?: HashMap<String, String>().also { small ->
        kvBig.clear()
        readableDatabase.rawQuery("SELECT key, CASE WHEN length(value) <= $KV_SMALL THEN value END FROM kv", null).use { c ->
            while (c.moveToNext()) if (c.isNull(1)) kvBig += c.getString(0) else small[c.getString(0)] = c.getString(1)
        }
        kvSmall = small
    }

    private fun get(key: String): String? {
        val big = synchronized(kvLock) { kv()[key]?.let { return it }; key in kvBig }
        return if (big) readableDatabase.rawQuery("SELECT value FROM kv WHERE key = ?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else null } else null
    }

    // Written first, then remembered, and never holding the lock while writing: a long write elsewhere (a history
    // coming in) may hold the database, and a screen asking for a setting must not wait behind it.
    private fun put(key: String, value: String) {
        writableDatabase.insertWithOnConflict("kv", null, ContentValues().apply { put("key", key); put("value", value) }, SQLiteDatabase.CONFLICT_REPLACE)
        synchronized(kvLock) { kvSmall?.let { small -> if (value.length <= KV_SMALL) { small[key] = value; kvBig -= key } else { small -= key; kvBig += key } } }
    }

    private fun drop(key: String) = writableDatabase.delete("kv", "key = ?", arrayOf(key)).also {
        synchronized(kvLock) { kvSmall?.remove(key); kvBig -= key }
    }

    /** After the kv table was written to directly: read afresh next time. */
    fun forgetKv() = synchronized(kvLock) { kvSmall = null }

    /** This phone's long-term identity, made on first start. It never leaves the phone except its public half. */
    val identity: PairCrypto.Identity by lazy {
        val private = get("private_key")
        val public = get("public_key")
        if (private != null && public != null) PairCrypto.Identity(PairCrypto.unb64(private), public)
        else PairCrypto.newIdentity().also {
            put("private_key", PairCrypto.b64(it.privateKeyBytes))
            put("public_key", it.publicKey)
        }
    }

    /** A setting from the Settings tab: theme, accent, wallpaper and the like. */
    fun setting(key: String): String? = get("setting.$key")
    fun setSetting(key: String, value: String) = put("setting.$key", value).also { changed() }
    fun clearSetting(key: String) = drop("setting.$key").also { changed() }
    /** An on/off setting ("on" or "off"), or `default` if it was never set. */
    fun switch(key: String, default: Boolean): Boolean = setting(key)?.let { it == "on" } ?: default

    fun name(): String? = get("name")
    fun setName(name: String) = put("name", name).also { changed() }

    /** How Pair confirms: typing the code shown on the other device (the default, as on laptops), or comparing codes. */
    /** "ask" (accepting is enough, the default), or "compare" / "type" when chosen in Settings. */
    fun pairMode(): String = get("pair_mode").takeIf { it == "compare" || it == "type" } ?: "ask"
    fun setPairMode(mode: String) = put("pair_mode", mode).also { changed() }

    // ---------- Paired devices ----------

    private fun Cursor.device() = PairedDevice(
        id = getString(0), name = getString(1), publicKey = getString(2), url = getString(3),
        lastSeen = if (isNull(4)) null else getLong(4), unpaired = getInt(5) != 0, face = getString(6), pairedAt = getLong(7),
        removed = getInt(5) == REMOVED,
    )

    /** In `unpaired`: 1 unpaired, this unpaired and removed from Devices. */
    private val REMOVED = 2

    private val deviceColumns = "id, name, public_key, url, last_seen, unpaired, face, paired_at"

    override fun paired(): List<PairedDevice> =
        readableDatabase.rawQuery("SELECT $deviceColumns FROM devices ORDER BY paired_at", null).use { c -> buildList { while (c.moveToNext()) add(c.device()) } }

    override fun byId(id: String): PairedDevice? =
        readableDatabase.rawQuery("SELECT $deviceColumns FROM devices WHERE id = ?", arrayOf(id)).use { if (it.moveToFirst()) it.device() else null }

    /** Keeps a device both people confirmed; pairing again with the same device carries on the same chat. */
    fun add(id: String, name: String, publicKey: String, url: String) {
        val now = System.currentTimeMillis()
        if (byId(id)?.unpaired != false) chatEvent("paired:$id:$now", id, "paired")
        writableDatabase.insertWithOnConflict(
            "devices", null,
            ContentValues().apply {
                put("id", id); put("name", name); put("public_key", publicKey); put("url", url)
                put("last_seen", System.currentTimeMillis()); put("unpaired", 0); put("paired_at", System.currentTimeMillis())
            },
            SQLiteDatabase.CONFLICT_REPLACE,
        )
        changed()
    }

    /** It was heard at `url` (Bonjour, or a request from it). */
    fun seen(id: String, url: String, face: String? = null) {
        val values = ContentValues().apply { put("url", url); put("last_seen", System.currentTimeMillis()); face?.let { put("face", it) } }
        if (writableDatabase.update("devices", values, "id = ?", arrayOf(id)) > 0) changed()
    }

    override fun routes(id: String): List<Route> =
        readableDatabase.rawQuery("SELECT url, network, source, seen_at, worked_at FROM routes WHERE device_id = ?", arrayOf(id)).use { c ->
            buildList { while (c.moveToNext()) add(Route(c.getString(0), c.getString(1), c.getString(2), c.getLong(3), if (c.isNull(4)) null else c.getLong(4))) }
        }

    /** Keeps where a paired device can be found now. Routes are only added or updated, never dropped. */
    override fun proves(id: String): Boolean = get("proves.$id") != null
    override fun selfId(): String = identity.id
    override fun markProves(id: String) { put("proves.$id", "1") }

    override fun keepRoutes(id: String, routes: List<Route>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            for (r in routes) db.insertWithOnConflict(
                "routes", null,
                ContentValues().apply {
                    put("device_id", id); put("url", r.url); put("network", r.network); put("source", r.source); put("seen_at", r.seenAt)
                    r.workedAt?.let { put("worked_at", it) }
                },
                SQLiteDatabase.CONFLICT_REPLACE,
            )
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun rename(id: String, name: String) {
        if (writableDatabase.update("devices", ContentValues().apply { put("name", name) }, "id = ? AND name != ?", arrayOf(id, name)) > 0) changed()
    }

    /** Unpaired: history stays readable, nothing more is sent, and what was waiting is dropped. */
    fun unpair(id: String) {
        if (byId(id)?.unpaired == false) chatEvent("unpaired:$id:${System.currentTimeMillis()}", id, "unpaired")
        writableDatabase.update("devices", ContentValues().apply { put("unpaired", 1) }, "id = ? AND unpaired != $REMOVED", arrayOf(id))
        writableDatabase.delete("outbox", "device_id = ?", arrayOf(id))
        changed()
    }

    /** Off the Devices list as well as unpaired (see [PairedDevice.removed]); pairing again brings it back. */
    fun remove(id: String) {
        unpair(id)
        writableDatabase.update("devices", ContentValues().apply { put("unpaired", REMOVED) }, "id = ?", arrayOf(id))
        changed()
    }

    /** Notes an event in a device's chat, or moves a history request's on to its answer, keeping when it was asked. */
    fun chatEvent(id: String, deviceId: String, kind: String, count: Int? = null) {
        val values = ContentValues().apply { put("kind", kind); if (count != null) put("count", count) else putNull("count") }
        if (writableDatabase.update("chat_events", values, "id = ?", arrayOf(id)) == 0) {
            values.put("id", id); values.put("device_id", deviceId); values.put("at", System.currentTimeMillis())
            writableDatabase.insert("chat_events", null, values)
        }
        changed()
    }

    /** A chat's notes gone, with the chat: a group deleted after leaving it. */
    fun clearChatEvents(deviceId: String) {
        if (writableDatabase.delete("chat_events", "device_id = ?", arrayOf(deviceId)) > 0) changed()
    }

    /** A device's chat events, oldest first. */
    fun chatEvents(deviceId: String): List<ChatEvent> =
        readableDatabase.rawQuery("SELECT kind, at, count FROM chat_events WHERE device_id = ? ORDER BY at", arrayOf(deviceId)).use { c ->
            buildList { while (c.moveToNext()) add(ChatEvent(c.getString(0), c.getLong(1), if (c.isNull(2)) null else c.getInt(2))) }
        }

    // ---------- Groups ----------

    /** Every group this phone knows, including ones it left (kept so news of them can't bring it back in). */
    fun groups(): List<Group> =
        readableDatabase.rawQuery("SELECT id FROM groups ORDER BY created_at", null).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
            .mapNotNull(::group)

    fun group(id: String): Group? {
        val row = readableDatabase.rawQuery("SELECT name, icon, created_by, created_at, updated_at FROM groups WHERE id = ?", arrayOf(id)).use {
            if (it.moveToFirst()) Group(id, it.getString(0), it.getString(1), it.getString(2), it.getLong(3), it.getLong(4), emptyList()) else null
        } ?: return null
        val members = mutableListOf<String>()
        val names = mutableMapOf<String, String>()
        val left = mutableMapOf<String, Long>()
        readableDatabase.rawQuery("SELECT device_id, name, left_at FROM group_members WHERE group_id = ? ORDER BY device_id", arrayOf(id)).use { c ->
            while (c.moveToNext()) {
                val device = c.getString(0)
                c.getString(1)?.let { names[device] = it }
                if (c.isNull(2)) members += device else left[device] = c.getLong(2)
            }
        }
        return row.copy(members = members, names = names, left = left)
    }

    /** Keeps a group as it is now, whole. */
    fun saveGroup(g: Group) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.insertWithOnConflict(
                "groups", null,
                ContentValues().apply {
                    put("id", g.id); put("name", g.name); put("icon", g.icon); put("created_by", g.createdBy)
                    put("created_at", g.createdAt); put("updated_at", g.updatedAt)
                },
                SQLiteDatabase.CONFLICT_REPLACE,
            )
            db.delete("group_members", "group_id = ?", arrayOf(g.id))
            for (device in (g.members + g.left.keys).distinct()) db.insert(
                "group_members", null,
                ContentValues().apply {
                    put("group_id", g.id); put("device_id", device); put("name", g.names[device])
                    if (device !in g.members) put("left_at", g.left[device])
                },
            )
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        changed()
    }

    // ---------- Messages ----------

    private fun Cursor.message() = Message(
        id = getString(0), chatId = getString(1), senderId = getString(2), senderName = getString(3), createdAt = getLong(4),
        text = getString(5), replyTo = getString(6)?.let { wire.decodeFromString<ReplyTo>(it) }, delivered = getInt(7) == DELIVERED, refused = getInt(7) == REFUSED,
        attachment = if (isNull(8)) null else Attachment(
            name = getString(8), size = getLong(9), mimeType = getString(10), sha256 = getString(11), status = getString(12), source = getString(13),
            ratio = if (isNull(14)) null else getFloat(14), seconds = if (isNull(15)) null else getInt(15),
            expiresAt = if (isNull(18)) null else getLong(18), holder = getString(19),
            wanted = !isNull(20) && getInt(20) == 1, stopped = !isNull(21) && getInt(21) == 1, thumb = getString(22),
        ),
        deleted = getInt(16) == 1,
        editedAt = if (isNull(17) || getInt(16) == 1) null else getLong(17),
        network = getString(23),
        albumId = getString(24),
        albumCount = if (isNull(25)) null else getInt(25),
        call = CallRecord.decode(getString(26)),
    )

    /**
     * As messageColumns, but each sender's small preview as only where to read it ("thumb:" and its message's id): a
     * chat's page holds whole albums of them, read here only as each comes on screen (see thumb).
     */
    private val pageColumns by lazy { messageColumns.replace("att_thumb", "CASE WHEN att_thumb IS NULL THEN NULL ELSE '$THUMB_REF' || id END") }

    /** A message's small preview from its sender, a data URL; read on its own, for a page that holds only where it is. */
    fun thumb(id: String): String? =
        readableDatabase.rawQuery("SELECT att_thumb FROM messages WHERE id = ?", arrayOf(id)).use { if (it.moveToFirst()) it.getString(0) else null }

    private val messageColumns = "id, chat_id, sender_id, sender_name, created_at, text, reply_to, delivered, " +
        "att_name, att_size, att_mime, att_sha256, att_status, att_source, att_ratio, att_seconds, deleted, edited_at, " +
        "att_expires_at, lounge_holder, att_wanted, lounge_stopped, att_thumb, lounge_network, album_id, album_count, call"

    /**
     * Many messages, read whole as of one moment. Their previews fill a cursor's window after a few dozen, and the next
     * window is read by running the query again: a chat cleared or a message deleted in between left a row missing, and
     * reading it crashed. In a transaction every window is read from the same moment.
     */
    private fun <T> rows(sql: String, args: Array<String>?, read: Cursor.() -> T): List<T> {
        val db = writableDatabase
        db.beginTransactionNonExclusive()
        try {
            return db.rawQuery(sql, args).use { c -> buildList { while (c.moveToNext()) add(c.read()) } }
        } finally {
            db.endTransaction()
        }
    }

    private fun ContentValues.attachment(a: Attachment?) {
        put("att_name", a?.name); put("att_size", a?.size); put("att_mime", a?.mimeType); put("att_sha256", a?.sha256)
        put("att_status", a?.status); put("att_source", a?.source); put("att_ratio", a?.ratio); put("att_seconds", a?.seconds)
        put("att_expires_at", a?.expiresAt); put("lounge_holder", a?.holder)
        put("att_wanted", if (a?.wanted == true) 1 else null); put("lounge_stopped", if (a?.stopped == true) 1 else null)
        put("att_thumb", a?.thumb)
    }

    /**
     * The newest `limit` of a chat's messages in one tab of its info, newest first, each preview as only where to read
     * it (pageColumns): read through that tab's own index, so a screenful costs the same in a chat of any length, and
     * more are read only as the list is scrolled to them.
     */
    fun infoPage(chatId: String, tab: InfoTab, limit: Int): List<Message> {
        val (index, where) = when (tab) {
            InfoTab.Media -> "messages_media" to mediaWhere
            InfoTab.Files -> "messages_other" to filesWhere
            InfoTab.Links -> "messages_links" to linksWhere
        }
        // Until its index is built (buildKeptCounts): along the chat's own index, as before, rather than not at all.
        val by = if (keptCountsReady()) "INDEXED BY $index" else "INDEXED BY messages_chat"
        return rows("SELECT $pageColumns FROM messages $by WHERE chat_id = ? AND $where ORDER BY created_at DESC, rowid DESC LIMIT $limit", arrayOf(chatId)) { message() }
    }

    /** The Lounge's files no longer offered by the LANDrops holding them and never fetched here (expiredElsewhere). */
    fun loungeExpired(chatId: String): Int =
        readableDatabase.rawQuery(
            "SELECT COUNT(*) FROM messages WHERE chat_id = ? AND lounge_holder IS NOT NULL AND att_name IS NOT NULL AND att_status != 'ready' " +
                "AND (lounge_stopped = 1 OR (att_expires_at IS NOT NULL AND att_expires_at <= ?))",
            arrayOf(chatId, "${System.currentTimeMillis()}"),
        ).use { if (it.moveToFirst()) it.getInt(0) else 0 }

    /** Up to `limit` of a chat's messages just after `after` (a created_at and rowid), oldest first, each with its rowid. */
    fun messagesAfter(chatId: String, after: Pair<Long, Long>?, limit: Int): List<Pair<Message, Long>> =
        if (after == null) rows("SELECT $messageColumns, rowid FROM messages WHERE chat_id = ? ORDER BY created_at, rowid LIMIT $limit", arrayOf(chatId)) { message() to getLong(columnCount - 1) }
        else rows(
            "SELECT $messageColumns, rowid FROM messages WHERE chat_id = ? AND (created_at > ? OR (created_at = ? AND rowid > ?)) ORDER BY created_at, rowid LIMIT $limit",
            arrayOf(chatId, "${after.first}", "${after.first}", "${after.second}"),
        ) { message() to getLong(columnCount - 1) }

    /** How many of a chat's messages aren't among [have]: what a history would bring at most, read as ids alone. */
    fun missingCount(chatId: String, have: Set<String>?): Int =
        if (have.isNullOrEmpty()) readableDatabase.rawQuery("SELECT COUNT(*) FROM messages WHERE chat_id = ?", arrayOf(chatId)).use { it.moveToFirst(); it.getInt(0) }
        else readableDatabase.rawQuery("SELECT id FROM messages WHERE chat_id = ?", arrayOf(chatId)).use { c ->
            var n = 0
            while (c.moveToNext()) if (c.getString(0) !in have) n++
            n
        }

    /** The files kept here in a chat, and their bytes: what a history with its files would carry. */
    fun keptFilesSize(chatId: String): Pair<Int, Long> =
        readableDatabase.rawQuery("SELECT COUNT(*), COALESCE(SUM(att_size), 0) FROM messages WHERE chat_id = ? AND att_status = 'ready' AND att_sha256 IS NOT NULL", arrayOf(chatId))
            .use { it.moveToFirst(); it.getInt(0) to it.getLong(1) }

    /** A history this phone allowed to be read page by page (Paired.HistoryGrant), kept so a restart still finishes it. */
    fun historyGrant(requestId: String): String? = get("history-grant.$requestId")
    fun setHistoryGrant(requestId: String, grant: String?) {
        if (grant == null) drop("history-grant.$requestId") else put("history-grant.$requestId", grant)
    }

    /** Many writes saved as one: all of them, or none. */
    fun <T> inTransaction(block: () -> T): T {
        val db = writableDatabase
        db.beginTransaction()
        try {
            return block().also { db.setTransactionSuccessful() }
        } finally {
            db.endTransaction()
        }
    }

    fun messages(chatId: String): List<Message> =
        rows("SELECT $messageColumns FROM messages WHERE chat_id = ? ORDER BY created_at, rowid", arrayOf(chatId)) { message() }

    /** A chat's newest `limit` messages, oldest first, with their reactions: a guest's history as they join. */
    fun recent(chatId: String, limit: Int): List<Message> =
        withReactions(rows("SELECT $messageColumns FROM messages WHERE chat_id = ? ORDER BY created_at DESC, rowid DESC LIMIT $limit", arrayOf(chatId)) { message() }.asReversed())

    /** Only a chat's messages that match `where` (SQL on the messages table, with `args`), oldest first: never the whole chat to sift. */
    fun messagesWhere(chatId: String, where: String, vararg args: String): List<Message> =
        rows("SELECT $messageColumns FROM messages WHERE chat_id = ? AND ($where) ORDER BY created_at, rowid", arrayOf(chatId, *args)) { message() }

    /** Up to `limit` of a chat's message ids. */
    fun messageIds(chatId: String, limit: Int): List<String> =
        rows("SELECT id FROM messages WHERE chat_id = ? LIMIT $limit", arrayOf(chatId)) { getString(0) }

    /** Whether `senderId` has said anything in the chat. */
    fun hasMessageFrom(chatId: String, senderId: String): Boolean =
        readableDatabase.rawQuery("SELECT 1 FROM messages WHERE chat_id = ? AND sender_id = ? LIMIT 1", arrayOf(chatId, senderId)).use { it.moveToFirst() }

    /**
     * Up to `count` of a chat's bubbles, newest first: the newest, or those older than `olderThan` (at it too, when
     * `andAt`), or the oldest of those newer than `newerThan`. An album counts once, and its messages come together where
     * its last one arrived. An album of more than [WHOLE_ALBUM_MAX] is read only as far as its bubble draws, the rest
     * summed up in [Bubble.rest]: one of ten thousand was read whole on every change, and grouped again on every tick of
     * a transfer. In the Lounge, `network` keeps to those said or heard on one Wi-Fi.
     */
    fun bubbles(
        chatId: String, count: Int, network: String? = null,
        olderThan: BubbleAt? = null, andAt: Boolean = false, newerThan: BubbleAt? = null,
    ): List<Bubble> {
        val db = readableDatabase
        // Every read as of one moment, as rows() does.
        db.beginTransactionNonExclusive()
        try {
            val where = "chat_id = ?" + (if (network != null) " AND lounge_network = ?" else "")
            val args = listOfNotNull(chatId, network)
            val keys = pageKeys(db, where, args, count, olderThan, andAt, newerThan)
            if (keys.isEmpty()) return emptyList()
            val big = keys.filter { it.albumSize > WHOLE_ALBUM_MAX }.map { it.key }
            val byKey = HashMap<String, List<Message>>()
            for (k in keys) k.single?.let { byKey[k.key] = listOf(it) }
            // The other albums whole; a big album's messages aren't read here.
            val small = keys.filter { it.single == null && it.key !in big }.map { it.key }
            byKey.putAll(albumsOfPage(db, where, args, small).groupBy { it.albumId ?: it.id })
            val rests = HashMap<String, AlbumRest>()
            for (album in big) {
                fun read(order: String, limit: Int) = db.rawQuery("SELECT $pageColumns FROM messages WHERE album_id = ? ORDER BY $order LIMIT $limit", arrayOf(album))
                    .use { c -> buildList { while (c.moveToNext()) add(c.message()) } }
                // What its bubble draws: its first photos and videos (files only if it has too few), and its last, for when.
                val shown = read("(att_mime LIKE 'image/%' OR att_mime LIKE 'video/%') DESC, created_at, rowid", ALBUM_SHOWN) +
                    read("created_at DESC, rowid DESC", 1)
                byKey[album] = shown.distinctBy { it.id }.sortedBy { it.createdAt }
                val streamed = "(att_status = 'live' OR (lounge_holder IS NOT NULL AND att_status != 'ready'))"
                val ended = "(lounge_stopped = 1 OR (att_expires_at IS NOT NULL AND att_expires_at <= ${System.currentTimeMillis()}))"
                val ids = db.rawQuery("SELECT id FROM messages WHERE album_id = ? ORDER BY created_at, rowid", arrayOf(album))
                    .use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
                db.rawQuery(
                    "SELECT COUNT(*), SUM(att_status = 'ready'), SUM(delivered), SUM($streamed), SUM($streamed AND $ended) FROM messages WHERE album_id = ?",
                    arrayOf(album),
                ).use { c ->
                    c.moveToFirst()
                    rests[album] = AlbumRest(ids, c.getInt(0), c.getInt(1), c.getInt(2) == c.getInt(0), c.getInt(3), c.getInt(4))
                }
            }
            // Their reactions, in one look by the page's message ids: a page costs the same however many there are elsewhere.
            val reacted = reactionsOf(db, byKey.values.flatMap { ms -> ms.map { it.id } })
            return keys.mapNotNull { k ->
                byKey[k.key]?.takeIf { it.isNotEmpty() }
                    ?.let { ms -> if (reacted.isEmpty()) ms else ms.map { m -> reacted[m.id]?.let { m.copy(reactions = it) } ?: m } }
                    ?.let { Bubble(k.key, k.at, it, rests[k.key]) }
            }
        } finally {
            db.endTransaction()
        }
    }

    /** A bubble on a page: its key (its album's id, or its message's), where it sits, and its message or its album's size. */
    private class PageKey(val key: String, val at: BubbleAt, val single: Message?, val albumSize: Int)

    /**
     * Which bubbles [bubbles] gives, newest first. The chat's index is walked from the edge a page's worth at a time and
     * stops once nothing further on could be among them, so a page costs the same in a chat of any size: grouping the
     * whole chat for each page took over a second at a million messages. Each step has a LIMIT, as a cursor counts every
     * row it could give before it gives the first. An album counts once, where its last message is (as it's drawn), so
     * it's never cut in two or shown on two pages.
     */
    private fun pageKeys(
        db: SQLiteDatabase, where: String, args: List<String>, count: Int,
        olderThan: BubbleAt?, andAt: Boolean, newerThan: BubbleAt?,
    ): List<PageKey> {
        val edge = olderThan ?: newerThan
        val newer = newerThan != null
        val byPlace = compareBy<BubbleAt>({ it.at }, { it.row })
        fun inPage(at: BubbleAt) = edge == null || byPlace.compare(at, edge).let { if (newer) it > 0 else if (andAt) it <= 0 else it < 0 }
        fun beyond(time: Long, last: Long) = if (newer) time > last else time < last
        // Walked away from the edge, so the best are those nearest it: the oldest of the newer, the newest of the older.
        val best = java.util.TreeSet<PageKey>(compareBy(if (newer) byPlace else byPlace.reversed()) { it.at })
        val seen = HashSet<String>()
        // From the edge's whole time on: an album whose last message shares it with the edge's own is met too.
        var at = edge?.at
        var row: Long? = null
        walk@ while (true) {
            // A page and one more, so where it ends is seen in the same read.
            val step = walkStep(db, where, args, newer, at, row, count + 1)
            val albums = albumEnds(db, where, args, step.mapNotNullTo(HashSet()) { it.first.albumId }.filterNot(seen::contains))
            for ((m, rowid) in step) {
                // Full, and every bubble met from here on sits beyond the page's last: an album sits at its last message,
                // which the walk meets before the rest of it. One met at the same time can still come before it.
                if (best.size == count && beyond(m.createdAt, best.last().at.at)) break@walk
                val key = m.albumId ?: m.id
                if (!seen.add(key)) continue
                val bubble = if (m.albumId != null) albums.getValue(key) else PageKey(key, BubbleAt(m.createdAt, rowid), m, 0)
                if (!inPage(bubble.at)) continue
                best += bubble
                if (best.size > count) best.pollLast()
            }
            if (step.size <= count) break
            step.last().let { (m, rowid) -> at = m.createdAt; row = rowid }
        }
        return best.toList().let { if (newer) it.asReversed() else it }
    }

    /**
     * Up to `limit` of the chat's messages (as `where` has it), each with its row, one step along its index toward newer
     * or older: from the newest when `at` is null, else from time `at`, all of it, or only past row `row` at it.
     */
    private fun walkStep(db: SQLiteDatabase, where: String, args: List<String>, newer: Boolean, at: Long?, row: Long?, limit: Int): List<Pair<Message, Long>> {
        val (past, order) = if (newer) ">" to "ASC" else "<" to "DESC"
        // Bound arguments are text, and text is always greater than a number, so these are read back as numbers.
        val (from, edge) = when {
            at == null -> "" to emptyList()
            row == null -> " AND created_at $past= CAST(? AS INTEGER)" to listOf(at)
            else -> " AND created_at $past= CAST(? AS INTEGER) AND (created_at $past CAST(? AS INTEGER) OR rowid $past CAST(? AS INTEGER))" to listOf(at, at, row)
        }
        return db.rawQuery(
            "SELECT $pageColumns, rowid FROM messages WHERE $where$from ORDER BY created_at $order, rowid $order LIMIT $limit",
            (args + edge.map { "$it" }).toTypedArray(),
        ).use { c -> buildList { while (c.moveToNext()) add(c.message() to c.getLong(c.columnCount - 1)) } }
    }

    /** These albums as bubbles, by id: how many of their messages the chat has (as `where` has it), and where each sits. */
    private fun albumEnds(db: SQLiteDatabase, where: String, args: List<String>, albums: List<String>): Map<String, PageKey> = buildMap {
        for (part in albums.chunked(900)) db.rawQuery(
            "SELECT album_id, COUNT(*), MAX(created_at), MAX(rowid) FROM messages INDEXED BY messages_album " +
                "WHERE album_id IN (${part.joinToString(",") { "?" }}) AND $where GROUP BY album_id",
            (part + args).toTypedArray(),
        ).use { c -> while (c.moveToNext()) put(c.getString(0), PageKey(c.getString(0), BubbleAt(c.getLong(2), c.getLong(3)), null, c.getInt(1))) }
    }

    /** These albums' messages in the chat (as `where` has it), oldest first: read by the albums' own index. */
    private fun albumsOfPage(db: SQLiteDatabase, where: String, args: List<String>, albums: List<String>): List<Message> =
        albums.chunked(900).flatMap { part ->
            db.rawQuery(
                "SELECT $pageColumns FROM messages INDEXED BY messages_album " +
                    "WHERE album_id IN (${part.joinToString(",") { "?" }}) AND $where ORDER BY created_at, rowid",
                (part + args).toTypedArray(),
            ).use { c -> buildList { while (c.moveToNext()) add(c.message()) } }
        }

    /** Where the bubble holding message `id` sits, to start a chat's pages there: its own place, or its album's. */
    fun bubbleAt(id: String): BubbleAt? {
        val db = readableDatabase
        val (album, own) = db.rawQuery("SELECT album_id, created_at, rowid FROM messages WHERE id = ?", arrayOf(id))
            .use { c -> if (c.moveToFirst()) c.getString(0) to BubbleAt(c.getLong(1), c.getLong(2)) else null } ?: return null
        if (album == null) return own
        // By the albums' index: matching on COALESCE(album_id, id) read every message.
        return db.rawQuery("SELECT MAX(created_at), MAX(rowid) FROM messages WHERE album_id = ?", arrayOf(album))
            .use { c -> if (c.moveToFirst() && !c.isNull(0)) BubbleAt(c.getLong(0), c.getLong(1)) else null }
    }

    /** The files a paired device streamed here that still play from it (live, not kept): their ids. */
    fun streamedFrom(senderId: String): List<String> =
        readableDatabase.rawQuery("SELECT id FROM messages WHERE sender_id = ? AND att_status = 'live'", arrayOf(senderId))
            .use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

    /** Every message of an album, oldest first: a big one's whole, read when it's opened. */
    fun albumMessages(albumId: String, from: Int = 0, limit: Int = -1): List<Message> =
        rows("SELECT $pageColumns FROM messages WHERE album_id = ? ORDER BY created_at, rowid LIMIT $limit OFFSET $from", arrayOf(albumId)) { message() }

    /** An album's message ids alone, in the order it's kept: each one's place in it. */
    fun albumIds(albumId: String): List<String> =
        rows("SELECT id FROM messages WHERE album_id = ? ORDER BY created_at, rowid", arrayOf(albumId)) { getString(0) }

    /**
     * The Wi-Fis the Lounge has messages from, most recently used first: one filter chip each. Found by stepping from one
     * Wi-Fi to the next in the Lounge's index, so it costs as many looks as Wi-Fis, not one per message.
     */
    fun loungeNetworks(): List<String> =
        readableDatabase.rawQuery(
            "WITH RECURSIVE n(net) AS (SELECT MIN(lounge_network) FROM messages WHERE chat_id = ?1 AND lounge_network IS NOT NULL UNION ALL " +
                "SELECT (SELECT MIN(lounge_network) FROM messages WHERE chat_id = ?1 AND lounge_network > n.net) FROM n WHERE n.net IS NOT NULL) " +
                "SELECT net FROM n WHERE net IS NOT NULL ORDER BY (SELECT MAX(created_at) FROM messages WHERE chat_id = ?1 AND lounge_network = n.net) DESC",
            arrayOf(LOUNGE_CHAT_ID),
        ).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

    /** A Wi-Fi's name as last seen on it, for its chip; Android only tells it with the location permission. */
    fun networkName(network: String): String? = get("network_name.$network")
    fun setNetworkName(network: String, name: String) {
        if (networkName(network) != name) put("network_name.$network", name).also { changed() }
    }

    /** A message found by search in a chat, and where it sits, to step on from. */
    class SearchHit(val id: String, val at: Long, val row: Long)

    /** Whether the messages from before search had its index are all in it. */
    @Volatile private var searchIndexed = false

    /** Indexes the messages from before search had its index, a slice at a time, so a write never waits long for it. */
    fun buildSearchIndex() {
        val db = writableDatabase
        while (!searchIndexed) {
            db.beginTransactionNonExclusive()
            try {
                val (top, upto) = db.rawQuery("SELECT top, upto FROM search_index", null).use { it.moveToFirst(); it.getLong(0) to it.getLong(1) }
                if (upto < top) {
                    val to = minOf(top, upto + SEARCH_INDEX_SLICE)
                    db.execSQL("INSERT INTO messages_fts (docid, text) SELECT rowid, text FROM messages WHERE rowid > ? AND rowid <= ? AND text IS NOT NULL", arrayOf(upto, to))
                    db.execSQL("UPDATE search_index SET upto = ?", arrayOf(to))
                } else searchIndexed = true
                db.setTransactionSuccessful()
            } finally { db.endTransaction() }
        }
    }

    /** Whether every chat's kept counts and the info tabs' indexes are built (addKeptCounts); until then info counts. */
    @Volatile private var keptCountsBuilt: Boolean? = null
    private fun keptCountsReady(): Boolean =
        keptCountsBuilt ?: readableDatabase.rawQuery("SELECT 1 FROM sqlite_master WHERE name = 'kept_counts_build'", null).use { !it.moveToFirst() }.also { keptCountsBuilt = it }

    /**
     * Builds what addKeptCounts left: each step in short transactions, so a write never waits long for it, picking up
     * where it stopped after a restart. Links are all filled before any chat is counted, so no count misses them.
     */
    fun buildKeptCounts() {
        val db = writableDatabase
        while (!keptCountsReady()) {
            db.beginTransactionNonExclusive()
            try {
                val at = db.rawQuery("SELECT step, top, upto, trash_top, trash_upto, chat FROM kept_counts_build", null).use {
                    if (!it.moveToFirst()) null else BuildAt(it.getInt(0), it.getLong(1), it.getLong(2), it.getLong(3), it.getLong(4), it.getString(5))
                }
                val (step, top, upto, trashTop, trashUpto, chat) = at ?: BuildAt(3, 0, 0, 0, 0, null)
                when {
                    at == null -> keptCountsBuilt = true
                    step == 0 && upto < top -> db.execSQL("UPDATE kept_counts_build SET upto = ?", arrayOf(fillLinks(db, "messages", upto, minOf(top, upto + KEPT_COUNTS_SLICE))))
                    step == 0 && trashUpto < trashTop -> db.execSQL("UPDATE kept_counts_build SET trash_upto = ?", arrayOf(fillLinks(db, "trash", trashUpto, minOf(trashTop, trashUpto + KEPT_COUNTS_SLICE))))
                    step == 0 -> {
                        // Each index in its own step: reads go on meanwhile (write-ahead log); only writes wait for it.
                        db.execSQL("CREATE INDEX IF NOT EXISTS messages_media ON messages (chat_id, created_at) WHERE $mediaWhere")
                        db.execSQL("UPDATE kept_counts_build SET step = 1")
                    }
                    step == 1 -> {
                        db.execSQL("CREATE INDEX IF NOT EXISTS messages_other ON messages (chat_id, created_at) WHERE $filesWhere")
                        db.execSQL("CREATE INDEX IF NOT EXISTS messages_links ON messages (chat_id, created_at) WHERE $linksWhere")
                        db.execSQL("UPDATE kept_counts_build SET step = 2")
                    }
                    step == 2 -> {
                        // The next chat by its index, counted afresh: exact, as no write comes between in this transaction.
                        val next = db.rawQuery(
                            if (chat == null) "SELECT MIN(chat_id) FROM messages" else "SELECT MIN(chat_id) FROM messages WHERE chat_id > ?",
                            if (chat == null) null else arrayOf(chat),
                        ).use { if (it.moveToFirst()) it.getString(0) else null }
                        if (next == null) {
                            db.execSQL("DROP TABLE kept_counts_build")
                            keptCountsBuilt = true
                        } else {
                            val k = kindOf()
                            db.execSQL("DELETE FROM chat_counts WHERE chat_id = ?", arrayOf(next))
                            db.execSQL(
                                "INSERT INTO chat_counts (chat_id, messages, photos, videos, files, links) SELECT ?, " +
                                    "COALESCE(SUM(deleted = 0), 0), COALESCE(SUM($k = 1), 0), COALESCE(SUM($k = 2), 0), COALESCE(SUM($k = 3), 0), " +
                                    "COALESCE(SUM(CASE WHEN deleted = 0 THEN COALESCE(link_count, 0) ELSE 0 END), 0) FROM messages WHERE chat_id = ?",
                                arrayOf(next, next),
                            )
                            db.execSQL("UPDATE kept_counts_build SET chat = ?", arrayOf(next))
                        }
                    }
                }
                db.setTransactionSuccessful()
            } finally { db.endTransaction() }
        }
        // Chats' info shown while it was building reads its counts now.
        changed()
    }

    private data class BuildAt(val step: Int, val top: Long, val upto: Long, val trashTop: Long, val trashUpto: Long, val chat: String?)

    /** Links counted in `table`'s rows after `from` up to `to` that may hold one; returns `to`. */
    private fun fillLinks(db: SQLiteDatabase, table: String, from: Long, to: Long): Long {
        db.compileStatement("UPDATE $table SET link_count = ? WHERE rowid = ?").use { set ->
            db.rawQuery("SELECT rowid, text FROM $table WHERE rowid > ? AND rowid <= ? AND (text LIKE '%http%' OR text LIKE '%www.%')", arrayOf("$from", "$to")).use { c ->
                while (c.moveToNext()) {
                    val n = linkCount(c.getString(1))
                    if (n > 0) set.bindLong(1, n.toLong()) else set.bindNull(1)
                    set.bindLong(2, c.getLong(0))
                    set.executeUpdateDelete()
                }
            }
        }
        return to
    }

    /**
     * Whether `q` is looked up by its words: each 3 letters or more, in a script whose words are spaced. A shorter one,
     * or Chinese, Japanese, Korean or Thai, is found inside words by reading the chat's messages, as before the index.
     */
    private fun byWord(q: String): Boolean {
        val words = searchWords(q)
        return searchIndexed && words.isNotEmpty() && words.all { it.length >= 3 } && q.none { c -> Character.UnicodeScript.of(c.code) in UNSPACED }
    }

    /** The index's words for `q`, each matched as a word's start: "9941" finds "994120". */
    private fun matchOf(q: String) = searchWords(q).joinToString(" ") { "$it*" }

    /** Each of `q`'s words starts a word of `text`, as the index matches them (any case, any accent). */
    private fun wordsIn(text: String, q: List<String>): Boolean {
        val words = searchWords(text)
        return q.all { w -> words.any { it.startsWith(w) } }
    }

    /** How many of a chat's messages match `q`, counted up to SEARCH_CAP (shown as "999+" past it). */
    fun searchCount(chatId: String, q: String): Int =
        if (byWord(q)) readableDatabase.rawQuery(
            "SELECT COUNT(*) FROM (SELECT 1 FROM messages_fts CROSS JOIN messages m ON m.rowid = messages_fts.docid " +
                "WHERE messages_fts MATCH ? AND m.chat_id = ? LIMIT $SEARCH_CAP)",
            arrayOf(matchOf(q), chatId),
        ).use { it.moveToFirst(); it.getInt(0) }
        else readableDatabase.rawQuery(
            "SELECT COUNT(*) FROM (SELECT 1 FROM messages INDEXED BY messages_chat WHERE chat_id = ? AND text LIKE ? ESCAPE '\\' LIMIT $SEARCH_CAP)",
            arrayOf(chatId, likeOf(q)),
        ).use { it.moveToFirst(); it.getInt(0) }

    /**
     * The next match of `q` in a chat older (or newer) than `from`, or the newest when `from` is null. Few matches are
     * looked up in the index; many (`dense`, SEARCH_CAP or more) are found reading the chat's messages from `from` on,
     * where one comes every few, as the index would gather them all to order them.
     */
    fun searchStep(chatId: String, q: String, from: SearchHit?, older: Boolean, dense: Boolean): SearchHit? {
        val (cmp, order) = if (older) "<" to "DESC" else ">" to "ASC"
        val past = if (from == null) "" else " AND (m.created_at $cmp ? OR (m.created_at = ? AND m.rowid $cmp ?))"
        val at = if (from == null) emptyList() else listOf("${from.at}", "${from.at}", "${from.row}")
        val byWord = byWord(q)
        if (byWord && !dense) return readableDatabase.rawQuery(
            "SELECT m.id, m.created_at, m.rowid FROM messages_fts CROSS JOIN messages m ON m.rowid = messages_fts.docid " +
                "WHERE messages_fts MATCH ? AND m.chat_id = ?$past ORDER BY m.created_at $order, m.rowid $order LIMIT 1",
            (listOf(matchOf(q), chatId) + at).toTypedArray(),
        ).use { if (it.moveToFirst()) SearchHit(it.getString(0), it.getLong(1), it.getLong(2)) else null }
        // Read in order from `from`: by its words' longest, then checked word by word as the index would match them.
        val words = searchWords(q)
        val like = if (byWord) likeOf(words.maxBy { it.length }) else likeOf(q)
        return readableDatabase.rawQuery(
            "SELECT m.id, m.created_at, m.rowid, m.text FROM messages m INDEXED BY messages_chat " +
                "WHERE m.chat_id = ?$past AND m.text LIKE ? ESCAPE '\\' ORDER BY m.created_at $order, m.rowid $order",
            (listOf(chatId) + at + like).toTypedArray(),
        ).use { c ->
            while (c.moveToNext()) if (!byWord || wordsIn(c.getString(3), words)) return SearchHit(c.getString(0), c.getLong(1), c.getLong(2))
            null
        }
    }

    /** What a chat holds on this phone, for its info: messages, photos, videos, other files and links, kept (addKeptCounts). */
    /** Null while they're still being built from what was there before (buildKeptCounts). */
    fun counts(chatId: String): ChatCounts? =
        if (!keptCountsReady()) null
        else readableDatabase.rawQuery("SELECT messages, photos, videos, files, links FROM chat_counts WHERE chat_id = ?", arrayOf(chatId))
            .use { if (it.moveToFirst()) ChatCounts(it.getInt(0), it.getInt(1), it.getInt(2), it.getInt(3), it.getInt(4)) else ChatCounts(0, 0, 0, 0) }

    fun message(id: String): Message? =
        readableDatabase.rawQuery("SELECT $messageColumns FROM messages WHERE id = ?", arrayOf(id)).use { if (it.moveToFirst()) it.message() else null }

    /** These messages, those still here, by id: what a page's replies quote. */
    fun messagesById(ids: Collection<String>): List<Message> = ids.distinct().chunked(500).flatMap { part ->
        readableDatabase.rawQuery("SELECT $messageColumns FROM messages WHERE id IN (${part.joinToString(",") { "?" }})", part.toTypedArray())
            .use { c -> buildList { while (c.moveToNext()) add(c.message()) } }
    }

    /**
     * Every chat with messages, as a table `c` for a query to follow: found by stepping along the chats' index from one
     * to the next, as many looks as chats. Listing them by reading every message's chat grew with the history.
     */
    private val everyChat = "WITH RECURSIVE c(chat_id) AS (SELECT MIN(chat_id) FROM messages UNION ALL " +
        "SELECT (SELECT MIN(chat_id) FROM messages WHERE chat_id > c.chat_id) FROM c WHERE c.chat_id IS NOT NULL) "

    /** The last message of each chat, for the chat list. */
    fun lastMessages(): Map<String, Message> =
        rows(
            // One look per chat in its index, not one per message.
            "${everyChat}SELECT $messageColumns FROM messages WHERE rowid IN (SELECT (SELECT rowid FROM messages WHERE chat_id = c.chat_id ORDER BY created_at DESC, rowid DESC LIMIT 1) FROM c WHERE c.chat_id IS NOT NULL)",
            null,
        ) { message() }.associateBy { it.chatId }

    /** For search: each chat's newest message whose words contain `q` (any case). */
    fun newestMatches(q: String): Map<String, Message> {
        val like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        return rows("SELECT $messageColumns FROM messages WHERE text LIKE ? ESCAPE '\\' ORDER BY created_at, rowid", arrayOf(like)) { message() }
            .associateBy { it.chatId }
    }

    /** Adds a message unless one with its id is already here; true when it's new. */
    fun addMessage(m: Message, vouch: String? = null, vouchSentAt: Long? = null): Boolean {
        if (readableDatabase.rawQuery("SELECT 1 FROM forgotten WHERE id = ?", arrayOf(m.id)).use { it.moveToFirst() }) return false
        val values = ContentValues().apply {
            put("id", m.id); put("chat_id", m.chatId); put("sender_id", m.senderId); put("sender_name", m.senderName)
            put("created_at", m.createdAt); put("text", m.text); put("reply_to", m.replyTo?.let { wire.encodeToString(it) })
            put("link_count", linkCount(m.text).takeIf { it > 0 })
            put("delivered", deliveryColumn(m.delivered, m.refused)); put("vouch", vouch); put("vouch_sent_at", vouchSentAt); put("edited_at", m.editedAt)
            if (m.deleted) put("deleted", 1)
            put("album_id", m.albumId)
            put("album_count", m.albumCount)
            put("call", m.call?.encode())
            attachment(m.attachment)
            // A Lounge message is tagged with the Wi-Fi it's said or heard on, whichever way it comes in.
            if (m.chatId == LOUNGE_CHAT_ID) put("lounge_network", m.network ?: runCatching { loungeNetwork() }.getOrNull())
        }
        val added = writableDatabase.insertWithOnConflict("messages", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1L
        if (added) changed(m.chatId)
        return added
    }

    /** The other side's word that they sent a message, and the time it covers when the message is kept here at another. */
    data class Vouch(val vouch: String, val sentAt: Long?)

    /** The other side's word that they sent each of their messages in a chat, by message id: given back with a history. */
    /** The words of some messages' senders that they sent them, by id: a page of a history's worth. */
    fun vouchesAmong(ids: List<String>): Map<String, Vouch> = buildMap {
        for (part in ids.chunked(900)) {
            readableDatabase.rawQuery("SELECT id, vouch, vouch_sent_at FROM messages WHERE vouch IS NOT NULL AND id IN (${part.joinToString(",") { "?" }})", part.toTypedArray())
                .use { c -> while (c.moveToNext()) put(c.getString(0), Vouch(c.getString(1), if (c.isNull(2)) null else c.getLong(2))) }
        }
    }

    fun vouches(chatId: String): Map<String, Vouch> =
        readableDatabase.rawQuery("SELECT id, vouch, vouch_sent_at FROM messages WHERE chat_id = ? AND vouch IS NOT NULL", arrayOf(chatId))
            .use { c -> buildMap { while (c.moveToNext()) put(c.getString(0), Vouch(c.getString(1), if (c.isNull(2)) null else c.getLong(2))) } }

    /** A message's file changed: its bytes arrived, it failed, or it's being tried again. */
    fun setAttachment(id: String, a: Attachment) {
        // A file that finishes after its message was deleted can't bring it back.
        if (writableDatabase.update("messages", ContentValues().apply { attachment(a) }, "id = ? AND deleted = 0", arrayOf(id)) > 0) changed(chatOf(id))
    }

    /** Files of a paired device that haven't arrived yet, and this phone's own still being copied in. */
    fun waitingFiles(chatId: String): List<Message> =
        rows("SELECT $messageColumns FROM messages INDEXED BY messages_uploading WHERE chat_id = ? AND att_status = 'uploading' ORDER BY created_at", arrayOf(chatId)) { message() }

    /** Where this phone's own unsent files are read from, so their permission is kept until they're copied. */
    fun unsentSources(): Set<String> =
        readableDatabase.rawQuery("SELECT att_source FROM messages WHERE sender_id = 'self' AND att_status IN ('uploading', 'failed', 'live') AND att_source IS NOT NULL", null)
            .use { c -> buildSet { while (c.moveToNext()) add(c.getString(0)) } }

    /**
     * New words for a text message, from its sender, at `at`; with their word for the new text when it came from a paired
     * device. Never brings back a deleted one.
     */
    fun editMessage(id: String, text: String, at: Long, vouch: String? = null) {
        val values = ContentValues().apply { put("text", text); put("link_count", linkCount(text).takeIf { it > 0 }); put("edited_at", at); if (vouch != null) put("vouch", vouch) }
        if (writableDatabase.update("messages", values, "id = ? AND deleted = 0 AND text IS NOT NULL", arrayOf(id)) > 0) changed(chatOf(id))
    }

    /** Others' edits in a chat not yet looked at from the "edited" pill, oldest first, with each edit's time. */
    fun unseenEdits(chatId: String): List<Pair<String, Long>> {
        val seen = seenEdits()
        return readableDatabase.rawQuery(
            "SELECT id, edited_at FROM messages INDEXED BY messages_edited WHERE chat_id = ? AND edited_at IS NOT NULL AND deleted = 0 AND sender_id != 'self' ORDER BY created_at, rowid",
            arrayOf(chatId),
        ).use { c -> buildList { while (c.moveToNext()) if (seen[c.getString(0)] != c.getLong(1)) add(c.getString(0) to c.getLong(1)) } }
    }

    /** An edit taken to from the pill; made again later, it counts as new. The newest 500 are kept. */
    fun markEditSeen(id: String, editedAt: Long) = markEditsSeen(listOf(id to editedAt))

    /** Every edit at once, as when the pill is closed. */
    fun markEditsSeen(edits: List<Pair<String, Long>>) {
        val next = (seenEdits() - edits.map { it.first }.toSet() + edits).entries.toList().takeLast(500).associate { it.key to it.value }
        put("seen_edits", wire.encodeToString(next))
        changed()
    }

    /**
     * Others' streams stopped or shared again in a chat, not yet looked at from the "stream off/on" pill, oldest first,
     * with whether each is stopped now.
     */
    /** One stream stopped or shared again, not yet looked at, and the bubble it shows in: its album's, or its own. */
    data class StreamNews(val id: String, val stopped: Boolean, val bubble: String)

    fun unseenStreamNews(chatId: String): List<StreamNews> {
        val news = streamNews()
        if (news.isEmpty()) return emptyList()
        // Only the messages the news is about, looked up by id, in the chat's order: reading the whole chat for them grew
        // with it. The chat is checked here: asked for in SQL, it walked the chat's index instead.
        class Found(val news: StreamNews, val at: Long, val row: Long)
        return news.keys.chunked(900).flatMap { part ->
            readableDatabase.rawQuery(
                "SELECT id, att_name IS NOT NULL AND lounge_stopped = 1, COALESCE(album_id, id), created_at, rowid, chat_id FROM messages " +
                    "WHERE id IN (${part.joinToString(",") { "?" }}) AND deleted = 0 AND sender_id != 'self'",
                part.toTypedArray(),
            ).use { c ->
                buildList { while (c.moveToNext()) if (c.getString(5) == chatId) add(Found(StreamNews(c.getString(0), c.getInt(1) == 1, c.getString(2)), c.getLong(3), c.getLong(4))) }
            }
        }.sortedWith(compareBy({ it.at }, { it.row })).map { it.news }
    }

    /**
     * A stream stopped or shared again by its sender: news until looked at. The newest 10,000 are kept: an album of
     * hundreds, counted whole (500 once cut a big one short).
     */
    fun noteStreamNews(id: String, at: Long) {
        put("stream_news", wire.encodeToString((streamNews() - id + (id to at)).entries.toList().takeLast(10_000).associate { it.key to it.value }))
        changed()
    }

    /** Looked at from the pill, or every one at once when it's closed. */
    fun markStreamNewsSeen(ids: Collection<String>) {
        put("stream_news", wire.encodeToString(streamNews() - ids.toSet()))
        changed()
    }

    private fun streamNews(): Map<String, Long> =
        get("stream_news")?.let { runCatching { wire.decodeFromString<Map<String, Long>>(it) }.getOrNull() }.orEmpty()

    private fun seenEdits(): Map<String, Long> =
        get("seen_edits")?.let { runCatching { wire.decodeFromString<Map<String, Long>>(it) }.getOrNull() }.orEmpty()

    /** Leaves only who sent it and when, so the chat can say it was deleted; its file goes. `at`: when, in the Lounge. */
    fun deleteMessage(id: String, at: Long? = null) {
        val emptied = ContentValues().apply {
            putNull("text"); putNull("link_count"); putNull("reply_to"); putNull("vouch"); attachment(null); put("deleted", 1)
            if (at != null) put("edited_at", at)
        }
        writableDatabase.update("messages", emptied, "id = ?", arrayOf(id))
        deleteFile(id)
        changed(chatOf(id))
    }

    /** Removes a message from this phone alone, with its file: the Wi-Fi Lounge, where deleting is for the one deleting. */
    fun forgetMessage(id: String) {
        val chat = chatOf(id)
        writableDatabase.delete("messages", "id = ?", arrayOf(id))
        deleteFile(id)
        changed(chat)
    }

    // ---------- Signed in the Lounge ----------

    /** Who signed a Lounge message heard from another LANDrop, and its card as last signed; null when it wasn't signed. */
    fun loungeSigned(id: String): Pair<String, String>? =
        readableDatabase.rawQuery("SELECT lounge_signer, lounge_card FROM messages WHERE id = ? AND lounge_signer IS NOT NULL AND lounge_card IS NOT NULL", arrayOf(id))
            .use { if (it.moveToFirst()) it.getString(0) to it.getString(1) else null }

    fun setLoungeSigned(id: String, signer: String, card: String) {
        writableDatabase.update("messages", ContentValues().apply { put("lounge_signer", signer); put("lounge_card", card) }, "id = ?", arrayOf(id))
    }

    /** Whether `senderId` signed one of their own Lounge messages here with their own key. */
    fun loungeSelfSigned(senderId: String): Boolean =
        readableDatabase.rawQuery("SELECT 1 FROM messages WHERE chat_id = ? AND sender_id = ? AND lounge_signer = ? LIMIT 1", arrayOf(LOUNGE_CHAT_ID, senderId, senderId))
            .use { it.moveToFirst() }

    /** A Lounge message deleted for this phone alone: gone, and remembered so it isn't taken again. A month is kept. */
    /** "Delete for me" in a chat: gone from this phone alone, into the bin, and remembered so it can't come back. */
    fun forgetForMe(id: String) {
        toTrash(id)
        writableDatabase.insertWithOnConflict("forgotten", null, ContentValues().apply { put("id", id) }, SQLiteDatabase.CONFLICT_IGNORE)
        forgetMessage(id)
    }

    fun forgetLounge(id: String, createdAt: Long) {
        toTrash(id)
        writableDatabase.insertWithOnConflict("lounge_forgotten", null, ContentValues().apply { put("id", id); put("at", createdAt) }, SQLiteDatabase.CONFLICT_REPLACE)
        writableDatabase.delete("lounge_forgotten", "at < ?", arrayOf("${System.currentTimeMillis() - 30 * 86_400_000L}"))
        forgetMessage(id)
    }

    // ---------- Deleted for me: the bin ----------

    /** Where the bin keeps files, beside the chats' own so moving one there is instant. */
    private val trashDir = java.io.File(filesDir.parentFile ?: filesDir, ".trash")
    fun trashFile(id: String) = chatFile(trashDir, id)

    /** Columns both tables have: the bin was made from messages as it was then. */
    private fun trashColumns(db: SQLiteDatabase): String {
        fun columns(table: String) = db.rawQuery("PRAGMA table_info($table)", null).use { c -> buildSet { while (c.moveToNext()) add(c.getString(1)) } }
        return (columns("messages") intersect columns("trash")).joinToString()
    }

    /** Keeps a copy of a message, and its file, before it's deleted for me. Never fails the delete: a copy that can't be kept is skipped. */
    private fun toTrash(id: String) = runCatching {
        val db = writableDatabase
        val columns = trashColumns(db)
        db.delete("trash", "id = ?", arrayOf(id))
        db.execSQL("INSERT INTO trash ($columns) SELECT $columns FROM messages WHERE id = ?", arrayOf(id))
        db.execSQL("INSERT OR REPLACE INTO trash_at (id, chat_id, at) SELECT id, chat_id, ? FROM messages WHERE id = ?", arrayOf<Any>(System.currentTimeMillis(), id))
        val kept = file(id)
        if (kept.exists()) kept.renameTo(trashFile(id).also { it.parentFile?.mkdirs() })
        emptyOldTrash()
    }

    /** What's in a chat's bin, oldest first. */
    /** A chat's messages deleted for me, oldest first, each with when it was deleted. */
    fun trashed(chatId: String): List<Pair<Message, Long>> {
        emptyOldTrash()
        return rows(
            "SELECT ${messageColumns.split(", ").joinToString { "t.$it" }}, a.at FROM trash t JOIN trash_at a ON a.id = t.id WHERE a.chat_id = ? ORDER BY t.created_at",
            arrayOf(chatId),
        ) { message() to getLong(columnCount - 1) }
    }

    fun trashCount(chatId: String): Int =
        readableDatabase.rawQuery("SELECT COUNT(*) FROM trash_at WHERE chat_id = ? AND at >= ?", arrayOf(chatId, "${System.currentTimeMillis() - TRASH_KEEP_MS}"))
            .use { if (it.moveToFirst()) it.getInt(0) else 0 }

    /** Puts a message deleted for me back in its chat as it was, file and all, and lets it be heard again. */
    fun restore(id: String) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val columns = trashColumns(db)
            db.execSQL("INSERT OR IGNORE INTO messages ($columns) SELECT $columns FROM trash WHERE id = ?", arrayOf(id))
            for (table in listOf("trash", "trash_at", "forgotten", "lounge_forgotten")) db.delete(table, "id = ?", arrayOf(id))
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        trashFile(id).takeIf { it.exists() }?.renameTo(file(id).also { it.parentFile?.mkdirs() })
        changed(chatOf(id))
    }

    /** What's been in the bin longer than TRASH_KEEP_MS goes for good, file and all. */
    private fun emptyOldTrash() = runCatching {
        val db = writableDatabase
        val before = System.currentTimeMillis() - TRASH_KEEP_MS
        val old = db.rawQuery("SELECT id FROM trash_at WHERE at < ?", arrayOf("$before")).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
        for (id in old) {
            db.delete("trash", "id = ?", arrayOf(id))
            db.delete("trash_at", "id = ?", arrayOf(id))
            trashFile(id).delete()
        }
    }

    /**
     * Settings → Storage → Clear Wi-Fi Lounge now: this phone's whole copy of the Lounge, on every Wi-Fi, goes for good
     * (messages, their files and thumbnails, who saw them, and the Lounge's bin). Others keep theirs. Each message is
     * remembered as forgotten, so another LANDrop catching up doesn't hand it back. Returns the ids that went.
     */
    fun clearLounge(): List<String> {
        val db = writableDatabase
        val group = arrayOf(LOUNGE_CHAT_ID)
        val live = db.rawQuery("SELECT id, created_at FROM messages WHERE chat_id = ?", group).use { c -> buildList { while (c.moveToNext()) add(c.getString(0) to c.getLong(1)) } }
        val binned = db.rawQuery("SELECT id FROM trash_at WHERE chat_id = ?", group).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
        db.beginTransaction()
        try {
            for ((id, at) in live) db.insertWithOnConflict("lounge_forgotten", null, ContentValues().apply { put("id", id); put("at", at) }, SQLiteDatabase.CONFLICT_REPLACE)
            db.execSQL("DELETE FROM lounge_seen WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)", group)
            db.delete("messages", "chat_id = ?", group)
            db.execSQL("DELETE FROM trash WHERE id IN (SELECT id FROM trash_at WHERE chat_id = ?)", group)
            db.delete("trash_at", "chat_id = ?", group)
            db.delete("reads", "chat_id = ?", group)
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        for ((id) in live) deleteFile(id)
        for (id in binned) trashFile(id).delete()
        changed(LOUNGE_CHAT_ID)
        return live.map { it.first }
    }

    fun loungeForgotten(id: String): Boolean =
        readableDatabase.rawQuery("SELECT 1 FROM lounge_forgotten WHERE id = ?", arrayOf(id)).use { it.moveToFirst() }

    /** A message's file goes, and with it whatever else this phone made or kept of it: no copy is left behind. */
    private fun deleteFile(id: String) {
        file(id).delete()
        partFile(id).delete()
        previewFile(cacheDir, id).delete()
        StreamCache.forget(id)
        runCatching { coil3.SingletonImageLoader.get(appContext).diskCache?.remove("thumb:$id") }
    }

    /** The files kept on this phone, biggest first: in one chat, or in all of them. */
    fun storedFiles(chatId: String? = null): List<StoredFile> =
        readableDatabase.rawQuery(
            "SELECT id, chat_id, att_name, att_mime, att_size, created_at FROM messages WHERE att_status = 'ready' AND deleted = 0" +
                (if (chatId != null) " AND chat_id = ?" else "") + " ORDER BY att_size DESC",
            chatId?.let { arrayOf(it) },
        ).use { c -> buildList { while (c.moveToNext()) add(StoredFile(c.getString(0), c.getString(1), c.getString(2), c.getString(3), c.getLong(4), c.getLong(5))) } }

    /**
     * Remove old files: up to `limit` files others sent that are kept here and were sent before `before`, oldest first.
     * This phone's own are never due: a voice note or camera shot may have no copy but this one.
     */
    fun dueToClean(before: Long, limit: Int): List<String> =
        readableDatabase.rawQuery(
            "SELECT id FROM messages INDEXED BY messages_clean WHERE att_status = 'ready' AND deleted = 0 AND sender_id != 'self' AND created_at < ? ORDER BY created_at LIMIT ?",
            arrayOf(before.toString(), limit.toString()),
        ).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

    /**
     * Removes files from this phone to free up space: each message stays, saying its file was removed. The other side of
     * the chat keeps its own copy. Returns how many bytes were freed.
     */
    fun removeFiles(ids: Collection<String>): Long {
        var freed = 0L
        val chats = HashSet<String>()
        for (id in ids) {
            val (size, chat) = readableDatabase.rawQuery("SELECT att_size, chat_id FROM messages WHERE id = ? AND att_status = 'ready'", arrayOf(id))
                .use { if (it.moveToFirst()) it.getLong(0) to it.getString(1) else null } ?: continue
            writableDatabase.update("messages", ContentValues().apply { put("att_status", "removed") }, "id = ?", arrayOf(id))
            deleteFile(id)
            freed += size
            chats += chat
        }
        if (freed > 0 || ids.isNotEmpty()) changed(*chats.toTypedArray())
        return freed
    }

    // ---------- Keep at most (see StorageCap) ----------

    fun storageCap(): Long? = storageCap(setting(STORAGE_CAP_SETTING))

    /** Whether a limit was chosen, here or in Settings. Until then nothing is removed or refused: the app asks first. */
    fun storageCapChosen(): Boolean = setting(STORAGE_CAP_SETTING) != null

    /** Keeping new files would remove these older ones under the default limit, while none is chosen yet. */
    data class CapQuestion(val files: Int, val bytes: Long, val cap: Long)
    private val _capQuestion = kotlinx.coroutines.flow.MutableStateFlow<CapQuestion?>(null)
    /** The app shows it as a sheet; answering or Decide later clears it (answerCapQuestion). */
    val capQuestion: kotlinx.coroutines.flow.StateFlow<CapQuestion?> = _capQuestion
    /** When it was last asked: Decide later waits this long, or until the app starts again, to ask again. */
    private var capAskedAt = 0L

    fun answerCapQuestion() { _capQuestion.value = null }

    private val _storageNews = kotlinx.coroutines.flow.MutableSharedFlow<String>(extraBufferCapacity = 4)
    /** Why a file from someone else wasn't kept: the app shows it as a toast. */
    val storageNews: kotlinx.coroutines.flow.SharedFlow<String> = _storageNews

    /**
     * The photos, videos and zip files others sent that are kept here, with when each came (its file's time, as it was
     * written when it arrived). Pinned messages' files and the one open in a viewer are protected.
     */
    fun keptFromOthers(): List<KeptFile> {
        val pinned = readableDatabase.rawQuery("SELECT value FROM kv WHERE key LIKE 'setting.pinned_messages:%'", null)
            .use { c -> buildSet { while (c.moveToNext()) addAll(c.getString(0).split('\n')) } }
        return readableDatabase.rawQuery(
            "SELECT id, sender_id, att_mime, att_name, att_size, created_at FROM messages WHERE att_status = 'ready' AND deleted = 0 AND sender_id != 'self'",
            null,
        ).use { c ->
            buildList {
                while (c.moveToNext()) {
                    if (!countsTowardCap(c.getString(1), c.getString(2) ?: "", c.getString(3) ?: "")) continue
                    val id = c.getString(0)
                    val at = file(id).lastModified().takeIf { it > 0 } ?: c.getLong(5)
                    add(KeptFile(id, c.getLong(4), at, id in pinned || id in OpenNow.ids))
                }
            }
        }
    }

    /**
     * Before fetching a counted file from someone else: false, and the person told why, when it's bigger than the cap on
     * its own. It isn't fetched: the Lounge's waits to be asked for again, any other says it was removed to save space.
     */
    private val _full = kotlinx.coroutines.flow.MutableStateFlow(false)
    /**
     * This phone's storage is too full to take more: a file that would eat into Space's margin waits, or a save failed
     * for want of room. The app says so in a banner until there's room again, which Node checks each minute.
     */
    val full: kotlinx.coroutines.flow.StateFlow<Boolean> = _full

    /** The smallest file refused since the banner last went (0 for a save that failed): it goes once that fits. */
    @Volatile var neededBytes = Long.MAX_VALUE
        private set

    /** A file of `bytes` was refused, or a save failed, for want of room: many may at once, and the banner says it once. */
    fun noRoom(bytes: Long = 0) {
        neededBytes = minOf(neededBytes, bytes)
        _full.value = true
    }

    /** There's room again: the banner goes, and what waited comes on its own. */
    fun roomAgain() {
        neededBytes = Long.MAX_VALUE
        _full.value = false
    }

    /** Whether a file of `bytes` may come in, as Space.hasRoom; the person is told when not. */
    fun roomFor(bytes: Long): Boolean = Space.hasRoom(filesDir, bytes).also { if (!it) noRoom(bytes) }

    fun allowedBySize(m: Message): Boolean {
        val a = m.attachment ?: return true
        val cap = storageCap() ?: return true
        if (!storageCapChosen() || !countsTowardCap(m.senderId, a.mimeType, a.name) || a.size <= cap) return true
        setAttachment(m.id, if (a.holder != null) a.copy(wanted = false) else a.copy(status = "evicted"))
        _storageNews.tryEmit("Too big for your storage limit (${storageCapLabel(cap)}). Change it in Settings → Storage.")
        return false
    }

    /** A counted file from someone else is all here and about to be kept: the oldest kept go until it fits. */
    @Synchronized
    fun makeRoom(m: Message) {
        val a = m.attachment ?: return
        if (!countsTowardCap(m.senderId, a.mimeType, a.name)) return
        if (!storageCapChosen()) {
            // Keeps everything, and asks once what to do, when staying within the default would remove some.
            val cap = storageCap() ?: return
            val kept = keptFromOthers().filter { it.id != m.id } + KeptFile(m.id, a.size, System.currentTimeMillis(), protected = true)
            val ids = (fitUnderCap(kept, 0, cap) as? Fit.Remove)?.ids.orEmpty().toSet()
            val now = System.currentTimeMillis()
            if (ids.isEmpty() || (_capQuestion.value == null && now - capAskedAt < CAP_ASK_AGAIN_MS)) return
            capAskedAt = now
            _capQuestion.value = CapQuestion(ids.size, kept.filter { it.id in ids }.sumOf { it.size }, cap)
            return
        }
        val fit = fitUnderCap(keptFromOthers().filter { it.id != m.id }, a.size, storageCap())
        if (fit is Fit.Remove) evict(fit.ids)
    }

    /**
     * Removes files kept from others to stay under the cap; the messages stay. A Lounge file its sender still offers
     * goes back to waiting to be fetched, so tapping it gets it again; any other says "Removed to save space".
     */
    @Synchronized
    fun evict(ids: Collection<String>) {
        for (id in ids) {
            val a = message(id)?.attachment?.takeIf { it.ready } ?: continue
            setAttachment(id, if (a.holder != null && !a.ended) a.copy(status = "remote", wanted = false) else a.copy(status = "evicted"))
            deleteFile(id)
        }
    }

    // ---------- Reactions ----------

    /**
     * Keeps `by`'s reaction to message `messageId` (null: they took it back) if it's newer than the one here; true when
     * it was kept. Only on a message still here and not deleted for everyone. No transaction of its own: it's heard
     * inside a batch's, and an inner one ending early would undo the whole batch.
     */
    fun react(messageId: String, by: String, emoji: String?, at: Long): Boolean {
        val db = writableDatabase
        val chat = db.rawQuery("SELECT chat_id FROM messages WHERE id = ? AND deleted = 0", arrayOf(messageId))
            .use { if (it.moveToFirst()) it.getString(0) else null } ?: return false
        val kept = db.rawQuery("SELECT at FROM reactions WHERE message_id = ? AND \"by\" = ?", arrayOf(messageId, by))
            .use { if (it.moveToFirst()) it.getLong(0) else null }
        if (!reactionIsNewer(kept, at)) return false
        db.execSQL("INSERT OR REPLACE INTO reactions (message_id, \"by\", emoji, at) VALUES (?, ?, ?, ?)", arrayOf<Any?>(messageId, by, emoji, at))
        changed(chat)
        return true
    }

    /** These messages' reactions (removals left out), oldest first, by message id: one look by the key's index. */
    private fun reactionsOf(db: SQLiteDatabase, ids: Collection<String>): Map<String, List<Reaction>> {
        if (ids.isEmpty()) return emptyMap()
        val out = HashMap<String, MutableList<Reaction>>()
        for (part in ids.distinct().chunked(900)) db.rawQuery(
            "SELECT message_id, \"by\", emoji, at FROM reactions WHERE message_id IN (${part.joinToString(",") { "?" }}) AND emoji IS NOT NULL ORDER BY at",
            part.toTypedArray(),
        ).use { c -> while (c.moveToNext()) out.getOrPut(c.getString(0)) { mutableListOf() } += Reaction(c.getString(1), c.getString(2), c.getLong(3)) }
        return out
    }

    /** These messages with their reactions, read in one look. */
    fun withReactions(ms: List<Message>): List<Message> {
        val reacted = reactionsOf(readableDatabase, ms.map { it.id })
        return if (reacted.isEmpty()) ms else ms.map { m -> reacted[m.id]?.let { m.copy(reactions = it) } ?: m }
    }

    fun withReactions(m: Message): Message = withReactions(listOf(m)).first()

    /** A Lounge sender's name, from one of their signed messages here (by its index): who a reaction there is from. */
    fun loungeName(senderId: String): String? =
        readableDatabase.rawQuery("SELECT sender_name FROM messages WHERE lounge_signer = ? AND sender_id = ? LIMIT 1", arrayOf(senderId, senderId))
            .use { if (it.moveToFirst()) it.getString(0) else null }

    /** Removes this chat's messages, and their files, from this phone only; the other side keeps its copy. */
    fun clearChat(chatId: String) {
        val ids = readableDatabase.rawQuery("SELECT id FROM messages WHERE chat_id = ? AND att_name IS NOT NULL", arrayOf(chatId))
            .use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
        writableDatabase.delete("messages", "chat_id = ?", arrayOf(chatId))
        ids.forEach(::deleteFile)
        changed(chatId)
    }

    /** A setting holding a list, such as pinned chats or pinned messages. */
    fun list(key: String): List<String> = setting(key)?.split('\n')?.filter { it.isNotEmpty() }.orEmpty()
    fun setList(key: String, values: List<String>) = setSetting(key, values.joinToString("\n"))

    // ---------- Reads ----------

    fun markRead(chatId: String, deviceId: String, upTo: Long) {
        // Android 10's SQLite predates upsert.
        writableDatabase.execSQL("INSERT OR IGNORE INTO reads (chat_id, device_id, up_to) VALUES (?, ?, 0)", arrayOf(chatId, deviceId))
        writableDatabase.execSQL("UPDATE reads SET up_to = max(up_to, ?) WHERE chat_id = ? AND device_id = ?", arrayOf<Any>(upTo, chatId, deviceId))
        changed()
    }

    // ---------- Seen in the Lounge ----------

    /** Someone on another LANDrop saw one of this phone's own Lounge messages: the first time stays, the name is the latest. */
    fun addSeen(messageId: String, viewerId: String, viewerName: String, at: Long) {
        val added = writableDatabase.insertWithOnConflict(
            "lounge_seen", null,
            ContentValues().apply { put("message_id", messageId); put("viewer_id", viewerId); put("viewer_name", viewerName); put("at", at) },
            SQLiteDatabase.CONFLICT_IGNORE,
        ) != -1L
        val renamed = !added && writableDatabase.update(
            "lounge_seen", ContentValues().apply { put("viewer_name", viewerName) },
            "message_id = ? AND viewer_id = ? AND viewer_name != ?", arrayOf(messageId, viewerId, viewerName),
        ) > 0
        if (added || renamed) changed()
    }

    /** Who has seen a Lounge message, first to see it first. */
    fun seenBy(messageId: String): List<LoungeViewer> =
        readableDatabase.rawQuery("SELECT viewer_id, viewer_name, at FROM lounge_seen WHERE message_id = ? ORDER BY at", arrayOf(messageId))
            .use { c -> buildList { while (c.moveToNext()) add(LoungeViewer(c.getString(0), c.getString(1), c.getLong(2))) } }

    /** Of these, the others' Lounge messages this phone hasn't yet said it saw. */
    fun seenUntold(ids: Collection<String>): List<String> = ids.chunked(500).flatMap { part ->
        // By id, the chat checked here: asked for the chat in SQL, it walked the Lounge's index instead of looking each up.
        readableDatabase.rawQuery(
            "SELECT id, chat_id FROM messages WHERE id IN (${part.joinToString(",") { "?" }}) AND sender_id != 'self' AND deleted = 0 AND lounge_seen_told IS NULL",
            part.toTypedArray(),
        ).use { c -> buildList { while (c.moveToNext()) if (c.getString(1) == LOUNGE_CHAT_ID) add(c.getString(0)) } }
    }

    /** This phone said it saw these: never again. Nothing on screen depends on it, so nothing reads again. */
    fun markSeenTold(ids: Collection<String>) {
        for (part in ids.chunked(500)) {
            writableDatabase.execSQL("UPDATE messages SET lounge_seen_told = 1 WHERE id IN (${part.joinToString(",") { "?" }})", part.toTypedArray())
        }
    }

    // ---------- Streamed files saved by the other side ----------

    /** The other side of a chat saved a copy of one of this phone's own streamed files, at `at`. */
    fun markKept(messageId: String, at: Long) = setSetting("stream_kept:$messageId", at.toString())

    /** This phone's own streamed files the other side saved a copy of: when, by message id. */
    fun kept(): Map<String, Long> =
        readableDatabase.rawQuery("SELECT key, value FROM kv WHERE key LIKE 'setting.stream_kept:%'", null).use { c ->
            buildMap { while (c.moveToNext()) c.getString(1).toLongOrNull()?.let { put(c.getString(0).removePrefix("setting.stream_kept:"), it) } }
        }

    /** What's typed and not sent, by chat: kept when you leave a chat, there again when you're back. */
    fun drafts(): Map<String, String> =
        readableDatabase.rawQuery("SELECT key, value FROM kv WHERE key LIKE 'setting.draft:%'", null).use { c ->
            buildMap { while (c.moveToNext()) c.getString(1).takeIf { it.isNotBlank() }?.let { put(c.getString(0).removePrefix("setting.draft:"), it) } }
        }

    /** A chat's draft kept, with when (blank words clear both): the chat list puts chats with one first, newest first. */
    fun setDraft(chatId: String, words: String) {
        if (words.isBlank()) { drop("setting.draft:$chatId"); drop("setting.draft_at:$chatId") }
        else { put("setting.draft:$chatId", words); put("setting.draft_at:$chatId", System.currentTimeMillis().toString()) }
        changed()
    }

    /** When each chat's draft was last changed, by chat. Drafts from before this was kept have none. */
    fun draftTimes(): Map<String, Long> =
        readableDatabase.rawQuery("SELECT key, value FROM kv WHERE key LIKE 'setting.draft_at:%'", null).use { c ->
            buildMap { while (c.moveToNext()) c.getString(1).toLongOrNull()?.let { put(c.getString(0).removePrefix("setting.draft_at:"), it) } }
        }

    // ---------- Copies ----------

    /** A paired device copied one of this phone's messages. */
    fun addCopy(messageId: String, deviceId: String, at: Long) {
        writableDatabase.execSQL("INSERT INTO copies (message_id, device_id, at) VALUES (?, ?, ?)", arrayOf<Any>(messageId, deviceId, at))
        changed()
    }

    /** How many times the other side copied a message, and when last; null if they never did. */
    fun copiesOf(messageId: String): Pair<Int, Long>? =
        readableDatabase.rawQuery("SELECT COUNT(*), MAX(at) FROM copies WHERE message_id = ?", arrayOf(messageId)).use {
            if (it.moveToFirst() && it.getInt(0) > 0) it.getInt(0) to it.getLong(1) else null
        }

    /**
     * Reading up to `upTo` here, in the other side's clock: a message kept at our "now" because their clock was ahead
     * counts at the time they sent it, so they see it read.
     */
    fun readUpToTheirs(chatId: String, upTo: Long): Long =
        // Among the few kept with a sent time of their own (MAX leaves out the rest anyway), by their index.
        readableDatabase.rawQuery("SELECT MAX(vouch_sent_at) FROM messages INDEXED BY messages_vouch_sent WHERE chat_id = ? AND created_at <= ? AND vouch_sent_at IS NOT NULL", arrayOf(chatId, upTo.toString()))
            .use { if (it.moveToFirst() && !it.isNull(0)) maxOf(upTo, it.getLong(0)) else upTo }

    /** When the newest message from someone else in a chat was sent, or null when there's none: how far opening it reads. */
    fun newestFromOthers(chatId: String): Long? =
        readableDatabase.rawQuery("SELECT MAX(created_at) FROM messages INDEXED BY messages_theirs WHERE chat_id = ? AND sender_id != 'self'", arrayOf(chatId))
            .use { if (it.moveToFirst() && !it.isNull(0)) it.getLong(0) else null }

    fun readUpTo(chatId: String, deviceId: String): Long =
        readableDatabase.rawQuery("SELECT up_to FROM reads WHERE chat_id = ? AND device_id = ?", arrayOf(chatId, deviceId)).use { if (it.moveToFirst()) it.getLong(0) else 0L }

    /** Messages from the other device newer than what this phone read; of calls, only those missed here. */
    fun unread(chatId: String): Int = fromOthersAfter(chatId, readUpTo(chatId, "self"))

    /**
     * How many of a chat's messages from others came after `at`, by the chat's index, counting no further than 100: a
     * count shows as 99+ beyond that (CountBadge), so a chat of millions unread costs no more than one of a hundred.
     */
    private val countsUnread = "(call IS NULL OR call LIKE 'in:Missed:%')"

    fun fromOthersAfter(chatId: String, at: Long): Int =
        readableDatabase.rawQuery(
            "SELECT COUNT(*) FROM (SELECT 1 FROM messages INDEXED BY messages_theirs WHERE chat_id = ? AND sender_id != 'self' AND created_at > ? AND $countsUnread LIMIT 100)",
            arrayOf(chatId, at.toString()),
        ).use { it.moveToFirst(); it.getInt(0) }

    // ---------- Outbox ----------

    data class Outgoing(val seq: Long, val event: PeerEvent, val messageId: String?, val length: Int = 0)

    /** Everything still waiting to go for one message, dropped: it's no longer to be sent. */
    fun unqueue(messageId: String) {
        writableDatabase.delete("outbox", "message_id = ?", arrayOf(messageId))
    }

    fun enqueue(deviceId: String, event: PeerEvent, messageId: String? = null) {
        writableDatabase.insert("outbox", null, ContentValues().apply {
            put("device_id", deviceId); put("event", wire.encodeToString<PeerEvent>(event)); put("message_id", messageId)
        })
    }

    fun next(deviceId: String): Outgoing? =
        readableDatabase.rawQuery("SELECT seq, event, message_id FROM outbox WHERE device_id = ? AND parked = 0 ORDER BY seq LIMIT 1", arrayOf(deviceId))
            .use { if (it.moveToFirst()) Outgoing(it.getLong(0), wire.decodeFromString(it.getString(1)), it.getString(2)) else null }

    /** What's waiting for a device, oldest first, at most `limit` of it. */
    fun waiting(deviceId: String, limit: Int): List<Outgoing> =
        readableDatabase.rawQuery("SELECT seq, event, message_id FROM outbox WHERE device_id = ? AND parked = 0 ORDER BY seq LIMIT ?", arrayOf(deviceId, "$limit"))
            .use { c -> buildList { while (c.moveToNext()) c.getString(1).let { add(Outgoing(c.getLong(0), wire.decodeFromString(it), c.getString(2), it.length)) } } }

    /**
     * It was heard: off the outbox, and its message shows as delivered once every device it went to has it (a group's).
     * Not [heard] (refused for what it says, and no one else has it): one of this phone's own messages not delivered yet
     * is kept aside (parked), off the queue so the rest still goes, and shows as couldn't be delivered once nothing of it
     * is still going; Send again (sendAgain) puts it back. Anything else refused is dropped.
     */
    fun done(item: Outgoing, heard: Boolean = true) {
        val refusedMessage = !heard && item.messageId != null &&
            readableDatabase.rawQuery("SELECT 1 FROM messages WHERE id = ? AND sender_id = 'self' AND delivered = $WAITING", arrayOf(item.messageId)).use { it.moveToFirst() }
        if (refusedMessage) writableDatabase.update("outbox", ContentValues().apply { put("parked", 1) }, "seq = ?", arrayOf(item.seq.toString()))
        else writableDatabase.delete("outbox", "seq = ?", arrayOf(item.seq.toString()))
        val stillGoing = item.messageId != null &&
            readableDatabase.rawQuery("SELECT 1 FROM outbox WHERE message_id = ? AND parked = 0 LIMIT 1", arrayOf(item.messageId)).use { it.moveToFirst() }
        if (item.messageId == null || stillGoing) return
        if (heard) {
            // Someone has it: nothing of it waits aside any more.
            writableDatabase.delete("outbox", "message_id = ? AND parked = 1", arrayOf(item.messageId))
            writableDatabase.update("messages", ContentValues().apply { put("delivered", DELIVERED) }, "id = ?", arrayOf(item.messageId))
            changed(chatOf(item.messageId))
        } else if (refusedMessage && writableDatabase.update("messages", ContentValues().apply { put("delivered", REFUSED) }, "id = ? AND delivered = $WAITING", arrayOf(item.messageId)) > 0) {
            changed(chatOf(item.messageId))
        }
    }

    /** One of this phone's own that was refused, back on the queue (in its old place) to be tried once more; who it waits for. */
    fun unpark(messageId: String): List<String> {
        val devices = readableDatabase.rawQuery("SELECT DISTINCT device_id FROM outbox WHERE message_id = ? AND parked = 1", arrayOf(messageId))
            .use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
        if (devices.isEmpty()) return devices
        writableDatabase.update("outbox", ContentValues().apply { put("parked", 0) }, "message_id = ?", arrayOf(messageId))
        if (writableDatabase.update("messages", ContentValues().apply { put("delivered", WAITING) }, "id = ? AND delivered = $REFUSED", arrayOf(messageId)) > 0) changed(chatOf(messageId))
        return devices
    }

    /** The paired devices one of this phone's own messages still waits for (not those that refused it). */
    fun waitingFor(messageId: String): List<String> =
        readableDatabase.rawQuery("SELECT DISTINCT device_id FROM outbox WHERE message_id = ? AND parked = 0", arrayOf(messageId))
            .use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

    /** One of this phone's own Lounge messages that waited for its Wi-Fi went: it shows as sent. */
    fun markDelivered(id: String) {
        writableDatabase.update("messages", ContentValues().apply { put("delivered", DELIVERED) }, "id = ?", arrayOf(id))
        changed(chatOf(id))
    }

    fun withNews(): List<String> =
        readableDatabase.rawQuery("SELECT DISTINCT device_id FROM outbox WHERE parked = 0", null).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

    // ---------- Replays ----------

    /** True the first time a signed request's one-time value is seen; old ones are forgotten once they'd be refused anyway. */
    fun rememberNonce(nonce: String, at: Long, maxAgeMs: Long): Boolean {
        writableDatabase.delete("nonces", "at < ?", arrayOf((System.currentTimeMillis() - 2 * maxAgeMs).toString()))
        return writableDatabase.insertWithOnConflict("nonces", null, ContentValues().apply { put("nonce", nonce); put("at", at) }, SQLiteDatabase.CONFLICT_IGNORE) != -1L
    }

    // ---------- Clipboard ----------

    fun addClip(clip: Clip): Boolean {
        val values = ContentValues().apply {
            put("id", clip.id); put("text", clip.text); put("at", clip.at); put("device_id", clip.deviceId)
            clip.image?.let { put("image_type", it.mimeType); put("image_size", it.size); put("image_sha256", it.sha256) }
        }
        return (writableDatabase.insertWithOnConflict("clips", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1L).also { if (it) changed() }
    }

    /** Every shared clip, newest first. */
    fun clips(): List<Clip> =
        readableDatabase.rawQuery("SELECT id, text, at, device_id, image_type, image_size, image_sha256 FROM clips ORDER BY at DESC", null)
            .use { c ->
                buildList {
                    while (c.moveToNext()) {
                        val image = if (c.isNull(4)) null else WireClipImage(c.getString(4), c.getLong(5), c.getString(6))
                        add(Clip(c.getString(0), c.getString(1), c.getLong(2), c.getString(3), image))
                    }
                }
            }

    /** True when it was here (and its picture, if any, should go too). */
    fun removeClip(id: String, deviceId: String): Boolean =
        (writableDatabase.delete("clips", "id = ? AND device_id = ?", arrayOf(id, deviceId)) > 0).also { if (it) changed() }

    // ---------- Share links ----------

    /** A new share link and its files, in one write. */
    fun addShare(share: Share) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.insertOrThrow("shares", null, ContentValues().apply {
                put("id", share.id); put("share_key", share.key); put("text", share.text); put("private", if (share.isPrivate) 1 else 0)
                put("until", share.until); put("created_at", share.createdAt); put("stopped_at", share.stoppedAt); put("lasts", share.lasts)
            })
            share.files.forEachIndexed { i, f ->
                db.insertOrThrow("share_files", null, ContentValues().apply {
                    put("share_id", share.id); put("id", f.id); put("idx", i); put("name", f.name); put("size", f.size); put("mime", f.mime)
                    put("ratio", f.ratio); put("seconds", f.seconds); put("uri", f.uri)
                })
            }
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        changed()
    }

    private fun Cursor.shareRow(files: List<ShareFile>, count: Int) = Share(
        id = getString(0), key = getString(1), text = getString(2), isPrivate = getInt(3) != 0,
        until = if (isNull(4)) null else getLong(4), createdAt = getLong(5), stoppedAt = if (isNull(6)) null else getLong(6),
        files = files, fileCount = count, lasts = if (isNull(7)) null else getLong(7),
    )

    private fun shareFiles(shareId: String, limit: Int = -1): List<ShareFile> =
        readableDatabase.rawQuery(
            "SELECT id, name, size, mime, ratio, seconds, uri FROM share_files WHERE share_id = ? ORDER BY idx" + (if (limit > 0) " LIMIT $limit" else ""),
            arrayOf(shareId),
        ).use { c ->
            buildList {
                while (c.moveToNext()) add(ShareFile(c.getString(0), c.getString(1), c.getLong(2), c.getString(3), if (c.isNull(4)) null else c.getFloat(4), if (c.isNull(5)) null else c.getInt(5), c.getString(6)))
            }
        }

    private val shareColumns = "id, share_key, text, private, until, created_at, stopped_at, lasts"

    /** A share link with all its files (`files`), or with none read (a file read only needs whether it's live). */
    fun share(id: String, files: Boolean = true): Share? =
        readableDatabase.rawQuery("SELECT $shareColumns, (SELECT COUNT(*) FROM share_files WHERE share_id = shares.id) FROM shares WHERE id = ?", arrayOf(id)).use { c ->
            if (!c.moveToFirst()) null else c.shareRow(if (files) shareFiles(id) else emptyList(), c.getInt(8))
        }

    /** One file of one share link: a file of another link is never found through this one. */
    fun shareFile(shareId: String, fileId: String): ShareFile? =
        readableDatabase.rawQuery("SELECT id, name, size, mime, ratio, seconds, uri FROM share_files WHERE share_id = ? AND id = ?", arrayOf(shareId, fileId)).use { c ->
            if (!c.moveToFirst()) null else ShareFile(c.getString(0), c.getString(1), c.getLong(2), c.getString(3), if (c.isNull(4)) null else c.getFloat(4), if (c.isNull(5)) null else c.getInt(5), c.getString(6))
        }

    /** Every share link, newest first, each with its first file only, how many it has, its views and its waiting requests. */
    fun shareSummaries(): List<ShareSummary> =
        readableDatabase.rawQuery(
            """SELECT $shareColumns, (SELECT COUNT(*) FROM share_files WHERE share_id = shares.id),
               (SELECT COUNT(*) FROM share_views WHERE share_id = shares.id),
               (SELECT COUNT(*) FROM share_requests WHERE share_id = shares.id AND state = 'pending')
               FROM shares ORDER BY created_at DESC""",
            null,
        ).use { c ->
            buildList { while (c.moveToNext()) add(ShareSummary(c.shareRow(shareFiles(c.getString(0), 4), c.getInt(8)), c.getInt(9), c.getInt(10))) }
        }

    fun stopShare(id: String, at: Long): Boolean =
        (writableDatabase.update("shares", ContentValues().apply { put("stopped_at", at) }, "id = ? AND stopped_at IS NULL", arrayOf(id)) > 0).also { if (it) changed() }

    /** A share link gone for good, with its files, requests and views: the URIs it read from, to give their grants back. */
    fun deleteShare(id: String): List<String> {
        val uris = shareFiles(id).map { it.uri }
        val db = writableDatabase
        db.beginTransaction()
        try {
            for (table in listOf("share_files", "share_requests", "share_views")) db.delete(table, "share_id = ?", arrayOf(id))
            db.delete("shares", "id = ?", arrayOf(id))
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        changed()
        return uris
    }

    /** Every file a share link still reads, so its read grant is kept (Paired.letGo gives back the rest). */
    fun shareSources(): Set<String> =
        readableDatabase.rawQuery("SELECT DISTINCT uri FROM share_files", null).use { c -> buildSet { while (c.moveToNext()) add(c.getString(0)) } }

    private fun Cursor.request() = ShareRequest(getString(0), getString(1), getString(2), getString(3), getString(4), getLong(5))

    /** A private link's requests, newest first. */
    fun shareRequests(shareId: String): List<ShareRequest> =
        readableDatabase.rawQuery("SELECT share_id, who, name, ua, state, at FROM share_requests WHERE share_id = ? ORDER BY at DESC", arrayOf(shareId))
            .use { c -> buildList { while (c.moveToNext()) add(c.request()) } }

    fun shareRequest(shareId: String, who: String): ShareRequest? =
        readableDatabase.rawQuery("SELECT share_id, who, name, ua, state, at FROM share_requests WHERE share_id = ? AND who = ?", arrayOf(shareId, who))
            .use { c -> if (c.moveToFirst()) c.request() else null }

    fun pendingShareRequests(shareId: String): Int =
        readableDatabase.rawQuery("SELECT COUNT(*) FROM share_requests WHERE share_id = ? AND state = 'pending'", arrayOf(shareId)).use { c -> if (c.moveToFirst()) c.getInt(0) else 0 }

    fun putShareRequest(r: ShareRequest) {
        writableDatabase.insertWithOnConflict("share_requests", null, ContentValues().apply {
            put("share_id", r.shareId); put("who", r.who); put("name", r.name); put("ua", r.ua); put("state", r.state); put("at", r.at)
        }, SQLiteDatabase.CONFLICT_REPLACE)
        changed()
    }

    /** The owner's answer to a request: false when there's no such request. */
    fun setShareRequestState(shareId: String, who: String, state: String): Boolean =
        (writableDatabase.update("share_requests", ContentValues().apply { put("state", state) }, "share_id = ? AND who = ?", arrayOf(shareId, who)) > 0).also { if (it) changed() }

    /** How many were shown a link (distinct whos). */
    fun shareViews(shareId: String): Int =
        readableDatabase.rawQuery("SELECT COUNT(*) FROM share_views WHERE share_id = ?", arrayOf(shareId)).use { c -> if (c.moveToFirst()) c.getInt(0) else 0 }

    /** Someone was shown a link: counted once per who, with the name and browser they were first shown it under. */
    fun addShareView(shareId: String, who: String, name: String, ua: String, at: Long) {
        val added = writableDatabase.insertWithOnConflict("share_views", null, ContentValues().apply {
            put("share_id", shareId); put("who", who); put("name", name); put("ua", ua); put("at", at)
        }, SQLiteDatabase.CONFLICT_IGNORE)
        if (added != -1L) changed()
    }

    /** Who was shown a link, newest first: "Opened by". Views from before names were kept have none. */
    fun shareViewers(shareId: String): List<ShareViewer> =
        readableDatabase.rawQuery("SELECT who, name, ua, at FROM share_views WHERE share_id = ? ORDER BY at DESC", arrayOf(shareId)).use { c ->
            buildList { while (c.moveToNext()) add(ShareViewer(c.getString(0), c.getString(1), c.getString(2).orEmpty(), if (c.isNull(3)) null else c.getLong(3))) }
        }

    /** Who can open a link changed. False when there's no such live link. */
    fun setSharePrivate(id: String, isPrivate: Boolean): Boolean =
        (writableDatabase.update("shares", ContentValues().apply { put("private", if (isPrivate) 1 else 0) }, "id = ? AND stopped_at IS NULL", arrayOf(id)) > 0).also { if (it) changed() }

    /** How long a link lasts changed: its new end and the length it was given. False when there's no such live link. */
    fun setShareUntil(id: String, until: Long?, lasts: Long?): Boolean =
        (writableDatabase.update("shares", ContentValues().apply { put("until", until); put("lasts", lasts) }, "id = ? AND stopped_at IS NULL", arrayOf(id)) > 0).also { if (it) changed() }

    /**
     * One file taken out of a link, unless it's the last of a link without text ([Shares.canRemove]): checked and done in
     * one write. Its URI, to give its grant back when nothing else reads it; null when nothing was removed.
     */
    /** More files at the end of a live link, in order. False when there's no such link or it was stopped. */
    fun addShareFiles(shareId: String, files: List<ShareFile>): Boolean {
        val db = writableDatabase
        var added = false
        db.beginTransaction()
        try {
            val open = db.rawQuery("SELECT 1 FROM shares WHERE id = ? AND stopped_at IS NULL", arrayOf(shareId)).use { it.moveToFirst() }
            if (open) {
                val next = db.rawQuery("SELECT COALESCE(MAX(idx), -1) + 1 FROM share_files WHERE share_id = ?", arrayOf(shareId)).use { c -> if (c.moveToFirst()) c.getInt(0) else 0 }
                files.forEachIndexed { i, f ->
                    db.insertOrThrow("share_files", null, ContentValues().apply {
                        put("share_id", shareId); put("id", f.id); put("idx", next + i); put("name", f.name); put("size", f.size); put("mime", f.mime)
                        put("ratio", f.ratio); put("seconds", f.seconds); put("uri", f.uri)
                    })
                }
                added = true
            }
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        if (added) changed()
        return added
    }

    fun removeShareFile(shareId: String, fileId: String): String? {
        val db = writableDatabase
        var removed: String? = null
        db.beginTransaction()
        try {
            val share = share(shareId, files = false)
            val file = shareFile(shareId, fileId)
            if (share != null && file != null && Shares.canRemove(share) && db.delete("share_files", "share_id = ? AND id = ?", arrayOf(shareId, fileId)) > 0) removed = file.uri
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        if (removed != null) changed()
        return removed
    }

    /** Private → public: everyone waiting at a link is let in. Who they were. */
    fun allowPendingShareRequests(shareId: String): List<String> {
        val db = writableDatabase
        var whos = emptyList<String>()
        db.beginTransaction()
        try {
            whos = db.rawQuery("SELECT who FROM share_requests WHERE share_id = ? AND state = 'pending'", arrayOf(shareId)).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
            if (whos.isNotEmpty()) db.update("share_requests", ContentValues().apply { put("state", Shares.ALLOWED) }, "share_id = ? AND state = 'pending'", arrayOf(shareId))
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        if (whos.isNotEmpty()) changed()
        return whos
    }
}

/** How long a message deleted for me stays in its chat's bin, to be put back. */
const val TRASH_KEEP_MS = 30L * 24 * 60 * 60 * 1000
