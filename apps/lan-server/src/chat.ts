import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ensureRoom, noRoom } from "./space.js";
import type { DatabaseSync, SQLInputValue, StatementSync } from "node:sqlite";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { loungeSigner, signLounge, type Identity } from "./pair-crypto.js";
import { fillTestData, isTestMessage, removeTestData } from "./test-data.js";
import { chatCounts, keepChatCounts, kinds, openDatabase, type MessageColumns } from "./chat-counts.js";
import { capSizes, capTypeSql, cappedOldest, keepCapSizes, type CapColumns } from "./cap-sizes.js";
import { keepThumb, keepThumbs, keptThumb, thumbBytes, trimThumbs } from "./thumbs.js";
import { setUpShares, ShareStore } from "./shares.js";
import { keepReactions, lastReactedAt, reactable, reactionsFor, setReaction, withReactions } from "./reactions.js";
import { buildSearchIndex, keepSearchIndex, searchCount, searchIndexed, searchStep, type SearchColumns, type SearchScope } from "./search-index.js";
import {
  MINE_CHAT_ID,
  GROUP_CHAT_ID,
  LOUNGE_CATCH_UP_MS,
  DELETE_FOR_EVERYONE_MS,
  TRASH_KEEP_MS,
  type TrashedMessage,
  LOUNGE_FILE_DEFAULT_MS,
  LOUNGE_DELETED_TEXT,
  fetchedAtOnce,
  routes,
  MAX_AVATAR_BYTES,
  MAX_GROUP_MEMBERS,
  MAX_NOTIFICATIONS,
  MAX_SHARED_CLIPS,
  MAX_CLIP_PICTURE_BYTES,
  chatMembers,
  isAvailable,
  isGroupId,
  isMedia,
  privateChatId,
  type AppNotification,
  type Attachment,
  type AttachmentStatus,
  type ChatRead,
  type Device,
  type FolderFile,
  type ChatMeta,
  type Group,
  type KnownDevice,
  type LoungeMessage,
  type LoungeSeen,
  type LoungeReaction,
  type Reaction,
  type ChatPage,
  type SharedPage,
  type SharedTab,
  MAX_UNREAD_COUNTED,
  type Message,
  type MessageInfo,
  type SharedClip,
  type ClipCopy,
  type ClipPictureType,
  type StorageFile,
  type ServerEvent,
  type UpdateChatMetaRequest,
} from "@landrop/protocol";

/** What Remove old files may take here (dueToClean): a Lounge file fetched from the LANDrop holding it. Also its index's words. */
const CLEAN_DUE = "att_status = 'ready' AND lounge_holder IS NOT NULL AND deleted IS NULL";

