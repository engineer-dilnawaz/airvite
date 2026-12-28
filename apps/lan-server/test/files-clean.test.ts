import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pairChatId, privateChatId, routes, type Message } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/chat-counts.js";
import { ChatStore, machineId } from "../src/chat.js";
import { ContactsStore } from "../src/contacts.js";
import { fakeDiscovery } from "../src/discovery.js";
import { CLEAN_SLICE, cleanInSlices } from "../src/files-clean.js";
import { laptop, pairDirectly, type Laptop } from "./peers.js";

/**
 * Remove old files frees space on this computer alone. Taking a file anyone else reads from here, or this computer's
 * own (a pasted picture may have no other copy), would lose it for good; and reading the whole history every hour
 * would slow down as it grows. These check which files are due, that only this computer's copies go, and the slicing.
 */
const DAY = 86_400_000;
const now = Date.now();
const JOHN = { id: "fedcba9876543210fedcba9876543210", name: "John's MacBook", publicKey: "B".repeat(87) };
const chat = pairChatId(JOHN.id);
const file = (senderId: string, ageDays: number, status: "ready" | "remote" = "ready", deleted = false): Message => ({
  id: randomUUID(),
  chatId: chat,
  senderId,
  senderName: "x",
  createdAt: now - ageDays * DAY,
  attachment: { name: "photo.jpg", size: 10, mimeType: "image/jpeg", status },
  ...(deleted && { deleted: true }),
});

describe("slicing", () => {
  it("takes a big backlog a slice at a time and stops when none is due", async () => {
    const left = Array.from({ length: 250 }, (_, i) => `f${i}`);
    const reads: number[] = [];
    const gone = await cleanInSlices(
      (limit) => {
        const slice = left.slice(0, limit);
        reads.push(slice.length);
        return slice;
      },
      async (ids) => void left.splice(0, ids.length),
    );
    expect(gone).toBe(250);
    expect(reads).toEqual([CLEAN_SLICE, CLEAN_SLICE, 50]);
  });

  it("stops rather than going round forever when files can't be removed", async () => {
    let reads = 0;
    const stuck = Array.from({ length: CLEAN_SLICE }, (_, i) => `f${i}`);
    await cleanInSlices(() => (reads++, stuck), async () => {});
    expect(reads).toBe(2);
  });
});

describe("which paired chats' files are due", () => {
  const opened: ContactsStore[] = [];
  afterEach(() => {
    for (const s of opened.splice(0)) s.close();
  });

  it("is what the other device sent, stored here, older than the cut-off, oldest first; never this laptop's own", async () => {
    const store = await ContactsStore.open(await mkdtemp(join(tmpdir(), "landrop-clean-")));
    opened.push(store);
    store.add(JOHN);
    const older = file(JOHN.id, 60);
    const old = file(JOHN.id, 40);
    const recent = file(JOHN.id, 10);
    const mine = file("self", 60);
    const notHere = file(JOHN.id, 60, "remote");
    const deleted = file(JOHN.id, 60, "ready", true);
    for (const m of [old, recent, mine, notHere, deleted, older]) store.addMessage(m, "home");
    const before = now - 30 * DAY;
    expect(store.dueToClean(before, 10)).toEqual([older.id, old.id]);
    expect(store.dueToClean(before, 1)).toEqual([older.id]);
  });
});

describe("which of this Wi-Fi's files are due", () => {
  let dir: string;
  let store: ChatStore;
  let db: DatabaseSync;
  afterEach(async () => {
    db.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("is only a Lounge file fetched from the LANDrop holding it, never the one copy a chat reads from here", async () => {
    dir = await mkdtemp(join(tmpdir(), "landrop-clean-"));
    store = await ChatStore.open(dir, () => {});
    const me = { id: "a".repeat(32), name: "My laptop" };
    const friend = { id: "b".repeat(32), name: "Phone" };
    for (const d of [me, friend]) store.authenticateDevice(d.id, "secret", d.name);
    store.setMachine(me.id, machineId("host"));
    db = openDatabase(join(dir, "landrop.db"));
    const stored = (from: typeof me, chatId: string, holder: string | null, ageDays: number) => {
      const { id } = store.createAttachment(from, chatId, { name: "p.jpg", mimeType: "image/jpeg", size: 10, live: false });
      db.prepare("UPDATE messages SET att_status = 'ready', lounge_holder = ?, created_at = ? WHERE id = ?").run(holder, now - ageDays * DAY, id);
      return id;
    };
    const fetched = stored(friend, "group", "c".repeat(32), 60);
    stored(friend, "group", "c".repeat(32), 5);
    stored(friend, privateChatId(me.id, friend.id), null, 60);
    stored(friend, "group", null, 60);
    stored(me, "group", null, 60);
    expect(store.dueToClean(now - 30 * DAY, 10)).toEqual([fetched]);
  });
});

describe("Remove old files on a laptop", () => {
  const open: Laptop[] = [];
  afterEach(async () => {
    for (const l of open.splice(0)) await l.close().catch(() => {});
  });

  it("takes only this laptop's copies of others' old files: the messages stay, its own files and the other's copy stay", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    const john = await laptop(bus, "John's MacBook");
    open.push(me, john);
    pairDirectly(me, john);
    const theirs: Message = { ...file(john.id, 40), chatId: pairChatId(john.id) };
    const recent: Message = { ...file(john.id, 5), chatId: pairChatId(john.id) };
    const mine: Message = { ...file("self", 40), chatId: pairChatId(john.id) };
    for (const m of [theirs, recent, mine]) {
      me.contacts.addMessage(m, "home");
      await writeFile(join(me.contacts.filesDir, m.id), "bytes");
    }
    // John's own copy of what he sent, on his laptop.
    john.contacts.addMessage({ ...theirs, chatId: pairChatId(me.id), senderId: "self" }, "home");
    await writeFile(join(john.contacts.filesDir, theirs.id), "bytes");

    const res = await me.window.api("PUT", routes.pairedSettings, { filesClean: 30 });
    expect(res.status).toBe(200);
    expect((await res.json()).filesClean).toBe(30);

    // The old one is removed here, its message kept and saying so; its file gone from this laptop.
    const gone = me.contacts.message(theirs.id);
    expect(gone?.attachment).toBeUndefined();
    expect(gone?.removed).toMatchObject({ by: "self", auto: true });
    await expect(readFile(join(me.contacts.filesDir, theirs.id))).rejects.toThrow();
    // Newer than the cut-off, and this laptop's own however old: kept.
    for (const m of [recent, mine]) {
      expect(me.contacts.message(m.id)?.attachment?.status).toBe("ready");
      expect(await readFile(join(me.contacts.filesDir, m.id), "utf8")).toBe("bytes");
    }
    // The other laptop keeps its copy.
    expect(john.contacts.message(theirs.id)?.attachment?.status).toBe("ready");
    expect(await readFile(join(john.contacts.filesDir, theirs.id), "utf8")).toBe("bytes");
  });
});
