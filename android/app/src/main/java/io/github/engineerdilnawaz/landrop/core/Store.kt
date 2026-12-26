package io.github.engineerdilnawaz.landrop.core

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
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
)

/**
 * A message's file, as the laptops keep one: "uploading" until its bytes are here and match `sha256` (this phone's
 * own: until they're copied in), then "ready"; "failed" when this phone's own couldn't be read. `source` is where this
 * phone's own came from, to try again; `ratio` and `seconds` are worked out here, for drawing it, and never sent.
 * "removed" when it was removed from this phone to free up space: its name and type stay, its bytes are gone;
 * "evicted" the same, done to stay under Settings → Storage → Keep at most.
 */
/** A chat's messages, and how many are photos, videos and other files. */
data class ChatCounts(val messages: Int, val photos: Int, val videos: Int, val files: Int)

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

/**
 * Everything this phone keeps, in one SQLite database: its identity, its name and settings, paired devices and their
 * chats, the outbox of news still to deliver, and what's been read. The phone's own counterpart of a laptop's
 * contacts.db. Every change bumps `changes`, which the screens watch to read again.
 */
class Store(context: Context) : SQLiteOpenHelper(context, "landrop.db", null, 20), PeerStore {
    /** Where the chats' files are kept, one per message, named by its id: Documents/LANDrop/Files (see [Backup]). */
    val filesDir = Backup.filesDir(context)
    val cacheDir: java.io.File = context.cacheDir
    private val appContext = context.applicationContext

    // Reads don't wait behind writes, nor writes behind reads: files pouring in and the screens showing them go together.
    init { setWriteAheadLoggingEnabled(true) }
    private val oldFiles = java.io.File(context.filesDir, "chat-files")
    /** A message's file, found where it was kept before while those are still moving over. */
    fun file(messageId: String) = java.io.File(filesDir, messageId).let { now ->
        if (now.exists() || oldFiles == filesDir) now else java.io.File(oldFiles, messageId).takeIf { it.exists() } ?: now
    }

    private val _changes = MutableStateFlow(0L)
    val changes: StateFlow<Long> = _changes
    private fun changed() { if (!quiet) _changes.value++ }
    @Volatile private var quiet = false

    /** Many writes as one (test data): in a single transaction, said changed once, at the end. */
    fun batch(block: () -> Unit) {
        val db = writableDatabase
        // One inside another is said changed with the outer one, at its end.
        val was = quiet
        quiet = true
        db.beginTransaction()
        try { block(); db.setTransactionSuccessful() } finally { db.endTransaction(); quiet = was; changed() }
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
    }

    /** How many a message's album holds, as its sender said (Message.albumCount). */
    private fun addAlbumCountColumn(db: SQLiteDatabase, table: String) = db.execSQL("ALTER TABLE $table ADD COLUMN album_count INTEGER")

    /** A big album is read on its own (Store.bubbles, albumMessages), not by scanning every message. */
    private fun addAlbumIndex(db: SQLiteDatabase) = db.execSQL("CREATE INDEX messages_album ON messages (album_id, created_at) WHERE album_id IS NOT NULL")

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

