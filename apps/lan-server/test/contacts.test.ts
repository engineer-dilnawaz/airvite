import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pairChatId, type Message } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { ContactsStore } from "../src/contacts.js";

const JOHN = { id: "fedcba9876543210fedcba9876543210", name: "John's MacBook", publicKey: "B".repeat(87) };
const chat = pairChatId(JOHN.id);
const opened: ContactsStore[] = [];
async function open(dir?: string) {
  const store = await ContactsStore.open(dir ?? (await mkdtemp(join(tmpdir(), "landrop-contacts-"))));
  opened.push(store);
  return store;
}
afterEach(() => {
  for (const s of opened.splice(0)) s.close();
});
let at = 1;
const message = (text: string, senderId = "self"): Message => ({ id: randomUUID(), chatId: chat, senderId, senderName: "x", createdAt: at++, text });

describe("the contacts store", () => {
  it("makes this laptop's identity once and keeps it, named after its key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "landrop-contacts-"));
    const first = await open(dir);
    const { id, publicKey } = first.identity();
    first.close();
    opened.length = 0;
    const again = (await open(dir)).identity();
    expect(again.id).toBe(id);
    expect(again.publicKey).toBe(publicKey);
    expect(id).toBe(createHash("sha256").update(Buffer.from(publicKey, "base64url")).digest("hex").slice(0, 32));
  });

  // A message from a laptop whose clock is ahead is kept at our "now"; reading it must still count as read for them,
  // or their side says "Not delivered yet" forever.
  it("reports reads in the sender's clock when theirs ran ahead", async () => {
    const store = await open();
    store.add(JOHN);
    const early = { ...message("from the future", JOHN.id), createdAt: 1_000 };
    store.addMessage(early, "home");
    store.keepVouch(early.id, "vouch", 1_400);
    expect(store.readUpToTheirs(chat, 1_000)).toBe(1_400);
    // Before it: nothing of theirs read yet, so nothing moves.
    expect(store.readUpToTheirs(chat, 999)).toBe(999);
  });

  // "Separate per Wi-Fi" must only hide; switching back has to show everything again.
  it("tags each message with its Wi-Fi and filters by it without losing any", async () => {
    const store = await open();
    store.add(JOHN);
    const home = message("at home");
    const office = message("at the office", JOHN.id);
    store.addMessage(home, "home");
    store.addMessage(office, "office");
    expect(store.messages(chat).map((m) => m.text)).toEqual(["at home", "at the office"]);
    expect(store.messages(chat, { network: "office" }).map((m) => m.text)).toEqual(["at the office"]);
    expect(store.messages(chat).map((m) => m.id)).toEqual([home.id, office.id]);
  });

  // A message delivered twice (an answer lost on the way) or restored from the other side must not show twice.
  it("keeps one copy of a message that arrives again", async () => {
    const store = await open();
    store.add(JOHN);
    const m = message("once", JOHN.id);
    expect(store.addMessage(m, "home")).toBe(true);
    expect(store.addMessage(m, "home")).toBe(false);
    expect(store.messages(chat)).toHaveLength(1);
  });

  it("carries on the same chat when the same device is paired again", async () => {
    const store = await open();
    store.add(JOHN);
    store.addMessage(message("before"), "home");
    store.unpair(JOHN.id);
    expect(store.byId(JOHN.id)?.unpaired).toBe(true);
    store.add(JOHN);
    expect(store.byId(JOHN.id)?.unpaired).toBeUndefined();
    expect(store.byId(JOHN.id)?.repairedAt).toBeGreaterThan(0);
    expect(store.messages(chat).map((m) => m.text)).toEqual(["before"]);
  });

  it("keeps news for a device in order until it's heard, and drops it on unpairing", async () => {
    const store = await open();
    store.add(JOHN);
    store.enqueue(JOHN.id, { type: "read", chatId: chat, upTo: 1 });
    store.enqueue(JOHN.id, { type: "read", chatId: chat, upTo: 2 });
    expect(store.withNews().map((d) => d.id)).toEqual([JOHN.id]);
    const first = store.next(JOHN.id)!;
    expect(first.event).toMatchObject({ upTo: 1 });
    store.done(first.seq);
    expect(store.next(JOHN.id)!.event).toMatchObject({ upTo: 2 });
    store.unpair(JOHN.id);
    expect(store.next(JOHN.id)).toBeUndefined();
  });

  // A replayed request would let anyone on the Wi-Fi resend something a paired device once said.
  it("accepts each request nonce once", async () => {
    const store = await open();
    expect(store.rememberNonce("n1", Date.now())).toBe(true);
    expect(store.rememberNonce("n1", Date.now())).toBe(false);
  });

  it("remembers the history setting, one conversation everywhere by default", async () => {
    const store = await open();
    expect(store.pairedHistory()).toBe("everywhere");
    store.setPairedHistory("perWifi");
    expect(store.pairedHistory()).toBe("perWifi");
  });
});
