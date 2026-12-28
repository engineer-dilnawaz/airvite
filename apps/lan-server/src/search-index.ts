import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { SEARCH_CAP, type SearchHit } from "@landrop/protocol";

/**
 * Search in a chat, as the Android app's (Store.searchCount, searchStep): an index of every message's words, kept by
 * the database itself as messages come, change and go, so a search looks its words up instead of reading every
 * message. Beyond the Android app, a file's name is indexed too, as the laptop's search always found files by name.
 * The messages there before the index are indexed in the background, a slice at a time (buildSearchIndex); until then
 * a search reads the chat a slice at a time, as before.
 */

/** How a store keeps a message, as SQL on a row named `r` ("new.", "old.", "m." or ""). */
export interface SearchColumns {
  text: (r: string) => string;
  /** Its file's name. */
  name: (r: string) => string;
  /** True when it can be found: not deleted for everyone. */
  found: (r: string) => string;
  /** The columns those are read from, for the trigger that sees a message change. */
  watched: string;
  /** The chat's index by time, to read one chat in order. */
  chatIndex: string;
}

/** Which of a chat's messages one viewer sees, as SQL on `m` with its parameters: the chat, and what they cleared or hid. */
export interface SearchScope {
  sql: string;
  params: SQLInputValue[];
}

/** The database calls search needs: a StoreDatabase. */
interface Db {
  prepare: (sql: string) => { run: (...p: SQLInputValue[]) => unknown; get: (...p: SQLInputValue[]) => unknown; all: (...p: SQLInputValue[]) => unknown[] };
  transaction: <T>(op: () => T) => T;
}

/** How many messages from before the index are indexed in one go: a few milliseconds a slice. */
const INDEX_SLICE = 5000;
/** How many of a chat's messages are read in one go where the index can't be used. */
const SCAN_SLICE = 20_000;
/** How many messages that may match are read at a time while stepping through a slice. */
const CANDIDATES = 100;
/** Scripts written without spaces between words: the index can't tell their words apart. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const WORD = /[\p{L}\p{N}]+/gu;
const MARKS = /\p{Mn}+/gu;

/** `text`'s words as the search index takes them: letters and digits, any case, accents dropped. */
export const searchWords = (text: string): string[] => text.toLowerCase().normalize("NFD").replace(MARKS, "").match(WORD) ?? [];

/** `q` anywhere in a message's words, for LIKE (any case). */
const likeOf = (q: string) => "%" + q.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_") + "%";

/**
 * The index's words for `q` in chat `chatId`, each matched as a word's start in a message's words or file name: "9941"
 * finds "994120". The chat is a word of the index too (CHAT_TOKEN), so a word common in other chats is never read here.
 */
const matchOf = (q: string, chatId: string) =>
  `chat : "${Buffer.from(chatId, "utf8").toString("hex")}" AND {text name} : (${searchWords(q)
    .map((w) => `"${w}"*`)
    .join(" ")})`;

/** A message's chat as one word of the index: its id's bytes in hex, which the tokenizer keeps whole. */
const CHAT_TOKEN = (r: string) => `hex(${r}chat_id)`;

/**
 * The index: holds no copy of the words, only where they are; a row is taken out by its rowid. One made otherwise
 * (before it held each message's chat) is dropped and made again, filled in the background as any new one.
 */
const FTS_SQL = `CREATE VIRTUAL TABLE messages_fts USING fts5(text, name, chat, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2')`;

/** Each of `q`'s words starts a word of `text`, as the index matches them (any case, any accent). */
const wordsIn = (text: string, q: string[]) => {
  const words = searchWords(text);
  return q.every((w) => words.some((x) => x.startsWith(w)));
};

/**
 * Whether `q` is looked up by its words: each 3 letters or more, in a script whose words are spaced. A shorter one,
 * or Chinese, Japanese, Korean or Thai, is found inside words by reading the chat's messages, as before the index.
 */
const byWord = (q: string, ready: boolean) => {
  const words = searchWords(q);
  return ready && words.length > 0 && words.every((w) => w.length >= 3) && !UNSPACED.test(q);
};

/**
 * Adds the index, if it isn't there yet, and keeps it in step: messages already indexed, or newer than those there
 * when it was added, change it as they change. `top` is the newest of those from before, `upto` how far they've got.
 */
