import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_UNREAD_COUNTED, isAvailable, linkCount, pairChatId, previewKind, privateChatId, type Message, type SharedTab } from "@landrop/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/chat-counts.js";
import { ChatStore } from "../src/chat.js";
import { ContactsStore } from "../src/contacts.js";

/**
 * The laptop reads a chat a page at a time as it's scrolled, as the Android app does, instead of the newest 500 of
 * every chat at once. A page that skips or repeats a message, shows one deleted for me, or a count that's off, would
 * be seen at once in a long chat: these walk whole chats page by page and check every message comes once, in order.
 */
describe("a chat read page by page", () => {
  let dir: string;
  let store: ChatStore;
  const me = { id: "a".repeat(32), name: "My laptop" };
  const friend = { id: "b".repeat(32), name: "Phone" };
  const stranger = { id: "c".repeat(32), name: "Someone else" };
  const chat = privateChatId(me.id, friend.id);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "landrop-pages-"));
    store = await ChatStore.open(dir, () => {});
    for (const d of [me, friend, stranger]) store.authenticateDevice(d.id, "secret", d.name);
  });
  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const say = (n: number, from = friend) => Array.from({ length: n }, (_, i) => store.createText(from, chat, `m${i}`).id);

  it("gives every message once, in order, walking back from the newest and forward again", () => {
    const ids = say(120);
    const first = store.page(me.id, chat, {}, 50);
    expect(first).toMatchObject({ older: true, newer: false });
    expect(first.messages.map((m) => m.id)).toEqual(ids.slice(70));

    const back: string[] = [...first.messages.map((m) => m.id)];
    let page = first;
    while (page.older) {
      page = store.page(me.id, chat, { before: back[0] }, 50);
      expect(page.newer).toBe(true);
      back.unshift(...page.messages.map((m) => m.id));
    }
    expect(back).toEqual(ids);

    const forward: string[] = [ids[0]!];
    for (let p = store.page(me.id, chat, { after: ids[0] }, 50); ; p = store.page(me.id, chat, { after: forward.at(-1) }, 50)) {
      forward.push(...p.messages.map((m) => m.id));
      if (!p.newer) break;
    }
    expect(forward).toEqual(ids);
  });

  // A reply or a search result opens the chat with that message in the middle.
  // An album bigger than the chat's loaded pages opens whole: read on its own, page by page, its place kept on each.
  it("reads one album whole, oldest first, page by page, and nothing else", () => {
    const album = randomUUID();
    const pick = (i: number) => store.createAttachment(me, chat, { name: `p${i}.jpg`, mimeType: "image/jpeg", size: 10, live: true }, undefined, album, { albumCount: 7, albumIndex: i }).id;
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      ids.push(pick(i));
      say(3);
    }
    const got: string[] = [];
    let page = store.page(me.id, chat, { album }, 3);
    for (;;) {
      got.push(...page.messages.map((m) => m.id));
      expect(page.messages.every((m, i) => m.albumId === album && m.albumCount === 7 && m.albumIndex === got.length - page.messages.length + i)).toBe(true);
      if (!page.newer) break;
      page = store.page(me.id, chat, { album, after: got.at(-1) }, 3);
    }
    expect(got).toEqual(ids);
  });

  it("opens around a message with it in the middle", () => {
    const ids = say(100);
    const page = store.page(me.id, chat, { around: ids[40] }, 21);
    expect(page.messages.map((m) => m.id)).toEqual(ids.slice(30, 51));
    expect(page).toMatchObject({ older: true, newer: true });
    expect(store.page(me.id, chat, { around: ids[2] }, 21).messages[0]!.id).toBe(ids[0]);
  });

  it("leaves out what this device cleared or deleted for itself, and only for it", () => {
    say(5);
    store.clearChat(chat, me.id);
    const kept = say(3);
    store.hide(kept[1]!, me.id);
    expect(store.page(me.id, chat, {}, 50).messages.map((m) => m.id)).toEqual([kept[0], kept[2]]);
    expect(store.page(friend.id, chat, {}, 50).messages).toHaveLength(8);
  });

  it("never shows a private chat to someone outside it", () => {
    const [id] = say(1);
    expect(() => store.page(stranger.id, chat, {}, 50)).toThrow();
    // Nor through a message of it named from another chat.
    expect(() => store.page(me.id, privateChatId(me.id, stranger.id), { before: id }, 50)).toThrow();
  });

  it("counts unread from others after the read, whatever the length, and stops counting at the cap", () => {
    say(3, me);
    const read = Date.now() + 1_000_000;
    expect(store.unread(me.id, {}, undefined)).toEqual({});
    expect(store.unread(me.id, {}, 0)).toEqual({});
    say(4);
    expect(store.unread(me.id, {}, 0)).toEqual({ [chat]: 4 });
    expect(store.unread(me.id, { [chat]: read }, 0)).toEqual({});
    say(MAX_UNREAD_COUNTED);
    expect(store.unread(me.id, {}, 0)[chat]).toBe(MAX_UNREAD_COUNTED);
  });

  /**
   * A chat's info reads counts the database kept as messages came, changed and went, never counted when asked. Kept
   * counts that drift from what the lists hold would show "310 photos" over 309: after each kind of change these walk
   * the whole chat and its Media, Files and Links page by page and check every count against what's there.
   */
  it("keeps a chat's counts equal to what its info lists, through every kind of change", async () => {
    const walk = (device: string, tab: SharedTab) => {
      const got: Message[] = [];
      for (let p = store.shared(device, chat, { tab, limit: 3 }); ; p = store.shared(device, chat, { tab, before: got.at(-1)!.id, limit: 3 })) {
        got.push(...p.messages);
        if (!p.older) return got;
      }
    };
    const check = (device: string) => {
      const all: Message[] = [];
      for (let p = store.page(device, chat, {}, 4); ; p = store.page(device, chat, { before: all[0]!.id }, 4)) {
        all.unshift(...p.messages);
        if (!p.older) break;
      }
      const alive = all.filter((m) => !m.deleted);
      const listed = alive.filter((m) => m.attachment && (isAvailable(m.attachment) || m.attachment.status === "offline")).reverse();
      const media = listed.filter((m) => m.attachment!.status !== "uploading" && !m.attachment!.folder && previewKind(m.attachment!) && previewKind(m.attachment!) !== "audio");
      const ids = (ms: Message[]) => ms.map((m) => m.id);
      expect(ids(walk(device, "media"))).toEqual(ids(media));
      expect(ids(walk(device, "files"))).toEqual(ids(listed.filter((m) => !media.includes(m))));
      expect(ids(walk(device, "links"))).toEqual(ids(alive.filter((m) => linkCount(m.text)).reverse()));
      expect(store.shared(device, chat, { tab: "media", limit: 1 }).counts).toEqual({
        messages: alive.length,
        photos: media.filter((m) => previewKind(m.attachment!) === "image").length,
        videos: media.filter((m) => previewKind(m.attachment!) === "video").length,
        files: listed.length - media.length,
        links: alive.reduce((n, m) => n + linkCount(m.text), 0),
      });
    };
    const both = () => [me.id, friend.id].forEach(check);
    const file = (name: string, mimeType: string, size = 1000, from = friend) => store.createAttachment(from, chat, { name, mimeType, size, live: true }).id;

    say(3);
    store.createText(friend, chat, "two: https://example.com/a and www.example.org.");
    store.createText(friend, chat, "the word http alone is not a link");
    const photo = file("a.jpg", "image/jpeg");
    file("b.mp4", "video/mp4");
    file("c.HEIC", "IMAGE/HEIC");
    const pdf = file("d.pdf", "application/pdf", 1000, me);
    file("huge.png", "image/png", 40 * 1024 * 1024);
    file("song.mp3", "audio/mpeg");
    store.createAttachment(friend, chat, { name: "pics", mimeType: "application/zip", size: 10, live: true, folder: { files: [] } });
    const uploading = store.createAttachment(friend, chat, { name: "e.jpg", mimeType: "image/jpeg", size: 10, live: false }).id;
    both();

    const edited = store.createText(me, chat, "plain").id;
    store.edit(edited, me.id, "now with http://example.net");
    store.takeOffline(photo, friend.id);
    await store.failUpload(uploading);
    await store.remove(pdf, me.id, false);
    both();

    // Deleted for me, and put back: only for me.
    store.hide(photo, me.id);
    store.hide(edited, me.id);
    both();
    store.restore(edited, me.id);
    both();

    // Cleared, then more, some deleted for me since: the clear covers what came before, however many.
    store.clearChat(chat, me.id);
    both();
    const later = say(2);
    file("f.webp", "image/webp");
    store.hide(later[0]!, me.id);
    both();
    store.clearChat(chat, me.id);
    say(1);
    both();
  });

  // A history from before counts were kept, or after the rules change, is counted once on opening, to the same.
  it("counts a history once when its counts weren't kept, to what keeping them gives", async () => {
    say(4);
    store.createAttachment(friend, chat, { name: "a.jpg", mimeType: "image/jpeg", size: 10, live: true });
    store.createText(friend, chat, "see https://example.com");
    store.hide(say(1)[0]!, me.id);
    const kept = [me.id, friend.id].map((d) => store.shared(d, chat, { tab: "links", limit: 1 }).counts);
    store.close();
    const db = openDatabase(join(dir, "landrop.db"));
    db.exec("DELETE FROM kept_counts");
    db.close();
    store = await ChatStore.open(dir, () => {});
    expect([me.id, friend.id].map((d) => store.shared(d, chat, { tab: "links", limit: 1 }).counts)).toEqual(kept);
    expect(kept[0]).toMatchObject({ messages: 6, photos: 1, links: 1 });
    expect(() => store.shared(stranger.id, chat, { tab: "media", limit: 1 })).toThrow();
  });

  it("finds each chat once on joining, newest of each, however many messages they hold", () => {
    say(400);
    store.createText(me, "group", "in the Lounge");
    const joined = store.history(me.id, 150);
    expect(joined.filter((m) => m.chatId === chat)).toHaveLength(150);
    expect(joined.filter((m) => m.chatId === "group")).toHaveLength(1);
    expect(store.history(stranger.id, 150).some((m) => m.chatId === chat)).toBe(false);
  });
});

