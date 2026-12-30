import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guestChatId, isReactionEmoji, pairChatId, routes, type Message } from "@landrop/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContactsStore } from "../src/contacts.js";
import { fakeDiscovery } from "../src/discovery.js";
import { mayReact } from "../src/guests.js";
import { open as unseal, seal, sharedKey, signedHeaders } from "../src/pair-crypto.js";
import { laptop, pairDirectly, type Laptop } from "./peers.js";

const open: Laptop[] = [];
const stores: ContactsStore[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close().catch(() => {});
  for (const s of stores.splice(0)) s.close();
});

async function store() {
  const s = await ContactsStore.open(await mkdtemp(join(tmpdir(), "landrop-reactions-")));
  stores.push(s);
  return s;
}
const text = (chatId: string, words = "hello"): Message => ({ id: randomUUID(), chatId, senderId: "someone", senderName: "Someone", createdAt: Date.now(), text: words });
const emojis = (s: ContactsStore, id: string) => s.reactionsOf(id).map((r) => `${r.by}:${r.emoji}`);

// One reaction per person per message, and the newest word of theirs wins wherever news of it arrives late or twice:
// a phone and a laptop that hear the same reactions in different orders must still end up showing the same chips.
describe("keeping reactions", () => {
  it("keeps only the newest of each person's reactions, whatever order they arrive in", async () => {
    const s = await store();
    const m = text("pair:abc");
    s.addMessage(m, "home");
    expect(s.react(m.id, "ann", "👍", 10)).toBe(true);
    // Replaced: still one of Ann's.
    expect(s.react(m.id, "ann", "❤️", 20)).toBe(true);
    // Late news of an earlier pick changes nothing.
    expect(s.react(m.id, "ann", "😂", 15)).toBe(false);
    // The same again, or arriving twice, isn't a change worth telling anyone of.
    expect(s.react(m.id, "ann", "❤️", 20)).toBe(false);
    expect(s.react(m.id, "bob", "👍", 12)).toBe(true);
    expect(emojis(s, m.id)).toEqual(["bob:👍", "ann:❤️"]);
  });

  it("remembers a reaction taken back, so older news can't bring it back", async () => {
    const s = await store();
    const m = text("pair:abc");
    s.addMessage(m, "home");
    s.react(m.id, "ann", "👍", 10);
    expect(s.react(m.id, "ann", null, 20)).toBe(true);
    expect(s.react(m.id, "ann", "👍", 15)).toBe(false);
    expect(emojis(s, m.id)).toEqual([]);
    // A later pick still counts.
    expect(s.react(m.id, "ann", "😮", 30)).toBe(true);
    expect(emojis(s, m.id)).toEqual(["ann:😮"]);
  });

  it("keeps the time of the same reaction said again, so an older removal arriving after it loses", async () => {
    const s = await store();
    const m = text("pair:abc");
    s.addMessage(m, "home");
    s.react(m.id, "ann", "👍", 10);
    s.react(m.id, "ann", "👍", 30);
    expect(s.react(m.id, "ann", null, 20)).toBe(false);
    expect(emojis(s, m.id)).toEqual(["ann:👍"]);
  });

  it("reads reactions with the message's page, and drops them when it's deleted for everyone", async () => {
    const s = await store();
    const m = text("pair:abc");
    s.addMessage(m, "home");
    s.react(m.id, "ann", "👍", 10);
    expect(s.page("pair:abc", {}, 50)!.messages[0]!.reactions).toEqual([{ by: "ann", emoji: "👍" }]);
    s.deleteMessage(m.id);
    expect(s.reactionsOf(m.id)).toEqual([]);
    expect(s.page("pair:abc", {}, 50)!.messages[0]!.reactions).toBeUndefined();
  });

  it("keeps a message's reactions while it waits in Deleted for me, and brings them back with it", async () => {
    const s = await store();
    const m = text("pair:abc");
    s.addMessage(m, "home");
    s.react(m.id, "ann", "❤️", 10);
    s.forgetMessage(m.id, Date.now());
    expect(s.restoreMessage(m.id)!.reactions).toEqual([{ by: "ann", emoji: "❤️" }]);
    // Gone for good from the trash: its reactions go too.
    s.forgetMessage(m.id, 1);
    s.emptyTrash(2);
    expect(s.reactionsOf(m.id)).toEqual([]);
  });

  it("takes one emoji only", () => {
    for (const ok of ["👍", "❤️", "👍🏽", "👨‍👩‍👧‍👦", "🇵🇰", "1️⃣", "🏳️‍🌈"]) expect(isReactionEmoji(ok), ok).toBe(true);
    // A joiner at either end stays one grapheme but joins nothing; the phones refuse it, so the laptops must too.
    for (const bad of ["", "a", "ok", "👍👍", "❤️ ", "<b>", "👍".repeat(20), "👍\u200D", "\u200D👍"]) expect(isReactionEmoji(bad), bad).toBe(false);
  });
});

async function laptops() {
  const bus = fakeDiscovery.bus();
  const me = await laptop(bus, "Sayyam's Mac");
  const john = await laptop(bus, "John's MacBook");
  open.push(me, john);
  pairDirectly(me, john);
  return { me, john };
}
const say = async (from: Laptop, to: Laptop, words: string) => {
  const res = await from.window.api("POST", routes.messages, { chatId: pairChatId(to.id), text: words });
  return (await res.json()) as Message;
};
const until = async (check: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};
/** News sent as `from` would send it: sealed for `to` and signed with `from`'s key. */
const forge = (from: Laptop, to: Laptop, event: unknown) => {
  const body = JSON.stringify({ sealed: seal(sharedKey(from.contacts.identity(), to.contacts.identity().publicKey), JSON.stringify(event), `landrop-event:${from.id}`) });
  return fetch(to.base + routes.peerEvents, {
    method: "POST",
    headers: { ...signedHeaders(from.contacts.identity(), "POST", routes.peerEvents, body), "content-type": "application/landrop-peer+json", "x-landrop-to": to.id },
    body,
  });
};