export function keepSearchIndex(db: DatabaseSync, c: SearchColumns): void {
  const made = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'messages_fts'").get() as { sql: string } | undefined;
  if (made?.sql !== FTS_SQL) {
    db.exec("BEGIN");
    try {
      if (made) dropSearchIndex(db);
      db.exec(FTS_SQL);
      db.exec("CREATE TABLE IF NOT EXISTS search_index (top INTEGER NOT NULL, upto INTEGER NOT NULL)");
      db.exec("DELETE FROM search_index");
      db.exec("INSERT INTO search_index (top, upto) SELECT COALESCE(MAX(rowid), 0), 0 FROM messages");
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  const kept = (r: string) => `(${r}rowid > (SELECT top FROM search_index) OR ${r}rowid <= (SELECT upto FROM search_index))`;
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS search_added AFTER INSERT ON messages WHEN ${kept("new.")} BEGIN ${add("new.", c)} END;
    CREATE TRIGGER IF NOT EXISTS search_changed AFTER UPDATE OF ${c.watched}, chat_id ON messages WHEN ${kept("old.")} BEGIN
      DELETE FROM messages_fts WHERE rowid = old.rowid;
      ${add("new.", c)}
    END;
    CREATE TRIGGER IF NOT EXISTS search_removed AFTER DELETE ON messages WHEN ${kept("old.")} BEGIN DELETE FROM messages_fts WHERE rowid = old.rowid; END;`);
}

/** A message's words into the index, if it has any and can be found. */
const add = (r: string, c: SearchColumns) =>
  `INSERT INTO messages_fts (rowid, text, name, chat) SELECT ${r}rowid, ${c.text(r)}, ${c.name(r)}, ${CHAT_TOKEN(r)} WHERE ${c.found(r)} AND (${c.text(r)} IS NOT NULL OR ${c.name(r)} IS NOT NULL);`;

/** Takes the index out, to be added again and filled when the database is next opened: after VACUUM, which renumbers rows. */
export function dropSearchIndex(db: DatabaseSync): void {
  db.exec("DROP TRIGGER IF EXISTS search_added; DROP TRIGGER IF EXISTS search_changed; DROP TRIGGER IF EXISTS search_removed");
  db.exec("DROP TABLE IF EXISTS messages_fts; DROP TABLE IF EXISTS search_index");
}

/** Whether every message from before the index is in it. */
export function searchIndexed(db: Db): boolean {
  const row = db.prepare("SELECT top, upto FROM search_index").get() as { top: number; upto: number } | undefined;
  return !row || row.upto >= row.top;
}

/**
 * Indexes the messages from before the index, a slice at a time in short transactions, so a write never waits long
 * for it and the server keeps answering in between; picks up where it stopped after a restart. Stops when `stopped`.
 * Returns whether it finished.
 */
export async function buildSearchIndex(db: Db, c: SearchColumns, stopped: () => boolean): Promise<boolean> {
  while (!stopped()) {
    const done = db.transaction(() => {
      const { top, upto } = db.prepare("SELECT top, upto FROM search_index").get() as { top: number; upto: number };
      if (upto >= top) return true;
      const to = Math.min(top, upto + INDEX_SLICE);
      db.prepare(`INSERT INTO messages_fts (rowid, text, name, chat) SELECT rowid, ${c.text("")}, ${c.name("")}, ${CHAT_TOKEN("")} FROM messages WHERE rowid > ? AND rowid <= ? AND ${c.found("")} AND (${c.text("")} IS NOT NULL OR ${c.name("")} IS NOT NULL)`).run(upto, to);
      db.prepare("UPDATE search_index SET upto = ?").run(to);
      return false;
    });
    if (done) return true;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return false;
}

/** Where a step starts: its keyset after or before `from`, as one row value the chat's index seeks to. */
const past = (older: boolean) => `(m.created_at, m.rowid) ${older ? "<" : ">"} (?, ?)`;
const order = (older: boolean) => (older ? "ORDER BY m.created_at DESC, m.rowid DESC" : "ORDER BY m.created_at, m.rowid");

/**
 * The end of the next slice of a chat read in order from `from` (or its newest or oldest), inclusive; none when what's
 * left is shorter than a slice.
 */
function sliceEnd(db: Db, c: SearchColumns, chatId: string, from: { at: number; row: number } | undefined, older: boolean) {
  return db
    .prepare(`SELECT m.created_at AS at, m.rowid AS row FROM messages m INDEXED BY ${c.chatIndex} WHERE m.chat_id = ? ${from ? `AND ${past(older)}` : ""} ${order(older)} LIMIT 1 OFFSET ${SCAN_SLICE - 1}`)
    .get(chatId, ...(from ? [from.at, from.row] : [])) as { at: number; row: number } | undefined;
}

/** A slice from `from` (exclusive) to `end` (inclusive), as SQL on `m` and its parameters. */
const within = (from: { at: number; row: number } | undefined, end: { at: number; row: number } | undefined, older: boolean) => ({
  sql: [from ? past(older) : "", end ? `(m.created_at, m.rowid) ${older ? ">=" : "<="} (?, ?)` : ""].filter(Boolean).join(" AND ") || "1",
  params: [...(from ? [from.at, from.row] : []), ...(end ? [end.at, end.row] : [])],
});

const nextTick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * How many of a chat's messages match `q`, counted up to SEARCH_CAP (shown as "999+" past it). A count read slice by
 * slice ends early, with what it has, once `stopped` (whoever asked is gone).
 */
export async function searchCount(db: Db, c: SearchColumns, ready: boolean, chatId: string, scope: SearchScope, q: string, stopped: () => boolean = () => false): Promise<number> {
  if (byWord(q, ready)) {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM (SELECT 1 FROM messages_fts CROSS JOIN messages m ON m.rowid = messages_fts.rowid
           WHERE messages_fts MATCH ? AND ${scope.sql} LIMIT ${SEARCH_CAP})`,
      )
      .get(matchOf(q, chatId), ...scope.params) as { n: number };
    return row.n;
  }
  // Read a slice at a time, newest first, so a long chat never holds the server up.
  const like = likeOf(q);
  let count = 0;
  let from: { at: number; row: number } | undefined;
  for (;;) {
    const end = sliceEnd(db, c, chatId, from, true);
    const slice = within(from, end, true);
    const { n } = db
      .prepare(
        `SELECT COUNT(*) AS n FROM (SELECT 1 FROM messages m INDEXED BY ${c.chatIndex} WHERE ${scope.sql} AND ${slice.sql} AND ${c.found("m.")}
           AND (${c.text("m.")} LIKE ? ESCAPE '\\' OR ${c.name("m.")} LIKE ? ESCAPE '\\') LIMIT ?)`,
      )
      .get(...scope.params, ...slice.params, like, like, SEARCH_CAP - count) as { n: number };
    count += n;
    if (count >= SEARCH_CAP || !end) return count;
    from = end;
    await nextTick();
    if (stopped()) return count;
  }
}