    private fun get(key: String): String? =
        readableDatabase.rawQuery("SELECT value FROM kv WHERE key = ?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else null }

    private fun put(key: String, value: String) {
        writableDatabase.insertWithOnConflict("kv", null, ContentValues().apply { put("key", key); put("value", value) }, SQLiteDatabase.CONFLICT_REPLACE)
    }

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
    fun clearSetting(key: String) = writableDatabase.delete("kv", "key = ?", arrayOf("setting.$key")).also { changed() }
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
        text = getString(5), replyTo = getString(6)?.let { wire.decodeFromString<ReplyTo>(it) }, delivered = getInt(7) == 1,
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
        "att_expires_at, lounge_holder, att_wanted, lounge_stopped, att_thumb, lounge_network, album_id, album_count"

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
     * What a chat's info lists: its files, and messages that may hold a link, oldest first, each preview as only where
     * to read it (pageColumns). A chat of tens of thousands, read whole with every preview, ran the phone out of memory.
     * With `newestMedia`, only that many of the newest photos and videos: a screenful, shown while the rest are read.
     */
    fun filesAndLinks(chatId: String, newestMedia: Int? = null): List<Message> =
        rows(
            "SELECT $pageColumns FROM messages WHERE chat_id = ? AND " +
                (if (newestMedia != null) "(att_mime LIKE 'image/%' OR att_mime LIKE 'video/%')" else "(att_name IS NOT NULL OR text LIKE '%http%' OR text LIKE '%www.%')") +
                " ORDER BY created_at DESC, rowid DESC" + if (newestMedia != null) " LIMIT $newestMedia" else "",
            arrayOf(chatId),
        ) { message() }.asReversed()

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
        if (grant == null) writableDatabase.delete("kv", "key = ?", arrayOf("history-grant.$requestId")) else put("history-grant.$requestId", grant)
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

    /**
     * The newest `limit` messages of a chat, oldest first: a chat opens on a page of these, not on all of them. In the
     * Lounge, `network` keeps to those said or heard on one Wi-Fi.
     */
    fun newestMessages(chatId: String, limit: Int, network: String? = null): List<Message> =
        rows(
            "SELECT $pageColumns FROM messages WHERE chat_id = ?" + (if (network != null) " AND lounge_network = ?" else "") +
                " ORDER BY created_at DESC, rowid DESC LIMIT ?",
            listOfNotNull(chatId, network, "$limit").toTypedArray(),
        ) { message() }.asReversed()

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
            class Key(val key: String, val album: Boolean, val count: Int, val from: Long, val at: BubbleAt)
            // Bound arguments are text, and text is always greater than a number, so these are read back as numbers.
            val (having, order, edge) = when {
                olderThan != null -> Triple(
                    " HAVING MAX(created_at) < CAST(? AS INTEGER) OR (MAX(created_at) = CAST(? AS INTEGER) AND MAX(rowid) ${if (andAt) "<=" else "<"} CAST(? AS INTEGER))", "DESC",
                    listOf("${olderThan.at}", "${olderThan.at}", "${olderThan.row}"),
                )
                newerThan != null -> Triple(
                    " HAVING MAX(created_at) > CAST(? AS INTEGER) OR (MAX(created_at) = CAST(? AS INTEGER) AND MAX(rowid) > CAST(? AS INTEGER))", "ASC",
                    listOf("${newerThan.at}", "${newerThan.at}", "${newerThan.row}"),
                )
                else -> Triple("", "DESC", emptyList())
            }
            val keys = db.rawQuery(
                "SELECT COALESCE(album_id, id), album_id IS NOT NULL, COUNT(*), MIN(created_at), MAX(created_at), MAX(rowid) FROM messages WHERE $where " +
                    "GROUP BY 1$having ORDER BY MAX(created_at) $order, MAX(rowid) $order LIMIT ?",
                (args + edge + "$count").toTypedArray(),
            ).use { c -> buildList { while (c.moveToNext()) add(Key(c.getString(0), c.getInt(1) == 1, c.getInt(2), c.getLong(3), BubbleAt(c.getLong(4), c.getLong(5)))) } }
                .let { if (newerThan != null) it.asReversed() else it }
            if (keys.isEmpty()) return emptyList()
            val big = keys.filter { it.album && it.count > WHOLE_ALBUM_MAX }.map { it.key }
            val wanted = keys.mapTo(HashSet()) { it.key }
            val byKey = HashMap<String, List<Message>>()
            // Everything else, from the oldest of it on; a big album's messages aren't read here.
            keys.filter { it.key !in big }.minOfOrNull { it.from }?.let { from ->
                val skip = if (big.isEmpty()) "" else " AND (album_id IS NULL OR album_id NOT IN (${big.joinToString { "?" }}))"
                val read = HashMap<String, MutableList<Message>>()
                db.rawQuery("SELECT $pageColumns FROM messages WHERE $where AND created_at >= ?$skip ORDER BY created_at, rowid", (args + "$from" + big).toTypedArray()).use { c ->
                    while (c.moveToNext()) c.message().let { m -> (m.albumId ?: m.id).takeIf { it in wanted }?.let { read.getOrPut(it) { mutableListOf() } += m } }
                }
                byKey.putAll(read)
            }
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
            return keys.mapNotNull { k -> byKey[k.key]?.takeIf { it.isNotEmpty() }?.let { Bubble(k.key, k.at, it, rests[k.key]) } }
        } finally {
            db.endTransaction()
        }
    }

    /** Where the bubble holding message `id` sits, to start a chat's pages there. */
    fun bubbleAt(id: String): BubbleAt? =
        readableDatabase.rawQuery(
            "SELECT MAX(created_at), MAX(rowid) FROM messages WHERE COALESCE(album_id, id) = (SELECT COALESCE(album_id, id) FROM messages WHERE id = ?)",
            arrayOf(id),
        ).use { c -> if (c.moveToFirst() && !c.isNull(0)) BubbleAt(c.getLong(0), c.getLong(1)) else null }

    /** The files a paired device streamed here that still play from it (live, not kept): their ids. */
    fun streamedFrom(senderId: String): List<String> =
        readableDatabase.rawQuery("SELECT id FROM messages WHERE sender_id = ? AND att_status = 'live'", arrayOf(senderId))
            .use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

    /** Every message of an album, oldest first: a big one's whole, read when it's opened. */
    fun albumMessages(albumId: String): List<Message> =
        rows("SELECT $pageColumns FROM messages WHERE album_id = ? ORDER BY created_at, rowid", arrayOf(albumId)) { message() }

    /** The Wi-Fis the Lounge has messages from, most recently used first: one filter chip each. */
    fun loungeNetworks(): List<String> =
        readableDatabase.rawQuery(
            "SELECT lounge_network FROM messages WHERE chat_id = ? AND lounge_network IS NOT NULL GROUP BY lounge_network ORDER BY MAX(created_at) DESC",
            arrayOf(LOUNGE_CHAT_ID),
        ).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

    /** A Wi-Fi's name as last seen on it, for its chip; Android only tells it with the location permission. */
    fun networkName(network: String): String? = get("network_name.$network")
    fun setNetworkName(network: String, name: String) {
        if (networkName(network) != name) put("network_name.$network", name).also { changed() }
    }

    /** Ids and times of a chat's messages whose words contain `q` (any case), newest first, for search in a chat. */
    fun chatMatches(chatId: String, q: String, limit: Int = 500): List<Pair<String, Long>> {
        val like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        return readableDatabase.rawQuery(
            "SELECT id, created_at FROM messages WHERE chat_id = ? AND text LIKE ? ESCAPE '\\' ORDER BY created_at DESC, rowid DESC LIMIT ?",
            arrayOf(chatId, like, "$limit"),
        ).use { c -> buildList { while (c.moveToNext()) add(c.getString(0) to c.getLong(1)) } }
    }

    /** What a chat holds on this phone, for its info: messages, and how many of them are photos, videos and other files. */
    fun counts(chatId: String): ChatCounts =
        readableDatabase.rawQuery(
            "SELECT COUNT(*), " +
                "SUM(att_name IS NOT NULL AND COALESCE(att_status, '') NOT IN ('removed', 'evicted') AND att_mime LIKE 'image/%'), " +
                "SUM(att_name IS NOT NULL AND COALESCE(att_status, '') NOT IN ('removed', 'evicted') AND att_mime LIKE 'video/%'), " +
                "SUM(att_name IS NOT NULL AND COALESCE(att_status, '') NOT IN ('removed', 'evicted') AND COALESCE(att_mime, '') NOT LIKE 'image/%' AND COALESCE(att_mime, '') NOT LIKE 'video/%') " +
                "FROM messages WHERE chat_id = ? AND deleted = 0",
            arrayOf(chatId),
        ).use { if (it.moveToFirst()) ChatCounts(it.getInt(0), it.getInt(1), it.getInt(2), it.getInt(3)) else ChatCounts(0, 0, 0, 0) }

    fun message(id: String): Message? =
        readableDatabase.rawQuery("SELECT $messageColumns FROM messages WHERE id = ?", arrayOf(id)).use { if (it.moveToFirst()) it.message() else null }

    /** The last message of each chat, for the chat list. */
    fun lastMessages(): Map<String, Message> =
        rows(
            // One look per chat in its index, not one per message.
            "SELECT $messageColumns FROM messages WHERE rowid IN (SELECT (SELECT rowid FROM messages WHERE chat_id = c.chat_id ORDER BY created_at DESC, rowid DESC LIMIT 1) FROM (SELECT DISTINCT chat_id FROM messages) c)",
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
            put("delivered", if (m.delivered) 1 else 0); put("vouch", vouch); put("vouch_sent_at", vouchSentAt); put("edited_at", m.editedAt)
            if (m.deleted) put("deleted", 1)
            put("album_id", m.albumId)
            put("album_count", m.albumCount)
            attachment(m.attachment)
            // A Lounge message is tagged with the Wi-Fi it's said or heard on, whichever way it comes in.
            if (m.chatId == LOUNGE_CHAT_ID) put("lounge_network", m.network ?: runCatching { loungeNetwork() }.getOrNull())
        }
        val added = writableDatabase.insertWithOnConflict("messages", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1L
        if (added) changed()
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
        if (writableDatabase.update("messages", ContentValues().apply { attachment(a) }, "id = ? AND deleted = 0", arrayOf(id)) > 0) changed()
    }

    /** The chats with paired laptops' guests that have anything in them (`dm:` chats, which the laptops pass on). */
    fun relayChats(): List<String> =
        readableDatabase.rawQuery("SELECT DISTINCT chat_id FROM messages WHERE chat_id LIKE 'dm:%'", null)
            .use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

    /** Files of a paired device that haven't arrived yet, and this phone's own still being copied in. */
    fun waitingFiles(chatId: String): List<Message> =
        rows("SELECT $messageColumns FROM messages WHERE chat_id = ? AND att_status = 'uploading' ORDER BY created_at", arrayOf(chatId)) { message() }

    /** Where this phone's own unsent files are read from, so their permission is kept until they're copied. */
    fun unsentSources(): Set<String> =
        readableDatabase.rawQuery("SELECT att_source FROM messages WHERE sender_id = 'self' AND att_status IN ('uploading', 'failed', 'live') AND att_source IS NOT NULL", null)
            .use { c -> buildSet { while (c.moveToNext()) add(c.getString(0)) } }

    /**
     * New words for a text message, from its sender, at `at`; with their word for the new text when it came from a paired
     * device. Never brings back a deleted one.
     */
    fun editMessage(id: String, text: String, at: Long, vouch: String? = null) {
        val values = ContentValues().apply { put("text", text); put("edited_at", at); if (vouch != null) put("vouch", vouch) }
        if (writableDatabase.update("messages", values, "id = ? AND deleted = 0 AND text IS NOT NULL", arrayOf(id)) > 0) changed()
    }

    /** Others' edits in a chat not yet looked at from the "edited" pill, oldest first, with each edit's time. */
    fun unseenEdits(chatId: String): List<Pair<String, Long>> {
        val seen = seenEdits()
        return readableDatabase.rawQuery(
            "SELECT id, edited_at FROM messages WHERE chat_id = ? AND edited_at IS NOT NULL AND deleted = 0 AND sender_id != 'self' ORDER BY created_at, rowid",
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
        return messages(chatId).filter { it.id in news && !it.deleted && it.senderId != "self" }.map { StreamNews(it.id, it.attachment?.stopped == true, it.albumId ?: it.id) }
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
            putNull("text"); putNull("reply_to"); putNull("vouch"); attachment(null); put("deleted", 1)
            if (at != null) put("edited_at", at)
        }
        writableDatabase.update("messages", emptied, "id = ?", arrayOf(id))
        deleteFile(id)
        changed()
    }

    /** Removes a message from this phone alone, with its file: the Wi-Fi Lounge, where deleting is for the one deleting. */
    fun forgetMessage(id: String) {
        writableDatabase.delete("messages", "id = ?", arrayOf(id))
        deleteFile(id)
        changed()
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
    fun trashFile(id: String) = java.io.File(trashDir, id)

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
        if (kept.exists()) { trashDir.mkdirs(); kept.renameTo(trashFile(id)) }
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
        trashFile(id).takeIf { it.exists() }?.renameTo(file(id))
        changed()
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
        changed()
        return live.map { it.first }
    }

    fun loungeForgotten(id: String): Boolean =
        readableDatabase.rawQuery("SELECT 1 FROM lounge_forgotten WHERE id = ?", arrayOf(id)).use { it.moveToFirst() }

    /** A message's file goes, and with it whatever else this phone made or kept of it: no copy is left behind. */
    private fun deleteFile(id: String) {
        file(id).delete()
        java.io.File(filesDir, "$id.part").delete()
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
     * Removes files from this phone to free up space: each message stays, saying its file was removed. The other side of
     * the chat keeps its own copy. Returns how many bytes were freed.
     */
    fun removeFiles(ids: Collection<String>): Long {
        var freed = 0L
        for (id in ids) {
            val size = readableDatabase.rawQuery("SELECT att_size FROM messages WHERE id = ? AND att_status = 'ready'", arrayOf(id))
                .use { if (it.moveToFirst()) it.getLong(0) else null } ?: continue
            writableDatabase.update("messages", ContentValues().apply { put("att_status", "removed") }, "id = ?", arrayOf(id))
            deleteFile(id)
            freed += size
        }
        if (freed > 0 || ids.isNotEmpty()) changed()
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

    /** Removes this chat's messages, and their files, from this phone only; the other side keeps its copy. */
    fun clearChat(chatId: String) {
        val ids = readableDatabase.rawQuery("SELECT id FROM messages WHERE chat_id = ? AND att_name IS NOT NULL", arrayOf(chatId))
            .use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
        writableDatabase.delete("messages", "chat_id = ?", arrayOf(chatId))
        ids.forEach(::deleteFile)
        changed()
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
        readableDatabase.rawQuery(
            "SELECT id FROM messages WHERE id IN (${part.joinToString(",") { "?" }}) AND chat_id = ? AND sender_id != 'self' AND deleted = 0 AND lounge_seen_told IS NULL",
            (part + LOUNGE_CHAT_ID).toTypedArray(),
        ).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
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
        readableDatabase.rawQuery("SELECT MAX(vouch_sent_at) FROM messages WHERE chat_id = ? AND created_at <= ?", arrayOf(chatId, upTo.toString()))
            .use { if (it.moveToFirst() && !it.isNull(0)) maxOf(upTo, it.getLong(0)) else upTo }

    /** When the newest message from someone else in a chat was sent, or null when there's none: how far opening it reads. */
    fun newestFromOthers(chatId: String): Long? =
        readableDatabase.rawQuery("SELECT MAX(created_at) FROM messages WHERE chat_id = ? AND sender_id != 'self'", arrayOf(chatId))
            .use { if (it.moveToFirst() && !it.isNull(0)) it.getLong(0) else null }

    fun readUpTo(chatId: String, deviceId: String): Long =
        readableDatabase.rawQuery("SELECT up_to FROM reads WHERE chat_id = ? AND device_id = ?", arrayOf(chatId, deviceId)).use { if (it.moveToFirst()) it.getLong(0) else 0L }

    /** Messages from the other device newer than what this phone read. */
    fun unread(chatId: String): Int =
        readableDatabase.rawQuery(
            "SELECT count(*) FROM messages WHERE chat_id = ? AND sender_id != 'self' AND created_at > ?",
            arrayOf(chatId, readUpTo(chatId, "self").toString()),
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
        readableDatabase.rawQuery("SELECT seq, event, message_id FROM outbox WHERE device_id = ? ORDER BY seq LIMIT 1", arrayOf(deviceId))
            .use { if (it.moveToFirst()) Outgoing(it.getLong(0), wire.decodeFromString(it.getString(1)), it.getString(2)) else null }

    /** What's waiting for a device, oldest first, at most `limit` of it. */
    fun waiting(deviceId: String, limit: Int): List<Outgoing> =
        readableDatabase.rawQuery("SELECT seq, event, message_id FROM outbox WHERE device_id = ? ORDER BY seq LIMIT ?", arrayOf(deviceId, "$limit"))
            .use { c -> buildList { while (c.moveToNext()) c.getString(1).let { add(Outgoing(c.getLong(0), wire.decodeFromString(it), c.getString(2), it.length)) } } }

    /**
     * It was heard: off the outbox, and its message shows as delivered once every device it went to has it (a group's).
     * Not [heard] (refused, and no one else has it), it's off the outbox without counting as delivered.
     */
    fun done(item: Outgoing, heard: Boolean = true) {
        writableDatabase.delete("outbox", "seq = ?", arrayOf(item.seq.toString()))
        val stillGoing = item.messageId != null &&
            readableDatabase.rawQuery("SELECT 1 FROM outbox WHERE message_id = ? LIMIT 1", arrayOf(item.messageId)).use { it.moveToFirst() }
        if (item.messageId != null && !stillGoing && heard) {
            writableDatabase.update("messages", ContentValues().apply { put("delivered", 1) }, "id = ?", arrayOf(item.messageId))
            changed()
        }
    }

    /** One of this phone's own Lounge messages that waited for its Wi-Fi went: it shows as sent. */
    fun markDelivered(id: String) {
        writableDatabase.update("messages", ContentValues().apply { put("delivered", 1) }, "id = ?", arrayOf(id))
        changed()
    }

    fun withNews(): List<String> =
        readableDatabase.rawQuery("SELECT DISTINCT device_id FROM outbox", null).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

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
}

/** How long a message deleted for me stays in its chat's bin, to be put back. */
const val TRASH_KEEP_MS = 30L * 24 * 60 * 60 * 1000
