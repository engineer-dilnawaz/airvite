import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabase } from "./chat-counts.js";
import { dropSearchIndex } from "./search-index.js";

/** Bumped when LANDrop's data can't be carried over: the next start clears everything once. */
const DATA_VERSION = "2";
const MARKER = "data-version";

/**
 * Clears the data folder's contents (never the folder itself) and the app's own files in `extraFiles` when they come
 * from an older LANDrop, then marks the folder as this version's. True only when something old was wiped: a fresh
 * install starts empty without being told it was reset.
 */
export async function cleanStart(dataDir: string, extraFiles: string[]): Promise<boolean> {
  await mkdir(dataDir, { recursive: true });
  const marker = await readFile(join(dataDir, MARKER), "utf8").catch(() => undefined);
  if (marker === DATA_VERSION) return false;
  const entries = await readdir(dataDir);
  await Promise.all([
    ...entries.map((name) => rm(join(dataDir, name), { recursive: true, force: true })),
    ...extraFiles.map((file) => rm(file, { force: true })),
  ]);
  await writeFile(join(dataDir, MARKER), DATA_VERSION);
  return entries.length > 0;
}

/**
 * Bumped for a one-time fresh start that clears chats and files but keeps settings and paired devices (1: AirVite's
 * go-live). Each data folder runs it once per bump; nothing is ever carried over.
 */
export const DATA_GENERATION = 1;
const GENERATION_MARKER = "data-generation";

/** Each network's history (networks/<id>/landrop.db): its chats, messages, the Wi-Fi Lounge, shared clips, notifications. */
const NETWORK_TABLES = ["messages", "folder_lists", "groups", "group_members", "chat_reads", "chat_read_furthest", "message_copies", "chat_meta", "chat_clears", "shared_clips", "clip_copies", "notifications", "message_hides", "lounge_seen", "lounge_seen_told"];
/** Received and sent files, and shared clipboard pictures. Profile photos (avatars) stay. */
const NETWORK_DIRS = ["files", "clips"];
/** Paired chats (contacts.db): messages, what was read, copied, trashed and still to send, clips, phones' groups. */
const CONTACT_TABLES = ["messages", "deleted", "outbox", "reads", "copies", "clips", "pending_clips", "history_log", "trash", "phone_groups", "sources"];
/** Paired chats' files and clipboard pictures. Paired devices' photos (contacts/photos) stay. */
const CONTACT_DIRS = ["contacts/files", "contacts/clips"];

/**
 * Empties those of `tables` the database has, and compacts it so nothing deleted is left in the file. One that can't
 * be read is deleted whole (its content must go, and the app couldn't have opened it anyway), unless it holds what
 * must stay (`keepIfUnreadable`: paired devices), which a passing error must never cost.
 */
async function emptyTables(file: string, tables: string[], keepIfUnreadable = false): Promise<void> {
  if (!existsSync(file)) return;
  try {
    const db = openDatabase(file);
    try {
      const have = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name));
      db.exec("BEGIN");
      for (const table of tables) if (have.has(table)) db.exec(`DELETE FROM ${table}`);
      // The search index holds the messages' words: it goes with them, and is made again, empty, when next opened.
      if (tables.includes("messages")) dropSearchIndex(db);
      db.exec("COMMIT");
      db.exec("VACUUM");
    } finally {
      db.close();
    }
  } catch {
    if (keepIfUnreadable) return;
    await Promise.all(["", "-wal", "-shm"].map((end) => rm(file + end, { force: true })));
  }
}

/**
 * The one-time fresh start (see DATA_GENERATION), before anything opens the folder: deletes every chat and file in
 * `dataDir` and the host app's own content in `extraPaths` (its clipboard history), keeping settings, names, photos
 * and paired devices. The marker is written last, so a start cut short just deletes again. True when it ran.
 */
export async function freshStart(dataDir: string, extraPaths: string[] = []): Promise<boolean> {
  const marker = Number(await readFile(join(dataDir, GENERATION_MARKER), "utf8").catch(() => "0")) || 0;
  if (marker >= DATA_GENERATION) return false;
  await wipeContent(dataDir, extraPaths);
  await writeFile(join(dataDir, GENERATION_MARKER), String(DATA_GENERATION));
  return true;
}