/**
 * The next match of `q` in a chat older (or newer) than `from`, or the newest when there's no `from`. Few matches are
 * looked up in the index; many (`dense`, SEARCH_CAP or more) are found reading the chat's messages from `from` on,
 * where one comes every few, as the index would gather them all to order them. Reading ends early, with none, once
 * `stopped` (whoever asked is gone).
 */
export async function searchStep(
  db: Db,
  c: SearchColumns,
  ready: boolean,
  chatId: string,
  scope: SearchScope,
  q: string,
  from: { at: number; row: number } | undefined,
  older: boolean,
  dense: boolean,
  stopped: () => boolean = () => false,
): Promise<SearchHit | null> {
  const word = byWord(q, ready);
  if (word && !dense) {
    const hit = db
      .prepare(
        `SELECT m.id, m.created_at AS at, m.rowid AS row FROM messages_fts CROSS JOIN messages m ON m.rowid = messages_fts.rowid
           WHERE messages_fts MATCH ? AND ${scope.sql} ${from ? `AND ${past(older)}` : ""} ${order(older)} LIMIT 1`,
      )
      .get(matchOf(q, chatId), ...scope.params, ...(from ? [from.at, from.row] : [])) as SearchHit | undefined;
    return hit ? { id: hit.id, at: hit.at, row: hit.row } : null;
  }
  // Read in order from `from`, a slice at a time: by its words' longest, then checked word by word as the index would match them.
  const words = searchWords(q);
  const like = word ? likeOf(words.reduce((a, b) => (b.length > a.length ? b : a))) : likeOf(q);
  let at = from;
  for (;;) {
    const end = sliceEnd(db, c, chatId, at, older);
    // Within the slice, a few candidates at a time: the words' longest can be inside many that don't match.
    for (;;) {
      const slice = within(at, end, older);
      const rows = db
        .prepare(
          `SELECT m.id, m.created_at AS at, m.rowid AS row, ${c.text("m.")} AS text, ${c.name("m.")} AS name FROM messages m INDEXED BY ${c.chatIndex}
             WHERE ${scope.sql} AND ${slice.sql} AND ${c.found("m.")} AND (${c.text("m.")} LIKE ? ESCAPE '\\' OR ${c.name("m.")} LIKE ? ESCAPE '\\') ${order(older)} LIMIT ${CANDIDATES}`,
        )
        .all(...scope.params, ...slice.params, like, like) as { id: string; at: number; row: number; text: string | null; name: string | null }[];
      for (const r of rows) if (!word || wordsIn(`${r.text ?? ""} ${r.name ?? ""}`, words)) return { id: r.id, at: r.at, row: r.row };
      if (rows.length < CANDIDATES) break;
      at = rows[rows.length - 1]!;
    }
    if (!end) return null;
    at = end;
    await nextTick();
    if (stopped()) return null;
  }
}
