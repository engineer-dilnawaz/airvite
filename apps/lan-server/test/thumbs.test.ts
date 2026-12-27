import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateChatId } from "@landrop/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatStore } from "../src/chat.js";

/**
 * A grid's thumbnails are kept with the history so they're made once. Kept past their file, they'd fill the disk with
 * pictures of files that are gone: each must go the moment its file or message does, whichever way that happens.
 */
describe("kept thumbnails", () => {
  let dir: string;
  let store: ChatStore;
  const me = { id: "a".repeat(32), name: "Laptop" };
  const friend = { id: "b".repeat(32), name: "Phone" };
  const chat = privateChatId(me.id, friend.id);
  const jpeg = Buffer.from([0xff, 0xd8, 1, 2, 3]);
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "landrop-thumbs-"));
    store = await ChatStore.open(dir, () => {});
    for (const d of [me, friend]) store.authenticateDevice(d.id, "secret", d.name);
  });
  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const photo = (live = true) => store.createAttachment(me, chat, { name: "a.jpg", mimeType: "image/jpeg", size: 10, live }).id;

  it("keeps one made, and lets it go with its message or its file", async () => {
    const [kept, removed, failed, other] = [photo(), photo(), photo(false), photo()];
    for (const id of [kept, removed, failed, other]) store.keepThumbnail(id, 480, jpeg);
    expect(store.thumbnail(kept, 480)).toEqual(jpeg);
    expect(store.thumbnail(kept, 160)).toBeUndefined();

    await store.remove(removed, me.id, false);
    await store.failUpload(failed);
    store.takeOffline(other, me.id);
    expect(store.thumbnail(removed, 480)).toBeUndefined();
    expect(store.thumbnail(failed, 480)).toBeUndefined();
    // Away for now, not gone: kept.
    expect(store.thumbnail(other, 480)).toEqual(jpeg);

    // Nothing kept for a message that isn't here.
    store.keepThumbnail("not-a-message", 480, jpeg);
    expect(store.thumbnail("not-a-message", 480)).toBeUndefined();
  });

  // Within the cap, the ones not seen for longest go first; the count it goes by stays right as they come and go.
  it("keeps within its bytes, letting the least recently seen go first", async () => {
    const [a, b, c] = [photo(), photo(), photo()];
    const ten = Buffer.alloc(10, 1);
    store.keepThumbnail(a, 480, ten);
    await new Promise((r) => setTimeout(r, 5));
    store.keepThumbnail(b, 480, ten);
    await new Promise((r) => setTimeout(r, 5));
    store.keepThumbnail(c, 480, ten);
    store.keepThumbnail(c, 480, ten);
    expect(store.thumbnailBytes()).toBe(30);
    await new Promise((r) => setTimeout(r, 5));
    store.thumbnail(a, 480);
    store.trimThumbnails(20);
    expect([a, b, c].map((id) => !!store.thumbnail(id, 480))).toEqual([true, false, true]);
    await store.remove(c, me.id, false);
    expect(store.thumbnailBytes()).toBe(10);
    store.trimThumbnails(0);
    expect(store.thumbnailBytes()).toBe(0);
  });
});
