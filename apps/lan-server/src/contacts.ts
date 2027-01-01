import { copyFile, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { DEFAULT_STORAGE_CAP_BYTES, MAX_SHARED_CLIPS, STORAGE_CAP_CHOICES, type StorageCap, type ChatRead, type HistoryLog, type Message, type PairEvent, type PairedSettings, type PeerEvent, type PeerRoute, type PeerRouteSource, type Reaction, type SharedClip, type SharedPage, type SharedTab } from "@landrop/protocol";
import { chatCounts, keepChatCounts, kinds, type MessageColumns } from "./chat-counts.js";
import { capSizes, capTypeSql, cappedOldest, keepCapSizes, type CapColumns } from "./cap-sizes.js";
import { keepThumb, keepThumbs, keptThumb, thumbBytes, trimThumbs } from "./thumbs.js";
import { CLIP_COLUMNS, StoreDatabase, toClip, type ClipRow, type StorageProblem } from "./chat.js";
import { buildSearchIndex, keepSearchIndex, searchCount, searchIndexed, searchStep, type SearchColumns } from "./search-index.js";
import { exportPrivateKey, importIdentity, newIdentity, type Identity } from "./pair-crypto.js";
import type { PhoneGroup } from "./phone-groups.js";
import { dropTrashed, keepReactions, lastReactedAt, reactionsFor, setReaction, withReactions } from "./reactions.js";

/** A device this laptop's user paired with, as this laptop knows it. */
export interface PairedDevice {
  id: string;
  name: string;
  publicKey: string;
  /** Where it was when paired. Where it is now is the peer directory's to know (peers.ts). */
  url?: string;
  lastSeen?: number;
  unpaired?: true;
  repairedAt?: number;
  /** The id its own window draws its default face from. */
  face?: string;
  /** The version of its photo kept here, so it shows while it's away. */
  photoAt?: number;
  /** It's a phone (the Android app); a laptop has none. */
  kind?: "phone";
  /**
   * It has proved who it is when checked, and signed for what it received: from then on, an address that answers as
   * it without proof is someone else, and a delivery without its receipt didn't reach it.
   */
  proves?: true;
}

/** A history request this laptop made: how much has come of how much. */
/** Who may read an allowed history page by page, what they have already, and when they last read a page. */
export interface HistoryGrant {
  deviceId: string;
  wantFiles: boolean;
  have?: string[];
  at: number;
}

export interface HistoryAsked {
  requestId: string;
  wantFiles: boolean;
  got: number;
  total?: number;
  /** Read page by page: where the next page starts ("start" before the first). */
  cursor?: string;
}

/** Waits in order until the paired device has heard it. */
export type ContactsOutboxEvent = PeerEvent;

/** Nonces older than this can't be replayed anyway: requests that old are refused for their time. */
const NONCE_KEEP_MS = 5 * 60 * 1000;

function setUpContacts(db: DatabaseSync): void {
  const hadPeers = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'peers'").get();
  db.exec(`
    CREATE TABLE IF NOT EXISTS identity (private_key TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS paired (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, public_key TEXT NOT NULL, url TEXT, last_seen INTEGER,
      unpaired INTEGER NOT NULL DEFAULT 0, repaired_at INTEGER, face TEXT, photo_at INTEGER
    );
    -- Each side keeps its own copy. network is the Wi-Fi this laptop was on when the message reached its copy.
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, network TEXT NOT NULL, created_at INTEGER NOT NULL, json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_by_chat ON messages (chat_id, network, created_at);
    CREATE INDEX IF NOT EXISTS messages_by_chat_time ON messages (chat_id, created_at);
    CREATE TABLE IF NOT EXISTS deleted (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS pair_events (device_id TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS vouches (id TEXT PRIMARY KEY, vouch TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT NOT NULL, event TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL);
    -- How far each side has read each paired chat; "self" is this laptop.
    CREATE TABLE IF NOT EXISTS reads (chat_id TEXT NOT NULL, device_id TEXT NOT NULL, up_to INTEGER NOT NULL, PRIMARY KEY (chat_id, device_id));
    -- Each time a paired device copied one of this laptop's messages, for Message info.
    CREATE TABLE IF NOT EXISTS copies (message_id TEXT NOT NULL, device_id TEXT NOT NULL, at INTEGER NOT NULL);
    -- Clips paired devices shared with this laptop: only its own window sees them, never the Wi-Fi's guests.
    CREATE TABLE IF NOT EXISTS clips (id TEXT PRIMARY KEY, text TEXT NOT NULL, device_id TEXT NOT NULL, at INTEGER NOT NULL);
    -- Every request for a paired chat's history, either way, so the window can show its story later.
    CREATE TABLE IF NOT EXISTS history_log (request_id TEXT PRIMARY KEY, at INTEGER NOT NULL, json TEXT NOT NULL);
    -- The peer directory: every other LANDrop this laptop has found, by identity, and the addresses it was found at.
    -- Kept per machine, not per Wi-Fi: each route says which Wi-Fi it was found on.
    CREATE TABLE IF NOT EXISTS peers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, v INTEGER NOT NULL DEFAULT 0, avatar_at INTEGER, face TEXT,
      last_seen_at INTEGER, last_reached_at INTEGER, last_error TEXT
    );
    CREATE TABLE IF NOT EXISTS routes (
      peer_id TEXT NOT NULL, url TEXT NOT NULL, network TEXT NOT NULL, source TEXT NOT NULL, seen_at INTEGER NOT NULL, worked_at INTEGER,
      PRIMARY KEY (peer_id, url, network)
    );
  `);
  // Paired laptops' last addresses, kept before there was a directory, become its first routes.
  if (!hadPeers) {
    db.exec(`
      INSERT OR IGNORE INTO peers (id, name, avatar_at, face, last_seen_at) SELECT id, name, photo_at, face, last_seen FROM paired;
      INSERT OR IGNORE INTO routes (peer_id, url, network, source, seen_at)
        SELECT id, url, 'unknown', 'remembered', COALESCE(last_seen, 0) FROM paired WHERE url IS NOT NULL;
    `);
  }
  // Contacts kept before laptops told each other their faces.
  const pairedColumns = (db.prepare("PRAGMA table_info(paired)").all() as { name: string }[]).map((c) => c.name);
  if (!pairedColumns.includes("face")) db.exec("ALTER TABLE paired ADD COLUMN face TEXT");
  if (!pairedColumns.includes("photo_at")) db.exec("ALTER TABLE paired ADD COLUMN photo_at INTEGER");
  if (!pairedColumns.includes("kind")) db.exec("ALTER TABLE paired ADD COLUMN kind TEXT");
  if (!pairedColumns.includes("proves")) db.exec("ALTER TABLE paired ADD COLUMN proves INTEGER NOT NULL DEFAULT 0");
  // Paired devices' shared pictures whose bytes haven't come yet: fetched whenever their sharer is reachable, after a restart too.
  db.exec("CREATE TABLE IF NOT EXISTS pending_clips (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, at INTEGER NOT NULL, image_type TEXT NOT NULL, image_size INTEGER NOT NULL, image_sha256 TEXT NOT NULL)");
  // A shared picture: its kind, size and checksum; its bytes are kept in contacts/clips, under the clip's id.
  const clipColumns = (db.prepare("PRAGMA table_info(clips)").all() as { name: string }[]).map((c) => c.name);
  if (!clipColumns.includes("image_type")) db.exec("ALTER TABLE clips ADD COLUMN image_type TEXT");
  if (!clipColumns.includes("image_size")) db.exec("ALTER TABLE clips ADD COLUMN image_size INTEGER");
  if (!clipColumns.includes("image_sha256")) db.exec("ALTER TABLE clips ADD COLUMN image_sha256 TEXT");
  // Groups made on paired phones that this laptop was put in, by the phones' own group id (phone-groups.ts).
  db.exec("CREATE TABLE IF NOT EXISTS phone_groups (id TEXT PRIMARY KEY, json TEXT NOT NULL)");
  // Messages deleted for me, kept TRASH_KEEP_MS as they were (their files stay in place) so they can be put back.
  db.exec("CREATE TABLE IF NOT EXISTS trash (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, network TEXT NOT NULL, created_at INTEGER NOT NULL, json TEXT NOT NULL, at INTEGER NOT NULL)");
  // When the sender said it sent a message, if that was later than it got here: its word that it sent it covers that time.
  const vouchColumns = (db.prepare("PRAGMA table_info(vouches)").all() as { name: string }[]).map((c) => c.name);
  if (!vouchColumns.includes("sent_at")) db.exec("ALTER TABLE vouches ADD COLUMN sent_at INTEGER");
  // This laptop's own files streamed from where they are on it, as picked, rather than copied in: that place, and when
  // the file there was last changed, so one changed or moved since stops being shared rather than read as it is now.
  db.exec("CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, path TEXT NOT NULL, changed_at REAL NOT NULL)");
  // A chat info's Links are read through this, never the whole chat (its Media and Files: keepChatCounts).
  db.exec("CREATE INDEX IF NOT EXISTS messages_links ON messages (chat_id, created_at) WHERE json LIKE '%http%' OR json LIKE '%www.%'");
  // A big album opened is read on its own through this (page with `album`), never by walking its chat. Only valid JSON
  // is read for it, so a damaged row can never stop a write.
  db.exec(`CREATE INDEX IF NOT EXISTS messages_album ON messages (${ALBUM_OF}, created_at) WHERE ${ALBUM_OF} IS NOT NULL`);
  // Remove old files reads only what's due through this, oldest first, never every file (dueToClean).
  db.exec(`CREATE INDEX IF NOT EXISTS messages_clean ON messages (created_at) WHERE ${CLEAN_DUE}`);
  keepChatCounts(db, PAIRED_COLUMNS, { perDevice: false });
  keepThumbs(db, { gone: `${field("new.", "deleted")} IS 1 OR ${field("new.", "attachment.status")} IS NULL OR ${field("new.", "attachment.status")} = 'failed'`, watched: "json" });
  keepCapSizes(db, PAIRED_CAP);
  keepSearchIndex(db, PAIRED_SEARCH);
  // Who reacted to what: "self" is this laptop's user, "host" and "guest" the two sides of a guest's chat.
  keepReactions(db, { deleted: `${field("new.", "deleted")} IS 1`, watched: "json", trash: true });
}

/** A paired message's field, from its JSON; nothing from one that isn't JSON, rather than every write failing. */
const field = (r: string, path: string) => `json_extract(CASE WHEN json_valid(${r}json) THEN ${r}json END, '$.${path}')`;
/** A message's album, as its index (messages_album) and the album's reads say it: the same words, so one is found by the other. */
const ALBUM_OF = field("", "albumId");
/** How a paired chat keeps a message (as its JSON), for its kept counts (chat-counts.ts). */
const PAIRED_COLUMNS: MessageColumns = {
  deleted: (r) => `${field(r, "deleted")} IS 1`,
  status: (r) => field(r, "attachment.status"),
  mime: (r) => field(r, "attachment.mimeType"),
  size: (r) => field(r, "attachment.size"),
  folder: (r) => `${field(r, "attachment.folder")} IS NOT NULL`,
  text: (r) => field(r, "text"),
  watched: "chat_id, created_at, json",
};
const PAIRED_KINDS = kinds(PAIRED_COLUMNS);
/** How a paired chat keeps a message's words (in its JSON), for search in a chat (search-index.ts). */
const PAIRED_SEARCH: SearchColumns = {
  text: (r) => field(r, "text"),
  found: (r) => `${field(r, "deleted")} IS NOT 1`,
  watched: "json",
  chatIndex: "messages_by_chat_time",
};
/**
 * What Remove old files may take in paired chats: a file the other device sent, stored here. This laptop's own never
 * go: a pasted picture or a recording may have no copy but this one. The same words make its index (messages_clean).
 */
const CLEAN_DUE = `${field("", "attachment.status")} = 'ready' AND ${field("", "senderId")} != 'self' AND ${field("", "deleted")} IS NOT 1`;
/** What counts toward the storage limit in paired chats (capFiles): files stored here that the other device sent. */
const PAIRED_CAP: CapColumns = {
  counted: (r) =>
    `${field(r, "attachment.status")} = 'ready' AND ${field(r, "senderId")} != 'self' AND ${capTypeSql(field(r, "attachment.mimeType"), field(r, "attachment.name"))}`,
  notOwn: () => "1",
  size: (r) => field(r, "attachment.size"),
  receivedAt: (r) => `${r}created_at`,
  watched: "chat_id, created_at, json",
};

/**
 * The people this laptop paired with and everything said with them, kept apart from each Wi-Fi's history so it
 * follows the laptop to every network. Opened once by the host and kept open across Wi-Fi changes.
 */
export class ContactsStore {
  private constructor(
    private readonly db: StoreDatabase,
    private readonly self: Identity,
    /** Where paired chats' files are kept, one per message id. */
    readonly filesDir: string,
    /** Paired laptops' photos, one per device id. */
    private readonly photosDir: string,
    /** Pictures paired devices shared through the clipboard, one per clip id. */
    private readonly clipsDir: string,
  ) {}

  /** Whether every message from before search had its index is in it (search-index.ts); until then search reads the chat. */
  private searchReady = false;
  private closed = false;

  static async open(dataDir: string, onProblem?: (problem: StorageProblem) => void): Promise<ContactsStore> {
    const db = new StoreDatabase(dataDir, onProblem, { file: "contacts.db", schema: setUpContacts, dirs: ["contacts/files", "contacts/photos", "contacts/clips"] });
    const row = db.prepare("SELECT private_key FROM identity").get() as { private_key: string } | undefined;
    let self: Identity;
    if (row) self = importIdentity(row.private_key);
    else {
      self = newIdentity();
      db.prepare("INSERT INTO identity (private_key) VALUES (?)").run(exportPrivateKey(self.privateKey));
    }
    const store = new ContactsStore(db, self, join(dataDir, "contacts", "files"), join(dataDir, "contacts", "photos"), join(dataDir, "contacts", "clips"));
    // The messages from before search had its index are indexed in the background, a slice at a time.
    if (!(store.searchReady = searchIndexed(db)))
      buildSearchIndex(db, PAIRED_SEARCH, () => store.closed)
        .then((done) => void (store.searchReady = done))
        .catch((err) => !store.closed && console.error("AirVite couldn't index paired chats for search:", err));
    return store;
  }

  identity(): Identity {
    return this.self;
  }

  /** Many writes saved as one: all of them, or none. */
  transaction<T>(op: () => T): T {
    return this.db.transaction(op);
  }

  // ---------- Paired devices ----------

  paired(): PairedDevice[] {
    return (this.db.prepare("SELECT * FROM paired ORDER BY name").all() as unknown as Row[]).map(toDevice);
  }

  byId(id: string): PairedDevice | undefined {
    const row = this.db.prepare("SELECT * FROM paired WHERE id = ?").get(id) as Row | undefined;
    return row && toDevice(row);
  }

  /** Keeps a device just paired. The same device paired again carries on its chat, marked where it picked up. */
  add({ id, name, publicKey, url, kind }: { id: string; name: string; publicKey: string; url?: string; kind?: "phone" }): PairedDevice {
    const known = this.byId(id);
    this.db
      .prepare(
        `INSERT INTO paired (id, name, public_key, url, last_seen, kind) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, public_key = excluded.public_key, url = excluded.url,
           last_seen = excluded.last_seen, kind = excluded.kind, unpaired = 0, repaired_at = ?`,
      )
      .run(id, name, publicKey, url ?? null, Date.now(), kind ?? null, known ? Date.now() : null);
    if (!known || known.unpaired) this.logPairEvent(id, "paired");
    return this.byId(id)!;
  }

  private logPairEvent(id: string, kind: "paired" | "unpaired"): void {
    this.db.prepare("INSERT INTO pair_events (device_id, kind, at) VALUES (?, ?, ?)").run(id, kind, Date.now());
  }

  /** When this laptop paired and unpaired with a device, and each history request between them, oldest first: the chat shows them in its history. */
  pairEvents(id: string): PairEvent[] {
    const pairings = this.db.prepare("SELECT kind, at FROM pair_events WHERE device_id = ? ORDER BY rowid").all(id) as unknown as PairEvent[];
    const logs = (this.db.prepare("SELECT json FROM history_log WHERE json_extract(json, '$.deviceId') = ?").all(id) as { json: string }[])
      .map((row) => JSON.parse(row.json) as HistoryLog);
    return [...pairings, ...logs.map(historyEvent)].sort((a, b) => a.at - b.at);
  }

  // ---------- The peer directory ----------

  /** Every other LANDrop kept in the peer directory, with its routes. */
  knownPeers(): StoredPeer[] {
    const routes = new Map<string, PeerRoute[]>();
    for (const r of this.db.prepare("SELECT * FROM routes").all() as unknown as RouteRow[]) {
      const route: PeerRoute = { url: r.url, network: r.network, source: r.source as PeerRouteSource, seenAt: r.seen_at, ...(r.worked_at && { workedAt: r.worked_at }) };
      routes.set(r.peer_id, [...(routes.get(r.peer_id) ?? []), route]);
    }
    return (this.db.prepare("SELECT * FROM peers").all() as unknown as PeerRow[]).map((r) => ({
      id: r.id,
      name: r.name,
      v: r.v,
      ...(r.avatar_at && { avatarAt: r.avatar_at }),
      ...(r.face && { face: r.face }),
      ...(r.last_seen_at && { lastSeenAt: r.last_seen_at }),
      ...(r.last_reached_at && { lastReachedAt: r.last_reached_at }),
      ...(r.last_error && { lastError: r.last_error }),
      routes: routes.get(r.id) ?? [],
    }));
  }

  /** Forgets a peer and every address it was found at. */
  forgetPeer(id: string): void {
    this.db.prepare("DELETE FROM routes WHERE peer_id = ?").run(id);
    this.db.prepare("DELETE FROM peers WHERE id = ?").run(id);
  }

  /** Keeps what the directory knows of a peer now. Routes are only ever added or updated here, never removed. */
  keepPeer(p: StoredPeer): void {
    this.db
      .prepare(
        `INSERT INTO peers (id, name, v, avatar_at, face, last_seen_at, last_reached_at, last_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, v = excluded.v, avatar_at = excluded.avatar_at, face = excluded.face,
           last_seen_at = excluded.last_seen_at, last_reached_at = excluded.last_reached_at, last_error = excluded.last_error`,
      )
      .run(p.id, p.name, p.v, p.avatarAt ?? null, p.face ?? null, p.lastSeenAt ?? null, p.lastReachedAt ?? null, p.lastError ?? null);
    const route = this.db.prepare(
      `INSERT INTO routes (peer_id, url, network, source, seen_at, worked_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (peer_id, url, network) DO UPDATE SET source = excluded.source, seen_at = excluded.seen_at, worked_at = excluded.worked_at`,
    );
    for (const r of p.routes) route.run(p.id, r.url, r.network, r.source, r.seenAt, r.workedAt ?? null);
  }

  /** A phone paired before phones said so, now heard saying it is one. */
  /** It proved who it is: never again trusted without proof. */
  markProves(id: string): void {
    this.db.prepare("UPDATE paired SET proves = 1 WHERE id = ?").run(id);
  }

  /** Whether a paired device plays streamed files, as it last said (routes.health `streams`): only then may files to it stream. */
  playsStreams(id: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM settings WHERE key = ?").get(`streams:${id}`);
  }

  /** A paired device refused a group's news (an older AirVite): shown in the group picker, but not picked. */
  cantDoGroups(id: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM settings WHERE key = ?").get(`no_groups:${id}`);
  }

  /** Whether a device took a group's news, or refused it; or said it can be put in groups (routes.health `groups`). */
  setCanDoGroups(id: string, can: boolean): void {
    if (can) this.db.prepare("DELETE FROM settings WHERE key = ?").run(`no_groups:${id}`);
    else this.db.prepare("INSERT INTO settings (key, value) VALUES (?, '1') ON CONFLICT (key) DO NOTHING").run(`no_groups:${id}`);
  }

  /** What a paired device said, proving it's itself: one that stops saying so (an older app put back) gets copies again. */
  setPlaysStreams(id: string, on: boolean): boolean {
    if (on === this.playsStreams(id)) return false;
    if (on) this.db.prepare("INSERT INTO settings (key, value) VALUES (?, '1') ON CONFLICT (key) DO NOTHING").run(`streams:${id}`);
    else this.db.prepare("DELETE FROM settings WHERE key = ?").run(`streams:${id}`);
    return true;
  }

  markPhone(id: string): void {
    this.db.prepare("UPDATE paired SET kind = 'phone' WHERE id = ?").run(id);
  }

  rename(id: string, name: string): void {
    this.db.prepare("UPDATE paired SET name = ? WHERE id = ?").run(name, id);
  }

  /** Keeps the history readable and drops anything still waiting to go: nothing more is sent either way. */
  /** Keeps a paired laptop's photo, version `at`, so it shows while that laptop is away. */
  async keepPhoto(id: string, at: number, data: Buffer): Promise<void> {
    await writeFile(join(this.photosDir, id), data);
    this.db.prepare("UPDATE paired SET photo_at = ? WHERE id = ?").run(at, id);
  }

  async dropPhoto(id: string): Promise<void> {
    this.db.prepare("UPDATE paired SET photo_at = NULL WHERE id = ?").run(id);
    await rm(join(this.photosDir, id), { force: true });
  }

  async photo(id: string): Promise<Buffer | undefined> {
    return this.byId(id)?.photoAt ? readFile(join(this.photosDir, id)).catch(() => undefined) : undefined;
  }

  unpair(id: string): void {
    if (this.byId(id)?.unpaired === undefined) this.logPairEvent(id, "unpaired");
    this.db.prepare("UPDATE paired SET unpaired = 1 WHERE id = ?").run(id);
    this.db.prepare("DELETE FROM outbox WHERE device_id = ?").run(id);
  }

  // ---------- Messages ----------

  /** The files a paired device streamed here that still play from it (live, not kept): their ids. */
  streamedFrom(senderId: string): string[] {
    const rows = this.db
      .prepare(
        "SELECT id FROM messages WHERE json_extract(json, '$.senderId') = ? AND json_extract(json, '$.attachment.streamed') = 1 AND json_extract(json, '$.attachment.status') = 'live'",
      )
      .all(senderId) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** One sender's messages of an album in a chat. */
  albumMessages(chatId: string, albumId: string, senderId: string): Message[] {
    const rows = this.db
      .prepare("SELECT json FROM messages WHERE chat_id = ? AND json_extract(json, '$.albumId') = ? AND json_extract(json, '$.senderId') = ?")
      .all(chatId, albumId, senderId) as unknown as { json: string }[];
    return rows.map((r) => JSON.parse(r.json) as Message);
  }

  /** A chat's messages, oldest first; only those that reached this laptop on `network` when given. */
  messages(chatId: string, { network }: { network?: string } = {}): Message[] {
    const rows = (
      network === undefined
        ? this.db.prepare("SELECT json FROM messages WHERE chat_id = ? ORDER BY created_at, rowid").all(chatId)
        : this.db.prepare("SELECT json FROM messages WHERE chat_id = ? AND network = ? ORDER BY created_at, rowid").all(chatId, network)
    ) as unknown as { json: string }[];
    return rows.map((r) => JSON.parse(r.json) as Message);
  }

  /** A chat's newest `limit` messages, oldest first: what a window opens with. */
  recentMessages(chatId: string, limit: number): Message[] {
    const rows = this.db
      .prepare("SELECT json FROM (SELECT json, created_at, rowid AS row FROM messages WHERE chat_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?) ORDER BY created_at, row")
      .all(chatId, limit) as unknown as { json: string }[];
    return withReactions(this.db, rows.map((r) => JSON.parse(r.json) as Message));
  }

  /**
   * A page of a chat, oldest first: `limit` just before or after a message, around one, or the newest; read by the
   * chat's index from that place, whatever its length. Undefined when the message isn't in the chat.
   */
  page(chatId: string, at: { before?: string; after?: string; around?: string; album?: string }, limit: number): { messages: Message[]; older: boolean; newer: boolean } | undefined {
    const anchorId = at.before ?? at.after ?? at.around;
    const anchor = anchorId === undefined ? undefined : (this.db.prepare("SELECT created_at AS at, rowid AS row FROM messages WHERE id = ? AND chat_id = ?").get(anchorId, chatId) as { at: number; row: number } | undefined);
    if (anchorId !== undefined && !anchor) return undefined;
    type Row = { json: string };
    const older = (n: number, from?: { at: number; row: number }) => {
      const rows = (
        from
          ? this.db
              .prepare("SELECT json FROM messages WHERE chat_id = ? AND (created_at, rowid) < (?, ?) ORDER BY created_at DESC, rowid DESC LIMIT ?")
              .all(chatId, from.at, from.row, n + 1)
          : this.db.prepare("SELECT json FROM messages WHERE chat_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?").all(chatId, n + 1)
      ) as unknown as Row[];
      return { rows: rows.slice(0, n).reverse(), more: rows.length > n };
    };
    const newer = (n: number, from: { at: number; row: number }) => {
      const rows = this.db
        // As one row value, which SQLite seeks to in the chat's index (an OR of the two it can't): the same at any depth.
        .prepare("SELECT json FROM messages WHERE chat_id = ? AND (created_at, rowid) > (?, ?) ORDER BY created_at, rowid LIMIT ?")
        .all(chatId, from.at, from.row, n + 1) as unknown as Row[];
      return { rows: rows.slice(0, n), more: rows.length > n };
    };
    const read = (rows: Row[]) => withReactions(this.db, rows.map((r) => JSON.parse(r.json) as Message));
    if (at.album !== undefined) {
      // One album, oldest first, a page at a time after `after`: read through its own index, however long the chat.
      const from = anchor ?? { at: -Infinity, row: 0 };
      const rows = this.db
        .prepare(
          `SELECT json FROM messages INDEXED BY messages_album WHERE ${ALBUM_OF} = ? AND chat_id = ? AND (created_at, rowid) > (?, ?) ORDER BY created_at, rowid LIMIT ?`,
        )
        .all(at.album, chatId, from.at, from.row, limit + 1) as unknown as Row[];
      return { messages: read(rows.slice(0, limit)), older: false, newer: rows.length > limit };
    }
    if (at.after !== undefined) {
      const got = newer(limit, anchor!);
      return { messages: read(got.rows), older: true, newer: got.more };
    }
    if (at.around !== undefined) {
      const before = older(Math.floor(limit / 2), anchor);
      const self = this.db.prepare("SELECT json FROM messages WHERE rowid = ?").all(anchor!.row) as unknown as Row[];
      const after = newer(Math.max(0, limit - before.rows.length - 1), anchor!);
      return { messages: read([...before.rows, ...self, ...after.rows]), older: before.more, newer: after.more };
    }
    const got = older(limit, anchor);
    return { messages: read(got.rows), older: got.more, newer: at.before !== undefined };
  }

  /** A page of a chat info's Media, Files or Links, newest first, with its kept counts (see ChatStore.shared). Undefined: `before` isn't in it. */
  shared(chatId: string, { tab, before, limit }: { tab: SharedTab; before?: string; limit: number }): SharedPage | undefined {
    const from = before === undefined ? undefined : (this.db.prepare("SELECT created_at AS at, rowid AS row FROM messages WHERE id = ? AND chat_id = ?").get(before, chatId) as { at: number; row: number } | undefined);
    if (before !== undefined && !from) return undefined;
    const [index, kind] =
      tab === "media" ? ["messages_media", PAIRED_KINDS.media] : tab === "files" ? ["messages_other", PAIRED_KINDS.file] : ["messages_links", `(json LIKE '%http%' OR json LIKE '%www.%') AND ${PAIRED_KINDS.links} > 0`];
    const rows = this.db
      .prepare(`SELECT json FROM messages INDEXED BY ${index} WHERE chat_id = ? AND ${kind} ${from ? "AND (created_at, rowid) < (?, ?)" : ""} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(chatId, ...(from ? [from.at, from.row] : []), limit + 1) as unknown as { json: string }[];
    return { counts: chatCounts(this.db, chatId), messages: rows.slice(0, limit).map((r) => JSON.parse(r.json) as Message), older: rows.length > limit };
  }

  /** How many of a chat's messages match `q`, counted up to SEARCH_CAP (search-index.ts). */
  searchCount(chatId: string, q: string, stopped?: () => boolean): Promise<number> {
    return searchCount(this.db, PAIRED_SEARCH, this.searchReady, chatId, { sql: "m.chat_id = ?", params: [chatId] }, q, stopped);
  }

  /** The next match of `q` in a chat older or newer than `from`, or its newest (search-index.ts). */
  searchStep(chatId: string, q: string, from: { at: number; row: number } | undefined, older: boolean, dense: boolean, stopped?: () => boolean) {
    return searchStep(this.db, PAIRED_SEARCH, this.searchReady, chatId, { sql: "m.chat_id = ?", params: [chatId] }, q, from, older, dense, stopped);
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

  /** How many messages from others came in a chat after `after`, counted only up to `most`. */
  unreadCount(chatId: string, after: number, most: number): number {
    const { n } = this.db
      .prepare("SELECT COUNT(*) AS n FROM (SELECT 1 FROM messages WHERE chat_id = ? AND created_at > ? AND json_extract(json, '$.senderId') <> 'self' LIMIT ?)")
      .get(chatId, after, most) as { n: number };
    return n;
  }

  /** A chat's messages with the Wi-Fi each was tagged with here, oldest first. */
  tagged(chatId: string): { message: Message; network: string }[] {
    const rows = this.db.prepare("SELECT json, network FROM messages WHERE chat_id = ? ORDER BY created_at, rowid").all(chatId) as unknown as { json: string; network: string }[];
    return rows.map((r) => ({ message: JSON.parse(r.json) as Message, network: r.network }));
  }

  /** Up to `limit` of a chat's messages just after `after` (a created_at and rowid), oldest first, each with its place. */
  taggedPage(chatId: string, after: { at: number; row: number } | undefined, limit: number): { message: Message; network: string; at: number; row: number }[] {
    const rows = (
      after
        ? this.db
            .prepare("SELECT rowid AS row, created_at AS at, json, network FROM messages WHERE chat_id = ? AND (created_at > ? OR (created_at = ? AND rowid > ?)) ORDER BY created_at, rowid LIMIT ?")
            .all(chatId, after.at, after.at, after.row, limit)
        : this.db.prepare("SELECT rowid AS row, created_at AS at, json, network FROM messages WHERE chat_id = ? ORDER BY created_at, rowid LIMIT ?").all(chatId, limit)
    ) as unknown as { row: number; at: number; json: string; network: string }[];
    return rows.map((r) => ({ message: JSON.parse(r.json) as Message, network: r.network, at: r.at, row: r.row }));
  }

  /** The files kept here in a chat, and their bytes: what a history with its files would carry. */
  storedFiles(chatId: string): { files: number; bytes: number } {
    return this.db
      .prepare("SELECT COUNT(*) AS files, COALESCE(SUM(json_extract(json, '$.attachment.size')), 0) AS bytes FROM messages WHERE chat_id = ? AND json_extract(json, '$.attachment.status') = 'ready' AND json_extract(json, '$.attachment.sha256') IS NOT NULL")
      .get(chatId) as { files: number; bytes: number };
  }

  /** A history this laptop allowed to be read page by page, kept so a restart on either side still finishes it. */
  historyGrant(requestId: string): HistoryGrant | undefined {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(`history-grant:${requestId}`) as { value: string } | undefined;
    return row && (JSON.parse(row.value) as HistoryGrant);
  }

  setHistoryGrant(requestId: string, grant: HistoryGrant | undefined): void {
    if (!grant) this.db.prepare("DELETE FROM settings WHERE key = ?").run(`history-grant:${requestId}`);
    else this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(`history-grant:${requestId}`, JSON.stringify(grant));
  }

  /** How many of a chat's messages aren't among `have`: what a history would bring at most, read as ids alone. */
  missingCount(chatId: string, have?: ReadonlySet<string>): number {
    if (!have?.size) return (this.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?").get(chatId) as { n: number }).n;
    // Ten thousand ids at a time, in the order of the chat's index, so a chat of a million never sits whole in memory.
    const next = this.db.prepare("SELECT id, created_at AS at, rowid AS row FROM messages WHERE chat_id = ? AND (created_at > ? OR (created_at = ? AND rowid > ?)) ORDER BY created_at, rowid LIMIT 10000");
    let n = 0;
    for (let after = { at: -Infinity, row: 0 }; ; ) {
      const rows = next.all(chatId, after.at, after.at, after.row) as unknown as { id: string; at: number; row: number }[];
      for (const r of rows) if (!have.has(r.id)) n++;
      if (rows.length < 10000) return n;
      after = rows[rows.length - 1];
    }
  }

  message(id: string): Message | undefined {
    const row = this.db.prepare("SELECT json FROM messages WHERE id = ?").get(id) as { json: string } | undefined;
    return row && (JSON.parse(row.json) as Message);
  }

  /** Keeps a message under the Wi-Fi it reached this laptop on. False when it's already here, or was deleted for both. */
  addMessage(message: Message, network: string): boolean {
    if (this.db.prepare("SELECT 1 FROM deleted WHERE id = ?").get(message.id)) return false;
    return (
      this.db
        .prepare("INSERT INTO messages (id, chat_id, network, created_at, json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
        .run(message.id, message.chatId, network, message.createdAt, JSON.stringify(message)).changes > 0
    );
  }

  /**
   * Keeps the other laptop's word that it sent a message, to give back with a history; with the time it said it sent
   * it, when the message is kept here at another time (its clock was ahead).
   */
  keepVouch(id: string, vouch: string, sentAt?: number): void {
    this.db.prepare("INSERT INTO vouches (id, vouch, sent_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING").run(id, vouch, sentAt ?? null);
  }

  /** Its sender edited it: their word now covers the new text. When it was sent stays as it was. */
  replaceVouch(id: string, vouch: string): void {
    this.db.prepare("INSERT INTO vouches (id, vouch) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET vouch = excluded.vouch").run(id, vouch);
  }

  /**
   * Reading up to `upTo` here, in the other side's clock: a message kept at our "now" because their clock was ahead
   * counts at the time they sent it, so they see it read.
   */
  readUpToTheirs(chatId: string, upTo: number): number {
    const row = this.db
      .prepare("SELECT MAX(v.sent_at) AS at FROM messages m JOIN vouches v ON v.id = m.id WHERE m.chat_id = ? AND m.created_at <= ?")
      .get(chatId, upTo) as { at: number | null };
    return Math.max(upTo, row.at ?? 0);
  }

  vouchOf(id: string): { vouch: string; sentAt?: number } | undefined {
    const row = this.db.prepare("SELECT vouch, sent_at FROM vouches WHERE id = ?").get(id) as { vouch: string; sent_at: number | null } | undefined;
    return row && { vouch: row.vouch, ...(row.sent_at !== null && { sentAt: row.sent_at }) };
  }

  updateMessage(message: Message): void {
    // A file that finishes arriving after its message was deleted can't bring it back.
    this.db.prepare("UPDATE messages SET json = ? WHERE id = ? AND id NOT IN (SELECT id FROM deleted)").run(JSON.stringify(message), message.id);
  }

  /** Where one of this laptop's own streamed files is on it, read from there, not from filesDir. */
  sourceOf(id: string): { path: string; changedAt: number } | undefined {
    const row = this.db.prepare("SELECT path, changed_at FROM sources WHERE id = ?").get(id) as { path: string; changed_at: number } | undefined;
    return row && { path: row.path, changedAt: row.changed_at };
  }

  keepSource(id: string, path: string, changedAt: number): void {
    this.db.prepare("INSERT OR REPLACE INTO sources (id, path, changed_at) VALUES (?, ?, ?)").run(id, path, changedAt);
  }

  /** Leaves only who sent it and when, so the chat can say it was deleted; the caller removes its file. */
  deleteMessage(id: string): Message | undefined {
    const message = this.message(id);
    if (message) {
      const { chatId, senderId, senderName, createdAt } = message;
      this.db.prepare("UPDATE messages SET json = ? WHERE id = ?").run(JSON.stringify({ id, chatId, senderId, senderName, createdAt, deleted: true } satisfies Message), id);
    }
    // Not to be put back from Deleted for me either, nor its reactions.
    this.db.prepare("DELETE FROM trash WHERE id = ?").run(id);
    dropTrashed(this.db, [id]);
    this.db.prepare("DELETE FROM sources WHERE id = ?").run(id);
    // Remembered, so news of it arriving late, twice, or in a history can't bring it back.
    this.db.prepare("INSERT INTO deleted (id) VALUES (?) ON CONFLICT (id) DO NOTHING").run(id);
    return message;
  }

  /**
   * Takes a message out of this laptop's chat ("Delete for me") into the trash, where it waits TRASH_KEEP_MS to be put
   * back; remembered as deleted meanwhile, so nothing else brings it back.
   */
  forgetMessage(id: string, at: number): void {
    this.db.prepare("INSERT OR REPLACE INTO trash (id, chat_id, network, created_at, json, at) SELECT id, chat_id, network, created_at, json, ? FROM messages WHERE id = ?").run(at, id);
    this.db.prepare("DELETE FROM messages WHERE id = ?").run(id);
    this.db.prepare("INSERT INTO deleted (id) VALUES (?) ON CONFLICT (id) DO NOTHING").run(id);
  }

  /** A chat's messages deleted for me since `since`, oldest first, each with when. */
  trashed(chatId: string, since: number, { network }: { network?: string } = {}): { message: Message; deletedAt: number }[] {
    const rows = (
      network === undefined
        ? this.db.prepare("SELECT json, at FROM trash WHERE chat_id = ? AND at >= ? ORDER BY created_at, rowid").all(chatId, since)
        : this.db.prepare("SELECT json, at FROM trash WHERE chat_id = ? AND at >= ? AND network = ? ORDER BY created_at, rowid").all(chatId, since, network)
    ) as { json: string; at: number }[];
    return rows.map((r) => ({ message: JSON.parse(r.json) as Message, deletedAt: r.at }));
  }

  /** One message in the trash. */
  trashedMessage(id: string): Message | undefined {
    const row = this.db.prepare("SELECT json FROM trash WHERE id = ?").get(id) as { json: string } | undefined;
    return row && (JSON.parse(row.json) as Message);
  }

  /** Puts a message deleted for me back in its chat as it was. */
  restoreMessage(id: string): Message | undefined {
    const message = this.trashedMessage(id);
    if (!message) return undefined;
    this.db.prepare("INSERT OR IGNORE INTO messages (id, chat_id, network, created_at, json) SELECT id, chat_id, network, created_at, json FROM trash WHERE id = ?").run(id);
    this.db.prepare("DELETE FROM trash WHERE id = ?").run(id);
    this.db.prepare("DELETE FROM deleted WHERE id = ?").run(id);
    return withReactions(this.db, [message])[0];
  }

  /** Empties what's been in the trash since before `before`; returns their ids, for their files to go too. */
  emptyTrash(before: number): string[] {
    const ids = (this.db.prepare("SELECT id FROM trash WHERE at < ?").all(before) as { id: string }[]).map((r) => r.id);
    this.db.prepare("DELETE FROM trash WHERE at < ?").run(before);
    for (const id of ids) this.db.prepare("DELETE FROM sources WHERE id = ?").run(id);
    dropTrashed(this.db, ids);
    return ids;
  }

  /** Deletes this laptop's copy of a chat; the other side keeps theirs. Its files are the caller's to remove. */
  clearChat(chatId: string): void {
    this.db.prepare("DELETE FROM sources WHERE id IN (SELECT id FROM messages WHERE chat_id = ?)").run(chatId);
    this.db.prepare("DELETE FROM copies WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)").run(chatId);
    this.db.prepare("DELETE FROM messages WHERE chat_id = ?").run(chatId);
  }

  /** Every message whose file may be kept here: those in a chat, and those deleted for me that can still be put back. */
  fileOwners(): Set<string> {
    const rows = this.db.prepare("SELECT id FROM messages UNION SELECT id FROM trash").all() as { id: string }[];
    return new Set(rows.map((r) => r.id));
  }

  /** Keeps `by`'s reaction to a message (null: taken back) when newer than theirs here; true when it changed anything. */
  react(messageId: string, by: string, emoji: string | null, at: number): boolean {
    return setReaction(this.db, messageId, by, emoji, at);
  }

  /** When `by` last reacted to a message, or 0. */
  reactedAt(messageId: string, by: string): number {
    return lastReactedAt(this.db, messageId, by);
  }

  /** Who reacted to a message with what, oldest first, as kept. */
  reactionsOf(messageId: string): Reaction[] {
    return reactionsFor(this.db, [messageId]).get(messageId) ?? [];
  }

  /** Reading only moves forward. */
  markRead(chatId: string, deviceId: string, upTo: number): void {
    this.db
      .prepare("INSERT INTO reads (chat_id, device_id, up_to) VALUES (?, ?, ?) ON CONFLICT (chat_id, device_id) DO UPDATE SET up_to = MAX(up_to, excluded.up_to)")
      .run(chatId, deviceId, upTo);
  }

  /** A paired device copied one of this laptop's messages. */
  addCopy(messageId: string, deviceId: string, at: number): void {
    this.db.prepare("INSERT INTO copies (message_id, device_id, at) VALUES (?, ?, ?)").run(messageId, deviceId, at);
  }

  /** Who copied a message, how many times, and when last. */
  copiesOf(messageId: string): { deviceId: string; count: number; last: number }[] {
    return this.db
      .prepare("SELECT device_id AS deviceId, COUNT(*) AS count, MAX(at) AS last FROM copies WHERE message_id = ? GROUP BY device_id")
      .all(messageId) as unknown as { deviceId: string; count: number; last: number }[];
  }

  reads(): ChatRead[] {
    return this.db.prepare("SELECT chat_id AS chatId, device_id AS deviceId, up_to AS upTo FROM reads").all() as unknown as ChatRead[];
  }

  // ---------- Clips from paired devices ----------

  /** Newest first. */
  clips(): SharedClip[] {
    return (this.db.prepare(`SELECT ${CLIP_COLUMNS} FROM clips ORDER BY at DESC`).all() as unknown as ClipRow[]).map(toClip);
  }

  clip(id: string): SharedClip | undefined {
    const row = this.db.prepare(`SELECT ${CLIP_COLUMNS} FROM clips WHERE id = ?`).get(id) as ClipRow | undefined;
    return row && toClip(row);
  }

  /** Where a paired device's shared picture is kept, once it's here. */
  clipPath(id: string): string {
    return join(this.clipsDir, id);
  }

  /** False when it's already here (heard twice). The oldest beyond the limit drop off, pictures' files with them. */
  addClip(clip: SharedClip): boolean {
    const added =
      this.db
        .prepare("INSERT INTO clips (id, text, device_id, at, image_type, image_size, image_sha256) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
        .run(clip.id, clip.text, clip.deviceId, clip.at, clip.image?.mimeType ?? null, clip.image?.size ?? null, clip.image?.sha256 ?? null).changes > 0;
    const old = this.db.prepare("SELECT id FROM clips WHERE id NOT IN (SELECT id FROM clips ORDER BY at DESC LIMIT ?) AND image_type IS NOT NULL").all(MAX_SHARED_CLIPS) as { id: string }[];
    this.db.prepare("DELETE FROM clips WHERE id NOT IN (SELECT id FROM clips ORDER BY at DESC LIMIT ?)").run(MAX_SHARED_CLIPS);
    for (const { id } of old) void rm(this.clipPath(id), { force: true }).catch(() => undefined);
    return added;
  }

  // ---------- Paired devices' pictures still to come ----------

  /** Newest first. */
  pendingClips(): SharedClip[] {
    return (this.db.prepare(`SELECT id, '' AS text, device_id AS deviceId, at, image_type AS imageType, image_size AS imageSize, image_sha256 AS imageSha256 FROM pending_clips ORDER BY at DESC`).all() as unknown as ClipRow[]).map(toClip);
  }

  /** False when it's already waiting, or here. */
  addPendingClip(clip: SharedClip): boolean {
    if (!clip.image || this.clip(clip.id)) return false;
    return (
      this.db
        .prepare("INSERT INTO pending_clips (id, device_id, at, image_type, image_size, image_sha256) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
        .run(clip.id, clip.deviceId, clip.at, clip.image.mimeType, clip.image.size, clip.image.sha256).changes > 0
    );
  }

  isPendingClip(id: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM pending_clips WHERE id = ?").get(id);
  }

  /** Only `deviceId`'s, when given. True when it was waiting. */
  removePendingClip(id: string, deviceId?: string): boolean {
    return deviceId
      ? this.db.prepare("DELETE FROM pending_clips WHERE id = ? AND device_id = ?").run(id, deviceId).changes > 0
      : this.db.prepare("DELETE FROM pending_clips WHERE id = ?").run(id).changes > 0;
  }

  // ---------- This laptop's own shared pictures ----------

  /**
   * Keeps a copy of a picture this laptop's user shared, for paired devices to fetch whichever Wi-Fi the laptop is on
   * by then: each Wi-Fi's history is kept apart, but paired devices follow the laptop. The newest MAX_SHARED_CLIPS stay.
   */
  async keepOwnClipPicture(id: string, from: string): Promise<void> {
    await copyFile(from, this.ownClipPath(id));
    const own = await readdir(this.clipsDir).then((names) => names.filter((n) => n.startsWith("own-")), () => [] as string[]);
    if (own.length <= MAX_SHARED_CLIPS) return;
    const dated = await Promise.all(own.map(async (n) => ({ n, at: await stat(join(this.clipsDir, n)).then((s) => s.mtimeMs, () => 0) })));
    dated.sort((a, b) => b.at - a.at);
    await Promise.all(dated.slice(MAX_SHARED_CLIPS).map(({ n }) => rm(join(this.clipsDir, n), { force: true })));
  }

  /** That copy's file and size, while it's kept. */
  async ownClipPicture(id: string): Promise<{ path: string; size: number } | undefined> {
    const path = this.ownClipPath(id);
    return stat(path).then(
      (s) => (s.isFile() ? { path, size: s.size } : undefined),
      () => undefined,
    );
  }

  async dropOwnClipPicture(id: string): Promise<void> {
    await rm(this.ownClipPath(id), { force: true });
  }

  /** Clip ids are UUIDs (the protocol checks), so they can't name anything outside the folder. */
  private ownClipPath(id: string): string {
    return join(this.clipsDir, `own-${id}`);
  }

  /** Removes a clip (its picture too), only if `deviceId` (when given) shared it. True when it was here. */
  removeClip(id: string, deviceId?: string): boolean {
    const removed = deviceId
      ? this.db.prepare("DELETE FROM clips WHERE id = ? AND device_id = ?").run(id, deviceId).changes > 0
      : this.db.prepare("DELETE FROM clips WHERE id = ?").run(id).changes > 0;
    if (removed) void rm(this.clipPath(id), { force: true }).catch(() => undefined);
    return removed;
  }

  // ---------- Groups made on paired phones ----------

  phoneGroups(): PhoneGroup[] {
    return (this.db.prepare("SELECT json FROM phone_groups ORDER BY rowid").all() as { json: string }[]).map((r) => JSON.parse(r.json) as PhoneGroup);
  }

  /** By the phones' id for it, `grp:<hex>`. */
  phoneGroup(id: string): PhoneGroup | undefined {
    const row = this.db.prepare("SELECT json FROM phone_groups WHERE id = ?").get(id) as { json: string } | undefined;
    return row && (JSON.parse(row.json) as PhoneGroup);
  }

  savePhoneGroup(group: PhoneGroup): void {
    this.db.prepare("INSERT INTO phone_groups (id, json) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json").run(group.id, JSON.stringify(group));
  }

  // ---------- Outbox ----------

  enqueue(deviceId: string, event: ContactsOutboxEvent): void {
    this.db.prepare("INSERT INTO outbox (device_id, event) VALUES (?, ?)").run(deviceId, JSON.stringify(event));
  }

  next(deviceId: string): { seq: number; event: ContactsOutboxEvent } | undefined {
    const row = this.db.prepare("SELECT seq, event FROM outbox WHERE device_id = ? ORDER BY seq LIMIT 1").get(deviceId) as
      | { seq: number; event: string }
      | undefined;
    return row && { seq: row.seq, event: JSON.parse(row.event) as ContactsOutboxEvent };
  }

  /** What's waiting for a device, oldest first, at most `limit` of it. */
  waiting(deviceId: string, limit: number): { seq: number; event: ContactsOutboxEvent; length: number }[] {
    const rows = this.db.prepare("SELECT seq, event FROM outbox WHERE device_id = ? ORDER BY seq LIMIT ?").all(deviceId, limit) as { seq: number; event: string }[];
    return rows.map((row) => ({ seq: row.seq, event: JSON.parse(row.event) as ContactsOutboxEvent, length: row.event.length }));
  }

  /** How many pieces of news wait for a device: for the connection journal. */
  waitingCount(deviceId: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE device_id = ?").get(deviceId) as { n: number }).n;
  }

  done(seq: number): void {
    this.db.prepare("DELETE FROM outbox WHERE seq = ?").run(seq);
  }

  withNews(): PairedDevice[] {
    return (this.db.prepare("SELECT * FROM paired WHERE id IN (SELECT device_id FROM outbox)").all() as unknown as Row[]).map(toDevice);
  }

  // ---------- Settings and replay protection ----------

  /** A setting another part keeps here by its own key (guests.ts): its text, or undefined. */
  setting(key: string): string | undefined {
    return (this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;
  }

  setSetting(key: string, value: string | undefined): void {
    if (value === undefined) this.db.prepare("DELETE FROM settings WHERE key = ?").run(key);
    else this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  loungeClean(): PairedSettings["loungeClean"] {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'loungeClean'").get() as { value: string } | undefined;
    const days = Number(row?.value);
    return days === 1 || days === 7 || days === 30 ? days : 0;
  }

  setLoungeClean(value: PairedSettings["loungeClean"]): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('loungeClean', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(String(value));
  }

  /** Settings → Wi-Fi Lounge: off until this computer's owner turns it on, as on the phone. */
  loungeOn(): boolean {
    return this.setting("lounge") === "on";
  }

  setLoungeOn(on: boolean): void {
    this.setSetting("lounge", on ? "on" : "off");
  }

  /** Remove old files: one of FILES_CLEAN_DAYS; 0 (keep them) until chosen. */
  filesClean(): PairedSettings["filesClean"] {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'filesClean'").get() as { value: string } | undefined;
    const days = Number(row?.value);
    return days === 30 || days === 90 || days === 180 ? days : 0;
  }

  setFilesClean(value: PairedSettings["filesClean"]): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('filesClean', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(String(value));
  }

  /** Remove old files: up to `limit` of paired chats' files due (CLEAN_DUE) sent before `before`, oldest first. */
  dueToClean(before: number, limit: number): string[] {
    const rows = this.db
      .prepare(`SELECT id FROM messages INDEXED BY messages_clean WHERE ${CLEAN_DUE} AND created_at < ? ORDER BY created_at LIMIT ?`)
      .all(before, limit) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** Settings → Storage → Keep at most, for this whole computer; the default until it's chosen. */
  storageCap(): StorageCap {
    return this.storageCapChosen() ?? DEFAULT_STORAGE_CAP_BYTES;
  }

  /** The limit someone chose, here or in Settings; unset until then, when nothing is removed without asking first. */
  storageCapChosen(): StorageCap | undefined {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'storageCap'").get() as { value: string } | undefined;
    const cap = Number(row?.value);
    return STORAGE_CAP_CHOICES.find((c) => row && c === cap);
  }

  setStorageCap(value: StorageCap): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('storageCap', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(String(value));
  }

  /**
   * Paired chats' stored files that count toward the storage limit: photos, videos and zips the other device sent.
   * This laptop's own (sent as "self", or given back with a history) don't count. How many, and their bytes.
   */
  capTotal(): { files: number; bytes: number } {
    return capSizes(this.db).reduce((t, c) => ({ files: t.files + c.files, bytes: t.bytes + c.bytes }), { files: 0, bytes: 0 });
  }

  /** Those files oldest first, read a few at a time as they're asked for. */
  *capOldest(): Generator<{ id: string; chatId: string; size: number; receivedAt: number }> {
    for (const { id, chatId, size, receivedAt } of cappedOldest(this.db, PAIRED_CAP)) yield { id, chatId, size, receivedAt };
  }

  /** One of those files, if `id` is one. */
  capFile(id: string): { id: string; chatId: string; size: number; receivedAt: number } | undefined {
    return this.db
      .prepare(`SELECT id, chat_id AS chatId, ${PAIRED_CAP.size("")} AS size, ${PAIRED_CAP.receivedAt("")} AS receivedAt FROM messages WHERE id = ? AND ${PAIRED_CAP.counted("")}`)
      .get(id) as { id: string; chatId: string; size: number; receivedAt: number } | undefined;
  }


  /** Settings → Storage → Thumbnails: kept (within THUMB_CACHE_BYTES) or made each time; unset until asked. */
  thumbCache(): PairedSettings["thumbCache"] {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'thumbCache'").get() as { value: string } | undefined;
    return row?.value === "keep" || row?.value === "fresh" ? row.value : undefined;
  }

  setThumbCache(value: NonNullable<PairedSettings["thumbCache"]>): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('thumbCache', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(value);
  }

  pairMode(): PairedSettings["pairMode"] {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'pairMode'").get() as { value: string } | undefined;
    return row?.value === "compare" || row?.value === "type" ? row.value : "ask";
  }

  setPairMode(value: PairedSettings["pairMode"]): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('pairMode', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(value);
  }

  /** The history this laptop asked a paired device for, while it's on its way; kept so a restart still takes it. */
  historyAsked(deviceId: string): HistoryAsked | undefined {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(`history:${deviceId}`) as { value: string } | undefined;
    return row && (JSON.parse(row.value) as HistoryAsked);
  }

  setHistoryAsked(deviceId: string, asked: HistoryAsked | undefined): void {
    if (!asked) this.db.prepare("DELETE FROM settings WHERE key = ?").run(`history:${deviceId}`);
    else this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(`history:${deviceId}`, JSON.stringify(asked));
  }

  /** One history request's record, by its id. */
  historyLog(requestId: string): HistoryLog | undefined {
    const row = this.db.prepare("SELECT json FROM history_log WHERE request_id = ?").get(requestId) as { json: string } | undefined;
    return row && (JSON.parse(row.json) as HistoryLog);
  }

  /** Starts a request's record, or adds to it; returns it as it is now. */
  logHistory(requestId: string, change: Partial<HistoryLog>): HistoryLog {
    const log = { ...this.historyLog(requestId), ...change, requestId } as HistoryLog;
    this.db
      .prepare("INSERT INTO history_log (request_id, at, json) VALUES (?, ?, ?) ON CONFLICT (request_id) DO UPDATE SET json = excluded.json")
      .run(requestId, log.askedAt, JSON.stringify(log));
    return log;
  }

  /** True the first time a nonce is seen; old ones are forgotten, since requests that old are refused anyway. */
  rememberNonce(nonce: string, at: number): boolean {
    this.db.prepare("DELETE FROM nonces WHERE at < ?").run(at - NONCE_KEEP_MS);
    return this.db.prepare("INSERT INTO nonces (nonce, at) VALUES (?, ?) ON CONFLICT (nonce) DO NOTHING").run(nonce, at).changes > 0;
  }

  close(): void {
    this.closed = true;
    this.db.close();
  }
}

/** A peer as the directory keeps it across restarts: who it is and where it was found, not whether it's here now. */
export interface StoredPeer {
  id: string;
  name: string;
  /** Its protocol version, as it last announced. */
  v: number;
  avatarAt?: number;
  face?: string;
  lastSeenAt?: number;
  lastReachedAt?: number;
  lastError?: string;
  routes: PeerRoute[];
}

interface PeerRow {
  id: string;
  name: string;
  v: number;
  avatar_at: number | null;
  face: string | null;
  last_seen_at: number | null;
  last_reached_at: number | null;
  last_error: string | null;
}

interface RouteRow {
  peer_id: string;
  url: string;
  network: string;
  source: string;
  seen_at: number;
  worked_at: number | null;
}

interface Row {
  id: string;
  name: string;
  public_key: string;
  url: string | null;
  last_seen: number | null;
  unpaired: number;
  repaired_at: number | null;
  face: string | null;
  photo_at: number | null;
  kind: string | null;
  proves: number;
}

const toDevice = (r: Row): PairedDevice => ({
  id: r.id,
  name: r.name,
  publicKey: r.public_key,
  ...(r.url && { url: r.url }),
  ...(r.last_seen && { lastSeen: r.last_seen }),
  ...(r.unpaired && { unpaired: true as const }),
  ...(r.repaired_at && { repairedAt: r.repaired_at }),
  ...(r.face && { face: r.face }),
  ...(r.photo_at && { photoAt: r.photo_at }),
  ...(r.kind === "phone" && { kind: "phone" as const }),
  ...(r.proves && { proves: true as const }),
});

/** Where a history request stands, as the chat shows it: one event at the time it was asked. */
function historyEvent(log: HistoryLog): PairEvent {
  const at = log.askedAt;
  if (log.role === "gave") {
    if (log.allowed === undefined) return { kind: "history-asked-by", at };
    return log.allowed ? { kind: "history-sent", at, count: log.total ?? 0 } : { kind: "history-refused", at };
  }
  if (log.allowed === undefined) return { kind: "history-asked", at };
  if (!log.allowed) return { kind: "history-declined", at };
  if (!log.total) return { kind: "history-empty", at };
  return log.doneAt ? { kind: "history-restored", at, count: log.restored ?? 0 } : { kind: "history-allowed", at };
}
