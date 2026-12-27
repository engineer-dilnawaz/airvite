import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { countsTowardStorageCap, pairChatId, privateChatId, type Message } from "@landrop/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { capTypeSql } from "../src/cap-sizes.js";
import { openDatabase } from "../src/chat-counts.js";
import { ChatStore, machineId } from "../src/chat.js";
import { ContactsStore } from "../src/contacts.js";

/**
 * Staying within the storage limit reads kept totals, and the oldest files only when some must go. A total that
 * drifted from the files would remove too much or too little, and an oldest-first that skipped or reordered one would
 * remove the wrong photos: these change files every way they change and check both against counting them all afresh.
 */
describe("the storage limit's kept totals", () => {
  let dir: string;
  let store: ChatStore;
  let db: DatabaseSync;
  const me = { id: "a".repeat(32), name: "My laptop" };
  const friend = { id: "b".repeat(32), name: "Phone" };
  const stranger = { id: "c".repeat(32), name: "Someone else" };
  const withMe = privateChatId(me.id, friend.id);
  const guestsOnly = privateChatId(friend.id, stranger.id);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "landrop-cap-"));
    store = await ChatStore.open(dir, () => {});
    for (const d of [me, friend, stranger]) store.authenticateDevice(d.id, "secret", d.name);
    store.setMachine(me.id, machineId("host"));
    db = openDatabase(join(dir, "landrop.db"));
  });
  afterEach(async () => {
    db.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  let clock = 1_000;
  /** A file from `from`, stored here now. */
  const stored = (from: { id: string; name: string }, chatId: string, name: string, mimeType: string, size: number) => {
    const { id } = store.createAttachment(from, chatId, { name, mimeType, size, live: false });
    db.prepare("UPDATE messages SET att_status = 'ready', att_stored_at = ? WHERE id = ?").run((clock += 10), id);
    return id;
  };

  /** What the limit counts, read the way it was before totals were kept: every stored file, filtered here. */
  const afresh = (viewer: string) => {
    const own = store.hostDevices();
    const rows = db
      .prepare(
        `SELECT id, chat_id AS chatId, sender_id AS senderId, att_size AS size, att_mime AS mimeType, att_name AS name
         FROM messages WHERE att_status = 'ready' AND deleted IS NULL ORDER BY COALESCE(att_stored_at, created_at), rowid`,
      )
      .all() as { id: string; chatId: string; senderId: string; size: number; mimeType: string; name: string }[];
    const files = rows.filter((r) => {
      const members = store.members(r.chatId);
      return !own.has(r.senderId) && countsTowardStorageCap(r) && (members === "everyone" || !!members?.includes(viewer));
    });
    return { ids: files.map((f) => f.id), files: files.length, bytes: files.reduce((n, f) => n + f.size, 0) };
  };
  const same = () => {
    const want = afresh(me.id);
    expect(store.capTotal(me.id)).toEqual({ files: want.files, bytes: want.bytes });
    expect([...store.capOldest(me.id, store.hostDevices())].map((f) => f.id)).toEqual(want.ids);
  };

  it("matches counting every file afresh, through every way files come, change and go", async () => {
    // More than one batch of the oldest, so reading on from where a batch ended is checked too.
    const ids = Array.from({ length: 450 }, (_, i) => stored(friend, i % 3 ? withMe : "group", `p${i}.jpg`, "image/jpeg", 100 + i));
    stored(friend, withMe, "notes.pdf", "application/pdf", 50);
    stored(friend, withMe, "backup", "application/octet-stream", 60);
    stored(friend, withMe, "Archive.ZIP", "application/octet-stream", 70);
    stored(me, withMe, "mine.jpg", "image/jpeg", 80);
    stored(stranger, guestsOnly, "theirs.jpg", "image/jpeg", 90);
    same();

    // Removed to save space, deleted for everyone, gone from the history altogether.
    await store.evictFile(ids[5]!, me.id);
    db.prepare("UPDATE messages SET deleted = 1 WHERE id = ?").run(ids[6]!);
    db.prepare("DELETE FROM messages WHERE id = ?").run(ids[7]!);
    same();

    // Stored again later: it moves to the newest.
    db.prepare("UPDATE messages SET att_stored_at = ? WHERE id = ?").run((clock += 10), ids[0]!);
    same();

    // The phone becomes one of this computer's own windows: none of its files count, then all of them again.
    store.setMachine(friend.id, machineId("host"));
    same();
    store.setMachine(friend.id, machineId("phone"));
    same();

    // Kept totals lost (an older version's history): counted once on opening, to the same.
    store.close();
    db.exec("DELETE FROM kept_caps");
    store = await ChatStore.open(dir, () => {});
    same();
    expect(store.capFile(ids[1]!, me.id, store.hostDevices())).toMatchObject({ id: ids[1], size: 101 });
    expect(store.capFile(ids[5]!, me.id, store.hostDevices())).toBeUndefined();
  });

  // The SQL that keeps the totals and the rule the window and the phones go by must say the same of every file.
  it("counts the same types the protocol does", () => {
    const sample: [string, string][] = [
      ["image/jpeg", "a.jpg"], ["IMAGE/HEIC", "a.heic"], ["video/mp4", "v"], ["application/zip", "z"], ["application/x-zip", "z"],
      ["application/x-zip-compressed", "z"], ["application/octet-stream", "b.Zip"], ["application/pdf", "zip.pdf"], ["text/plain", "a.zipx"],
      ["audio/mpeg", "song.mp3"], ["imagery/x", "i"],
    ];
    const check = db.prepare(`SELECT ${capTypeSql("$mime", "$name")} AS counts`);
    for (const [mimeType, name] of sample) expect(!!(check.get({ mime: mimeType, name }) as { counts: number }).counts, `${mimeType} ${name}`).toBe(countsTowardStorageCap({ mimeType, name }));
  });
});