describe("reacting in a paired chat", () => {
  it("shows a reaction on both sides, replaces it, and takes it back", async () => {
    const { me, john } = await laptops();
    const sent = await say(john, me, "Lunch?");
    await until(() => !!me.contacts.message(sent.id));
    const react = (emoji: string | null) => me.window.api("POST", routes.messageReact(sent.id), { emoji });
    expect((await react("👍")).status).toBe(204);
    await john.window.waitFor("message:reactions", (e) => e.messageId === sent.id && e.reactions[0]?.emoji === "👍");
    // On John's side it's by Sayyam's laptop, as the other device; in Sayyam's window, by its own device.
    expect(john.contacts.reactionsOf(sent.id)).toEqual([{ by: me.id, emoji: "👍" }]);
    await me.window.waitFor("message:reactions", (e) => e.reactions[0]?.by === me.window.self);
    await react("❤️");
    await until(() => john.contacts.reactionsOf(sent.id)[0]?.emoji === "❤️");
    expect(john.contacts.reactionsOf(sent.id)).toHaveLength(1);
    await react(null);
    await until(() => john.contacts.reactionsOf(sent.id).length === 0);
  });

  // Released apps refuse a lone unknown event (400) but skip an unknown piece of a batch: a reaction always goes in
  // one, so an older app ignores it rather than refusing it.
  it("always sends a reaction inside a batch, even alone", async () => {
    const { me, john } = await laptops();
    const sent = await say(john, me, "Lunch?");
    await until(() => !!me.contacts.message(sent.id));
    const posts = vi.spyOn(globalThis, "fetch");
    await me.window.api("POST", routes.messageReact(sent.id), { emoji: "😂" });
    await until(() => john.contacts.reactionsOf(sent.id).length === 1);
    const bodies = posts.mock.calls.filter(([url]) => String(url) === john.base + routes.peerEvents).map(([, init]) => String((init as RequestInit).body));
    posts.mockRestore();
    const key = sharedKey(me.contacts.identity(), john.contacts.identity().publicKey);
    const events = bodies.map((b) => JSON.parse(unseal(key, JSON.parse(b).sealed, `landrop-event:${me.id}`).toString()));
    expect(events).toEqual([{ type: "batch", events: [expect.objectContaining({ type: "react", messageId: sent.id, emoji: "😂" })] }]);
  });

  it("skips a reaction it can't take within a batch and hears the rest", async () => {
    const { me, john } = await laptops();
    const mine = await say(me, john, "Lunch?");
    await until(() => !!john.contacts.message(mine.id));
    const res = await forge(john, me, {
      type: "batch",
      events: [
        { type: "react", messageId: mine.id, emoji: "not an emoji", at: 1 },
        { type: "react", messageId: randomUUID(), emoji: "👍", at: 2 },
        { type: "from-the-future" },
        { type: "react", messageId: mine.id, emoji: "😮", at: 3 },
      ],
    });
    expect(res.status).toBe(204);
    expect(me.contacts.reactionsOf(mine.id)).toEqual([{ by: john.id, emoji: "😮" }]);
  });

  it("tells the host app of a reaction to its own message, never of one taken back", async () => {
    const bus = fakeDiscovery.bus();
    const told: string[] = [];
    const me = await laptop(bus, "Sayyam's Mac", undefined, "home", { onReaction: ({ name, emoji }) => void told.push(`${name} ${emoji}`) });
    const john = await laptop(bus, "John's MacBook");
    open.push(me, john);
    pairDirectly(me, john);
    const mine = await say(me, john, "Lunch?");
    await until(() => !!john.contacts.message(mine.id));
    await john.window.api("POST", routes.messageReact(mine.id), { emoji: "❤️" });
    await until(() => told.length === 1);
    await john.window.api("POST", routes.messageReact(mine.id), { emoji: null });
    await until(() => me.contacts.reactionsOf(mine.id).length === 0);
    expect(told).toEqual(["John's MacBook ❤️"]);
  });
});

// A guest's page is someone else's code on the Wi-Fi: the host takes a reaction only to a message in that guest's own
// chat that's still there, and only one emoji, whatever the page sends.
describe("a guest's reaction on the host", () => {
  const chatId = guestChatId("0".repeat(32));
  const theirs = { ...text(chatId), senderId: "guest-1" };
  const hosts = { ...text(chatId), senderId: "self" };
  it("is taken for either side's message in their chat, or to take theirs back", () => {
    expect(mayReact(theirs, chatId, "👍")).toBe(true);
    expect(mayReact(hosts, chatId, "❤️")).toBe(true);
    expect(mayReact(hosts, chatId, null)).toBe(true);
  });
  it("is refused for another chat's message, a deleted one, or anything but one emoji", () => {
    expect(mayReact(undefined, chatId, "👍")).toBe(false);
    expect(mayReact({ ...hosts, chatId: guestChatId("1".repeat(32)) }, chatId, "👍")).toBe(false);
    expect(mayReact({ ...hosts, chatId: pairChatId("x") }, chatId, "👍")).toBe(false);
    expect(mayReact({ id: hosts.id, chatId, senderId: "self", senderName: "Me", createdAt: 1, deleted: true }, chatId, "👍")).toBe(false);
    for (const bad of ["ok", "👍👍", "", 7, {}, ["👍"], undefined]) expect(mayReact(hosts, chatId, bad)).toBe(false);
  });
});