/** Brings a database up to the current schema: a new one, an older version's, or one recreated after its folder vanished. */
function setUpSchema(db: DatabaseSync): void {
  db.exec(SCHEMA);
  // Share links made on this Wi-Fi (shares.ts).
  setUpShares(db);
  const existing = new Set((db.prepare("PRAGMA table_info(messages)").all() as { name: string }[]).map((c) => c.name));
  for (const column of ADDED_COLUMNS) {
    if (!existing.has(column.split(" ")[0])) db.exec(`ALTER TABLE messages ADD COLUMN ${column}`);
  }
  db.exec("CREATE INDEX IF NOT EXISTS messages_chat ON messages (chat_id, created_at)");
  // Files cut off or shared live, set right at each start, are found among the messages with a file, not all of them.
  db.exec("CREATE INDEX IF NOT EXISTS messages_files_by_status ON messages (att_status) WHERE att_status IS NOT NULL");
  // A chat info's Links are read through this, never the whole chat (its Media and Files: keepChatCounts).
  db.exec("CREATE INDEX IF NOT EXISTS messages_links ON messages (chat_id, created_at) WHERE text LIKE '%http%' OR text LIKE '%www.%'");
  // A big album opened is read on its own through this (page with `album`), never by walking its chat.
  db.exec("CREATE INDEX IF NOT EXISTS messages_album ON messages (album_id, created_at) WHERE album_id IS NOT NULL");
  // Remove old files reads only what's due through this, oldest first (dueToClean).
  db.exec(`CREATE INDEX IF NOT EXISTS messages_clean ON messages (created_at) WHERE ${CLEAN_DUE}`);
  // Lounge files used to end, a day after sent unless their sender picked otherwise; now they're shared until stopped.
  // Once, those shared before keep the end they had, so a file someone shared for a day isn't offered again.
  if ((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version < 1) {
    db.prepare(
      "UPDATE messages SET att_expires_at = created_at + ? WHERE chat_id = ? AND lounge_holder IS NULL AND att_name IS NOT NULL AND att_expires_at IS NULL",
    ).run(LOUNGE_FILE_DEFAULT_MS, GROUP_CHAT_ID);
    db.exec("PRAGMA user_version = 1");
  }
  const deviceColumns = (db.prepare("PRAGMA table_info(devices)").all() as { name: string }[]).map((c) => c.name);
  if (!deviceColumns.includes("machine")) db.exec("ALTER TABLE devices ADD COLUMN machine TEXT");
  if (!deviceColumns.includes("avatar_at")) db.exec("ALTER TABLE devices ADD COLUMN avatar_at INTEGER");
  if (!deviceColumns.includes("platform")) db.exec("ALTER TABLE devices ADD COLUMN platform TEXT");
  if (!deviceColumns.includes("address")) db.exec("ALTER TABLE devices ADD COLUMN address TEXT");
  if (!deviceColumns.includes("machine_merged")) db.exec("ALTER TABLE devices ADD COLUMN machine_merged INTEGER");
  const groupColumns = (db.prepare("PRAGMA table_info(groups)").all() as { name: string }[]).map((c) => c.name);
  if (!groupColumns.includes("icon")) db.exec("ALTER TABLE groups ADD COLUMN icon TEXT");
  // Further secrets a device can join with, given when a fresh browser turned out to be on its machine.
  db.exec("CREATE TABLE IF NOT EXISTS device_keys (device_id TEXT NOT NULL, secret_hash TEXT NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS network_names (key TEXT PRIMARY KEY, name TEXT NOT NULL)");
  // Clipboard entries a device chose to share with everyone, one at a time. Private clipboard history never comes here.
  db.exec("CREATE TABLE IF NOT EXISTS shared_clips (id TEXT PRIMARY KEY, text TEXT NOT NULL, device_id TEXT NOT NULL, at INTEGER NOT NULL)");
  // Who copied each shared entry: one row per device, its latest copy.
  // A shared picture: its kind, size and checksum; its bytes are kept in clips/, under the entry's id.
  const clipColumns = (db.prepare("PRAGMA table_info(shared_clips)").all() as { name: string }[]).map((c) => c.name);
  if (!clipColumns.includes("image_type")) db.exec("ALTER TABLE shared_clips ADD COLUMN image_type TEXT");
  if (!clipColumns.includes("image_size")) db.exec("ALTER TABLE shared_clips ADD COLUMN image_size INTEGER");
  if (!clipColumns.includes("image_sha256")) db.exec("ALTER TABLE shared_clips ADD COLUMN image_sha256 TEXT");
  db.exec("CREATE TABLE IF NOT EXISTS clip_copies (clip_id TEXT NOT NULL, device_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (clip_id, device_id))");
  // Each device's Notifications tab, newest kept; a device that was away sees what it missed.
  db.exec("CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, about TEXT NOT NULL, excerpt TEXT, link TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0)");
  db.exec("CREATE INDEX IF NOT EXISTS notifications_device ON notifications (device_id, at)");
  const notificationColumns = (db.prepare("PRAGMA table_info(notifications)").all() as { name: string }[]).map((c) => c.name);
  if (!notificationColumns.includes("count")) db.exec("ALTER TABLE notifications ADD COLUMN count INTEGER");
  // Lounge messages a device deleted: for it alone, since the Lounge belongs to no one.
  db.exec("CREATE TABLE IF NOT EXISTS message_hides (device_id TEXT NOT NULL, message_id TEXT NOT NULL, PRIMARY KEY (device_id, message_id))");
  // When: for TRASH_KEEP_MS it can be put back from Deleted for me. Ones from before this was kept (0) stay hidden.
  const hideColumns = (db.prepare("PRAGMA table_info(message_hides)").all() as { name: string }[]).map((c) => c.name);
  if (!hideColumns.includes("at")) db.exec("ALTER TABLE message_hides ADD COLUMN at INTEGER NOT NULL DEFAULT 0");
  // Who on other LANDrops had a Lounge message said here on screen, and when first: for its sender's Message info.
  db.exec("CREATE TABLE IF NOT EXISTS lounge_seen (message_id TEXT NOT NULL, viewer_id TEXT NOT NULL, viewer_name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (message_id, viewer_id))");
  // Which other LANDrops' Lounge messages each device here was already said to have seen, so it's said once.
  db.exec("CREATE TABLE IF NOT EXISTS lounge_seen_told (message_id TEXT NOT NULL, device_id TEXT NOT NULL, PRIMARY KEY (message_id, device_id))");
  // However a Lounge message goes (deleted, auto-cleaned), who saw it goes with it.
  db.exec(`CREATE TRIGGER IF NOT EXISTS lounge_seen_cleanup AFTER DELETE ON messages BEGIN
    DELETE FROM lounge_seen WHERE message_id = old.id;
    DELETE FROM lounge_seen_told WHERE message_id = old.id;
  END`);
  keepChatCounts(db, HOST_COLUMNS, { perDevice: true });
  // Removed for everyone, its file removed to free space, or never arrived: its thumbnails go with it.
  keepThumbs(db, { gone: "new.deleted IS 1 OR new.att_status IS NULL OR new.att_status = 'failed'", watched: "deleted, att_status" });
  keepCapSizes(db, HOST_CAP);
  keepSearchIndex(db, HOST_SEARCH);
  // Who reacted to what, by device id (another LANDrop's id, with a name, in the Lounge); gone with the message.
  keepReactions(db, { deleted: "new.deleted IS 1", watched: "deleted", trash: false });
  // How far each device has read each chat, kept as reads come: a join reads a row per chat and member, never every read
  // there ever was (chat_reads keeps those, for message info). Filled once from them when first made.
  const furthestNew = !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'chat_read_furthest'").get();
  db.exec(`CREATE TABLE IF NOT EXISTS chat_read_furthest (chat_id TEXT NOT NULL, device_id TEXT NOT NULL, up_to INTEGER NOT NULL,
      PRIMARY KEY (chat_id, device_id)) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS chat_read_furthest_added AFTER INSERT ON chat_reads BEGIN
      INSERT INTO chat_read_furthest (chat_id, device_id, up_to) VALUES (new.chat_id, new.device_id, new.up_to)
        ON CONFLICT (chat_id, device_id) DO UPDATE SET up_to = MAX(up_to, excluded.up_to);
    END;
    CREATE TRIGGER IF NOT EXISTS chat_read_furthest_removed AFTER DELETE ON chat_reads BEGIN
      DELETE FROM chat_read_furthest WHERE chat_id = old.chat_id AND device_id = old.device_id;
      INSERT INTO chat_read_furthest (chat_id, device_id, up_to)
        SELECT chat_id, device_id, MAX(up_to) FROM chat_reads WHERE chat_id = old.chat_id AND device_id = old.device_id GROUP BY chat_id, device_id;
    END;`);
  if (furthestNew) db.exec("INSERT INTO chat_read_furthest SELECT chat_id, device_id, MAX(up_to) FROM chat_reads GROUP BY chat_id, device_id");
}

/** How the host's history keeps a message, for its kept counts (chat-counts.ts). */
const HOST_COLUMNS: MessageColumns = {
  deleted: (r) => `${r}deleted IS 1`,
  status: (r) => `${r}att_status`,
  mime: (r) => `${r}att_mime`,
  size: (r) => `${r}att_size`,
  folder: (r) => `${r}att_folder_files IS NOT NULL`,
  text: (r) => `${r}text`,
  watched: "chat_id, created_at, deleted, text, att_mime, att_size, att_status, att_folder_files",
};
const HOST_KINDS = kinds(HOST_COLUMNS);
/** How the host's history keeps a message's words, for search in a chat (search-index.ts). */
const HOST_SEARCH: SearchColumns = {
  text: (r) => `${r}text`,
  found: (r) => `${r}deleted IS NOT 1`,
  watched: "text, deleted",
  chatIndex: "messages_chat",
};

/** What went wrong with the database file, if it's something outside LANDrop that it can recover from. */
function storageFailure(err: unknown): "full" | "unreachable" | undefined {
  const code = (err as { code?: unknown; errcode?: unknown }).code === "ERR_SQLITE_ERROR" ? Number((err as { errcode: unknown }).errcode) & 0xff : undefined;
  if (code === 13) return "full"; // SQLITE_FULL
  // SQLITE_READONLY (the folder was deleted, moved or made read-only), SQLITE_IOERR, SQLITE_CANTOPEN (access refused, e.g. by macOS).
  if (code === 8 || code === 10 || code === 14) return "unreachable";
  return undefined;
}

/** Told to the host app, which explains it to its user. */
export interface StorageProblem {
  /** full: the disk has no room. unreachable: the file can't be opened (access refused). lost: the folder vanished and was started afresh. */
  kind: "full" | "unreachable" | "lost";
  folder: string;
  error: string;
}

const describe = (err: unknown) => (err instanceof Error ? `${err.message} (${(err as { errcode?: unknown }).errcode ?? "no code"})` : String(err));

const DISK_FULL = "This computer's disk is full. Free up some space, then try again.";

const MAX_COMPILED = 200;

/**
 * The history database, kept usable when something outside LANDrop gets in its way: its folder deleted or
 * moved, access refused for a moment (as after waking from sleep), or the disk filling up. A failed call
 * recreates the folder, reopens the file and tries once more; if that fails too, the caller gets an error
 * to show rather than the app crashing. A deleted folder comes back empty: its history is already gone.
 */
export class StoreDatabase {
  private db: DatabaseSync;
  /**
   * Statements already compiled, by their SQL, most recently used last: compiling one each call cost more than running
   * it, most of all a write to messages, which compiles its kept counts' triggers with it (chat-counts.ts).
   */
  private compiled = new Map<string, StatementSync>();

  constructor(
    private readonly dataDir: string,
    private readonly onProblem?: (problem: StorageProblem) => void,
    /** Another database in the same folder, such as the paired contacts', with its own tables and folders. */
    private readonly kind: { file: string; schema: (db: DatabaseSync) => void; dirs: string[] } = {
      file: "landrop.db",
      schema: setUpSchema,
      dirs: ["files", "avatars", "clips"],
    },
  ) {
    this.db = this.connect();
  }

  private connect(): DatabaseSync {
    this.compiled = new Map();
    for (const dir of this.kind.dirs) mkdirSync(join(this.dataDir, dir), { recursive: true });
    const db = openDatabase(join(this.dataDir, this.kind.file));
    try {
      // Another program reading the file for a moment (a backup, a database viewer) is waited out, not an error.
      db.exec("PRAGMA busy_timeout = 2000");
      // Each write in a transaction that runs triggers (the kept counts) keeps a note to undo just it: in memory, not a
      // temporary file made and written for every message.
      db.exec("PRAGMA temp_store = MEMORY");
      this.kind.schema(db);
    } catch (err) {
      db.close();
      throw err;
    }
    return db;
  }

  private attempt<T>(op: (db: DatabaseSync) => T): T {
    try {
      return op(this.db);
    } catch (err) {
      const failure = storageFailure(err);
      if (failure === "full") return this.fail("full", err, DISK_FULL, 507);
      if (!failure) throw err;
      console.error("AirVite's history file stopped working; reopening it:", err);
      try {
        this.db.close();
      } catch {
        // Already unusable.
      }
      const lost = !existsSync(join(this.dataDir, this.kind.file));
      try {
        this.db = this.connect();
        const result = op(this.db);
        // Reopened as it was: nothing for anyone to do. A vanished file means its history went with it.
        if (lost) this.onProblem?.({ kind: "lost", folder: this.dataDir, error: describe(err) });
        return result;
      } catch (again) {
        // With how many files this app has open: "unable to open database file" is also what running out of them says.
        console.error(`Reopening AirVite's history file failed (${openFiles()} files open):`, again);
        if (storageFailure(again) === "full") return this.fail("full", again, DISK_FULL, 507);
        return this.fail("unreachable", again, "AirVite can't save on this computer right now. Try again in a moment.", 503);
      }
    }
  }

  private fail(kind: StorageProblem["kind"], err: unknown, message: string, status: number): never {
    if (kind === "full") noRoom(this.dataDir);
    this.onProblem?.({ kind, folder: this.dataDir, error: describe(err) });
    throw new HttpError(status, message);
  }

  /** `sql` compiled once for this connection; only the last MAX_COMPILED kept, as some SQL is made per call. */
  private compile(db: DatabaseSync, sql: string): StatementSync {
    let statement = this.compiled.get(sql);
    if (statement) this.compiled.delete(sql);
    else {
      statement = db.prepare(sql);
      if (this.compiled.size >= MAX_COMPILED) this.compiled.delete(this.compiled.keys().next().value!);
    }
    this.compiled.set(sql, statement);
    return statement;
  }

  prepare(sql: string) {
    return {
      run: (...params: SQLInputValue[]) => this.attempt((db) => this.compile(db, sql).run(...params)),
      get: (...params: SQLInputValue[]) => this.attempt((db) => this.compile(db, sql).get(...params)),
      all: (...params: SQLInputValue[]) => this.attempt((db) => this.compile(db, sql).all(...params)),
    };
  }

  exec(sql: string): void {
    this.attempt((db) => db.exec(sql));
  }

  /** Many writes saved as one: all of them, or, if any fails, none. Also far quicker than saving each alone. */
  transaction<T>(op: () => T): T {
    this.exec("BEGIN IMMEDIATE");
    try {
      const result = op();
      this.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Already ended: nothing was kept.
      }
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** Delivers an event to the members of a chat (everyone for the group), and to any extra devices named. */
type Broadcast = (event: ServerEvent, chatId: string, alsoTo?: string[]) => void;

interface MessageRow {
  id: string;
  chat_id: string;
  sender_id: string;
  sender_name: string;
  created_at: number;
  text: string | null;
  att_name: string | null;
  att_size: number | null;
  att_mime: string | null;
  att_status: AttachmentStatus | null;
  att_sha256: string | null;
  att_folder_files: number | null;
  reply_to_id: string | null;
  reply_sender_id: string | null;
  reply_sender_name: string | null;
  reply_preview: string | null;
  deleted: number | null;
  removed_by: string | null;
  edited_at: number | null;
  att_expires_at: number | null;
  lounge_holder: string | null;
  lounge_sha256: string | null;
  att_thumb: string | null;
  att_ratio: number | null;
  att_wanted: number | null;
  lounge_stopped: number | null;
  lounge_signer: string | null;
  lounge_card: string | null;
  removed_auto: number | null;
  att_evicted: number | null;
  lounge_waiting: number | null;
  album_id: string | null;
  album_count: number | null;
  album_index: number | null;
}

interface Upload {
  chatId: string;
  controller: AbortController;
  /** SHA-256 of the bytes that arrived; set when the body is complete. */
  receivedHash?: string;
  progress: { lastAt: number; lastBytes: number };
}

const PROGRESS_INTERVAL_MS = 250;
const STREAM_CHUNK_BYTES = 1024 * 1024;
/**
 * How far ahead a file being downloaded is read. Each download in progress holds about this much (plus what the
 * network is still sending), so several phones loading many photos at once don't pile up hundreds of MB on the
 * host; the Wi-Fi is far slower than reading the disk in steps this size.
 */
const READ_CHUNK_BYTES = 64 * 1024;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  text TEXT,
  att_name TEXT,
  att_size INTEGER,
  att_mime TEXT,
  att_status TEXT,
  att_sha256 TEXT
);
CREATE INDEX IF NOT EXISTS messages_created_at ON messages (created_at);
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  PRIMARY KEY (group_id, device_id)
);
-- One row each time a device reads further, so message info can say when each message was first read.
CREATE TABLE IF NOT EXISTS chat_reads (
  chat_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  up_to INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_reads_chat ON chat_reads (chat_id, device_id, up_to);
-- Each time a device copied someone else's message, for its sender's Message info.
CREATE TABLE IF NOT EXISTS message_copies (
  message_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS message_copies_message ON message_copies (message_id);
-- A shared folder's files (JSON), in the order of its bytes; can run to tens of megabytes, so
-- kept out of the messages table and read only when the folder is opened.
CREATE TABLE IF NOT EXISTS folder_lists (
  message_id TEXT PRIMARY KEY,
  files TEXT NOT NULL
);
-- However a folder's message goes, its list goes with it.
CREATE TRIGGER IF NOT EXISTS folder_lists_cleanup AFTER DELETE ON messages BEGIN
  DELETE FROM folder_lists WHERE message_id = old.id;
END;
-- What a chat's members share: its one pinned message and, for the LANDrop group, its name.
CREATE TABLE IF NOT EXISTS chat_meta (
  chat_id TEXT PRIMARY KEY,
  pinned_message_id TEXT,
  name TEXT
);
CREATE TABLE IF NOT EXISTS chat_clears (
  device_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  cleared_at INTEGER NOT NULL,
  PRIMARY KEY (device_id, chat_id)
);
`;

/** Columns added after the first release; applied to existing databases on startup. */
const ADDED_COLUMNS = [
  "reply_to_id TEXT",
  "reply_sender_name TEXT",
  "reply_preview TEXT",
  "reply_sender_id TEXT",
  // Messages from before private chats existed all belong to the group.
  "chat_id TEXT NOT NULL DEFAULT 'group'",
  // How many files a shared folder holds; set only for folders.
  "att_folder_files INTEGER",
  // Removed for everyone: the row stays, emptied, so the chat can say it was deleted.
  "deleted INTEGER",
  // Its file was removed by the host to free up space: the device that did, while the file's name and type stay.
  "removed_by TEXT",
  // Its sender changed what it says, last at this time.
  "edited_at INTEGER",
  // A Wi-Fi Lounge file: when its sender stops offering it.
  "att_expires_at INTEGER",
  // A Lounge file kept on another LANDrop (that LANDrop's id), its checksum as announced, whether someone here asked
  // for it, and whether its sender stopped sharing it. Unset for files kept here.
  "lounge_holder TEXT",
  "lounge_sha256 TEXT",
  "att_thumb TEXT",
  // A photo's or video's shape (width over height), as its sender measured it: its bubble asks for a thumbnail that fits.
  "att_ratio REAL",
  "att_wanted INTEGER",
  "lounge_stopped INTEGER",
  // A Lounge message heard from another LANDrop, signed: who signed it (only they may change or delete it), and the
  // card as last signed, passed on as it is so every LANDrop can check it. Unset for unsigned ones and this LANDrop's own.
  "lounge_signer TEXT",
  "lounge_card TEXT",
  // The storage limit took its file (Settings → Storage → Keep at most): a removed one says "Removed to save space", and
  // a Lounge file fetched from another LANDrop is "remote" again, to fetch once more.
  "removed_auto INTEGER",
  "att_evicted INTEGER",
  // When its file was stored here, for the storage limit's oldest-first; older rows go by when they were sent.
  "att_stored_at INTEGER",
  // This computer's own Lounge message said while away from this Wi-Fi: handed to the other LANDrops once back.
  "lounge_waiting INTEGER",
  // The pick it was sent in (Message.albumId).
  "album_id TEXT",
  // Its album's size and its place in it, as its sender said (Message.albumCount, albumIndex).
  "album_count INTEGER",
  "album_index INTEGER",
];

/** The kinds of device counted in the anonymous usage totals. */
export const GUEST_PLATFORMS = ["ios", "android", "desktop", "other"] as const;
export type GuestPlatform = (typeof GUEST_PLATFORMS)[number];

/** What kind of device a browser's identification string says it is. Only this answer is kept, never the string. */
export function platformOf(userAgent: string | undefined): GuestPlatform {
  const ua = userAgent ?? "";
  if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  if (/Android/.test(ua)) return "android";
  if (/Windows|Macintosh|X11|Linux|CrOS/.test(ua)) return "desktop";
  return "other";
}

const REPLY_PREVIEW_LENGTH = 120;

/** A device away this long, with nothing of its own here, is forgotten; one seen within it is still around. */
export const IDLE_DEVICE_MS = 7 * 24 * 60 * 60 * 1000;

/** The id of the phone or computer a device runs on, from what identifies it (its hardware address, or "host"). */
export const machineId = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);
/** The machine every window on this computer is recorded on. */
const HOST_MACHINE = machineId("host");

/**
 * What counts toward the storage limit in the host's history (capFiles): files stored here, not sent by this
 * computer's own windows. A device becoming one of them, or no longer, counts everything again.
 */
const HOST_CAP: CapColumns = {
  counted: (r) => `${r}att_status = 'ready' AND ${r}deleted IS NULL AND ${capTypeSql(`${r}att_mime`, `${r}att_name`)}`,
  notOwn: (r) => `NOT EXISTS (SELECT 1 FROM devices WHERE id = ${r}sender_id AND machine = '${HOST_MACHINE}')`,
  size: (r) => `${r}att_size`,
  receivedAt: (r) => `COALESCE(${r}att_stored_at, ${r}created_at)`,
  watched: "chat_id, sender_id, deleted, att_status, att_size, att_mime, att_name, att_stored_at",
  recountOn: [
    `AFTER UPDATE OF machine ON devices WHEN old.machine IS NOT new.machine AND '${HOST_MACHINE}' IN (old.machine, new.machine)`,
    `AFTER DELETE ON devices WHEN old.machine = '${HOST_MACHINE}'`,
  ],
};

/**
 * Chat history and attachments for the group and private chats, persisted on the host.
 * Private chats are only ever read by, delivered to, or downloaded by their two members.
 * Attachments are stored under the message id, never under the sender's file
 * name, so names can't escape the data directory.
 */
export class ChatStore {
  private readonly uploads = new Map<string, Upload>();
  private lastTime = 0;
  /** A file is stored here now (an upload checked, or a Lounge file fetched): the storage limit makes room. Set by the app. */
  onFileStored: (id: string) => void = () => {};
  /** Whether every message from before search had its index is in it (search-index.ts); until then search reads the chat. */
  private searchReady = false;
  private closed = false;
  /** Share links made on this Wi-Fi (shares.ts), kept in this history's database. */
  readonly shares: ShareStore;

  private constructor(
    private readonly db: StoreDatabase,
    private readonly filesDir: string,
    private readonly avatarsDir: string,
    private readonly broadcast: Broadcast,
    /** Shared clipboard pictures, one per entry id. */
    private readonly clipsDir: string,
  ) {
    this.shares = new ShareStore(db);
  }

  static async open(dataDir: string, broadcast: Broadcast, onStorageProblem?: (problem: StorageProblem) => void): Promise<ChatStore> {
    const filesDir = join(dataDir, "files");
    const db = new StoreDatabase(dataDir, onStorageProblem);
    const store = new ChatStore(db, filesDir, join(dataDir, "avatars"), broadcast, join(dataDir, "clips"));
    await store.failInterruptedUploads();
    // Live files exist only in their senders' tabs, which a restart has disconnected.
    store.forgetLiveFiles();
    await store.pruneIdleDevices();
    store.indexForSearch();
    return store;
  }

  /** Indexes the messages from before search had its index, in the background, a slice at a time. */
  private indexForSearch(): void {
    if ((this.searchReady = searchIndexed(this.db))) return;
    buildSearchIndex(this.db, HOST_SEARCH, () => this.closed)
      .then((done) => void (this.searchReady = done))
      .catch((err) => !this.closed && console.error("AirVite couldn't index the history for search:", err));
  }

  /**
   * Forgets devices that have been away a week and have no private chat or group of their own. Their
   * messages in the shared chat stay, under the name they were sent with. Every new browser or cleared
   * browser storage makes a new device, so without this the list only ever grows. A device that comes
   * back simply joins again.
   */
  async pruneIdleDevices(): Promise<number> {
    // Those with a private chat stay: found from the list of chats, not by reading every message for each device (9 s
    // at each start with 2 million messages).
    const privateChats = this.chats().filter((chatId) => chatId.startsWith("dm:"));
    const idle = (
      this.db
        .prepare(
          `SELECT id FROM devices
           WHERE last_seen < ?
             AND NOT EXISTS (SELECT 1 FROM group_members WHERE device_id = devices.id)
             AND NOT EXISTS (SELECT 1 FROM groups WHERE created_by = devices.id)`,
        )
        .all(Date.now() - IDLE_DEVICE_MS) as { id: string }[]
    ).filter(({ id }) => !privateChats.some((chatId) => chatId.includes(id)));
    for (const { id } of idle) {
      this.db.prepare("DELETE FROM devices WHERE id = ?").run(id);
      this.db.prepare("DELETE FROM chat_reads WHERE device_id = ?").run(id);
      this.db.prepare("DELETE FROM chat_clears WHERE device_id = ?").run(id);
      await rm(join(this.avatarsDir, id), { force: true });
    }
    return idle.length;
  }

  close(): void {
    this.closed = true;
    for (const upload of this.uploads.values()) upload.controller.abort();
    this.db.close();
  }

  // ---------- Devices ----------

  /**
   * Trust on first use: the first hello for a device id records a hash of its
   * secret; later hellos must present the same secret, so nobody else can post
   * under that device's name.
   */
  authenticateDevice(id: string, secret: string, name: string): boolean {
    const hash = createHash("sha256").update(secret).digest();
    const row = this.db.prepare("SELECT secret_hash FROM devices WHERE id = ?").get(id) as { secret_hash: string } | undefined;
    if (row && !timingSafeEqual(Buffer.from(row.secret_hash, "hex"), hash) && !this.hasDeviceKey(id, hash)) return false;
    this.db
      .prepare(
        `INSERT INTO devices (id, name, secret_hash, last_seen) VALUES (?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen`,
      )
      .run(id, name, hash.toString("hex"), Date.now());
    return true;
  }

  /** Whether this device id has ever joined. */
  hasDevice(id: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM devices WHERE id = ?").get(id);
  }

  /**
   * A further secret for a device, for a browser that turned out to be on a machine the device is on (its data
   * was cleared, or it's another browser on the same phone). The device's other secrets keep working.
   */
  addDeviceKey(id: string): string {
    const secret = randomBytes(32).toString("hex");
    this.db.prepare("INSERT INTO device_keys (device_id, secret_hash) VALUES (?, ?)").run(id, createHash("sha256").update(secret).digest("hex"));
    return secret;
  }

  /** A device's current name, if it's a device on this LANDrop. */
  deviceName(id: string): string | undefined {
    const row = this.db.prepare("SELECT name FROM devices WHERE id = ?").get(id) as { name: string } | undefined;
    return row?.name;
  }

  private hasDeviceKey(id: string, hash: Buffer): boolean {
    const rows = this.db.prepare("SELECT secret_hash FROM device_keys WHERE device_id = ?").all(id) as { secret_hash: string }[];
    return rows.some((r) => timingSafeEqual(Buffer.from(r.secret_hash, "hex"), hash));
  }

  /**
   * What kind of device last connected and from which address. Used for the usage counts and to group
   * one phone's browsers when its hardware address can't be read; never shown to anyone.
   */
  setConnection(id: string, platform: GuestPlatform, address: string): void {
    this.db.prepare("UPDATE devices SET platform = ?, address = ? WHERE id = ?").run(platform, address, id);
  }

  /**
   * Phone browsers last connected from one of these addresses since `since`. On a Wi-Fi an address is one device at a
   * time, so they're on the phone that's at that address.
   */
  phoneBrowsersAt(addresses: string[], since: number): string[] {
    if (!addresses.length) return [];
    const rows = this.db
      .prepare(`SELECT id FROM devices WHERE address IN (${addresses.map(() => "?").join(",")}) AND platform IN ('android', 'ios') AND last_seen >= ?`)
      .all(...addresses, since) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** The machine of another device of this kind that connected from this address since `since`, if any. */
  machineAt(address: string, platform: GuestPlatform, exceptId: string, since: number): string | undefined {
    const row = this.db
      .prepare(
        "SELECT machine FROM devices WHERE address = ? AND platform = ? AND id != ? AND last_seen >= ? AND machine IS NOT NULL ORDER BY last_seen DESC LIMIT 1",
      )
      .get(address, platform, exceptId, since) as { machine: string } | undefined;
    return row?.machine;
  }

  /**
   * Counts only, for the anonymous usage ping: other devices seen (and what kind), messages and files sent since then.
   * The host's own chat window isn't a guest, so it isn't counted. Nothing about their content leaves here.
   */
  usageSince(since: number): { devices: number; messages: number; files: number; platforms: Record<GuestPlatform, number> } {
    const count = (sql: string, ...more: string[]) => (this.db.prepare(sql).get(since, ...more) as { n: number }).n;
    const platforms: Record<GuestPlatform, number> = { ios: 0, android: 0, desktop: 0, other: 0 };
    const rows = this.db
      .prepare("SELECT platform, COUNT(*) AS n FROM devices WHERE last_seen >= ? AND (machine IS NULL OR machine != ?) GROUP BY platform")
      .all(since, HOST_MACHINE) as { platform: string | null; n: number }[];
    for (const { platform, n } of rows) platforms[(GUEST_PLATFORMS as readonly string[]).includes(platform ?? "") ? (platform as GuestPlatform) : "other"] += n;
    return {
      devices: count("SELECT COUNT(*) AS n FROM devices WHERE last_seen >= ? AND (machine IS NULL OR machine != ?)", HOST_MACHINE),
      messages: count("SELECT COUNT(*) AS n FROM messages WHERE created_at >= ?"),
      files: count("SELECT COUNT(*) AS n FROM messages WHERE created_at >= ? AND att_name IS NOT NULL"),
      platforms,
    };
  }

  /** Every device that has ever joined, with its current name and when it was last connected. */
  directory(): KnownDevice[] {
    const rows = this.db
      .prepare("SELECT id, name, last_seen AS lastSeen, machine, avatar_at AS avatarAt FROM devices")
      .all() as unknown as (KnownDevice & { machine: string | null; avatarAt: number | null })[];
    return rows.map(({ machine, avatarAt, ...d }) => ({
      ...d,
      ...(machine && { machine }),
      ...(avatarAt && { avatarAt }),
    }));
  }

  // ---------- Profile photos ----------

  /** Sets a device's profile photo. Only real JPEG, PNG or WebP images are kept, whatever they're labelled. */
  async setAvatar(id: string, data: Buffer): Promise<KnownDevice> {
    if (data.length === 0 || data.length > MAX_AVATAR_BYTES) throw new HttpError(413, "That photo is too large");
    if (!imageType(data)) throw new HttpError(415, "Choose a JPEG, PNG or WebP photo");
    await writeFile(join(this.avatarsDir, id), data);
    this.db.prepare("UPDATE devices SET avatar_at = ? WHERE id = ?").run(this.clock(), id);
    return this.knownDevice(id);
  }

  async removeAvatar(id: string): Promise<KnownDevice> {
    await rm(join(this.avatarsDir, id), { force: true });
    this.db.prepare("UPDATE devices SET avatar_at = NULL WHERE id = ?").run(id);
    return this.knownDevice(id);
  }

  /** A device's profile photo and its image type, or undefined if it has none. */
  async avatar(id: string): Promise<{ data: Buffer; type: string } | undefined> {
    const known = this.directory().find((d) => d.id === id);
    if (!known?.avatarAt) return undefined;
    const data = await readFile(join(this.avatarsDir, id)).catch(() => undefined);
    const type = data && imageType(data);
    return data && type ? { data, type } : undefined;
  }

  /** This computer's own window's device, last used, for when the window isn't open to say which is its. */
  hostDevice(): string | undefined {
    return (this.db.prepare("SELECT id FROM devices WHERE machine = ? ORDER BY last_seen DESC LIMIT 1").get(HOST_MACHINE) as { id: string } | undefined)?.id;
  }

  private knownDevice(id: string): KnownDevice {
    return this.directory().find((d) => d.id === id)!;
  }

  /** Records which phone or computer a device (one browser) runs on. */
  /** Records which machine a device is on, unless the host merged it by hand; returns the machine it is on now. */
  setMachine(id: string, machine: string): string {
    this.db.prepare("UPDATE devices SET machine = ? WHERE id = ? AND machine_merged IS NULL").run(machine, id);
    return (this.db.prepare("SELECT machine FROM devices WHERE id = ?").get(id) as { machine: string }).machine;
  }

  /** The host's names for things on the Wi-Fi that aren't on LANDrop, by hardware address (or address). */
  networkNames(): Map<string, string> {
    const rows = this.db.prepare("SELECT key, name FROM network_names").all() as { key: string; name: string }[];
    return new Map(rows.map((r) => [r.key, r.name]));
  }

  /** Sets, or with an empty name clears, the host's name for one thing on the Wi-Fi. */
  setNetworkName(key: string, name: string): void {
    if (name) this.db.prepare("INSERT INTO network_names (key, name) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET name = excluded.name").run(key, name);
    else this.db.prepare("DELETE FROM network_names WHERE key = ?").run(key);
  }

  /** Clipboard entries shared with every device, newest first. */
  /** Shared entries, newest first. Who copied each is only filled in for the ones `forDevice` shared. */
  clips(forDevice: string): SharedClip[] {
    const clips = (this.db.prepare(`SELECT ${CLIP_COLUMNS} FROM shared_clips ORDER BY at DESC LIMIT ?`).all(MAX_SHARED_CLIPS) as unknown as ClipRow[]).map(toClip);
    const copies = this.db
      .prepare("SELECT c.clip_id AS clipId, c.device_id AS deviceId, c.at FROM clip_copies c JOIN shared_clips s ON s.id = c.clip_id WHERE s.device_id = ? ORDER BY c.at DESC")
      .all(forDevice) as unknown as (ClipCopy & { clipId: string })[];
    return clips.map((clip) => ({ ...clip, copies: copies.filter((c) => c.clipId === clip.id).map(({ deviceId, at }) => ({ deviceId, at })) }));
  }

  /**
   * Shares one entry; the oldest beyond the limit drop off. Sharing the same text again from the same device (a double
   * click, say) adds nothing: undefined, as it's already shared.
   */
  shareClip(deviceId: string, text: string): SharedClip | undefined {
    if (this.db.prepare("SELECT 1 FROM shared_clips WHERE device_id = ? AND text = ? AND image_type IS NULL").get(deviceId, text)) return undefined;
    const clip: SharedClip = { id: randomUUID(), text, deviceId, at: Date.now() };
    this.db.prepare("INSERT INTO shared_clips (id, text, device_id, at) VALUES (?, ?, ?, ?)").run(clip.id, clip.text, clip.deviceId, clip.at);
    this.dropOldClips();
    return { ...clip, copies: [] };
  }

  /**
   * Shares a copied picture, as shareClip does text: only a real PNG or JPEG of at most MAX_CLIP_PICTURE_BYTES, whatever
   * it's labelled. The same picture shared again by the same device adds nothing: undefined.
   */
  async shareClipPicture(deviceId: string, data: Buffer): Promise<SharedClip | undefined> {
    if (data.length > MAX_CLIP_PICTURE_BYTES) throw new HttpError(413, "That picture is too big to share: over 10 MB");
    const mimeType = imageType(data);
    if (mimeType !== "image/png" && mimeType !== "image/jpeg") throw new HttpError(415, "Only PNG and JPEG pictures can be shared");
    const sha256 = createHash("sha256").update(data).digest("hex");
    if (this.db.prepare("SELECT 1 FROM shared_clips WHERE device_id = ? AND image_sha256 = ?").get(deviceId, sha256)) return undefined;
    const clip: SharedClip = { id: randomUUID(), text: "", deviceId, at: Date.now(), image: { mimeType, size: data.length, sha256 } };
    // The bytes first: an entry is never listed without its picture.
    await writeFile(join(this.clipsDir, clip.id), data);
    this.db
      .prepare("INSERT INTO shared_clips (id, text, device_id, at, image_type, image_size, image_sha256) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(clip.id, "", deviceId, clip.at, mimeType, data.length, sha256);
    this.dropOldClips();
    return { ...clip, copies: [] };
  }

  /** The oldest entries beyond the limit drop off, pictures' files with them. */
  private dropOldClips(): void {
    const old = this.db.prepare("SELECT id FROM shared_clips WHERE id NOT IN (SELECT id FROM shared_clips ORDER BY at DESC LIMIT ?) AND image_type IS NOT NULL").all(MAX_SHARED_CLIPS) as { id: string }[];
    this.db.prepare("DELETE FROM shared_clips WHERE id NOT IN (SELECT id FROM shared_clips ORDER BY at DESC LIMIT ?)").run(MAX_SHARED_CLIPS);
    this.db.prepare("DELETE FROM clip_copies WHERE clip_id NOT IN (SELECT id FROM shared_clips)").run();
    for (const { id } of old) void rm(join(this.clipsDir, id), { force: true }).catch(() => undefined);
  }

  /** A shared picture's file, kind and size, while it's shared. */
  clipPicture(id: string): { path: string; mimeType: ClipPictureType; size: number } | undefined {
    const clip = this.sharedClip(id);
    return clip?.image && { path: join(this.clipsDir, id), mimeType: clip.image.mimeType, size: clip.image.size };
  }

  /**
   * Takes a shared entry back: only its sharer can, not even the host. "gone" when it was already taken back (a
   * double click, say), so there's nothing to do; "denied" when it's someone else's.
   */
  unshareClip(id: string, deviceId: string): "removed" | "gone" | "denied" {
    const row = this.db.prepare("SELECT device_id FROM shared_clips WHERE id = ?").get(id) as { device_id: string } | undefined;
    if (!row) return "gone";
    if (row.device_id !== deviceId) return "denied";
    this.db.prepare("DELETE FROM shared_clips WHERE id = ?").run(id);
    this.db.prepare("DELETE FROM clip_copies WHERE clip_id = ?").run(id);
    void rm(join(this.clipsDir, id), { force: true }).catch(() => undefined);
    return "removed";
  }

  /**
   * Notes that a device copied a shared entry, so its sharer can see who. Undefined when there's nothing to tell:
   * the entry is gone, or its sharer copied their own.
   */
  copiedClip(id: string, deviceId: string): { sharer: string; copy: ClipCopy } | undefined {
    const row = this.db.prepare("SELECT device_id FROM shared_clips WHERE id = ?").get(id) as { device_id: string } | undefined;
    if (!row || row.device_id === deviceId) return undefined;
    const copy: ClipCopy = { deviceId, at: Date.now() };
    this.db.prepare("INSERT INTO clip_copies (clip_id, device_id, at) VALUES (?, ?, ?) ON CONFLICT (clip_id, device_id) DO UPDATE SET at = excluded.at").run(id, deviceId, copy.at);
    return { sharer: row.device_id, copy };
  }

  /** A shared clipboard entry, while it's shared. */
  sharedClip(id: string): SharedClip | undefined {
    const row = this.db.prepare(`SELECT ${CLIP_COLUMNS} FROM shared_clips WHERE id = ?`).get(id) as ClipRow | undefined;
    return row && toClip(row);
  }

  /** Keeps a notification for one device; its oldest beyond the limit drop off. */
  notify(deviceId: string, n: Pick<AppNotification, "kind" | "deviceId" | "excerpt" | "link" | "count">): AppNotification {
    const notification: AppNotification = { id: randomUUID(), at: Date.now(), ...n, read: false };
    this.db
      .prepare("INSERT INTO notifications (id, device_id, at, kind, about, excerpt, link, count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(notification.id, deviceId, notification.at, n.kind, n.deviceId, n.excerpt ?? null, n.link, n.count ?? null);
    this.db
      .prepare("DELETE FROM notifications WHERE device_id = ? AND id NOT IN (SELECT id FROM notifications WHERE device_id = ? ORDER BY at DESC LIMIT ?)")
      .run(deviceId, deviceId, MAX_NOTIFICATIONS);
    return notification;
  }

  /**
   * One notification per thing that changes, such as a pairing: the one with [link] is updated to [n] and moves to the
   * top as new, or is added if there isn't one.
   */
  renotify(deviceId: string, link: string, n: Pick<AppNotification, "kind" | "deviceId" | "excerpt" | "link">): AppNotification {
    const row = this.db.prepare("SELECT id FROM notifications WHERE device_id = ? AND link = ?").get(deviceId, link) as { id: string } | undefined;
    if (!row) return this.notify(deviceId, n);
    const notification: AppNotification = { id: row.id, at: Date.now(), ...n, read: false };
    this.db
      .prepare("UPDATE notifications SET at = ?, kind = ?, about = ?, excerpt = ?, link = ?, read = 0 WHERE id = ?")
      .run(notification.at, n.kind, n.deviceId, n.excerpt ?? null, n.link, row.id);
    return notification;
  }

  /** One device's notifications, newest first. */
  notificationsFor(deviceId: string): AppNotification[] {
    const rows = this.db
      .prepare("SELECT id, at, kind, about, excerpt, link, read, count FROM notifications WHERE device_id = ? ORDER BY at DESC LIMIT ?")
      .all(deviceId, MAX_NOTIFICATIONS) as {
      id: string;
      at: number;
      kind: AppNotification["kind"];
      about: string;
      excerpt: string | null;
      link: string;
      read: number;
      count: number | null;
    }[];
    return rows.map((r) => ({
      id: r.id,
      at: r.at,
      kind: r.kind,
      deviceId: r.about,
      ...(r.excerpt ? { excerpt: r.excerpt } : {}),
      link: r.link,
      read: !!r.read,
      ...(r.count !== null && { count: r.count }),
    }));
  }

  /** The device has seen its notifications up to then. */
  readNotifications(deviceId: string, upTo: number): void {
    this.db.prepare("UPDATE notifications SET read = 1 WHERE device_id = ? AND at <= ?").run(deviceId, upTo);
  }

  /** The host's word that these devices are one: they share a new machine that later lookups don't change. */
  mergeDevices(ids: string[]): KnownDevice[] {
    const unique = [...new Set(ids)];
    const known = new Set(this.directory().map((d) => d.id));
    if (unique.length < 2 || unique.some((id) => !known.has(id))) throw new HttpError(400, "Pick at least two devices that have joined");
    const machine = randomBytes(8).toString("hex");
    const update = this.db.prepare("UPDATE devices SET machine = ?, machine_merged = 1 WHERE id = ?");
    for (const id of unique) update.run(machine, id);
    return this.directory().filter((d) => unique.includes(d.id));
  }

  /** Records that a device was connected until now. */
  touch(id: string): void {
    this.db.prepare("UPDATE devices SET last_seen = ? WHERE id = ?").run(Date.now(), id);
  }

  rename(id: string, name: string): void {
    this.db.prepare("UPDATE devices SET name = ? WHERE id = ?").run(name, id);
  }

  // ---------- Messages ----------

  /** The most recent messages of every chat this device is in, up to `limit` per chat, oldest first. */
  history(deviceId: string, limit: number): Message[] {
    return this.chatsOf(deviceId).flatMap((chatId) => this.page(deviceId, chatId, {}, limit).messages);
  }

  /** Every chat with messages this device can see (see chats). */
  private chatsOf(deviceId: string): string[] {
    return this.chats().filter((chatId) => this.canSee(chatId, deviceId));
  }

  /**
   * Every chat with messages. Steps through the chats' index one chat at a time, so it costs one look-up per chat
   * however long each one is.
   */
  private chats(): string[] {
    const rows = this.db
      .prepare(
        `WITH RECURSIVE c(id) AS (
           SELECT MIN(chat_id) FROM messages
           UNION ALL SELECT (SELECT MIN(chat_id) FROM messages WHERE chat_id > c.id) FROM c WHERE c.id IS NOT NULL
         ) SELECT id FROM c WHERE id IS NOT NULL`,
      )
      .all() as { id: string }[];
    return rows.map((r) => r.id);
  }

  /**
   * A page of one chat as this device sees it (cleared and hidden ones left out), oldest first: `limit` just before or
   * after a message, around one, or the newest. Read by the chat's index from that place, whatever its length.
   */
  page(deviceId: string, chatId: string, at: { before?: string; after?: string; around?: string; album?: string }, limit: number): ChatPage {
    if (!this.canSee(chatId, deviceId)) throw new HttpError(404, "Chat not found");
    const cleared = (this.db.prepare("SELECT cleared_at FROM chat_clears WHERE device_id = ? AND chat_id = ?").get(deviceId, chatId) as { cleared_at: number } | undefined)?.cleared_at ?? -1;
    const anchorId = at.before ?? at.after ?? at.around;
    const anchor = anchorId === undefined ? undefined : (this.db.prepare("SELECT created_at AS at, rowid AS row FROM messages WHERE id = ? AND chat_id = ?").get(anchorId, chatId) as { at: number; row: number } | undefined);
    if (anchorId !== undefined && !anchor) throw new HttpError(404, "That message isn't in this chat");
    // Each page starts where it is in the chat's index, whatever its depth: the place as one row value, which SQLite seeks
    // to (an OR of the two can't be), and reading newer, the cleared-up-to bound kept off the index (+), so SQLite
    // doesn't start from there and walk forward to the place instead.
    const hidden = "NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.device_id = ? AND h.message_id = m.id)";
    const seen = `chat_id = ? AND created_at > ? AND ${hidden}`;
    const seenAfter = `chat_id = ? AND +created_at > ? AND ${hidden}`;
    const older = (n: number, from?: { at: number; row: number }) => {
      const rows = (
        from
          ? this.db
              .prepare(`SELECT *, rowid AS seq FROM messages m WHERE ${seen} AND (created_at, rowid) < (?, ?) ORDER BY created_at DESC, rowid DESC LIMIT ?`)
              .all(chatId, cleared, deviceId, from.at, from.row, n + 1)
          : this.db.prepare(`SELECT *, rowid AS seq FROM messages m WHERE ${seen} ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(chatId, cleared, deviceId, n + 1)
      ) as unknown as MessageRow[];
      return { rows: rows.slice(0, n).reverse(), more: rows.length > n };
    };
    const newer = (n: number, from: { at: number; row: number }) => {
      const rows = this.db
        .prepare(`SELECT *, rowid AS seq FROM messages m WHERE ${seenAfter} AND (created_at, rowid) > (?, ?) ORDER BY created_at, rowid LIMIT ?`)
        .all(chatId, cleared, deviceId, from.at, from.row, n + 1) as unknown as MessageRow[];
      return { rows: rows.slice(0, n), more: rows.length > n };
    };
    if (at.album !== undefined) {
      // One album, oldest first, a page at a time after `after`: read through its own index, however long the chat.
      const from = anchor ?? { at: -Infinity, row: 0 };
      const rows = this.db
        .prepare(`SELECT *, rowid AS seq FROM messages m INDEXED BY messages_album WHERE album_id = ? AND ${seenAfter} AND (created_at, rowid) > (?, ?) ORDER BY created_at, rowid LIMIT ?`)
        .all(at.album, chatId, cleared, deviceId, from.at, from.row, limit + 1) as unknown as MessageRow[];
      return { messages: this.reacted(rows.slice(0, limit).map(toMessage)), older: false, newer: rows.length > limit };
    }
    if (at.after !== undefined) {
      const got = newer(limit, anchor!);
      return { messages: this.reacted(got.rows.map(toMessage)), older: true, newer: got.more };
    }
    if (at.around !== undefined) {
      const before = older(Math.floor(limit / 2), anchor);
      const self = this.db.prepare(`SELECT *, rowid AS seq FROM messages m WHERE ${seen} AND rowid = ?`).all(chatId, cleared, deviceId, anchor!.row) as unknown as MessageRow[];
      const after = newer(Math.max(0, limit - before.rows.length - 1), anchor!);
      return { messages: this.reacted([...before.rows, ...self, ...after.rows].map(toMessage)), older: before.more, newer: after.more };
    }
    const got = older(limit, anchor);
    return { messages: this.reacted(got.rows.map(toMessage)), older: got.more, newer: at.before !== undefined };
  }

  /** How many of a chat's messages this device sees match `q`, counted up to SEARCH_CAP (search-index.ts). */
  searchCount(deviceId: string, chatId: string, q: string, stopped?: () => boolean): Promise<number> {
    return searchCount(this.db, HOST_SEARCH, this.searchReady, chatId, this.searchScope(deviceId, chatId), q, stopped);
  }

  /** The next match of `q` older or newer than `from` (or the newest) among a chat's messages this device sees. */
  searchStep(deviceId: string, chatId: string, q: string, from: { at: number; row: number } | undefined, older: boolean, dense: boolean, stopped?: () => boolean) {
    return searchStep(this.db, HOST_SEARCH, this.searchReady, chatId, this.searchScope(deviceId, chatId), q, from, older, dense, stopped);
  }

  /** A chat's messages as this device sees them (cleared and hidden ones left out), for search, as page() reads them. */
  private searchScope(deviceId: string, chatId: string): SearchScope {
    if (!this.canSee(chatId, deviceId)) throw new HttpError(404, "Chat not found");
    const cleared = (this.db.prepare("SELECT cleared_at FROM chat_clears WHERE device_id = ? AND chat_id = ?").get(deviceId, chatId) as { cleared_at: number } | undefined)?.cleared_at ?? -1;
    return {
      sql: "m.chat_id = ? AND m.created_at > ? AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.device_id = ? AND h.message_id = m.id)",
      params: [chatId, cleared, deviceId],
    };
  }

  /**
   * A page of a chat info's Media, Files or Links as this device sees it, newest first, with what the chat holds: each
   * list read through its own index from where the last page stopped, the counts kept (chat-counts.ts), so the same
   * quick at any length.
   */
  shared(deviceId: string, chatId: string, { tab, before, limit }: { tab: SharedTab; before?: string; limit: number }): SharedPage {
    if (!this.canSee(chatId, deviceId)) throw new HttpError(404, "Chat not found");
    const cleared = (this.db.prepare("SELECT cleared_at FROM chat_clears WHERE device_id = ? AND chat_id = ?").get(deviceId, chatId) as { cleared_at: number } | undefined)?.cleared_at ?? -1;
    const from = before === undefined ? undefined : (this.db.prepare("SELECT created_at AS at, rowid AS row FROM messages WHERE id = ? AND chat_id = ?").get(before, chatId) as { at: number; row: number } | undefined);
    if (before !== undefined && !from) throw new HttpError(404, "That message isn't in this chat");
    const [index, kind] =
      tab === "media" ? ["messages_media", HOST_KINDS.media] : tab === "files" ? ["messages_other", HOST_KINDS.file] : ["messages_links", `(text LIKE '%http%' OR text LIKE '%www.%') AND ${HOST_KINDS.links} > 0`];
    const rows = this.db
      .prepare(
        `SELECT *, rowid AS seq FROM messages m INDEXED BY ${index} WHERE chat_id = ? AND ${kind} AND created_at > ?
           AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.device_id = ? AND h.message_id = m.id)
           ${from ? "AND (created_at, rowid) < (?, ?)" : ""} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(chatId, cleared, deviceId, ...(from ? [from.at, from.row] : []), limit + 1) as unknown as MessageRow[];
    return { counts: chatCounts(this.db, chatId, deviceId), messages: rows.slice(0, limit).map(toMessage), older: rows.length > limit };
  }

  /** A thumbnail made before for this message's file, at `px` (thumbs.ts). */
  thumbnail(id: string, px: number): Buffer | undefined {
    return keptThumb(this.db, id, px);
  }

  keepThumbnail(id: string, px: number, jpeg: Buffer): void {
    keepThumb(this.db, id, px, jpeg);
  }

  /** The bytes of thumbnails kept, and keeping at most `bytes` of them (thumbs.ts). */
  thumbnailBytes(): number {
    return thumbBytes(this.db);
  }

  trimThumbnails(bytes: number): void {
    trimThumbs(this.db, bytes);
  }

  /**
   * Up to `limit` photos and videos kept here with no thumbnail at `px` yet, in the order of the media index from
   * `after` (where the last call stopped): what's made in the background, a few at a time, never all read at once.
   */
  withoutThumbnails(px: number, after: { chat: string; at: number; row: number } | undefined, limit: number): { id: string; chat: string; at: number; row: number }[] {
    return this.db
      .prepare(
        `SELECT id, chat_id AS chat, created_at AS at, rowid AS row FROM messages m INDEXED BY messages_media
         WHERE ${HOST_KINDS.media} AND att_status = 'ready' ${after ? "AND (chat_id, created_at, rowid) > (?, ?, ?)" : ""}
           AND NOT EXISTS (SELECT 1 FROM thumbs t WHERE t.id = m.id AND t.px = ?)
         ORDER BY chat_id, created_at, rowid LIMIT ?`,
      )
      .all(...(after ? [after.chat, after.at, after.row] : []), px, limit) as { id: string; chat: string; at: number; row: number }[];
  }

  /**
   * How many messages from others came in each of this device's chats after it read them, each counted only up to
   * MAX_UNREAD_COUNTED. A chat missing from `reads` counts from `fallback`; with neither, it has none unread.
   */
  unread(deviceId: string, reads: Record<string, number>, fallback: number | undefined): Record<string, number> {
    const count = this.db.prepare(
      `SELECT COUNT(*) AS n FROM (SELECT 1 FROM messages m WHERE chat_id = ? AND created_at > ? AND sender_id <> ?
         AND created_at > COALESCE((SELECT cleared_at FROM chat_clears c WHERE c.device_id = ? AND c.chat_id = m.chat_id), -1)
         AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.device_id = ? AND h.message_id = m.id) LIMIT ?)`,
    );
    const unread: Record<string, number> = {};
    for (const chatId of this.chatsOf(deviceId)) {
      const read = reads[chatId] ?? fallback;
      if (read === undefined) continue;
      const { n } = count.get(chatId, read, deviceId, deviceId, deviceId, MAX_UNREAD_COUNTED) as { n: number };
      if (n) unread[chatId] = n;
    }
    return unread;
  }

  /**
   * Deletes a chat's history for one device, like WhatsApp's "Delete chat": it stops receiving the
   * messages so far, while the others in the chat keep theirs. Returns the time it was cleared up to.
   */
  clearChat(chatId: string, deviceId: string): number {
    if (!this.canSee(chatId, deviceId)) throw new HttpError(404, "Chat not found");
    const before = this.clock();
    this.db
      .prepare(
        `INSERT INTO chat_clears (device_id, chat_id, cleared_at) VALUES (?, ?, ?)
         ON CONFLICT (device_id, chat_id) DO UPDATE SET cleared_at = excluded.cleared_at`,
      )
      .run(deviceId, chatId, before);
    return before;
  }

  // ---------- Read receipts ----------

  /** Records that a device has read a chat up to `upTo`; returns the new read, or nothing if it isn't further than before. */
  markRead(chatId: string, deviceId: string, upTo: number): ChatRead | undefined {
    if (!this.canSee(chatId, deviceId)) throw new HttpError(404, "Chat not found");
    // From the same clock as messages, so one sent in the same millisecond still counts as after the read.
    const now = this.clock();
    // Nobody can have read a message that doesn't exist yet.
    const capped = Math.min(upTo, now);
    const { furthest } = this.db
      .prepare("SELECT MAX(up_to) AS furthest FROM chat_reads WHERE chat_id = ? AND device_id = ?")
      .get(chatId, deviceId) as { furthest: number | null };
    if (furthest !== null && capped <= furthest) return undefined;
    this.db.prepare("INSERT INTO chat_reads (chat_id, device_id, up_to, at) VALUES (?, ?, ?, ?)").run(chatId, deviceId, capped, now);
    return { chatId, deviceId, upTo: capped };
  }

  /** How far each member has read each chat this device is in. */
  readsFor(deviceId: string): ChatRead[] {
    const rows = this.db
      .prepare("SELECT chat_id AS chatId, device_id AS deviceId, up_to AS upTo FROM chat_read_furthest")
      .all() as unknown as ChatRead[];
    return rows.filter((r) => this.canSee(r.chatId, deviceId));
  }

  /** Who has read a message and when each first did; for anyone in its chat. Who copied it: for its sender only. */
  messageInfo(id: string, deviceId: string): MessageInfo {
    const message = this.get(id);
    if (!message || !this.canSee(message.chatId, deviceId)) throw new HttpError(404, "Message not found");
    const reads = this.db
      .prepare("SELECT device_id AS deviceId, MIN(at) AS at FROM chat_reads WHERE chat_id = ? AND up_to >= ? AND device_id != ? GROUP BY device_id")
      .all(message.chatId, message.createdAt, message.senderId ?? "") as unknown as MessageInfo["reads"];
    if (message.senderId !== deviceId) return { reads };
    const copies = this.db
      .prepare("SELECT device_id AS deviceId, COUNT(*) AS count, MAX(at) AS last FROM message_copies WHERE message_id = ? GROUP BY device_id")
      .all(id) as unknown as NonNullable<MessageInfo["copies"]>;
    if (message.chatId !== GROUP_CHAT_ID) return { reads, copies };
    // The Wi-Fi Lounge: who on other LANDrops has seen it.
    const seen = this.db
      .prepare("SELECT viewer_id AS id, viewer_name AS name, at FROM lounge_seen WHERE message_id = ? ORDER BY at")
      .all(id) as unknown as NonNullable<MessageInfo["seen"]>;
    return { reads, copies, seen };
  }

  /**
   * A device copied someone else's message: kept for its sender's Message info. Not in the Wi-Fi Lounge, which anyone
   * can read, nor the chat with yourself; copying your own message isn't news. Returns the message when it counted.
   */
  markCopied(id: string, deviceId: string): Message | undefined {
    const message = this.get(id);
    if (!message || message.deleted || !this.canSee(message.chatId, deviceId)) throw new HttpError(404, "Message not found");
    if (message.chatId === GROUP_CHAT_ID || message.chatId === MINE_CHAT_ID || !message.senderId || message.senderId === deviceId) return undefined;
    this.db.prepare("INSERT INTO message_copies (message_id, device_id, at) VALUES (?, ?, ?)").run(id, deviceId, this.clock());
    return message;
  }

  /** `waiting`: said in the Lounge while this computer is on no Wi-Fi; it goes to the others once back (loungeSent). */
  createText(sender: Device, chatId: string, text: string, replyToId?: string, waiting = false): Message {
    this.assertCanPost(chatId, sender.id);
    const message: Message = {
      id: randomUUID(),
      chatId,
      senderId: sender.id,
      senderName: sender.name,
      createdAt: this.clock(),
      text,
      ...this.replyTo(replyToId, chatId),
      ...(waiting && chatId === GROUP_CHAT_ID && { waiting: true as const }),
    };
    this.insert(message);
    if (message.waiting) this.db.prepare("UPDATE messages SET lounge_waiting = 1 WHERE id = ?").run(message.id);
    this.broadcast({ type: "message:created", message }, chatId);
    return message;
  }

  /** The chat a message is in, if it's here. */
  chatOf(id: string): string | undefined {
    return this.get(id)?.chatId;
  }

  createAttachment(
    sender: Device,
    chatId: string,
    // `path`, where a file is on its sender's computer, is for paired chats only: never kept or shown to anyone here.
    { live, folder, thumb, ratio, path: _path, ...file }: Omit<Attachment, "status" | "sha256" | "folder" | "expiresAt"> & {
      live: boolean;
      folder?: { files: FolderFile[] };
      path?: string;
    },
    replyToId?: string,
    albumId?: string,
    place?: { albumCount?: number; albumIndex?: number },
  ): Message {
    this.assertCanPost(chatId, sender.id);
    const message: Message = {
      id: randomUUID(),
      chatId,
      senderId: sender.id,
      senderName: sender.name,
      createdAt: this.clock(),
      // A folder is always a zip, whatever its sender labelled it, so it downloads as one.
      attachment: folder
        ? {
            ...file,
            name: file.name.endsWith(".zip") ? file.name : `${file.name}.zip`,
            mimeType: "application/zip",
            folder: { files: folder.files.length },
            status: live ? "live" : "uploading",
          }
        : { ...file, status: live ? "live" : "uploading", ...(thumb && isMedia(file.mimeType) && { thumb }), ...(ratio && isMedia(file.mimeType) && { ratio }) },
      ...this.replyTo(replyToId, chatId),
      ...(albumId && { albumId }),
      ...(albumId && place?.albumCount !== undefined && place.albumIndex !== undefined && place.albumIndex < place.albumCount && { albumCount: place.albumCount, albumIndex: place.albumIndex }),
    };
    this.insert(message);
    if (folder) this.db.prepare("INSERT INTO folder_lists (message_id, files) VALUES (?, ?)").run(message.id, JSON.stringify(folder.files));
    this.broadcast({ type: "message:created", message }, chatId);
    return message;
  }

  /**
   * Sends a copy of a message `sender` can see to `chatId`. A stored file is copied on disk, so
   * nothing is downloaded or uploaded again; a file still uploading or shared live from its
   * sender isn't here to copy, so it can't be forwarded.
   */
  async forward(sender: Device, messageId: string, chatId: string): Promise<Message> {
    const source = this.get(messageId);
    if (!source || !this.canSee(source.chatId, sender.id)) throw new HttpError(404, "Message not found");
    this.assertCanPost(chatId, sender.id);
    const { attachment } = source;
    if (source.removed) throw new HttpError(409, "This file was removed to free up space, so it can't be forwarded");
    if (attachment && attachment.status !== "ready") throw new HttpError(409, "This file isn't stored here, so it can't be forwarded");
    const message: Message = {
      id: randomUUID(),
      chatId,
      senderId: sender.id,
      senderName: sender.name,
      createdAt: this.clock(),
      ...(source.text !== undefined && { text: source.text }),
      ...(attachment && { attachment: { ...attachment } }),
    };
    if (attachment) {
      await copyFile(this.filePath(source.id), this.filePath(message.id));
      // The row's checksum is written below: insert() only carries the fields every message has.
    }
    this.insert(message);
    if (attachment) {
      this.db.prepare("UPDATE messages SET att_sha256 = ?, att_stored_at = ? WHERE id = ?").run(attachment.sha256 ?? null, Date.now(), message.id);
      if (attachment.folder) {
        this.db.prepare("INSERT INTO folder_lists (message_id, files) SELECT ?, files FROM folder_lists WHERE message_id = ?").run(message.id, source.id);
      }
    }
    const stored = this.get(message.id)!;
    this.broadcast({ type: "message:created", message: stored }, chatId);
    return stored;
  }

  /** What's in a shared folder, in the order of its bytes. */
  folderFiles(id: string): FolderFile[] {
    const row = this.db.prepare("SELECT files FROM folder_lists WHERE message_id = ?").get(id) as { files: string } | undefined;
    if (!row) throw new HttpError(422, "This folder can't be opened");
    return JSON.parse(row.files) as FolderFile[];
  }

  /** Streams an attachment to disk, hashing as bytes arrive. Memory use is bounded by stream buffers. */
  async receive(id: string, senderId: string, body: Readable, contentLength: number | undefined): Promise<{ sha256: string }> {
    const attachment = this.uploadable(id, senderId).attachment!;
    if (contentLength === undefined) throw new HttpError(411, "Content-Length is required");
    if (contentLength !== attachment.size) {
      throw new HttpError(400, `Content-Length ${contentLength} does not match declared size ${attachment.size}`);
    }
    // Refused before a byte is written when it would leave the disk too full to save the chats.
    await ensureRoom(this.filesDir, attachment.size);
    const message = this.uploadable(id, senderId);
    if (this.uploads.has(id)) throw new HttpError(409, "Attachment is already uploading");

    const upload: Upload = {
      chatId: message.chatId,
      controller: new AbortController(),
      progress: { lastAt: performance.now(), lastBytes: 0 },
    };
    this.uploads.set(id, upload);
    const hash = createHash("sha256");
    let received = 0;
    const meter = new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        received += chunk.length;
        if (received > attachment.size) return callback(new HttpError(400, "Body exceeds declared size"));
        hash.update(chunk);
        this.reportProgress(id, upload, received);
        callback(null, chunk);
      },
    });

    try {
      await pipeline(body, meter, createWriteStream(this.filePath(id), { highWaterMark: STREAM_CHUNK_BYTES }), {
        signal: upload.controller.signal,
      });
    } catch (err) {
      await this.fail(id);
      throw err instanceof HttpError ? err : new HttpError(400, "Upload interrupted");
    }
    if (received !== attachment.size) {
      await this.fail(id);
      throw new HttpError(400, "Upload incomplete");
    }
    upload.receivedHash = hash.digest("hex");
    this.reportProgress(id, upload, received, true);
    return { sha256: upload.receivedHash };
  }

  /**
   * The sender submits the SHA-256 it computed from the original file. Only a
   * match makes the attachment downloadable, proving the host holds exactly the sender's bytes.
   */
  async verify(id: string, senderId: string, sha256: string): Promise<Message> {
    this.uploadable(id, senderId);
    const received = this.uploads.get(id)?.receivedHash;
    if (!received) throw new HttpError(409, "Attachment has not been fully uploaded");
    if (received !== sha256) {
      await this.fail(id);
      throw new HttpError(422, "Checksum mismatch");
    }
    this.uploads.delete(id);
    this.db.prepare("UPDATE messages SET att_status = 'ready', att_sha256 = ?, att_stored_at = ? WHERE id = ?").run(received, Date.now(), id);
    const message = this.emitUpdated(id);
    this.onFileStored(id);
    return message;
  }

  /** An attachment this device may read now (see isAvailable). */
  availableAttachment(id: string, deviceId: string): Attachment {
    const message = this.get(id);
    const attachment = message && this.canSee(message.chatId, deviceId) ? message.attachment : undefined;
    if (!attachment) throw new HttpError(404, "Attachment not found");
    if (attachment.status === "offline") throw new HttpError(410, "The sender went offline");
    if (!isAvailable(attachment)) throw new HttpError(409, `Attachment is ${attachment.status}`);
    return attachment;
  }

  /** Streams the stored file, or the inclusive byte range [start, end] of it. */
  openFile(id: string, range?: { start: number; end: number }) {
    return createReadStream(this.filePath(id), { highWaterMark: READ_CHUNK_BYTES, ...range });
  }

  /** A file that can't arrive after all: it shows as failed. */
  async failUpload(id: string): Promise<void> {
    await this.fail(id);
  }

  /** Send again: one of the sender's own files that didn't finish sending waits for its bytes once more. */
  retryUpload(id: string, senderId: string): void {
    const message = this.get(id);
    if (!message?.attachment || message.senderId !== senderId) throw new HttpError(404, "Attachment not found");
    if (message.attachment.status !== "failed") throw new HttpError(409, `Attachment is ${message.attachment.status}`);
    this.setStatus(id, "uploading");
  }

  /** The sender left, so its unfinished attachments (started or not) can't complete. */
  async failUploadsFrom(senderId: string): Promise<void> {
    const rows = this.db
      .prepare("SELECT id FROM messages WHERE sender_id = ? AND att_status = 'uploading'")
      .all(senderId) as { id: string }[];
    for (const { id } of rows) await this.fail(id);
  }

  /** Deletes a message for one device ("Delete for me"): it leaves that device's chat, and stays on everyone else's. */
  hide(id: string, deviceId: string): string {
    const message = this.get(id);
    if (!message || !this.canSee(message.chatId, deviceId)) throw new HttpError(404, "Message not found");
    this.db.prepare("INSERT INTO message_hides (device_id, message_id, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(deviceId, id, this.clock());
    return message.chatId;
  }

  /** A chat's messages this device deleted for itself in the last TRASH_KEEP_MS, oldest first, each with when. */
  trashed(chatId: string, deviceId: string): TrashedMessage[] {
    if (!this.canSee(chatId, deviceId)) throw new HttpError(404, "Chat not found");
    const rows = this.db
      .prepare(
        `SELECT m.*, h.at AS hidden_at FROM messages m JOIN message_hides h ON h.message_id = m.id
         WHERE h.device_id = ? AND m.chat_id = ? AND h.at >= ? ORDER BY m.created_at, m.rowid`,
      )
      .all(deviceId, chatId, this.clock() - TRASH_KEEP_MS) as unknown as (MessageRow & { hidden_at: number })[];
    return rows.map((row) => ({ message: toMessage(row), deletedAt: row.hidden_at }));
  }

  /** Puts a message this device deleted for itself back, while it's still in Deleted for me. */
  restore(id: string, deviceId: string): Message {
    const message = this.get(id);
    if (!message || !this.canSee(message.chatId, deviceId)) throw new HttpError(404, "Message not found");
    const put = this.db.prepare("DELETE FROM message_hides WHERE device_id = ? AND message_id = ? AND at >= ?").run(deviceId, id, this.clock() - TRASH_KEEP_MS);
    if (!put.changes) throw new HttpError(404, "Message not found");
    return this.reacted([message])[0]!;
  }

  /**
   * Another LANDrop says who there has seen Lounge messages. Kept only for one said by a device on this computer, and
   * never in a private chat. A viewer claiming to be this LANDrop (`self`) or a device here is refused: those read
   * here, and their reads are their own to tell. Returns the senders of the messages it kept a note for.
   */
  loungeSeen(notes: LoungeSeen["seen"], self: string): Set<string> {
    const senders = new Set<string>();
    const now = this.clock();
    for (const n of notes) {
      const message = this.get(n.messageId);
      if (!message || message.chatId !== GROUP_CHAT_ID || message.deleted || !message.senderId || !this.hasDevice(message.senderId)) continue;
      if (n.viewerId === self || this.hasDevice(n.viewerId)) continue;
      // The first time stays; a later name is how they're called now. Never in the future, whatever their clock says.
      const added = this.db
        .prepare(
          `INSERT INTO lounge_seen (message_id, viewer_id, viewer_name, at) VALUES (?, ?, ?, ?)
           ON CONFLICT (message_id, viewer_id) DO UPDATE SET viewer_name = excluded.viewer_name`,
        )
        .run(n.messageId, n.viewerId, n.viewerName, Math.max(Math.min(n.at, now), message.createdAt));
      if (added.changes) senders.add(message.senderId);
    }
    return senders;
  }

  /**
   * The other LANDrops' Lounge messages a device here has now read (up to `upTo`) and hasn't yet been said to have
   * seen: each is noted as said, so a device says it once. The newest 200 of the last week.
   */
  loungeSeenToTell(deviceId: string, upTo: number): string[] {
    const rows = this.db
      .prepare(
        `SELECT id FROM messages WHERE chat_id = ? AND deleted IS NULL AND created_at <= ? AND created_at > ?
           AND sender_id IS NOT NULL AND sender_id NOT IN (SELECT id FROM devices)
           AND id NOT IN (SELECT message_id FROM message_hides WHERE device_id = ?)
           AND id NOT IN (SELECT message_id FROM lounge_seen_told WHERE device_id = ?)
         ORDER BY created_at DESC LIMIT 200`,
      )
      .all(GROUP_CHAT_ID, upTo, this.clock() - LOUNGE_CATCH_UP_MS, deviceId, deviceId) as { id: string }[];
    const told = this.db.prepare("INSERT INTO lounge_seen_told (message_id, device_id) VALUES (?, ?) ON CONFLICT DO NOTHING");
    for (const r of rows) told.run(r.id, deviceId);
    return rows.map((r) => r.id);
  }

  /** Messages with who reacted to them, read with their page. */
  private reacted(messages: Message[]): Message[] {
    return withReactions(this.db, messages);
  }

  /** Who reacted to a message with what, oldest first. */
  reactionsOf(id: string): Reaction[] {
    return reactionsFor(this.db, [id]).get(id) ?? [];
  }

  /**
   * A device's reaction to a message in a chat it's in (null takes it back), replacing any it had: its chat hears who
   * reacted now. `changed` is false when it already was so.
   */
  react(device: Device, id: string, emoji: string | null): { message: Message; changed: boolean; at: number } {
    const message = this.get(id);
    if (!message || !this.canSee(message.chatId, device.id)) throw new HttpError(404, "Message not found");
    if (!reactable(message)) throw new HttpError(409, "This message can't be reacted to");
    // Always later than their last, so it wins wherever it goes, even if this computer's clock went back.
    const at = Math.max(this.clock(), lastReactedAt(this.db, id, device.id) + 1);
    const changed = setReaction(this.db, id, device.id, emoji, at);
    if (changed) this.broadcast({ type: "message:reactions", chatId: message.chatId, messageId: id, reactions: this.reactionsOf(id) }, message.chatId);
    return { message, changed, at };
  }

  /**
   * Another LANDrop says who there reacted to Lounge messages. Only for a Lounge message here that can still be reacted
   * to; one claiming to be this LANDrop (`self`) or a device here is refused, as for who saw what. Returns those that
   * changed something, for the host app's notifications.
   */
  loungeReactions(notes: LoungeReaction[], self: string, nameOf: (id: string) => string | undefined): { message: Message; name: string; emoji: string | null }[] {
    const changed: { message: Message; name: string; emoji: string | null }[] = [];
    // A clock far ahead can't pin a reaction past every later change of mind.
    const latest = this.clock() + 86_400_000;
    for (const n of notes) {
      const message = this.get(n.messageId);
      if (!message || message.chatId !== GROUP_CHAT_ID || !reactable(message)) continue;
      if (n.by === self || this.hasDevice(n.by)) continue;
      const emoji = n.emoji ?? null;
      const name = nameOf(n.by) ?? n.name;
      if (!setReaction(this.db, n.messageId, n.by, emoji, Math.min(n.at, latest), name)) continue;
      this.broadcast({ type: "message:reactions", chatId: GROUP_CHAT_ID, messageId: n.messageId, reactions: this.reactionsOf(n.messageId) }, GROUP_CHAT_ID);
      changed.push({ message, name: name ?? "Someone", emoji });
    }
    return changed;
  }

  /**
   * The reactions to these Lounge messages as they go to another LANDrop catching up: this computer's own windows' as
   * this LANDrop (`self`, the newest of theirs), a browser's here by its device id, another LANDrop's as it said.
   */
  loungeReactionsOf(ids: string[], self: string): LoungeReaction[] {
    if (!ids.length) return [];
    const hostWindows = this.hostDevices();
    const out = new Map<string, LoungeReaction>();
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      const rows = this.db
        .prepare(`SELECT message_id AS messageId, by, emoji, at FROM reactions WHERE message_id IN (${part.map(() => "?").join(",")}) AND emoji IS NOT NULL`)
        .all(...part) as { messageId: string; by: string; emoji: string; at: number }[];
      for (const r of rows) {
        const by = hostWindows.has(r.by) ? self : r.by;
        const key = `${r.messageId} ${by}`;
        if ((out.get(key)?.at ?? -1) < r.at) out.set(key, { messageId: r.messageId, by, emoji: r.emoji, at: r.at });
      }
    }
    return [...out.values()];
  }

  /** Whether a message is in the Wi-Fi Lounge, where deleting is for the one deleting only. */
  inLounge(id: string): boolean {
    return this.get(id)?.chatId === GROUP_CHAT_ID;
  }

  /**
   * The Lounge kept here since `since`, the newest 200, oldest first: for another LANDrop catching up. Its files' cards
   * only for a LANDrop that knows them (`files`), so an older one still gets the words. `holder` is this LANDrop's id.
   */
  loungeSince(since: number, holder: string, files: boolean, identity?: Identity): LoungeMessage[] {
    // Deleted ones too, as signed deletions, so a LANDrop that was away hears of them.
    const rows = this.db
      .prepare(
        `SELECT * FROM (SELECT * FROM messages WHERE chat_id = ? AND created_at > ?
           AND (((text IS NOT NULL OR att_name IS NOT NULL) AND deleted IS NULL) OR (deleted = 1 AND (lounge_card IS NOT NULL OR edited_at IS NOT NULL)))
         ORDER BY created_at DESC LIMIT 200) ORDER BY created_at`,
      )
      .all(GROUP_CHAT_ID, since) as unknown as MessageRow[];
    const hostWindows = this.hostDevices();
    const local = (id: string) => this.hasDevice(id);
    return rows.map((row) => loungeOf(row, holder, hostWindows, local, identity)).filter((m): m is LoungeMessage => !!m && (files || !m.file));
  }

  /** A Lounge message as it goes to other LANDrops, or undefined if it can't go (yet): see loungeOf. */
  /** This computer's own Lounge messages said while away, still to be handed to the other LANDrops. */
  loungeWaiting(): Message[] {
    const rows = this.db.prepare("SELECT * FROM messages WHERE chat_id = ? AND lounge_waiting = 1 ORDER BY created_at").all(GROUP_CHAT_ID) as unknown as MessageRow[];
    return rows.map(toMessage);
  }

  /** One that waited went to the other LANDrops: its clock goes. */
  loungeSent(id: string): void {
    this.db.prepare("UPDATE messages SET lounge_waiting = NULL WHERE id = ?").run(id);
    this.emitUpdated(id);
  }

  loungeMessage(id: string, holder: string, identity?: Identity): LoungeMessage | undefined {
    const row = this.db.prepare("SELECT * FROM messages WHERE id = ? AND chat_id = ?").get(id, GROUP_CHAT_ID) as unknown as MessageRow | undefined;
    return row && loungeOf(row, holder, this.hostDevices(), (id) => this.hasDevice(id), identity);
  }

  /**
   * Its sender deletes their Lounge message for everyone: emptied here like any deleted message, its file gone, and
   * marked with when, which the signed deletion handed to the other LANDrops carries. Only the device that said it.
   */
  async deleteLounge(id: string, deviceId: string): Promise<Message> {
    const message = this.get(id);
    if (!message || message.chatId !== GROUP_CHAT_ID || message.deleted) throw new HttpError(404, "Message not found");
    if (message.senderId !== deviceId) throw new HttpError(403, "Only its sender can delete it for everyone");
    this.mayDeleteForEveryone(message);
    await this.wipeLounge(id, this.clock());
    return this.get(id)!;
  }

  /** Deleting for everyone is only for DELETE_FOR_EVERYONE_MS after sending; older ones can only be deleted for you. */
  private mayDeleteForEveryone(message: Message): void {
    if (message.chatId !== MINE_CHAT_ID && this.clock() - message.createdAt > DELETE_FOR_EVERYONE_MS) throw new HttpError(403, "Messages older than 2 days can only be deleted for you");
  }

  /** Empties a Lounge message for everyone, at `at`, stops any fetch of its file and removes its bytes. */
  private async wipeLounge(id: string, at: number, card?: string): Promise<void> {
    this.pulls.get(id)?.abort();
    this.uploads.get(id)?.controller.abort();
    this.uploads.delete(id);
    this.db
      .prepare(
        `UPDATE messages SET deleted = 1, removed_by = NULL, text = NULL, att_name = NULL, att_size = NULL, att_mime = NULL, att_status = NULL, att_sha256 = NULL,
         att_folder_files = NULL, reply_to_id = NULL, reply_sender_id = NULL, reply_sender_name = NULL, reply_preview = NULL, att_expires_at = NULL,
         lounge_holder = NULL, lounge_sha256 = NULL, att_thumb = NULL, att_wanted = NULL, lounge_stopped = NULL, edited_at = ?,
         lounge_card = COALESCE(?, lounge_card) WHERE id = ?`,
      )
      .run(at, card ?? null, id);
    this.broadcast({ type: "message:deleted", messageId: id, chatId: GROUP_CHAT_ID }, GROUP_CHAT_ID);
    await rm(this.filePath(id), { force: true });
    await rm(`${this.filePath(id)}.part`, { force: true });
  }

  /** This computer's own windows: what they say in the Lounge, the computer says, and they're nobody's guests. */
  hostDevices(): Set<string> {
    return new Set((this.db.prepare("SELECT id FROM devices WHERE machine = ?").all(HOST_MACHINE) as { id: string }[]).map((r) => r.id));
  }

  /** One of this LANDrop's own Lounge files that another LANDrop may fetch now: offered, not stopped, not ended. */
  loungeServable(id: string): Attachment {
    const row = this.db.prepare("SELECT * FROM messages WHERE id = ? AND chat_id = ? AND deleted IS NULL").get(id, GROUP_CHAT_ID) as unknown as MessageRow | undefined;
    const attachment = row && row.lounge_holder === null ? toMessage(row).attachment : undefined;
    if (!attachment || attachment.folder) throw new HttpError(404, "No such file");
    if (attachment.stopped || (attachment.expiresAt ?? Infinity) <= Date.now()) throw new HttpError(410, "No longer shared");
    if (!isAvailable(attachment)) throw new HttpError(409, "Not here yet");
    return attachment;
  }

  /** Its sender stops sharing their Lounge file: no other LANDrop can fetch it from now on. */
  stopSharing(id: string, deviceId: string): Message {
    const message = this.get(id);
    if (!message?.attachment || message.chatId !== GROUP_CHAT_ID) throw new HttpError(404, "Attachment not found");
    if (message.senderId !== deviceId) throw new HttpError(403, "Only its sender can stop sharing it");
    this.db.prepare("UPDATE messages SET lounge_stopped = 1 WHERE id = ?").run(id);
    return this.emitUpdated(id);
  }

  /**
   * Its sender shares their Lounge file again, after stopping it or once it ended, until they stop: the others can fetch
   * it once more. Only while it's still here.
   */
  shareAgain(id: string, deviceId: string): Message {
    const message = this.get(id);
    if (!message?.attachment || message.chatId !== GROUP_CHAT_ID || message.attachment.folder) throw new HttpError(404, "Attachment not found");
    if (message.senderId !== deviceId) throw new HttpError(403, "Only its sender can share it");
    if (message.attachment.status !== "ready") throw new HttpError(409, "It isn't on this AirVite any more");
    this.db.prepare("UPDATE messages SET lounge_stopped = NULL, att_expires_at = NULL WHERE id = ?").run(id);
    return this.emitUpdated(id);
  }

  /** Someone here asks for a Lounge file kept on another LANDrop: it's fetched now, or the moment its sender is back. */
  want(id: string, deviceId: string): { message: Message; holder: string } {
    const row = this.db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as unknown as MessageRow | undefined;
    if (!row || !this.canSee(row.chat_id, deviceId) || row.lounge_holder === null || row.deleted) throw new HttpError(404, "Attachment not found");
    const message = toMessage(row);
    const a = message.attachment!;
    if (a.status !== "ready" && (a.stopped || (a.expiresAt ?? Infinity) <= Date.now())) throw new HttpError(410, "No longer shared");
    if (a.status !== "remote") return { message, holder: row.lounge_holder };
    if (!a.wanted) {
      this.db.prepare("UPDATE messages SET att_wanted = 1 WHERE id = ?").run(id);
      return { message: this.emitUpdated(id), holder: row.lounge_holder };
    }
    return { message, holder: row.lounge_holder };
  }

  /**
   * Someone else's Lounge file not on this computer yet, that `deviceId` may see and its sender still shares: what it is
   * and which LANDrop holds it, so it can be read from there. Undefined for anything else.
   */
  loungeRemote(id: string, deviceId: string): { attachment: Attachment; holder: string } | undefined {
    const row = this.db.prepare("SELECT * FROM messages WHERE id = ? AND chat_id = ?").get(id, GROUP_CHAT_ID) as unknown as MessageRow | undefined;
    if (!row || row.lounge_holder === null || row.deleted || !this.canSee(row.chat_id, deviceId)) return undefined;
    const attachment = toMessage(row).attachment;
    if (!attachment || attachment.folder || attachment.status === "ready") return undefined;
    if (attachment.stopped || (attachment.expiresAt ?? Infinity) <= Date.now()) throw new HttpError(410, "No longer shared");
    return { attachment, holder: row.lounge_holder };
  }

  /** Lounge files someone here asked for that are kept on `holder`: fetched once it's back. */
  wantedFrom(holder: string): string[] {
    const rows = this.db
      .prepare("SELECT id FROM messages WHERE lounge_holder = ? AND att_status = 'remote' AND att_wanted = 1 AND deleted IS NULL AND lounge_stopped IS NULL")
      .all(holder) as { id: string }[];
    return rows.map((r) => r.id);
  }

  private readonly pulls = new Map<string, AbortController>();

  /**
   * Fetches a wanted Lounge file from the LANDrop at `url` that holds it, from where an earlier try stopped. It shows
   * as coming, with its progress, then ready; kept only if it matches the checksum its card gave. Cut short, it waits
   * for its sender again; refused (stopped or ended), it shows as no longer shared.
   */
  async pullLounge(id: string, url: string): Promise<void> {
    if (this.pulls.has(id)) return;
    const row = this.db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as unknown as MessageRow | undefined;
    if (!row || row.att_status !== "remote" || !row.att_wanted || row.deleted || row.lounge_stopped) return;
    const size = row.att_size!;
    const controller = new AbortController();
    this.pulls.set(id, controller);
    const part = `${this.filePath(id)}.part`;
    let start = (await stat(part).catch(() => undefined))?.size ?? 0;
    if (start > size) start = 0;
    // No room for the rest: left wanted as it is, fetched once there is, when its sender's heard from again.
    if (await ensureRoom(this.filesDir, size - start).then(() => false, () => true)) {
      this.pulls.delete(id);
      return;
    }
    this.setStatus(id, "uploading");
    const upload: Upload = { chatId: row.chat_id, controller, progress: { lastAt: performance.now(), lastBytes: start } };
    try {
      const res = await fetch(url + routes.loungeFile(id), {
        redirect: "error",
        headers: start > 0 ? { range: `bytes=${start}-` } : {},
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(24 * 3_600_000)]),
      });
      if (res.status === 404 || res.status === 410) {
        await rm(part, { force: true });
        this.db.prepare("UPDATE messages SET att_status = 'failed', lounge_stopped = 1, att_wanted = NULL WHERE id = ?").run(id);
        this.emitUpdated(id);
        return;
      }
      if (!res.ok || !res.body) throw new Error(`status ${res.status}`);
      // Asked for the rest but sent it all: start over.
      if (start > 0 && res.status !== 206) start = 0;
      let received = start;
      const meter = new Transform({
        transform: (chunk: Buffer, _encoding, callback) => {
          received += chunk.length;
          if (received > size) return callback(new Error("More than its card said"));
          this.reportProgress(id, upload, received);
          callback(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), meter, createWriteStream(part, { flags: start > 0 ? "a" : "w" }), {
        signal: controller.signal,
      });
      if (received !== size) throw new Error("Cut short");
      const hash = createHash("sha256");
      await pipeline(createReadStream(part), hash);
      const sha256 = hash.digest("hex");
      if (row.lounge_sha256 && sha256 !== row.lounge_sha256) {
        // Not what was shared: never kept. Asked for again, it starts from the beginning.
        await rm(part, { force: true });
        throw new Error("Checksum mismatch");
      }
      await rename(part, this.filePath(id));
      this.db
        .prepare("UPDATE messages SET att_status = 'ready', att_sha256 = ?, att_wanted = NULL, att_evicted = NULL, att_stored_at = ? WHERE id = ? AND att_status = 'uploading'")
        .run(sha256, Date.now(), id);
      this.emitUpdated(id);
      this.onFileStored(id);
    } catch {
      // Gone mid-way, or not there after all: it waits for its sender, and carries on from here when they're back.
      if (this.get(id)?.attachment?.status === "uploading") this.setStatus(id, "remote");
    } finally {
      this.pulls.delete(id);
    }
  }

  private setStatus(id: string, status: AttachmentStatus): void {
    this.db.prepare("UPDATE messages SET att_status = ? WHERE id = ?").run(status, id);
    this.emitUpdated(id);
  }

  /**
   * Auto-clean: forgets the Lounge's messages, and their files, from before `before`. The Lounge belongs to no one, so
   * this LANDrop keeps only what it's set to.
   */
  async cleanLounge(before: number): Promise<void> {
    const rows = this.db.prepare("SELECT id FROM messages WHERE chat_id = ? AND created_at < ?").all(GROUP_CHAT_ID, before) as { id: string }[];
    for (const { id } of rows) {
      this.pulls.get(id)?.abort();
      this.uploads.get(id)?.controller.abort();
      this.db.prepare("DELETE FROM message_hides WHERE message_id = ?").run(id);
      this.db.prepare("DELETE FROM messages WHERE id = ?").run(id);
      await rm(this.filePath(id), { force: true });
      await rm(`${this.filePath(id)}.part`, { force: true });
      this.broadcast({ type: "message:deleted", messageId: id, chatId: GROUP_CHAT_ID }, GROUP_CHAT_ID);
    }
  }

  /**
   * Keeps a Lounge message another LANDrop handed over, once; returns it if it's new here or changed. One claiming to be
   * from a device on this computer is refused: only that device, signed in here, speaks for it. A signed one is kept only
   * if its signature checks, and only its signer may change or delete it later (see loungeCardAllowed).
   */
  receiveLounge(m: LoungeMessage): Message | undefined {
    if (this.hasDevice(m.senderId)) return undefined;
    const row = this.db.prepare("SELECT chat_id, lounge_signer FROM messages WHERE id = ?").get(m.id) as { chat_id: string; lounge_signer: string | null } | undefined;
    // An id taken outside the Lounge is never the Lounge's to change.
    if (row && row.chat_id !== GROUP_CHAT_ID) return undefined;
    const signer = loungeSigner(m);
    const selfSigned = !!this.db.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND sender_id = ? AND lounge_signer = ?").get(GROUP_CHAT_ID, m.senderId, m.senderId);
    if (!loungeCardAllowed(m, signer, row && { signer: row.lounge_signer }, selfSigned)) return undefined;
    // Signed: the card as signed is kept with it, to pass on, whenever it's taken.
    const card = signer ? JSON.stringify(m) : undefined;
    const signed = (message: Message | undefined) => {
      if (message && card) this.db.prepare("UPDATE messages SET lounge_signer = ?, lounge_card = ? WHERE id = ?").run(signer as string, card, message.id);
      return message;
    };
    const kept = this.get(m.id);
    if (m.deleted) {
      if (kept?.deleted) return undefined;
      if (kept) {
        if (kept.senderId !== m.senderId) return undefined;
        void this.wipeLounge(m.id, Math.min(m.editedAt ?? this.clock(), this.clock()), card).catch(() => {});
        return this.get(m.id);
      }
      // Deleted before it got here: remembered as deleted, so it can't turn up later.
      this.insert({ id: m.id, chatId: GROUP_CHAT_ID, senderId: m.senderId, senderName: m.senderName, createdAt: Math.min(m.createdAt, this.clock()) });
      this.db.prepare("UPDATE messages SET deleted = 1, edited_at = ? WHERE id = ?").run(Math.min(m.editedAt ?? this.clock(), this.clock()), m.id);
      return signed(this.get(m.id));
    }
    return signed(this.takeLounge(m, kept));
  }

  /** Keeps or applies a Lounge card that may be kept (receiveLounge): what changed here, if anything. */
  private takeLounge(m: LoungeMessage, kept: Message | undefined): Message | undefined {
    if (kept && m.file) {
      const a = kept.attachment;
      if (kept.senderId !== m.senderId || !a || a.status === "ready") return undefined;
      // Shared again, or for longer: one not here yet can be fetched once more, until its new end.
      if (!m.stopped) {
        if (!a.stopped && a.expiresAt === m.file.expiresAt) return undefined;
        this.db
          .prepare("UPDATE messages SET att_status = 'remote', lounge_stopped = NULL, att_expires_at = ? WHERE id = ?")
          .run(m.file.expiresAt ?? null, m.id);
        return this.emitUpdated(m.id);
      }
      // Its sender stopped sharing it: one not fetched yet never will be. One already here stays.
      if (a.stopped) return undefined;
      this.pulls.get(m.id)?.abort();
      this.db.prepare("UPDATE messages SET att_status = 'failed', lounge_stopped = 1, att_wanted = NULL WHERE id = ?").run(m.id);
      void rm(`${this.filePath(m.id)}.part`, { force: true });
      return this.emitUpdated(m.id);
    }
    if (m.file) {
      if (m.stopped) return undefined;
      const message: Message = {
        id: m.id,
        chatId: GROUP_CHAT_ID,
        senderId: m.senderId,
        senderName: m.senderName,
        createdAt: Math.min(m.createdAt, this.clock()),
        attachment: { name: m.file.name, size: m.file.size, mimeType: m.file.mimeType || "application/octet-stream", status: "remote" },
        ...(m.replyTo && { replyTo: m.replyTo }),
      };
      this.insert(message);
      this.db
        .prepare("UPDATE messages SET lounge_holder = ?, lounge_sha256 = ?, att_expires_at = ?, att_thumb = ?, att_wanted = ? WHERE id = ?")
        .run(m.file.holder, m.file.sha256 ?? null, m.file.expiresAt ?? null, m.file.thumb ?? null, fetchedAtOnce(m.file) ? 1 : null, m.id);
      const stored = this.get(m.id)!;
      this.broadcast({ type: "message:created", message: stored }, GROUP_CHAT_ID);
      return stored;
    }
    if (kept) {
      // Already here: newer words from the same sender replace the old ones. Anyone else's say is ignored.
      if (!m.text || !m.editedAt || kept.senderId !== m.senderId || kept.deleted || kept.chatId !== GROUP_CHAT_ID || (kept.editedAt ?? 0) >= m.editedAt) return undefined;
      return this.setText(kept, m.text, Math.min(m.editedAt, this.clock()));
    }
    const message: Message = {
      id: m.id,
      chatId: GROUP_CHAT_ID,
      senderId: m.senderId,
      senderName: m.senderName,
      // Never in the future, whatever its clock says, so it can't sit below everything said after it.
      createdAt: Math.min(m.createdAt, this.clock()),
      text: m.text!,
      ...(m.replyTo && { replyTo: m.replyTo }),
    };
    this.insert(message);
    this.broadcast({ type: "message:created", message }, GROUP_CHAT_ID);
    return message;
  }

  /** Its sender changes what a text message says; everyone in the chat sees the new words, marked edited. */
  edit(id: string, deviceId: string, text: string): Message {
    const message = this.get(id);
    if (!message || !this.canSee(message.chatId, deviceId)) throw new HttpError(404, "Message not found");
    if (message.senderId !== deviceId) throw new HttpError(403, "You can only edit your own messages");
    if (message.deleted || message.text === undefined || message.attachment || message.removed) throw new HttpError(409, "Only text messages can be edited");
    return this.setText(message, text, this.clock());
  }

  private setText(message: Message, text: string, at: number): Message {
    this.db.prepare("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?").run(text, at, message.id);
    const edited: Message = { ...message, text, editedAt: at };
    this.broadcast({ type: "message:updated", message: edited }, message.chatId);
    return edited;
  }

  /**
   * Removes a message (and its file) for everyone. Senders may remove their own; the host may
   * also remove anyone's in the group, but never in private chats it isn't part of.
   */
  async remove(id: string, deviceId: string, isHost: boolean): Promise<string> {
    const message = this.get(id);
    if (!message || !this.canSee(message.chatId, deviceId)) throw new HttpError(404, "Message not found");
    const moderating = isHost && this.members(message.chatId) === "everyone";
    if (message.senderId !== deviceId && !moderating) throw new HttpError(403, "You can only remove your own messages");
    this.mayDeleteForEveryone(message);
    this.uploads.get(id)?.controller.abort();
    this.uploads.delete(id);
    this.db
      .prepare(
        `UPDATE messages SET deleted = 1, removed_by = NULL, text = NULL, att_name = NULL, att_size = NULL, att_mime = NULL, att_status = NULL, att_sha256 = NULL,
         att_folder_files = NULL, reply_to_id = NULL, reply_sender_id = NULL, reply_sender_name = NULL, reply_preview = NULL WHERE id = ?`,
      )
      .run(id);
    await rm(this.filePath(id), { force: true });
    this.broadcast({ type: "message:deleted", messageId: id, chatId: message.chatId }, message.chatId);
    return message.chatId;
  }

  // ---------- Storage ----------

  /**
   * How many files, and how many bytes, are stored here for each chat `deviceId` is in, counting only those sent before
   * `before` if given. Files streamed from their sender aren't stored here, so they don't count.
   */
  storedByChat(deviceId: string, before = Number.MAX_SAFE_INTEGER): { chatId: string; files: number; bytes: number }[] {
    const rows = this.db
      .prepare(
        `SELECT chat_id AS chatId, COUNT(*) AS files, SUM(att_size) AS bytes FROM messages
         WHERE att_status = 'ready' AND created_at < ? GROUP BY chat_id`,
      )
      .all(before) as { chatId: string; files: number; bytes: number }[];
    return rows.filter((r) => this.canSee(r.chatId, deviceId));
  }

  /** The files stored for one chat `deviceId` is in, biggest first. */
  storedFiles(chatId: string, deviceId: string, limit: number): StorageFile[] {
    if (!this.canSee(chatId, deviceId)) throw new HttpError(404, "Chat not found");
    return this.db
      .prepare(
        `SELECT id AS messageId, att_name AS name, att_mime AS mimeType, att_size AS size, created_at AS createdAt, sender_id AS senderId
         FROM messages WHERE chat_id = ? AND att_status = 'ready' ORDER BY att_size DESC LIMIT ?`,
      )
      .all(chatId, limit) as unknown as StorageFile[];
  }

  /**
   * The oldest `limit` files stored in chats `deviceId` is in that were sent before `before`, with their sizes. Only the
   * chats it could be in are read (as history does), so a big LANDrop doesn't load every row to keep a few.
   */
  storedBefore(deviceId: string, before: number, limit: number): { id: string; size: number }[] {
    const rows = this.db
      .prepare(
        `SELECT id, chat_id AS chatId, att_size AS size FROM messages
         WHERE att_status = 'ready' AND created_at < ?
           AND (chat_id = 'group' OR chat_id LIKE ? OR chat_id IN (SELECT group_id FROM group_members WHERE device_id = ?))
         ORDER BY created_at, rowid LIMIT ?`,
      )
      .all(before, `%${deviceId}%`, deviceId, limit) as { id: string; chatId: string; size: number }[];
    return rows.filter((r) => this.canSee(r.chatId, deviceId)).map(({ id, size }) => ({ id, size }));
  }

  /** The type of a file kept here, by its message id, so measuring the files folder can say which are photos and videos. */
  storedType(id: string): string | undefined {
    return (this.db.prepare("SELECT att_mime AS mime FROM messages WHERE id = ?").get(id) as { mime: string | null } | undefined)?.mime ?? undefined;
  }

  /**
   * Removes a stored file for everyone to free up space, leaving its message in the chat as "Photo removed by …". Only
   * the host's device calls this, and only for chats it is in; files that aren't stored here (streamed, failed, already
   * gone) are skipped. Returns the message as it is now and the bytes freed, or undefined. Nothing is broadcast: the
   * caller tells each chat once, after all its files are gone.
   */
  async removeFile(id: string, byDeviceId: string): Promise<{ message: Message; size: number } | undefined> {
    const message = this.get(id);
    if (!message || message.attachment?.status !== "ready" || !this.canSee(message.chatId, byDeviceId)) return undefined;
    this.db
      .prepare("UPDATE messages SET removed_by = ?, att_status = NULL, att_size = NULL, att_sha256 = NULL, att_folder_files = NULL WHERE id = ?")
      .run(byDeviceId, id);
    this.db.prepare("DELETE FROM folder_lists WHERE message_id = ?").run(id);
    await rm(this.filePath(id), { force: true });
    return { message: this.get(id)!, size: message.attachment.size };
  }

  /**
   * The stored photos, videos and zips counting toward the storage limit (countsTowardStorageCap): only those someone
   * else sent, in chats `viewer` (this computer's own window) is in, so the host's copy is a download from others.
   * Files `own` devices (this computer's windows) sent aren't counted, nor chats between guests that the host only
   * carries: those aren't its user's downloads. How many, and their bytes.
   */
  capTotal(viewer: string | undefined): { files: number; bytes: number } {
    const sees = this.capSees(viewer);
    let files = 0;
    let bytes = 0;
    // The kept totals of each chat (keepCapSizes): a few rows however many files are kept.
    for (const c of capSizes(this.db)) {
      if (!sees(c.chatId)) continue;
      files += c.files;
      bytes += c.bytes;
    }
    return { files, bytes };
  }

  /** Those files oldest first, read a few at a time as they're asked for. */
  *capOldest(viewer: string | undefined, own: Set<string>): Generator<{ id: string; chatId: string; size: number; receivedAt: number }> {
    const sees = this.capSees(viewer);
    for (const { id, chatId, size, receivedAt, senderId } of cappedOldest(this.db, HOST_CAP, "sender_id AS senderId")) {
      if (!own.has(senderId as string) && sees(chatId)) yield { id, chatId, size, receivedAt };
    }
  }

  /** One of those files, if `id` is one. */
  capFile(id: string, viewer: string | undefined, own: Set<string>): { id: string; chatId: string; size: number; receivedAt: number } | undefined {
    const row = this.db
      .prepare(`SELECT id, chat_id AS chatId, sender_id AS senderId, ${HOST_CAP.size("")} AS size, ${HOST_CAP.receivedAt("")} AS receivedAt FROM messages WHERE id = ? AND ${HOST_CAP.counted("")}`)
      .get(id) as { id: string; chatId: string; senderId: string; size: number; receivedAt: number } | undefined;
    if (!row || own.has(row.senderId) || !this.capSees(viewer)(row.chatId)) return undefined;
    return { id: row.id, chatId: row.chatId, size: row.size, receivedAt: row.receivedAt };
  }

  /** Whether a chat's files count for `viewer`: one it's in, or with none, the Lounge alone. Each chat asked once. */
  private capSees(viewer: string | undefined): (chatId: string) => boolean {
    const seen = new Map<string, boolean>();
    return (chatId) => {
      let sees = seen.get(chatId);
      if (sees === undefined) seen.set(chatId, (sees = viewer ? this.canSee(chatId, viewer) : this.members(chatId) === "everyone"));
      return sees;
    };
  }


  /** Every chat's pinned message: its file is never removed to stay within the storage limit. */
  pinnedIds(): Set<string> {
    const rows = this.db.prepare("SELECT pinned_message_id AS id FROM chat_meta WHERE pinned_message_id IS NOT NULL").all() as { id: string }[];
    return new Set(rows.map((r) => r.id));
  }

  /**
   * Removes a stored file to stay within the storage limit. A Lounge file fetched from another LANDrop goes back to
   * "remote", so it can be fetched again while its sender offers it; any other stays as "Removed to save space" (the
   * host's copy was the only one here). Returns the message as it is now, or undefined if it wasn't stored. Nothing is
   * broadcast: the caller tells each chat once.
   */
  async evictFile(id: string, byDeviceId: string): Promise<Message | undefined> {
    const row = this.db.prepare("SELECT att_status, lounge_holder FROM messages WHERE id = ?").get(id) as { att_status: string | null; lounge_holder: string | null } | undefined;
    if (row?.att_status !== "ready") return undefined;
    if (row.lounge_holder !== null) {
      this.db.prepare("UPDATE messages SET att_status = 'remote', att_sha256 = NULL, att_wanted = NULL, att_evicted = 1 WHERE id = ?").run(id);
    } else {
      this.db
        .prepare("UPDATE messages SET removed_by = ?, removed_auto = 1, att_status = NULL, att_size = NULL, att_sha256 = NULL, att_folder_files = NULL WHERE id = ?")
        .run(byDeviceId, id);
      this.db.prepare("DELETE FROM folder_lists WHERE message_id = ?").run(id);
    }
    // Still open somewhere (Windows won't delete it then): left behind rather than failing; the message says it's gone.
    await rm(this.filePath(id), { force: true }).catch(() => {});
    return this.get(id);
  }

  /**
   * Remove old files: up to `limit` files due sent before `before`, oldest first. Only Lounge files fetched here from
   * another LANDrop are ever due: its holder keeps its copy, and this one goes back to being fetched on a tap. Every
   * other file stored here is the one copy its chat reads, so taking it would take it from everyone.
   */
  dueToClean(before: number, limit: number): string[] {
    const rows = this.db
      .prepare(`SELECT id FROM messages INDEXED BY messages_clean WHERE ${CLEAN_DUE} AND created_at < ? ORDER BY created_at LIMIT ?`)
      .all(before, limit) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** A Lounge file asked for that's bigger than the whole storage limit: not fetched, and no longer waited for. */
  refuseLounge(id: string): void {
    this.db.prepare("UPDATE messages SET att_wanted = NULL WHERE id = ?").run(id);
    this.emitUpdated(id);
  }

  /**
   * A live file's sender left: it can't be read any more, but stays in the chat, marked offline, so
   * everyone sees what it was and its sender can share it again. With `senderId`, only if that device
   * sent it. Returns the message, if it was live.
   */
  takeOffline(id: string, senderId?: string): Message | undefined {
    return this.setLive(id, "live", "offline", senderId);
  }

  /** The sender shares an offline file again, from a tab that holds it. `again` is false if it was still live. */
  rehost(id: string, senderId: string): { message: Message; again: boolean } {
    const message = this.get(id);
    if (!message?.attachment) throw new HttpError(404, "Message not found");
    if (message.senderId !== senderId) throw new HttpError(403, "Only its sender can share it again");
    if (message.attachment.folder) throw new HttpError(409, "Send the folder again to share it");
    if (message.attachment.status !== "offline" && message.attachment.status !== "live") throw new HttpError(409, "This file isn't streamed");
    const back = this.bringBack(id);
    return { message: back ?? message, again: !!back };
  }

  /** An offline file is live again: the tab that left with it came back. Returns the message, if it was offline. */
  bringBack(id: string, senderId?: string): Message | undefined {
    return this.setLive(id, "offline", "live", senderId);
  }

  private setLive(id: string, from: "live" | "offline", to: "live" | "offline", senderId?: string): Message | undefined {
    const message = this.get(id);
    if (message?.attachment?.status !== from || (senderId !== undefined && message.senderId !== senderId)) return undefined;
    this.db.prepare("UPDATE messages SET att_status = ? WHERE id = ?").run(to, id);
    const updated = { ...message, attachment: { ...message.attachment, status: to } };
    this.broadcast({ type: "message:updated", message: updated }, message.chatId);
    return updated;
  }

  /** After a restart: live files from this computer's tabs are offline. */
  private forgetLiveFiles(): void {
    this.db.prepare("UPDATE messages SET att_status = 'offline' WHERE att_status = 'live'").run();
  }

  // ---------- Groups ----------

  /**
   * Whether this computer has the Wi-Fi Lounge now (Settings → Wi-Fi Lounge), set by its server. Off, the Lounge is no
   * chat here: nobody sees it, finds it, hears of it or posts to it.
   */
  loungeOn: () => boolean = () => true;

  /** Who is in a chat: "everyone" for the LANDrop group, device ids for a private chat or group, undefined if there's no such chat. */
  members(chatId: string): "everyone" | string[] | undefined {
    if (chatId === GROUP_CHAT_ID && !this.loungeOn()) return undefined;
    if (!isGroupId(chatId)) return chatMembers(chatId);
    const rows = this.db.prepare("SELECT device_id FROM group_members WHERE group_id = ?").all(chatId) as { device_id: string }[];
    return rows.length ? rows.map((r) => r.device_id) : undefined;
  }

  // ---------- Pinned message and name ----------

  private metaOf(chatId: string): ChatMeta {
    const row = this.db.prepare("SELECT pinned_message_id AS pinned, name FROM chat_meta WHERE chat_id = ?").get(chatId) as
      | { pinned: string | null; name: string | null }
      | undefined;
    return { chatId, ...(row?.pinned && { pinnedMessageId: row.pinned }), ...(row?.name && { name: row.name }) };
  }

  /** The pinned message and name of every chat a device is in that has either. */
  metaFor(deviceId: string): ChatMeta[] {
    const rows = this.db.prepare("SELECT chat_id FROM chat_meta").all() as { chat_id: string }[];
    return rows
      .map((r) => r.chat_id)
      .filter((id) => {
        const members = this.members(id);
        return members === "everyone" || !!members?.includes(deviceId);
      })
      .map((id) => this.metaOf(id));
  }

  /** Any member may pin or unpin a message, or name the LANDrop group; everyone in the chat sees it. */
  updateMeta(chatId: string, deviceId: string, change: UpdateChatMetaRequest): ChatMeta {
    const members = this.members(chatId);
    if (members !== "everyone" && !members?.includes(deviceId)) throw new HttpError(404, "Chat not found");
    if (change.name !== undefined && chatId !== GROUP_CHAT_ID) throw new HttpError(400, "Only the AirVite group is named here");
    if (change.pinnedMessageId && this.get(change.pinnedMessageId)?.chatId !== chatId) throw new HttpError(404, "Message not found");
    const current = this.metaOf(chatId);
    const pinned = change.pinnedMessageId === undefined ? current.pinnedMessageId : change.pinnedMessageId;
    const name = change.name === undefined ? current.name : change.name || undefined;
    this.db
      .prepare(
        `INSERT INTO chat_meta (chat_id, pinned_message_id, name) VALUES (?, ?, ?)
         ON CONFLICT (chat_id) DO UPDATE SET pinned_message_id = excluded.pinned_message_id, name = excluded.name`,
      )
      .run(chatId, pinned ?? null, name ?? null);
    const meta = this.metaOf(chatId);
    this.broadcast({ type: "chat:meta", meta }, chatId);
    return meta;
  }

  /** The groups a device is in. */
  groupsOf(deviceId: string): Group[] {
    const ids = this.db.prepare("SELECT group_id FROM group_members WHERE device_id = ?").all(deviceId) as { group_id: string }[];
    return ids.map((r) => this.group(r.group_id)!);
  }

  createGroup(creatorId: string, name: string, memberIds: string[], icon?: string): Group {
    const members = this.knownDevices([creatorId, ...memberIds]);
    if (members.length < 2) throw new HttpError(400, "Choose at least one other device");
    const id = `grp:${randomBytes(16).toString("hex")}`;
    this.db.prepare("INSERT INTO groups (id, name, icon, created_by, created_at) VALUES (?, ?, ?, ?, ?)").run(id, name, icon ?? null, creatorId, Date.now());
    const add = this.db.prepare("INSERT INTO group_members (group_id, device_id) VALUES (?, ?)");
    for (const member of members) add.run(id, member);
    const group = this.group(id)!;
    this.broadcast({ type: "group:updated", group }, id);
    return group;
  }

  /** Any member may rename a group, change its icon or add devices. Added devices see the group's messages from now on, not its history. */
  updateGroup(id: string, deviceId: string, change: { name?: string; icon?: string; addMembers?: string[] }): Group {
    const current = this.group(id);
    if (!current?.members.includes(deviceId)) throw new HttpError(404, "Group not found");
    if (change.name) this.db.prepare("UPDATE groups SET name = ? WHERE id = ?").run(change.name, id);
    if (change.icon) this.db.prepare("UPDATE groups SET icon = ? WHERE id = ?").run(change.icon, id);
    const added = this.knownDevices(change.addMembers ?? []).filter((m) => !current.members.includes(m));
    if (current.members.length + added.length > MAX_GROUP_MEMBERS) throw new HttpError(400, `A group can have up to ${MAX_GROUP_MEMBERS} devices`);
    const add = this.db.prepare("INSERT INTO group_members (group_id, device_id) VALUES (?, ?)");
    const clear = this.db.prepare("INSERT OR REPLACE INTO chat_clears (device_id, chat_id, cleared_at) VALUES (?, ?, ?)");
    const now = this.clock();
    for (const member of added) {
      add.run(id, member);
      clear.run(member, id, now);
    }
    const group = this.group(id)!;
    this.broadcast({ type: "group:updated", group }, id);
    return group;
  }

  /** A device leaves a group. The last one out deletes it, with its messages and files. */
  async leaveGroup(id: string, deviceId: string): Promise<void> {
    const current = this.group(id);
    if (!current?.members.includes(deviceId)) throw new HttpError(404, "Group not found");
    this.db.prepare("DELETE FROM group_members WHERE group_id = ? AND device_id = ?").run(id, deviceId);
    this.db.prepare("DELETE FROM chat_clears WHERE device_id = ? AND chat_id = ?").run(deviceId, id);
    this.broadcast({ type: "group:left", groupId: id }, id, [deviceId]);
    if (current.members.length > 1) {
      this.broadcast({ type: "group:updated", group: this.group(id)! }, id);
      return;
    }
    const files = this.db.prepare("SELECT id FROM messages WHERE chat_id = ? AND att_name IS NOT NULL").all(id) as { id: string }[];
    for (const { id: messageId } of files) {
      this.uploads.get(messageId)?.controller.abort();
      this.uploads.delete(messageId);
      await rm(this.filePath(messageId), { force: true });
    }
    this.db.prepare("DELETE FROM messages WHERE chat_id = ?").run(id);
    this.db.prepare("DELETE FROM chat_clears WHERE chat_id = ?").run(id);
    this.db.prepare("DELETE FROM chat_reads WHERE chat_id = ?").run(id);
    this.db.prepare("DELETE FROM groups WHERE id = ?").run(id);
  }

  groupName(id: string): string | undefined {
    return this.group(id)?.name;
  }

  private group(id: string): Group | undefined {
    const row = this.db.prepare("SELECT id, name, icon, created_by AS createdBy, created_at AS createdAt FROM groups WHERE id = ?").get(id) as
      | (Omit<Group, "members" | "icon"> & { icon: string | null })
      | undefined;
    if (!row) return undefined;
    const members = this.db.prepare("SELECT device_id FROM group_members WHERE group_id = ? ORDER BY device_id").all(id) as { device_id: string }[];
    const { icon, ...rest } = row;
    return { ...rest, ...(icon ? { icon } : {}), members: members.map((m) => m.device_id) };
  }

  /** The ids that belong to devices that have joined, without repeats. */
  private knownDevices(ids: string[]): string[] {
    const known = this.db.prepare("SELECT 1 FROM devices WHERE id = ?");
    return [...new Set(ids)].filter((id) => known.get(id));
  }

  // ---------- Internals ----------

  /**
   * Message and clear times, never the same twice: a message sent the same millisecond a chat was
   * cleared (or a device added to a group) must still count as after it.
   */
  private clock(): number {
    this.lastTime = Math.max(Date.now(), this.lastTime + 1);
    return this.lastTime;
  }

  /** Whether a device may read a chat: everyone may read the LANDrop group; only their members a private chat or group. */
  private canSee(chatId: string, deviceId: string): boolean {
    const members = this.members(chatId);
    return members === "everyone" || (members !== undefined && members.includes(deviceId));
  }

  private assertCanPost(chatId: string, deviceId: string): void {
    const members = this.members(chatId);
    if (members === "everyone") return;
    if (!members?.includes(deviceId)) throw new HttpError(403, "You are not in this chat");
    if (isGroupId(chatId)) return;
    const other = members[0] === deviceId ? members[1] : members[0];
    if (!this.db.prepare("SELECT 1 FROM devices WHERE id = ?").get(other)) throw new HttpError(404, "Unknown device");
  }

  private replyTo(replyToId: string | undefined, chatId: string): Pick<Message, "replyTo"> {
    if (!replyToId) return {};
    const original = this.get(replyToId);
    if (!original || original.chatId !== chatId) throw new HttpError(400, "The message you replied to no longer exists");
    const preview = original.text ?? `📄 ${original.attachment?.name ?? "Attachment"}`;
    return {
      replyTo: {
        id: original.id,
        senderId: original.senderId,
        senderName: original.senderName,
        preview: preview.slice(0, REPLY_PREVIEW_LENGTH),
      },
    };
  }

  private uploadable(id: string, senderId: string): Message {
    const message = this.get(id);
    if (!message?.attachment) throw new HttpError(404, "Attachment not found");
    if (message.senderId !== senderId) throw new HttpError(403, "Only the sender can upload this attachment");
    if (message.attachment.status !== "uploading") throw new HttpError(409, `Attachment is ${message.attachment.status}`);
    return message;
  }

  private async fail(id: string): Promise<void> {
    const upload = this.uploads.get(id);
    this.uploads.delete(id);
    upload?.controller.abort();
    const result = this.db.prepare("UPDATE messages SET att_status = 'failed' WHERE id = ? AND att_status = 'uploading'").run(id);
    await rm(this.filePath(id), { force: true });
    if (result.changes > 0) this.emitUpdated(id);
  }

  /** Uploads can't survive a restart: mark them failed and drop partial files. */
  private async failInterruptedUploads(): Promise<void> {
    // A Lounge file being fetched picks up where it stopped, once its sender is found again.
    this.db.exec("UPDATE messages SET att_status = 'remote' WHERE att_status = 'uploading' AND lounge_holder IS NOT NULL");
    const rows = this.db.prepare("SELECT id FROM messages WHERE att_status = 'uploading'").all() as { id: string }[];
    this.db.exec("UPDATE messages SET att_status = 'failed' WHERE att_status = 'uploading'");
    await Promise.all(rows.map((r) => rm(this.filePath(r.id), { force: true })));
  }

  private reportProgress(id: string, upload: Upload, bytes: number, force = false): void {
    const now = performance.now();
    const elapsedMs = now - upload.progress.lastAt;
    if (!force && elapsedMs < PROGRESS_INTERVAL_MS) return;
    const bytesPerSecond = elapsedMs > 0 ? ((bytes - upload.progress.lastBytes) * 1000) / elapsedMs : 0;
    upload.progress = { lastAt: now, lastBytes: bytes };
    this.broadcast({ type: "attachment:progress", messageId: id, bytesReceived: bytes, bytesPerSecond }, upload.chatId);
  }

  private insert(m: Message): void {
    this.db
      .prepare(
        `INSERT INTO messages (id, chat_id, sender_id, sender_name, created_at, text, att_name, att_size, att_mime, att_status,
                               att_folder_files, att_thumb, att_ratio, reply_to_id, reply_sender_id, reply_sender_name, reply_preview, album_id, album_count, album_index)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        m.id,
        m.chatId,
        m.senderId,
        m.senderName,
        m.createdAt,
        m.text ?? null,
        m.attachment?.name ?? null,
        m.attachment?.size ?? null,
        m.attachment?.mimeType ?? null,
        m.attachment?.status ?? null,
        m.attachment?.folder?.files ?? null,
        m.attachment?.thumb ?? null,
        m.attachment?.ratio ?? null,
        m.replyTo?.id ?? null,
        m.replyTo?.senderId ?? null,
        m.replyTo?.senderName ?? null,
        m.replyTo?.preview ?? null,
        m.albumId ?? null,
        m.albumCount ?? null,
        m.albumIndex ?? null,
      );
  }

  get(id: string): Message | undefined {
    const row = this.db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as unknown as MessageRow | undefined;
    return row && toMessage(row);
  }

  private emitUpdated(id: string): Message {
    const message = this.get(id)!;
    this.broadcast({ type: "message:updated", message }, message.chatId);
    return message;
  }

  private filePath(id: string): string {
    return join(this.filesDir, id);
  }

  /** Where a stored file is on this computer, to make its thumbnail. */
  storedPath(id: string): string {
    return this.filePath(id);
  }

  /**
   * Developer mode's test data (test-data.ts), with this computer's window as the other side of every chat; and out
   * again. Returns how many messages were added.
   */
  async fillTestData(): Promise<number> {
    const self = this.hostDevice();
    if (!self) throw new HttpError(409, "Open AirVite's window on this computer first");
    return fillTestData(this.db, this.filesDir, { id: self, name: this.deviceName(self) ?? "This laptop" });
  }

  removeTestData(): Promise<void> {
    return removeTestData(this.db, this.filesDir);
  }
}