describe("a paired chat's storage limit totals", () => {
  const JOHN = { id: "fedcba9876543210fedcba9876543210", name: "John's MacBook", publicKey: "B".repeat(87) };
  const chat = pairChatId(JOHN.id);
  let contacts: ContactsStore;
  beforeEach(async () => {
    contacts = await ContactsStore.open(await mkdtemp(join(tmpdir(), "landrop-cap-paired-")));
    contacts.add(JOHN);
  });
  afterEach(() => contacts.close());

  it("counts what the other device sent and is stored here, as it changes and goes", () => {
    const file = (i: number, from: string, mimeType: string, status: "ready" | "uploading" = "ready"): Message => ({
      id: randomUUID(), chatId: chat, senderId: from, senderName: "x", createdAt: 1000 + i, attachment: { name: `f${i}`, mimeType, size: 10 + i, status },
    });
    const kept = [file(1, JOHN.id, "image/jpeg"), file(2, "self", "image/jpeg"), file(3, JOHN.id, "application/pdf"), file(4, JOHN.id, "video/mp4", "uploading"), file(5, JOHN.id, "video/mp4")];
    for (const m of kept) contacts.addMessage(m, "home");
    const oldest = () => [...contacts.capOldest()].map((f) => f.id);
    expect(contacts.capTotal()).toEqual({ files: 2, bytes: 26 });
    expect(oldest()).toEqual([kept[0]!.id, kept[4]!.id]);

    contacts.updateMessage({ ...kept[3]!, attachment: { ...kept[3]!.attachment!, status: "ready" } });
    contacts.deleteMessage(kept[0]!.id);
    expect(contacts.capTotal()).toEqual({ files: 2, bytes: 29 });
    expect(oldest()).toEqual([kept[3]!.id, kept[4]!.id]);
    expect(contacts.capFile(kept[1]!.id)).toBeUndefined();
  });
});
