import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GROUP_CHAT_ID, privateChatId } from "@landrop/protocol";
import { ChatStore, machineId } from "../src/chat.js";
import { isTestMessage } from "../src/test-data.js";

/** Developer mode's test data: a full history to try the app with, that must never mix with real chats or leave the computer. */
describe("test data", () => {
  let dir: string;
  let store: ChatStore;
  const self = "a".repeat(32);
  const friend = "b".repeat(32);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "landrop-test-data-"));
    store = await ChatStore.open(dir, () => {});
    store.authenticateDevice(self, "secret", "My laptop");
    store.setMachine(self, machineId("host"));
    store.authenticateDevice(friend, "secret", "Real phone");
  });
  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("fills the window's chats with made-up devices, groups, unread messages and files, then takes only those out again", async () => {
    const real = store.createText({ id: friend, name: "Real phone" }, privateChatId(self, friend), "a real message");
    const lounge = store.createText({ id: self, name: "My laptop" }, GROUP_CHAT_ID, "said in the Lounge for real");

    const added = await store.fillTestData();
    expect(added).toBeGreaterThan(15_000);
    expect(store.directory().length).toBe(2 + 36);
    expect(store.groupsOf(self)).toHaveLength(10);
    const history = store.history(self, 100_000);
    expect(history.some((m) => m.replyTo)).toBe(true);
    expect(history.some((m) => m.editedAt)).toBe(true);
    expect(history.some((m) => m.attachment?.status === "ready" && m.attachment.name === "Everything.zip")).toBe(true);
    // Some chats are left with messages after what the window has read: they show as unread.
    const readUpTo = new Map(store.readsFor(self).filter((r) => r.deviceId === self).map((r) => [r.chatId, r.upTo]));
    expect(history.some((m) => m.senderId !== self && m.createdAt > (readUpTo.get(m.chatId) ?? Infinity))).toBe(true);
    expect((await readdir(join(dir, "files"))).length).toBeGreaterThan(5);

    await store.removeTestData();
    expect(store.directory().map((d) => d.id).sort()).toEqual([self, friend]);
    expect(store.groupsOf(self)).toEqual([]);
    expect(store.history(self, 100_000).map((m) => m.id).sort()).toEqual([real.id, lounge.id].sort());
    expect(await readdir(join(dir, "files")).catch(() => [])).toEqual([]);
  }, 30_000);

  it("never passes a made-up Lounge message on to other LANDrops, while real ones still go", async () => {
    const real = store.createText({ id: self, name: "My laptop" }, GROUP_CHAT_ID, "said in the Lounge for real");
    await store.fillTestData();
    const shared = store.loungeSince(0, "c".repeat(32), true);
    expect(shared.map((m) => m.id)).toEqual([real.id]);
    expect(isTestMessage(real.id)).toBe(false);
  }, 30_000);

  it("says to open the window first when there's no window to fill chats for", async () => {
    const empty = await ChatStore.open(await mkdtemp(join(tmpdir(), "landrop-test-data-")), () => {});
    await expect(empty.fillTestData()).rejects.toThrow("Open AirVite's window");
    empty.close();
  });
});
