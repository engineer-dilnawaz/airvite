import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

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
const NETWORK_TABLES = ["messages", "folder_lists", "groups", "group_members", "chat_reads", "message_copies", "chat_meta", "chat_clears", "shared_clips", "clip_copies", "notifications", "message_hides", "lounge_seen", "lounge_seen_told"];
/** Received and sent files, and shared clipboard pictures. Profile photos (avatars) stay. */
const NETWORK_DIRS = ["files", "clips"];
/** Paired chats (contacts.db): messages, what was read, copied, trashed and still to send, clips, phones' groups. */
const CONTACT_TABLES = ["messages", "deleted", "outbox", "reads", "copies", "clips", "pending_clips", "history_log", "trash", "phone_groups"];
/** Paired chats' files and clipboard pictures. Paired devices' photos (contacts/photos) stay. */
const CONTACT_DIRS = ["contacts/files", "contacts/clips"];

/**
 * Empties those of `tables` the database has, and compacts it so nothing deleted is left in the file. One that can't
 * be read is deleted whole: its content must go, and the app couldn't have opened it anyway.
 */
async function emptyTables(file: string, tables: string[]): Promise<void> {
  if (!existsSync(file)) return;
  try {
    const db = new DatabaseSync(file);
    try {
      const have = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name));
      db.exec("BEGIN");
      for (const table of tables) if (have.has(table)) db.exec(`DELETE FROM ${table}`);
      db.exec("COMMIT");
      db.exec("VACUUM");
    } finally {
      db.close();
    }
  } catch {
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
  const networks = await readdir(join(dataDir, "networks"), { withFileTypes: true }).catch(() => []);
  for (const network of networks.filter((n) => n.isDirectory())) {
    const folder = join(dataDir, "networks", network.name);
    await emptyTables(join(folder, "landrop.db"), NETWORK_TABLES);
    await Promise.all(NETWORK_DIRS.map((dir) => rm(join(folder, dir), { recursive: true, force: true })));
  }
  await emptyTables(join(dataDir, "contacts.db"), CONTACT_TABLES);
  await Promise.all([...CONTACT_DIRS.map((dir) => join(dataDir, dir)), ...extraPaths].map((path) => rm(path, { recursive: true, force: true })));
  await writeFile(join(dataDir, GENERATION_MARKER), String(DATA_GENERATION));
  return true;
}