/** How many of another Wi-Fi's Lounge messages its read-only view shows: the newest. */
const PAST_LOUNGE_LIMIT = 1000;
/** Every column toMessage reads, so a history from an older version (some never added) reads them as empty. */
const MESSAGE_COLUMNS: (keyof MessageRow)[] = [
  "text", "att_name", "att_size", "att_mime", "att_status", "att_sha256", "att_folder_files", "reply_to_id", "reply_sender_id",
  "reply_sender_name", "reply_preview", "deleted", "removed_by", "edited_at", "att_expires_at", "lounge_holder", "lounge_sha256",
  "att_thumb", "att_ratio", "att_wanted", "lounge_stopped", "lounge_waiting", "album_id", "album_count", "album_index",
];

/**
 * Another Wi-Fi's Lounge, read straight from its history file without opening it for use: the newest messages,
 * oldest first, minus those this computer deleted for itself or cleared. `mine` are this computer's own windows
 * there. Its files can't be fetched from here: each shows as no longer offered. Undefined when the file is missing
 * or can't be read.
 */
/**
 * Words for another Wi-Fi's Lounge, said by this computer while away from it: kept in that Wi-Fi's history, waiting, as
 * this computer's window there (one of `mine`); they go to the others the next time this computer is on that Wi-Fi.
 */