describe("a paired chat read page by page", () => {
  const JOHN = { id: "fedcba9876543210fedcba9876543210", name: "John's MacBook", publicKey: "B".repeat(87) };
  const chat = pairChatId(JOHN.id);
  let contacts: ContactsStore;
  beforeEach(async () => {
    contacts = await ContactsStore.open(await mkdtemp(join(tmpdir(), "landrop-pages-paired-")));
    contacts.add(JOHN);
  });
  afterEach(() => contacts.close());

  // Messages from a paired device keep its clock: several can share a millisecond, and paging must still take each once.
  it("takes messages sent in the same millisecond once each", () => {
    const ids: string[] = [];
    for (let i = 0; i < 90; i++) {
      const m: Message = { id: randomUUID(), chatId: chat, senderId: i % 3 ? JOHN.id : "self", senderName: "x", createdAt: 1000 + Math.floor(i / 10), text: `m${i}` };
      contacts.addMessage(m, "home");
      ids.push(m.id);
    }
    const got: string[] = [];
    let page = contacts.page(chat, {}, 25)!;
    got.unshift(...page.messages.map((m) => m.id));
    while (page.older) {
      page = contacts.page(chat, { before: got[0] }, 25)!;
      got.unshift(...page.messages.map((m) => m.id));
    }
    expect(got).toEqual(ids);
    expect(contacts.unreadCount(chat, 0, 1000)).toBe(60);
    expect(contacts.unreadCount(chat, 0, 10)).toBe(10);
    expect(contacts.page(chat, { before: randomUUID() }, 25)).toBeUndefined();
  });

  // A big album opened reads only its own messages, through its index, oldest first, a page at a time.
  it("reads one album whole, page by page", () => {
    const album = randomUUID();
    const ids: string[] = [];
    for (let i = 0; i < 9; i++) {
      const inAlbum = i % 2 === 0;
      const m: Message = { id: randomUUID(), chatId: chat, senderId: JOHN.id, senderName: "x", createdAt: 1000 + i, ...(inAlbum ? { albumId: album, attachment: { name: `${i}.jpg`, mimeType: "image/jpeg", size: 1, status: "ready" as const } } : { text: "hi" }) };
      contacts.addMessage(m, "home");
      if (inAlbum) ids.push(m.id);
    }
    const got: string[] = [];
    for (let page = contacts.page(chat, { album }, 2)!; ; page = contacts.page(chat, { album, after: got.at(-1) }, 2)!) {
      got.push(...page.messages.map((m) => m.id));
      if (!page.newer) break;
    }
    expect(got).toEqual(ids);
  });

  // The same kept counts, read from each message's JSON: changed, deleted, and the chat cleared.
  it("keeps its counts as messages change and go", () => {
    const at = (i: number, more: Partial<Message>): Message => ({ id: randomUUID(), chatId: chat, senderId: JOHN.id, senderName: "x", createdAt: 1000 + i, ...more });
    const photo = at(1, { attachment: { name: "a.jpg", mimeType: "image/jpeg", size: 10, status: "ready" } });
    const link = at(2, { text: "https://example.com and www.example.org" });
    for (const m of [photo, link, at(3, { text: "hi" }), at(4, { attachment: { name: "b.pdf", mimeType: "application/pdf", size: 10, status: "ready" } })]) contacts.addMessage(m, "home");
    const counts = () => contacts.shared(chat, { tab: "media", limit: 5 })!.counts;
    expect(counts()).toEqual({ messages: 4, photos: 1, videos: 0, files: 1, links: 2 });
    contacts.updateMessage({ ...photo, attachment: { ...photo.attachment!, mimeType: "video/mp4" } });
    contacts.deleteMessage(link.id);
    expect(counts()).toEqual({ messages: 3, photos: 0, videos: 1, files: 1, links: 0 });
    expect(contacts.shared(chat, { tab: "files", limit: 5 })!.messages).toHaveLength(1);
    contacts.clearChat(chat);
    expect(counts()).toEqual({ messages: 0, photos: 0, videos: 0, files: 0, links: 0 });
  });
});
