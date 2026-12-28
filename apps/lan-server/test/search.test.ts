import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SEARCH_CAP, pairChatId, privateChatId, type Message, type SearchHit } from "@landrop/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../src/chat-counts.js";
import { ChatStore } from "../src/chat.js";
import { ContactsStore } from "../src/contacts.js";
import { dropSearchIndex, searchCount, searchIndexed, searchStep, type SearchColumns } from "../src/search-index.js";

/**
 * Search in a chat looks in the whole chat on this computer, not just what the window has loaded, as the Android app
 * does: how many match (up to SEARCH_CAP, "999+" past it), the newest first, then one step at a time to the next older
 * or newer. A step that skips or repeats a match, finds what was edited away, deleted or hidden, or shows a chat to
 * someone outside it, would be seen at once: these walk every match and check each comes once, in order.
 */

type Store = {
  count: (q: string) => Promise<number>;
  step: (q: string, from: SearchHit | undefined, older: boolean, dense: boolean) => Promise<SearchHit | null>;
};

/** Every match, newest first, stepped one at a time as the window steps through them. */
async function walk(s: Store, q: string, dense?: boolean): Promise<string[]> {
  const n = await s.count(q);
  const thick = dense ?? n >= SEARCH_CAP;
  const got: string[] = [];
  for (let hit = await s.step(q, undefined, true, thick); hit; hit = await s.step(q, hit, true, thick)) got.push(hit.id);
  return got;
}

/** Back from the oldest to the newest, newer each step. */
async function walkNewer(s: Store, q: string, from: SearchHit, dense = false): Promise<string[]> {
  const got: string[] = [];
  for (let hit = await s.step(q, from, false, dense); hit; hit = await s.step(q, hit, false, dense)) got.push(hit.id);
  return got;
}