export function sayInPastLounge(dbFile: string, from: Device, text: string, replyToId?: string): Message {
  if (!existsSync(dbFile)) throw new HttpError(404, "No Lounge kept for that Wi-Fi");
  const db = openDatabase(dbFile);
  try {
    // A history not opened since an older AirVite gets the columns it's missing, as opening it would.
    setUpSchema(db);
    const mine = (db.prepare("SELECT id FROM devices WHERE machine = ? ORDER BY last_seen DESC").all(HOST_MACHINE) as { id: string }[]).map((r) => r.id);
    const senderId = mine.includes(from.id) ? from.id : mine[0];
    if (!senderId) throw new HttpError(409, "This computer never spoke in that Wi-Fi's Lounge");
    const quoted = replyToId
      ? (db.prepare("SELECT id, sender_id, sender_name, text FROM messages WHERE id = ? AND chat_id = ? AND deleted IS NULL").get(replyToId, GROUP_CHAT_ID) as
          | { id: string; sender_id: string; sender_name: string; text: string | null }
          | undefined)
      : undefined;
    const message: Message = {
      id: randomUUID(),
      chatId: GROUP_CHAT_ID,
      senderId,
      senderName: from.name,
      createdAt: Date.now(),
      text,
      ...(quoted && { replyTo: { id: quoted.id, senderId: quoted.sender_id, senderName: quoted.sender_name, preview: (quoted.text ?? "").slice(0, REPLY_PREVIEW_LENGTH) } }),
      waiting: true,
    };
    db.prepare(
      `INSERT INTO messages (id, chat_id, sender_id, sender_name, created_at, text, reply_to_id, reply_sender_id, reply_sender_name, reply_preview, lounge_waiting)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    ).run(message.id, GROUP_CHAT_ID, senderId, from.name, message.createdAt, text, quoted?.id ?? null, quoted?.sender_id ?? null, quoted?.sender_name ?? null, message.replyTo?.preview ?? null);
    return message;
  } finally {
    db.close();
  }
}

export function readPastLounge(dbFile: string): { messages: Message[]; mine: string[] } | undefined {
  if (!existsSync(dbFile)) return undefined;
  let db: DatabaseSync | undefined;
  try {
    db = openDatabase(dbFile, { readOnly: true });
    // An older history may not know which windows were this computer's, or what they deleted: then nothing is left out.
    let mine: string[] = [];
    try {
      mine = (db.prepare("SELECT id FROM devices WHERE machine = ?").all(HOST_MACHINE) as { id: string }[]).map((r) => r.id);
    } catch {}
    const hidden = new Set<string>();
    let clearedAt = -1;
    if (mine.length) {
      const marks = mine.map(() => "?").join(",");
      try {
        for (const r of db.prepare(`SELECT message_id FROM message_hides WHERE device_id IN (${marks})`).all(...mine) as { message_id: string }[]) hidden.add(r.message_id);
      } catch {}
      try {
        const row = db.prepare(`SELECT MAX(cleared_at) AS at FROM chat_clears WHERE chat_id = ? AND device_id IN (${marks})`).get(GROUP_CHAT_ID, ...mine) as { at: number | null } | undefined;
        clearedAt = row?.at ?? -1;
      } catch {}
    }
    const rows = db
      .prepare("SELECT * FROM (SELECT *, rowid AS seq FROM messages WHERE chat_id = ? AND created_at > ? ORDER BY created_at DESC, rowid DESC LIMIT ?) ORDER BY created_at, seq")
      .all(GROUP_CHAT_ID, clearedAt, PAST_LOUNGE_LIMIT + hidden.size) as unknown as MessageRow[];
    const messages = rows
      .filter((row) => !hidden.has(row.id))
      .slice(-PAST_LOUNGE_LIMIT)
      .map((row) => {
        for (const column of MESSAGE_COLUMNS) if (row[column] === undefined) (row as unknown as Record<string, null>)[column] = null;
        const m = toMessage(row);
        if (!m.attachment) return m;
        // Kept on that Wi-Fi's devices, or in that history's folder: not to be fetched from here. Shown as ended.
        const { thumb: _thumb, wanted: _wanted, stopped: _stopped, ...a } = m.attachment;
        return { ...m, attachment: { ...a, status: "remote" as const, expiresAt: 1 } };
      });
    return { messages, mine };
  } catch {
    return undefined;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

function toMessage(row: MessageRow): Message {
  return {
    id: row.id,
    chatId: row.chat_id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    createdAt: row.created_at,
    ...(row.text !== null && { text: row.text }),
    ...(row.removed_by !== null &&
      row.att_name !== null && {
        removed: { by: row.removed_by, name: row.att_name, mimeType: row.att_mime ?? "application/octet-stream", ...(row.removed_auto && { auto: true as const }) },
      }),
    ...(row.att_name !== null && row.removed_by === null && {
      attachment: {
        name: row.att_name,
        size: row.att_size!,
        mimeType: row.att_mime!,
        status: row.att_status!,
        ...(row.att_sha256 !== null && { sha256: row.att_sha256 }),
        ...(row.att_folder_files !== null && { folder: { files: row.att_folder_files } }),
        ...(row.att_expires_at !== null && { expiresAt: row.att_expires_at }),
        ...(row.att_wanted && { wanted: true as const }),
        ...(row.lounge_stopped && { stopped: true as const }),
        ...(row.att_thumb !== null && { thumb: row.att_thumb }),
        ...(row.att_ratio !== null && { ratio: row.att_ratio }),
        ...(row.att_evicted && { evicted: true as const }),
        ...(row.lounge_holder !== null && { holder: row.lounge_holder }),
      },
    }),
    ...(row.reply_to_id !== null && {
      replyTo: {
        id: row.reply_to_id,
        ...(row.reply_sender_id !== null && { senderId: row.reply_sender_id }),
        senderName: row.reply_sender_name!,
        preview: row.reply_preview!,
      },
    }),
    ...(row.album_id !== null && { albumId: row.album_id }),
    ...(row.album_id !== null && row.album_count !== null && row.album_index !== null && { albumCount: row.album_count, albumIndex: row.album_index }),
    ...(row.deleted && { deleted: true as const }),
    ...(row.edited_at !== null && !row.deleted && { editedAt: row.edited_at }),
    ...(row.lounge_waiting && { waiting: true as const }),
  };
}

/** A shared clip as kept, the same in this store and the paired contacts'. */
export const CLIP_COLUMNS = "id, text, device_id AS deviceId, at, image_type AS imageType, image_size AS imageSize, image_sha256 AS imageSha256";
export interface ClipRow {
  id: string;
  text: string;
  deviceId: string;
  at: number;
  imageType: ClipPictureType | null;
  imageSize: number | null;
  imageSha256: string | null;
}
export function toClip({ imageType, imageSize, imageSha256, ...clip }: ClipRow): SharedClip {
  return { ...clip, ...(imageType && { image: { mimeType: imageType, size: imageSize ?? 0, sha256: imageSha256 ?? "" } }) };
}

/** What an image really is, from its first bytes: JPEG, PNG or WebP, else undefined. */
export function imageType(data: Buffer): string | undefined {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data.length >= 12 && data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return undefined;
}

/**
 * A Lounge message as it goes to other LANDrops: its words and whom it answers, or its file's card, nothing of this
 * computer's. A file goes once it can be fetched (sent in full, or streaming from its sender), never a folder; the card
 * of one kept on another LANDrop names that one, and this LANDrop's own files name `holder`, its id. What this computer's
 * own windows (`hostWindows`) said goes as said by `holder`, so the others know it's this LANDrop and can open its chat.
 */
function loungeOf(row: MessageRow, holder: string, hostWindows: ReadonlySet<string>, local: (id: string) => boolean, identity?: Identity): LoungeMessage | undefined {
  // Developer mode's made-up messages stay on this computer.
  if (isTestMessage(row.id)) return undefined;
  // Signed by another LANDrop: passed on exactly as signed, so every LANDrop can check it.
  if (row.lounge_card !== null) {
    try {
      return JSON.parse(row.lounge_card) as LoungeMessage;
    } catch {
      return undefined;
    }
  }
  const m = toMessage(row);
  // Said on this computer (its windows or its guests): signed by it as it goes. Anyone else's goes as it came, unsigned.
  const ours = !!m.senderId && local(m.senderId);
  const sign = (card: LoungeMessage) => (ours && identity ? signLounge(identity, card) : card);
  const base = {
    id: m.id,
    senderId: m.senderId && hostWindows.has(m.senderId) ? holder : m.senderId,
    senderName: m.senderName,
    createdAt: m.createdAt,
  };
  if (m.deleted) {
    // Only a signed deletion goes: one nobody can check would be refused, or taken for words by an older LANDrop.
    if (!ours || !identity || row.edited_at === null) return undefined;
    return sign({ ...base, text: LOUNGE_DELETED_TEXT, editedAt: row.edited_at, deleted: true });
  }
  const said = { ...base, ...(m.replyTo && { replyTo: { ...m.replyTo, preview: m.replyTo.preview.slice(0, 200) } }) };
  const a = m.attachment;
  if (!a) return m.text ? sign({ ...said, text: m.text, ...(m.editedAt && { editedAt: m.editedAt }) }) : undefined;
  if (a.folder) return undefined;
  const own = row.lounge_holder === null;
  if (own && a.status !== "ready" && a.status !== "live" && !a.stopped) return undefined;
  const sha256 = own ? row.att_sha256 : row.lounge_sha256;
  const expiresAt = a.expiresAt;
  return sign({
    ...said,
    file: { name: a.name, size: a.size, mimeType: a.mimeType, holder: row.lounge_holder ?? holder, ...(sha256 && { sha256 }), ...(expiresAt && { expiresAt }), ...(a.thumb && { thumb: a.thumb }) },
    ...(a.stopped && { stopped: true as const }),
  });
}

/**
 * Whether a Lounge card may be kept, the same rule as the Android app's (loungeCardAllowed in Lounge.kt). `signer` is
 * loungeSigner's answer; `kept` the copy already here, if any, and who signed it (null: nobody, it came from an older
 * LANDrop); `senderSelfSigned` whether its sender already signed one of their own messages here with their own key.
 * - A signature that doesn't check: refused.
 * - Signed by a key that isn't the sender's, for a sender known here to sign for themselves: refused (one LANDrop
 *   speaking for a phone or laptop that speaks for itself). A laptop signing for its browser guests is allowed.
 * - Already here and signed: any change or deletion only from that same signer.
 * - Already here unsigned: changed as before (same senderId), never deleted for everyone.
 * - Not here: kept; a deletion only when signed, and then remembered so the message can't turn up later.
 */
export function loungeCardAllowed(
  m: { senderId: string; deleted?: true },
  signer: string | undefined | false,
  kept: { signer: string | null } | undefined,
  senderSelfSigned: boolean,
): boolean {
  if (signer === false) return false;
  if (signer !== undefined && signer !== m.senderId && senderSelfSigned) return false;
  if (!kept) return !m.deleted || signer !== undefined;
  if (kept.signer !== null) return signer === kept.signer;
  return !m.deleted;
}

/** How many files this process has open, where the system says (macOS, Linux); "?" elsewhere. */
function openFiles(): number | "?" {
  try {
    return readdirSync("/dev/fd").length;
  } catch {
    return "?";
  }
}
