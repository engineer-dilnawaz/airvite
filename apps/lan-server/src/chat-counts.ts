import { DatabaseSync, type DatabaseSyncOptions } from "node:sqlite";
import { linkCount, MAX_IMAGE_PREVIEW_BYTES, PREVIEWABLE_IMAGES, PREVIEWABLE_VIDEOS, type ChatCounts } from "@landrop/protocol";

/**
 * Opens a history database with what its kept counts need: links_in(text), the protocol's own link rule, which the
 * counts' triggers call as messages change. Every connection that may write goes through here, or a write would fail.
 */
export function openDatabase(file: string, options?: DatabaseSyncOptions): DatabaseSync {
  const db = options ? new DatabaseSync(file, options) : new DatabaseSync(file);
  db.function("links_in", { deterministic: true }, (text) => linkCount(typeof text === "string" ? text : undefined));
  return db;
}

/** How a store keeps a message: each as SQL on a row named `r` (new, old, m). */
export interface MessageColumns {
  /** True when it was deleted for everyone. */
  deleted: (r: string) => string;
  status: (r: string) => string;
  mime: (r: string) => string;
  size: (r: string) => string;
  /** True (never null) when its file is a shared folder. */
  folder: (r: string) => string;
  text: (r: string) => string;
  /** The columns those are read from, for the trigger that sees a message change. */
  watched: string;
}

const COUNTS = ["messages", "photos", "videos", "files", "links"] as const;
/** Types as one string to look a type up in: a lookup SQLite needn't build again for each message, as it does an IN list. */
const typesOf = (types: ReadonlySet<string>) => `'|${[...types].join("|")}|'`;

/**
 * What a chat's info shows, as SQL: whether a message counts at all (`alive`), and its `kind`, 1 a photo, 2 a video
 * (its Media), 3 another file (its Files), 0 none, as the web app's sharedIn and the Android app sort them; `links`, how
 * many it holds. The same words make the indexes the lists are read through, so lists and counts always agree.
 */
export function kinds(c: MessageColumns, r = "") {
  const at = r ? `${r}.` : "";
  const alive = `(${c.deleted(at)}) IS NOT TRUE`;
  const listed = `instr('|ready|live|offline|', '|' || ${c.status(at)} || '|')`;
  const type = `'|' || lower(${c.mime(at)}) || '|'`;
  const kind = `(CASE WHEN NOT (${alive}) THEN 0
    WHEN ${listed} AND NOT ${c.folder(at)} AND instr(${typesOf(PREVIEWABLE_IMAGES)}, ${type}) AND ${c.size(at)} <= ${MAX_IMAGE_PREVIEW_BYTES} THEN 1
    WHEN ${listed} AND NOT ${c.folder(at)} AND instr(${typesOf(PREVIEWABLE_VIDEOS)}, ${type}) THEN 2
    WHEN ${listed} OR (${c.folder(at)} AND ${c.status(at)} = 'uploading') THEN 3 ELSE 0 END)`;
  return {
    alive,
    kind,
    media: `${kind} BETWEEN 1 AND 2`,
    file: `${kind} = 3`,
    links: `CASE WHEN ${alive} THEN links_in(${c.text(at)}) ELSE 0 END`,
  };
}

/** One message's part of the counts, worked out once, as a row `d` (a, k, l) for a statement to add or take away. */
const part = (c: MessageColumns, r: string) => {
  const k = kinds(c, r);
  return `${k.alive} AS a, ${k.kind} AS k, ${k.links} AS l`;
};
/** Counts from parts `d`: added to (+) or taken from (-) a row of `table`, or summed (undefined). */
const fromParts = (sign?: "+" | "-", table?: string) =>
  ["d.a", "(d.k = 1)", "(d.k = 2)", "(d.k = 3)", "d.l"]
    .map((v, i) => (sign ? `${COUNTS[i]} = ${table}.${COUNTS[i]} ${sign} ${v}` : `COALESCE(SUM(${v}), 0) AS ${COUNTS[i]}`))
    .join(", ");
const zero: ChatCounts = { messages: 0, photos: 0, videos: 0, files: 0, links: 0 };

/**
 * Each chat's counts, kept by the database as its messages come, change and go, so a chat's info reads one row however
 * long the chat: counting them when asked grew with it (5 s for 2 million). With `perDevice` (the host's history, where
 * each device may clear a chat or delete messages for itself), also what each device doesn't see: all of the chat up
 * to its clear, and what it deleted for itself since. Existing histories are counted once, when this first runs or
 * the rules change.
 */