describe("search in a chat on the host", () => {
  let dir: string;
  let store: ChatStore;
  const me = { id: "a".repeat(32), name: "My laptop" };
  const friend = { id: "b".repeat(32), name: "Phone" };
  const stranger = { id: "c".repeat(32), name: "Someone else" };
  const chat = privateChatId(me.id, friend.id);
  const as = (deviceId: string, chatId = chat): Store => ({
    count: (q) => store.searchCount(deviceId, chatId, q),
    step: (q, from, older, dense) => store.searchStep(deviceId, chatId, q, from, older, dense),
  });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "landrop-search-"));
    store = await ChatStore.open(dir, () => {});
    for (const d of [me, friend, stranger]) store.authenticateDevice(d.id, "secret", d.name);
  });
  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const say = (text: string, from = friend) => store.createText(from, chat, text).id;

  it("finds by the start of each word, any case or accent, newest first, and steps older and back newer", async () => {
    const hits = [say("Lunch at the café?"), say("no"), say("CAFE tomorrow then"), say("cafeteria is closed"), say("decaf only")];
    const s = as(me.id);
    expect(await s.count("cafe")).toBe(3);
    expect(await walk(s, "cafe")).toEqual([hits[3], hits[2], hits[0]]);
    expect((await s.step("cafe", undefined, true, false))!.id).toBe(hits[3]);
    const first = (await stepTo(s, "cafe", hits[0]!))!;
    expect(await walkNewer(s, "cafe", first)).toEqual([hits[2], hits[3]]);
    // Every word must start a word of the message, in any order.
    expect(await walk(s, "tomorrow caf")).toEqual([hits[2]]);
    expect(await s.count("closed lunch")).toBe(0);
  });

  it("finds a short or unspaced search inside words, by reading the chat", async () => {
    const hits = [say("abcdef"), say("xyz"), say("东京にいます")];
    const s = as(me.id);
    expect(await s.count("cd")).toBe(1);
    expect(await walk(s, "cd")).toEqual([hits[0]]);
    expect(await walk(s, "京に")).toEqual([hits[2]]);
  });

  // Search finds what people wrote, as on the phone: a file whose name matches isn't a match, by the index or reading.
  it("never finds a file by its name", async () => {
    store.createAttachment(friend, chat, { name: "Quarterly-report.pdf", mimeType: "application/pdf", size: 10, live: true });
    const said = say("the report is coming");
    const s = as(me.id);
    expect(await s.count("quarterly")).toBe(0);
    expect(await walk(s, "report")).toEqual([said]);
    expect(await walk(s, "report", true)).toEqual([said]);
    expect(await s.count("rt")).toBe(1);
  });

  // An index made when file names were in it is made again without them, so an old history stops finding files by name.
  it("remakes an index that held file names", async () => {
    store.createAttachment(friend, chat, { name: "Quarterly-report.pdf", mimeType: "application/pdf", size: 10, live: true });
    store.close();
    const db = openDatabase(join(dir, "landrop.db"));
    dropSearchIndex(db);
    db.exec("CREATE VIRTUAL TABLE messages_fts USING fts5(text, name, chat, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2')");
    db.exec("CREATE TABLE search_index (top INTEGER NOT NULL, upto INTEGER NOT NULL)");
    db.exec("INSERT INTO search_index (top, upto) SELECT MAX(rowid), MAX(rowid) FROM messages");
    db.exec("INSERT INTO messages_fts (rowid, text, name, chat) SELECT rowid, text, att_name, hex(chat_id) FROM messages");
    db.close();
    store = await ChatStore.open(dir, () => {});
    await vi.waitFor(async () => expect(await as(me.id).count("quarterly")).toBe(0));
    say("quarterly numbers");
    expect(await as(me.id).count("quarterly")).toBe(1);
  });

  it("counts no further than the cap, and steps on past it reading the chat", async () => {
    const ids = Array.from({ length: SEARCH_CAP + 5 }, (_, i) => say(`hello number ${i}`));
    const s = as(me.id);
    expect(await s.count("hello")).toBe(SEARCH_CAP);
    // Past the cap a step reads the chat from the last match, and still meets every one once, in order.
    const got = await walk(s, "hello", true);
    expect(got).toEqual([...ids].reverse());
    // The index steps the same way.
    expect(await walk(s, "hello", false)).toEqual(got);
  });

  it("takes messages in the same millisecond once each, in their order", async () => {
    store.close();
    const db = openDatabase(join(dir, "landrop.db"));
    const insert = db.prepare("INSERT INTO messages (id, sender_id, sender_name, created_at, chat_id, text) VALUES (?, ?, 'x', ?, ?, ?)");
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) {
      const id = randomUUID();
      insert.run(id, friend.id, 1000 + Math.floor(i / 10), chat, i % 2 ? `tick ${i}` : "other");
      if (i % 2) ids.push(id);
    }
    db.close();
    store = await ChatStore.open(dir, () => {});
    const s = as(me.id);
    for (const dense of [false, true]) {
      const got = await walk(s, "tick", dense);
      expect(got).toEqual([...ids].reverse());
      expect((await s.step("tick", undefined, true, dense))!.id).toBe(ids.at(-1));
    }
    const last = (await walk(s, "tick")).at(-1)!;
    const from = (await stepTo(s, "tick", last))!;
    expect(await walkNewer(s, "tick", from)).toEqual(ids.slice(1));
  });

  it("follows edits and deletes, and leaves out what this device cleared or hid, for it alone", async () => {
    const mine = store.createText(me, chat, "meet at noon").id;
    const gone = say("meeting moved");
    const hidden = say("meeting room 4");
    const s = as(me.id);
    expect(await s.count("meet")).toBe(3);

    store.edit(mine, me.id, "see you at lunch");
    expect(await walk(s, "meet")).toEqual([hidden, gone]);
    expect(await walk(s, "lunch")).toEqual([mine]);

    await store.remove(gone, friend.id, false);
    expect(await walk(s, "meeting")).toEqual([hidden]);

    store.hide(hidden, me.id);
    expect(await s.count("meeting")).toBe(0);
    expect(await walk(as(friend.id), "meeting")).toEqual([hidden]);

    store.clearChat(chat, friend.id);
    expect(await as(friend.id).count("lunch")).toBe(0);
    expect(await s.count("lunch")).toBe(1);
  });

  it("never searches a chat for someone outside it", async () => {
    say("secret plans");
    expect(() => store.searchCount(stranger.id, chat, "secret")).toThrow();
    expect(() => store.searchStep(stranger.id, chat, "secret", undefined, true, false)).toThrow();
    expect(await as(me.id).count("secret")).toBe(1);
  });

  // A history from before search had its index is indexed in the background, a slice at a time; until then search
  // reads the chat, and messages that come, change or go meanwhile are found as they are.
  it("indexes a history from before in the background, and finds what changes meanwhile", async () => {
    store.close();
    const db = openDatabase(join(dir, "landrop.db"));
    const insert = db.prepare("INSERT INTO messages (id, sender_id, sender_name, created_at, chat_id, text) VALUES (?, ?, 'x', ?, ?, ?)");
    const ids: string[] = [];
    db.exec("BEGIN");
    for (let i = 0; i < 12_000; i++) {
      const id = randomUUID();
      insert.run(id, friend.id, 1000 + i, chat, i % 1000 === 0 ? `banana ${i}` : `filler ${i}`);
      ids.push(id);
    }
    db.exec("COMMIT");
    dropSearchIndex(db);
    db.close();

    const indexed = () => {
      const raw = openDatabase(join(dir, "landrop.db"));
      const { top, upto } = raw.prepare("SELECT top, upto FROM search_index").get() as { top: number; upto: number };
      raw.close();
      return upto >= top;
    };
    store = await ChatStore.open(dir, () => {});
    // Its first slice is in; the rest still to come. Meanwhile one already indexed and one not yet change, and one comes.
    expect(indexed()).toBe(false);
    const early = ids[0]!;
    const late = ids[11_000]!;
    const raw = openDatabase(join(dir, "landrop.db"));
    raw.prepare("UPDATE messages SET text = 'cherry' WHERE id IN (?, ?)").run(early, late);
    raw.close();
    store.edit(store.createText(me, chat, "banana split").id, me.id, "banana bread");
    // Read from the chat until it's done.
    expect(await as(me.id).count("banana")).toBe(11);
    // A restart carries on where it stopped.
    store.close();
    store = await ChatStore.open(dir, () => {});
    await vi.waitFor(() => expect(indexed()).toBe(true), { timeout: 30_000 });
    const s = as(me.id);
    expect(await s.count("banana")).toBe(11);
    expect(await s.count("split")).toBe(0);
    expect(await s.count("bread")).toBe(1);
    expect(await walk(s, "cherry")).toEqual([late, early]);
    expect(await walk(s, "filler")).toHaveLength(11_988);
  }, 60_000);
});

