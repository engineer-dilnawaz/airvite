import type { DatabaseSync, SQLInputValue } from "node:sqlite";

/** How a store keeps the files that count toward the storage limit: each as SQL on a row named `r` (new, old, m). */
export interface CapColumns {
  /**
   * True when a message's file counts toward the limit, by the message alone (stored here, a photo, video or zip, as
   * countsTowardStorageCap says): the oldest are read through an index on it, so it holds no subquery.
   */
  counted: (r: string) => string;
  /** And not sent by this computer itself, which may ask other tables: only the kept totals need it. */
  notOwn: (r: string) => string;
  size: (r: string) => string;
  /** When it was stored here: the oldest go first. */
  receivedAt: (r: string) => string;
  /** The columns those are read from, for the trigger that sees a message change. */
  watched: string;
  /** Statements that change what `notOwn` says of messages already kept (a device becoming this computer's): each starts a recount. */
  recountOn?: string[];
}

/** countsTowardStorageCap as SQL, given its message's type and name: photos, videos and zips. */
export const capTypeSql = (mime: string, name: string) =>
  `(lower(${mime}) LIKE 'image/%' OR lower(${mime}) LIKE 'video/%' OR lower(${mime}) IN ('application/zip', 'application/x-zip') OR lower(${name}) LIKE '%.zip')`;

/**
 * The files counting toward the storage limit, kept by the database for each chat (cap_sizes: how many, how many bytes)
 * as messages come, change and go, so staying within the limit reads a few rows however many files are kept; and an
 * index (messages_capped) to read the oldest of them a few at a time, only when there's something to remove. Existing
 * histories are counted once, when this first runs or the rules change.
 */
export function keepCapSizes(db: DatabaseSync, c: CapColumns): void {
  // Each trigger runs only for a message that counts by itself, or did: most messages are words, and skip it.
  const counts = (r: string) => `${c.counted(r)} AND ${c.notOwn(r)}`;
  const add = (r: string) => `INSERT INTO cap_sizes (chat_id, files, bytes) SELECT ${r}.chat_id, 1, ${c.size(`${r}.`)} WHERE ${counts(`${r}.`)}
      ON CONFLICT (chat_id) DO UPDATE SET files = files + 1, bytes = bytes + excluded.bytes;`;
  const take = (r: string) => `UPDATE cap_sizes SET files = files - 1, bytes = bytes - ${c.size(`${r}.`)} WHERE chat_id = ${r}.chat_id AND ${counts(`${r}.`)};`;
  const recount = `DELETE FROM cap_sizes;
      INSERT INTO cap_sizes (chat_id, files, bytes) SELECT chat_id, COUNT(*), COALESCE(SUM(${c.size("")}), 0) FROM messages WHERE ${counts("")} GROUP BY chat_id;`;
  const schema = `
    CREATE TABLE IF NOT EXISTS cap_sizes (chat_id TEXT PRIMARY KEY, files INTEGER NOT NULL, bytes INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS messages_capped ON messages (${c.receivedAt("")}) WHERE ${c.counted("")};
    CREATE TRIGGER IF NOT EXISTS cap_sizes_added AFTER INSERT ON messages WHEN ${c.counted("new.")} BEGIN ${add("new")} END;
    CREATE TRIGGER IF NOT EXISTS cap_sizes_removed AFTER DELETE ON messages WHEN ${c.counted("old.")} BEGIN ${take("old")} END;
    CREATE TRIGGER IF NOT EXISTS cap_sizes_changed AFTER UPDATE OF ${c.watched} ON messages WHEN ${c.counted("old.")} OR ${c.counted("new.")} BEGIN ${take("old")} ${add("new")} END;
    ${(c.recountOn ?? []).map((on, i) => `CREATE TRIGGER IF NOT EXISTS cap_sizes_recount_${i} ${on} BEGIN ${recount} END;`).join("\n    ")}`;
  db.exec("CREATE TABLE IF NOT EXISTS kept_caps (rules TEXT NOT NULL)");
  const kept = (db.prepare("SELECT rules FROM kept_caps").get() as { rules: string } | undefined)?.rules;
  if (kept === schema) return;
  // New, or the rules changed: built again and everything counted once.
  db.exec("BEGIN");
  try {
    for (const { type, name } of db.prepare("SELECT type, name FROM sqlite_master WHERE name = 'messages_capped' OR (type = 'trigger' AND name LIKE 'cap_sizes_%')").all() as { type: string; name: string }[])
      db.exec(`DROP ${type.toUpperCase()} IF EXISTS ${name}`);
    db.exec("DROP TABLE IF EXISTS cap_sizes");
    db.exec(schema);
    db.exec(recount);
    db.exec("DELETE FROM kept_caps");
    db.prepare("INSERT INTO kept_caps (rules) VALUES (?)").run(schema);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

type Db = { prepare: (sql: string) => { all: (...args: SQLInputValue[]) => unknown[] } };

/** The kept totals of each chat that has files counting toward the limit. */
export const capSizes = (db: Db) => db.prepare("SELECT chat_id AS chatId, files, bytes FROM cap_sizes WHERE files > 0").all() as { chatId: string; files: number; bytes: number }[];

/** A file counting toward the limit, as the oldest are read. */
export interface CappedRow {
  id: string;
  chatId: string;
  size: number;
  receivedAt: number;
  [column: string]: unknown;
}

/**
 * The files counting toward the limit by `counted` alone, oldest first, read through messages_capped a few at a time as
 * they're asked for, then more: making room for one more file, the usual case, reads only a handful. `columns`: what
 * else to read of each, as SQL.
 */
export function* cappedOldest(db: Db, c: CapColumns, columns = ""): Generator<CappedRow> {
  // By its index by name, and on from the last read as a range it seeks to: left to choose, SQLite reads every stored
  // file and sorts them (messages_files_by_status), and a row comparison it reads from the start each time.
  const read = db.prepare(
    `SELECT rowid AS row, id, chat_id AS chatId, ${c.size("")} AS size, ${c.receivedAt("")} AS receivedAt${columns ? `, ${columns}` : ""}
     FROM messages INDEXED BY messages_capped
     WHERE ${c.counted("")} AND ${c.receivedAt("")} >= ? AND (${c.receivedAt("")} > ? OR rowid > ?)
     ORDER BY ${c.receivedAt("")}, rowid LIMIT ?`,
  );
  let after = { at: -1, row: -1 };
  for (let limit = FIRST_BATCH; ; limit = BATCH) {
    const rows = read.all(after.at, after.at, after.row, limit) as (CappedRow & { row: number })[];
    for (const r of rows) yield r;
    if (rows.length < limit) return;
    const last = rows.at(-1)!;
    after = { at: last.receivedAt, row: last.row };
  }
}
const FIRST_BATCH = 8;
const BATCH = 200;