export function keepChatCounts(db: DatabaseSync, c: MessageColumns, { perDevice }: { perDevice: boolean }): void {
  const k = kinds(c);
  // The devices that don't see a message: those that cleared its chat after it, and those that deleted it for themselves.
  const blind = (r: string) =>
    `device_id IN (SELECT device_id FROM chat_clears WHERE chat_id = ${r}.chat_id AND cleared_at >= ${r}.created_at UNION SELECT device_id FROM message_hides WHERE message_id = ${r}.id)`;
  const apply = (r: string, sign: "+" | "-") => `
      UPDATE chat_counts SET ${fromParts(sign, "chat_counts")} FROM (SELECT ${part(c, r)}) d WHERE chat_id = ${r}.chat_id;
      ${perDevice ? `UPDATE chat_unseen SET ${fromParts(sign, "chat_unseen")} FROM (SELECT ${part(c, r)}) d WHERE chat_id = ${r}.chat_id AND ${blind(r)};` : ""}`;
  // A message a device deleted for itself, or put back: one message's worth, unless its clear already covers it.
  const hide = (r: string, sign: "+" | "-") => `
    INSERT INTO chat_unseen (device_id, chat_id) SELECT ${r}.device_id, chat_id FROM messages WHERE id = ${r}.message_id ON CONFLICT DO NOTHING;
    UPDATE chat_unseen SET ${fromParts(sign, "chat_unseen")}
    FROM (SELECT m.chat_id, ${part(c, "m")} FROM messages m WHERE m.id = ${r}.message_id
      AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE device_id = ${r}.device_id AND chat_id = m.chat_id), -1)) d
    WHERE chat_unseen.device_id = ${r}.device_id AND chat_unseen.chat_id = d.chat_id;`;
  // What a device doesn't see of a chat, worked out afresh when it clears it: all of it up to the clear, then what it
  // deleted since. Only what came after the clear is read, which is nothing at the moment it's cleared.
  const bound = (device: string, chat: string) => `COALESCE((SELECT cleared_at FROM chat_clears WHERE device_id = ${device} AND chat_id = ${chat}), -1)`;
  const recount = (device: string, chat: string) => `
    INSERT INTO chat_unseen (device_id, chat_id, ${COUNTS.join(", ")})
    SELECT ${device}, ${chat}, ${COUNTS.map((n) => `COALESCE((SELECT ${n} FROM chat_counts WHERE chat_id = ${chat}), 0) * (${bound(device, chat)} >= 0) - after.${n} + hid.${n}`).join(", ")}
    FROM (SELECT ${fromParts()} FROM (SELECT ${part(c, "m")} FROM messages m WHERE m.chat_id = ${chat} AND ${bound(device, chat)} >= 0 AND m.created_at > ${bound(device, chat)}) d) after,
      (SELECT ${fromParts()} FROM (SELECT ${part(c, "m")} FROM message_hides x JOIN messages m ON m.id = x.message_id
        WHERE x.device_id = ${device} AND m.chat_id = ${chat} AND m.created_at > ${bound(device, chat)}) d) hid
    WHERE true
    ON CONFLICT (device_id, chat_id) DO UPDATE SET ${COUNTS.map((n) => `${n} = excluded.${n}`).join(", ")};`;
  const schema = `
    CREATE TABLE IF NOT EXISTS chat_counts (chat_id TEXT PRIMARY KEY, ${COUNTS.map((n) => `${n} INTEGER NOT NULL DEFAULT 0`).join(", ")});
    CREATE INDEX IF NOT EXISTS messages_media ON messages (chat_id, created_at) WHERE ${k.media};
    CREATE INDEX IF NOT EXISTS messages_other ON messages (chat_id, created_at) WHERE ${k.file};
    CREATE TRIGGER IF NOT EXISTS chat_counts_added AFTER INSERT ON messages BEGIN
      INSERT INTO chat_counts (chat_id) VALUES (new.chat_id) ON CONFLICT DO NOTHING;
      ${apply("new", "+")}
    END;
    CREATE TRIGGER IF NOT EXISTS chat_counts_removed AFTER DELETE ON messages BEGIN ${apply("old", "-")} END;
    CREATE TRIGGER IF NOT EXISTS chat_counts_changed AFTER UPDATE OF ${c.watched} ON messages BEGIN
      ${apply("old", "-")}
      INSERT INTO chat_counts (chat_id) VALUES (new.chat_id) ON CONFLICT DO NOTHING;
      ${apply("new", "+")}
    END;
    ${
      perDevice
        ? `
    CREATE TABLE IF NOT EXISTS chat_unseen (device_id TEXT NOT NULL, chat_id TEXT NOT NULL, ${COUNTS.map((n) => `${n} INTEGER NOT NULL DEFAULT 0`).join(", ")}, PRIMARY KEY (device_id, chat_id));
    CREATE INDEX IF NOT EXISTS message_hides_message ON message_hides (message_id);
    CREATE INDEX IF NOT EXISTS chat_clears_chat ON chat_clears (chat_id, cleared_at);
    CREATE TRIGGER IF NOT EXISTS chat_unseen_hidden AFTER INSERT ON message_hides BEGIN ${hide("new", "+")} END;
    CREATE TRIGGER IF NOT EXISTS chat_unseen_shown AFTER DELETE ON message_hides BEGIN ${hide("old", "-")} END;
    CREATE TRIGGER IF NOT EXISTS chat_unseen_cleared AFTER INSERT ON chat_clears BEGIN ${recount("new.device_id", "new.chat_id")} END;
    CREATE TRIGGER IF NOT EXISTS chat_unseen_recleared AFTER UPDATE ON chat_clears BEGIN ${recount("new.device_id", "new.chat_id")} END;
    CREATE TRIGGER IF NOT EXISTS chat_unseen_uncleared AFTER DELETE ON chat_clears BEGIN ${recount("old.device_id", "old.chat_id")} END;`
        : ""
    }`;
  db.exec("CREATE TABLE IF NOT EXISTS kept_counts (rules TEXT NOT NULL)");
  const kept = (db.prepare("SELECT rules FROM kept_counts").get() as { rules: string } | undefined)?.rules;
  if (kept === schema) return;
  // New, or the rules changed (a type now shown, say): built again and everything counted once.
  db.exec("BEGIN");
  try {
    for (const { type, name } of db.prepare("SELECT type, name FROM sqlite_master WHERE name IN ('chat_counts', 'chat_unseen', 'messages_media', 'messages_other') OR (type = 'trigger' AND (name LIKE 'chat_counts_%' OR name LIKE 'chat_unseen_%'))").all() as { type: string; name: string }[])
      if (type === "trigger" || type === "index") db.exec(`DROP ${type.toUpperCase()} IF EXISTS ${name}`);
    db.exec("DROP TABLE IF EXISTS chat_counts; DROP TABLE IF EXISTS chat_unseen");
    db.exec(schema);
    db.exec(`INSERT INTO chat_counts (chat_id, ${COUNTS.join(", ")}) SELECT chat_id, ${fromParts()} FROM (SELECT m.chat_id, ${part(c, "m")} FROM messages m) d GROUP BY chat_id`);
    if (perDevice) {
      const each = db.prepare("SELECT device_id AS d, chat_id AS c FROM chat_clears UNION SELECT DISTINCT x.device_id, m.chat_id FROM message_hides x JOIN messages m ON m.id = x.message_id").all() as { d: string; c: string }[];
      const one = db.prepare(recount("$d", "$c"));
      for (const { d, c: chat } of each) one.run({ d, c: chat });
    }
    db.exec("DELETE FROM kept_counts");
    db.prepare("INSERT INTO kept_counts (rules) VALUES (?)").run(schema);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** A chat's kept counts, less what `deviceId` doesn't see of it (see keepChatCounts). */
export function chatCounts(db: { prepare: (sql: string) => { get: (...args: string[]) => unknown } }, chatId: string, deviceId?: string): ChatCounts {
  const all = (db.prepare(`SELECT ${COUNTS.join(", ")} FROM chat_counts WHERE chat_id = ?`).get(chatId) as ChatCounts | undefined) ?? zero;
  if (deviceId === undefined) return { ...all };
  const not = (db.prepare(`SELECT ${COUNTS.join(", ")} FROM chat_unseen WHERE device_id = ? AND chat_id = ?`).get(deviceId, chatId) as ChatCounts | undefined) ?? zero;
  return Object.fromEntries(COUNTS.map((n) => [n, Math.max(0, all[n] - not[n])])) as unknown as ChatCounts;
}
