import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { Message, Reaction } from "@landrop/protocol";

/**
 * Reactions to messages, one per person per message, kept beside the messages rather than in them: a reaction changes
 * nothing of what the message says, and comes from people other than its sender. A row whose emoji is NULL is a
 * reaction taken back, kept so older news of it can't bring it back. The newest `at` per (message_id, by) wins.
 * They go by themselves with their message: deleted for everyone (`deleted`, SQL on the changed row `new`, reading the
 * `watched` columns), or gone from the history for good. A message deleted for me waits in `trash` (when the history
 * has one) with its reactions, so putting it back brings them too; emptying the trash takes them (dropTrashed).
 * `name`: who reacted, as another LANDrop said them (the Wi-Fi Lounge); none where the window knows them.
 */
export function keepReactions(db: DatabaseSync, { deleted, watched, trash }: { deleted: string; watched: string; trash: boolean }): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reactions (message_id TEXT NOT NULL, by TEXT NOT NULL, emoji TEXT, at INTEGER NOT NULL, name TEXT,
      PRIMARY KEY (message_id, by)) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS reactions_removed AFTER DELETE ON messages ${trash ? "WHEN old.id NOT IN (SELECT id FROM trash)" : ""} BEGIN
      DELETE FROM reactions WHERE message_id = old.id;
    END;
  `);
  // Written again only when the rule changed, as thumbs_gone is.
  const rule = `CREATE TRIGGER reactions_gone AFTER UPDATE OF ${watched} ON messages WHEN ${deleted} BEGIN DELETE FROM reactions WHERE message_id = new.id; END`;
  const was = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'reactions_gone'").get() as { sql: string } | undefined)?.sql;
  if (was !== rule) db.exec(`DROP TRIGGER IF EXISTS reactions_gone; ${rule}`);
}

type Db = { prepare: (sql: string) => { get: (...args: SQLInputValue[]) => unknown; all: (...args: SQLInputValue[]) => unknown[]; run: (...args: SQLInputValue[]) => { changes: number | bigint } } };

/**
 * Keeps `by`'s reaction to a message (null: taken back) if it's newer than what's kept of theirs. True when it changed
 * anything: older news, the same again, or one arriving twice, is false.
 */
export function setReaction(db: Db, messageId: string, by: string, emoji: string | null, at: number, name?: string): boolean {
  const was = db.prepare("SELECT emoji, at FROM reactions WHERE message_id = ? AND by = ?").get(messageId, by) as { emoji: string | null; at: number } | undefined;
  if (was && was.at >= at) return false;
  // Kept at its time even when it says the same, so older news arriving after it still loses.
  db.prepare(
    `INSERT INTO reactions (message_id, by, emoji, at, name) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (message_id, by) DO UPDATE SET emoji = excluded.emoji, at = excluded.at, name = COALESCE(excluded.name, reactions.name)`,
  ).run(messageId, by, emoji, at, name ?? null);
  return (was?.emoji ?? null) !== emoji;
}

/** The reaction `by` has on a message now, if any. */
export function reactionOf(db: Db, messageId: string, by: string): { emoji: string; at: number } | undefined {
  const row = db.prepare("SELECT emoji, at FROM reactions WHERE message_id = ? AND by = ? AND emoji IS NOT NULL").get(messageId, by) as { emoji: string; at: number } | undefined;
  return row;
}

/** When `by` last reacted to a message or took it back: a new reaction must be later, even if the clock went back. */
export function lastReactedAt(db: Db, messageId: string, by: string): number {
  return (db.prepare("SELECT at FROM reactions WHERE message_id = ? AND by = ?").get(messageId, by) as { at: number } | undefined)?.at ?? 0;
}

/** Who reacted to these messages with what, each message's oldest first, as kept (its `by` as stored). One read. */
export function reactionsFor(db: Db, ids: string[]): Map<string, Reaction[]> {
  const found = new Map<string, Reaction[]>();
  // A page at a time, well under SQLite's limit on bound values.
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const rows = db
      .prepare(`SELECT message_id AS id, by, emoji, name FROM reactions WHERE message_id IN (${part.map(() => "?").join(",")}) AND emoji IS NOT NULL ORDER BY at`)
      .all(...part) as { id: string; by: string; emoji: string; name: string | null }[];
    for (const r of rows) {
      let list = found.get(r.id);
      if (!list) found.set(r.id, (list = []));
      list.push({ by: r.by, emoji: r.emoji, ...(r.name && { name: r.name }) });
    }
  }
  return found;
}

/** Messages with who reacted to them: read with their page, never apart from it. */
export function withReactions(db: Db, messages: Message[]): Message[] {
  if (!messages.length) return messages;
  const found = reactionsFor(db, messages.map((m) => m.id));
  return found.size ? messages.map((m) => (found.has(m.id) ? { ...m, reactions: found.get(m.id) } : m)) : messages;
}

/** Messages deleted for me gone for good: their reactions go with them. */
export function dropTrashed(db: Db, ids: string[]): void {
  for (const id of ids) db.prepare("DELETE FROM reactions WHERE message_id = ?").run(id);
}

/** Whether a message can be reacted to: it says or carries something, and wasn't deleted for everyone. */
export const reactable = (m: Message | undefined): m is Message => !!m && !m.deleted && (m.text !== undefined || !!m.attachment || !!m.removed);
