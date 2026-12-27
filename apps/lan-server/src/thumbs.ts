import type { DatabaseSync, SQLInputValue } from "node:sqlite";

/**
 * Thumbnails kept with the history, made once each: a grid reads them back in a moment rather than having the computer
 * make each again (Quick Look, 40–200 ms a photo) after every restart. Small pictures read quicker from SQLite than
 * from files of their own. They go by themselves, with the message or its file: `gone` says, as SQL on the changed row
 * `new`, when a message's file is no longer here, and the columns it reads are `watched`. Their bytes are kept count of
 * (thumbs_size), so staying within THUMB_CACHE_BYTES is one row read, and the least recently used go first.
 */
export function keepThumbs(db: DatabaseSync, { gone, watched }: { gone: string; watched: string }): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS thumbs (id TEXT NOT NULL, px INTEGER NOT NULL, jpeg BLOB NOT NULL, used INTEGER NOT NULL, PRIMARY KEY (id, px));
    CREATE INDEX IF NOT EXISTS thumbs_used ON thumbs (used);
    CREATE TABLE IF NOT EXISTS thumbs_size (bytes INTEGER NOT NULL);
    INSERT INTO thumbs_size (bytes) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM thumbs_size);
    CREATE TRIGGER IF NOT EXISTS thumbs_added AFTER INSERT ON thumbs BEGIN UPDATE thumbs_size SET bytes = bytes + length(new.jpeg); END;
    CREATE TRIGGER IF NOT EXISTS thumbs_dropped AFTER DELETE ON thumbs BEGIN UPDATE thumbs_size SET bytes = bytes - length(old.jpeg); END;
    CREATE TRIGGER IF NOT EXISTS thumbs_removed AFTER DELETE ON messages BEGIN DELETE FROM thumbs WHERE id = old.id; END;
  `);
  // Written again only when the rule changed: opening a history writes nothing, so one in a folder that can't be written
  // to for a while still opens.
  const rule = `CREATE TRIGGER thumbs_gone AFTER UPDATE OF ${watched} ON messages WHEN ${gone} BEGIN DELETE FROM thumbs WHERE id = new.id; END`;
  const was = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'thumbs_gone'").get() as { sql: string } | undefined)?.sql;
  if (was !== rule) db.exec(`DROP TRIGGER IF EXISTS thumbs_gone; ${rule}`);
}

type Db = { prepare: (sql: string) => { get: (...args: SQLInputValue[]) => unknown; all: (...args: SQLInputValue[]) => unknown[]; run: (...args: SQLInputValue[]) => unknown } };

/** A kept thumbnail, marked as used now. */
export function keptThumb(db: Db, id: string, px: number): Buffer | undefined {
  const row = db.prepare("SELECT jpeg FROM thumbs WHERE id = ? AND px = ?").get(id, px) as { jpeg: Uint8Array } | undefined;
  if (!row) return undefined;
  db.prepare("UPDATE thumbs SET used = ? WHERE id = ? AND px = ?").run(Date.now(), id, px);
  return Buffer.from(row.jpeg.buffer, row.jpeg.byteOffset, row.jpeg.byteLength);
}

/** Kept only while its message is: one gone meanwhile leaves nothing behind. */
export function keepThumb(db: Db, id: string, px: number, jpeg: Buffer): void {
  // Taken out first rather than replaced: a replace would leave the kept count as it was.
  db.prepare("DELETE FROM thumbs WHERE id = ? AND px = ?").run(id, px);
  db.prepare("INSERT INTO thumbs (id, px, jpeg, used) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM messages WHERE id = ?)").run(id, px, jpeg, Date.now(), id);
}

export const thumbBytes = (db: Db) => (db.prepare("SELECT bytes FROM thumbs_size").get() as { bytes: number } | undefined)?.bytes ?? 0;

/** The least recently used let go until what's kept is at most `bytes`; 0 lets them all go. */
export function trimThumbs(db: Db, bytes: number): void {
  for (let over = thumbBytes(db) - Math.max(0, bytes); over > 0; over = thumbBytes(db) - Math.max(0, bytes)) {
    // The oldest, just as many as free enough, a few hundred at most at a time.
    const oldest = db.prepare("SELECT rowid AS row, length(jpeg) AS size FROM thumbs ORDER BY used LIMIT 200").all() as { row: number; size: number }[];
    // None left to let go: the count is set right rather than looping.
    if (!oldest.length) return void db.prepare("UPDATE thumbs_size SET bytes = 0").run();
    const rows: number[] = [];
    for (const { row, size } of oldest) {
      if (over <= 0) break;
      rows.push(row);
      over -= size;
    }
    db.prepare(`DELETE FROM thumbs WHERE rowid IN (${rows.map(() => "?").join(", ")})`).run(...rows);
  }
}