/** The hit for message `id`, found by stepping from the newest. */
async function stepTo(s: Store, q: string, id: string): Promise<SearchHit | undefined> {
  for (let hit = await s.step(q, undefined, true, false); hit; hit = await s.step(q, hit, true, false)) if (hit.id === id) return hit;
  return undefined;
}

describe("search in a paired chat", () => {
  const JOHN = { id: "fedcba9876543210fedcba9876543210", name: "John's MacBook", publicKey: "B".repeat(87) };
  const chat = pairChatId(JOHN.id);
  let contacts: ContactsStore;
  beforeEach(async () => {
    contacts = await ContactsStore.open(await mkdtemp(join(tmpdir(), "landrop-search-paired-")));
    contacts.add(JOHN);
  });
  afterEach(() => contacts.close());
  const s = (): Store => ({ count: (q) => contacts.searchCount(chat, q), step: (q, from, older, dense) => contacts.searchStep(chat, q, from, older, dense) });
  const at = (i: number, more: Partial<Message>): Message => ({ id: randomUUID(), chatId: chat, senderId: JOHN.id, senderName: "x", createdAt: 1000 + Math.floor(i / 3), ...more });

  it("finds words, never file names, in order with shared milliseconds, and follows edits and deletes", async () => {
    const ms = [at(0, { text: "Holiday photos" }), at(1, { attachment: { name: "holiday.jpg", mimeType: "image/jpeg", size: 1, status: "ready" } }), at(2, { text: "nothing" }), at(3, { text: "more holidays" })];
    for (const m of ms) contacts.addMessage(m, "home");
    expect(await s().count("holiday")).toBe(2);
    expect(await walk(s(), "holiday")).toEqual([ms[3]!.id, ms[0]!.id]);
    expect(await walk(s(), "holiday", true)).toEqual([ms[3]!.id, ms[0]!.id]);
    contacts.updateMessage({ ...ms[0]!, text: "Weekend photos", editedAt: 2000 });
    contacts.deleteMessage(ms[3]!.id);
    expect(await walk(s(), "holiday")).toEqual([]);
    expect(await walk(s(), "weekend")).toEqual([ms[0]!.id]);
    contacts.clearChat(chat);
    expect(await s().count("photos")).toBe(0);
  });
});