/**
 * Deletes every chat and file in `dataDir` and the paths in `extraPaths`, keeping settings, names, photos and paired
 * devices: the fresh start's wipe, and Settings → Storage → Clear all content now. Nothing may have the folder's
 * databases open meanwhile (startHost closes them first).
 */
export async function wipeContent(dataDir: string, extraPaths: string[] = []): Promise<void> {
  const networks = await readdir(join(dataDir, "networks"), { withFileTypes: true }).catch(() => []);
  for (const network of networks.filter((n) => n.isDirectory())) {
    const folder = join(dataDir, "networks", network.name);
    await emptyTables(join(folder, "landrop.db"), NETWORK_TABLES);
    await Promise.all(NETWORK_DIRS.map((dir) => rm(join(folder, dir), { recursive: true, force: true })));
  }
  await emptyTables(join(dataDir, "contacts.db"), CONTACT_TABLES, true);
  await Promise.all([...CONTACT_DIRS.map((dir) => join(dataDir, dir)), ...extraPaths].map((path) => rm(path, { recursive: true, force: true })));
}

/** The Wi-Fi Lounge's chat id in each network's history. */
const LOUNGE_CHAT_ID = "group";

/**
 * Settings → Storage → Clear Wi-Fi Lounge now, for the Wi-Fis this computer isn't on (the one it's on is cleared by
 * its open history): each one's Lounge messages, what's tied to them, and their files. A history that can't be read
 * is left as it is, never deleted: it holds that Wi-Fi's chats too.
 */
export async function clearPastLounges(dataDir: string, currentId: string): Promise<void> {
  const networks = await readdir(join(dataDir, "networks"), { withFileTypes: true }).catch(() => []);
  for (const network of networks.filter((n) => n.isDirectory() && n.name !== currentId)) {
    const folder = join(dataDir, "networks", network.name);
    const file = join(folder, "landrop.db");
    if (!existsSync(file)) continue;
    let ids: string[] = [];
    try {
      const db = openDatabase(file);
      try {
        const have = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name));
        if (!have.has("messages")) continue;
        ids = (db.prepare("SELECT id FROM messages WHERE chat_id = ?").all(LOUNGE_CHAT_ID) as { id: string }[]).map((r) => r.id);
        db.exec("BEGIN");
        for (const table of ["message_hides", "lounge_seen", "lounge_seen_told", "message_copies"])
          if (have.has(table)) db.prepare(`DELETE FROM ${table} WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)`).run(LOUNGE_CHAT_ID);
        db.prepare("DELETE FROM messages WHERE chat_id = ?").run(LOUNGE_CHAT_ID);
        db.exec("COMMIT");
        db.exec("VACUUM");
        // VACUUM may renumber the messages' rows, which the search index finds them by: it's made again when next opened.
        dropSearchIndex(db);
      } finally {
        db.close();
      }
    } catch (err) {
      console.error(`AirVite couldn't clear the Wi-Fi Lounge kept for ${network.name}:`, err);
      continue;
    }
    for (const id of ids) await Promise.all([id, `${id}.part`].map((name) => rm(join(folder, "files", name), { force: true })));
  }
}

/** Written once the Wi-Fi Lounge kept from before it was off by default has been deleted (see clearLoungesOnce). */
const LOUNGE_CLEARED_MARKER = "lounge-cleared";

/**
 * Once, on the first start of the version where the Wi-Fi Lounge is off until its owner turns it on: the Lounge's
 * messages and files go from every Wi-Fi's history on this computer, before anything opens them. Other chats stay. The
 * marker is written last, so a start cut short just deletes again; after that it never runs. True when it ran.
 */
export async function clearLoungesOnce(dataDir: string): Promise<boolean> {
  if (existsSync(join(dataDir, LOUNGE_CLEARED_MARKER))) return false;
  // No Wi-Fi is open yet, so none is skipped as the current one.
  await clearPastLounges(dataDir, "");
  await writeFile(join(dataDir, LOUNGE_CLEARED_MARKER), "1");
  return true;
}