/**
 * What a search costs: never more than the chat searched. A word said thousands of times in other chats but once here
 * is found reading this chat's match alone, not every chat's; and a search read slice by slice stops once whoever asked
 * has gone, rather than reading on through a long chat for no one.
 */
describe("what a search in a chat reads", () => {
  let dir: string;
  let db: ReturnType<typeof openDatabase>;
  /** Each message a search looks at past the index: counted by the chat's scope, which every one of them is checked against. */
  let reads = 0;
  const columns: SearchColumns = { text: (r) => `${r}text`, found: (r) => `${r}deleted IS NOT 1`, watched: "text, deleted", chatIndex: "messages_chat" };
  const scope = (chatId: string) => ({ sql: "counted(m.rowid) AND m.chat_id = ?", params: [chatId] });
  const asDb = () => ({ prepare: (sql: string) => db.prepare(sql), transaction: <T>(op: () => T) => op() }) as never;
  const fill = (chatId: string, n: number, text: (i: number) => string, at = 1000) => {
    const insert = db.prepare("INSERT INTO messages (id, sender_id, sender_name, created_at, chat_id, text) VALUES (?, 'x', 'x', ?, ?, ?)");
    db.exec("BEGIN");
    for (let i = 0; i < n; i++) insert.run(randomUUID(), at + i, chatId, text(i));
    db.exec("COMMIT");
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "landrop-search-cost-"));
    (await ChatStore.open(dir, () => {})).close();
    db = openDatabase(join(dir, "landrop.db"));
    reads = 0;
    db.function("counted", { deterministic: false }, (_row: unknown) => (reads++, 1));
  });
  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("reads only this chat's matches of a word common in other chats", async () => {
    fill("others", 20_000, (i) => `pancake number ${i}`);
    fill("mine", 2, (i) => (i === 0 ? "pancake for breakfast" : "nothing much"), 50_000);
    const ready = searchIndexed(asDb());
    expect(ready).toBe(true);
    expect(await searchCount(asDb(), columns, ready, "mine", scope("mine"), "pancake")).toBe(1);
    expect((await searchStep(asDb(), columns, ready, "mine", scope("mine"), "pancake", undefined, true, false))).not.toBeNull();
    // Every chat's matches read, then thrown away, would be 40,000.
    expect(reads).toBeLessThanOrEqual(4);
  });

  it("stops reading a long chat once whoever asked has gone", async () => {
    // Too short for the index: read slice by slice, and the one match is the oldest, three slices in.
    fill("mine", 50_000, (i) => (i === 0 ? "zq" : "filler"));
    const ready = searchIndexed(asDb());
    expect(await searchCount(asDb(), columns, ready, "mine", scope("mine"), "zq")).toBe(1);
    expect(await searchStep(asDb(), columns, ready, "mine", scope("mine"), "zq", undefined, true, false)).not.toBeNull();
    let slices = 0;
    const goneAfterOne = () => ++slices >= 1;
    expect(await searchCount(asDb(), columns, ready, "mine", scope("mine"), "zq", goneAfterOne)).toBe(0);
    expect(slices).toBe(1);
    slices = 0;
    expect(await searchStep(asDb(), columns, ready, "mine", scope("mine"), "zq", undefined, true, false, goneAfterOne)).toBeNull();
    expect(slices).toBe(1);
  });
});
