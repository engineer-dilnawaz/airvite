import { GROUP_CHAT_ID, pairChatId, privateChatId, routes, type Message } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { ownMessageKey, seal, sharedKey, signedHeaders, vouch } from "../src/pair-crypto.js";
import { connect, laptop, pairDirectly, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close().catch(() => {});
});
const say = async (from: Laptop, chatId: string, text: string) => (await (await from.window.api("POST", routes.messages, { chatId, text })).json()) as Message;
const edit = (from: { api: Laptop["window"]["api"] }, id: string, text: string) => from.api("PATCH", routes.message(id), { text });

describe("editing a sent message", () => {
  // Fixing a typo in a private chat: both sides see the new words, marked edited; nobody else can change them.
  it("changes a message in a Wi-Fi chat for both, and only its sender can", async () => {
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac");
    open.push(me);
    const sam = await connect(me.base, "Sam's phone");
    const chatId = privateChatId(me.window.self, sam.self);
    const sent = await say(me, chatId, "lunch at one?");
    expect((await edit(sam, sent.id, "hijacked")).status).toBe(403);
    const res = await edit(me.window, sent.id, "lunch at two?");
    expect(res.status).toBe(200);
    const seen = await sam.waitFor("message:updated", (e) => e.message.id === sent.id);
    expect(seen.message).toMatchObject({ text: "lunch at two?", editedAt: expect.any(Number) });
    sam.close();
  });

  // A paired laptop takes the new words only from the one who sent them, signed and sealed like the message, and
  // keeps their word for the new text, so a history given back still proves it's theirs.
  it("changes a message on a paired laptop, with the sender's word for the new text", async () => {
    const bus = fakeDiscovery.bus();
    const [me, john] = await Promise.all(["Sayyam's Mac", "John's MacBook"].map((n) => laptop(bus, n)));
    open.push(me, john);
    pairDirectly(me, john);
    const sent = await say(me, pairChatId(john.id), "see you at 5");
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    expect((await edit(me.window, sent.id, "see you at 6")).status).toBe(200);
    const seen = await john.window.waitFor("message:updated", (e) => e.message.id === sent.id);
    expect(seen.message).toMatchObject({ text: "see you at 6", editedAt: expect.any(Number) });
    expect(john.contacts.vouchOf(sent.id)?.vouch).toBe(vouch(ownMessageKey(me.contacts.identity()), { id: sent.id, createdAt: sent.createdAt, text: "see you at 6" }));

    // John can't rewrite what I said in his copy by sending news of an edit as if it were mine.
    const theirs = await say(john, pairChatId(me.id), "my words");
    await me.window.waitFor("message:created", (e) => e.message.id === theirs.id);
    const body = JSON.stringify({ sealed: seal(sharedKey(john.contacts.identity(), me.contacts.identity().publicKey), JSON.stringify({ type: "edit", messageId: sent.id, text: "forged", vouch: "x" }), `landrop-event:${john.id}`) });
    await fetch(me.base + routes.peerEvents, {
      method: "POST",
      headers: { ...signedHeaders(john.contacts.identity(), "POST", routes.peerEvents, body), "content-type": "application/landrop-peer+json", "x-landrop-to": me.id },
      body,
    });
    expect(me.contacts.message(sent.id)?.text).toBe("see you at 6");
  });

  // Every LANDrop on the Wi-Fi keeps the Lounge: an edit reaches each copy, but only from the one who said it.
  it("changes a Lounge message on every LANDrop, and ignores anyone else's change", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac", undefined, "home", { lounge: true });
    const john = await laptop(bus, "John's MacBook", undefined, "home", { lounge: true });
    open.push(me, john);
    const sent = await say(me, GROUP_CHAT_ID, "pizza tonight");
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    expect((await edit(me.window, sent.id, "pizza tomorrow")).status).toBe(200);
    const seen = await john.window.waitFor("message:updated", (e) => e.message.id === sent.id);
    expect(seen.message.text).toBe("pizza tomorrow");

    const forged = { ...sent, senderId: "someone-else", text: "no pizza", editedAt: Date.now() + 1 };
    await fetch(john.base + routes.lounge, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [forged] }) });
    const kept = (await (await fetch(john.base + routes.lounge)).json()) as { messages: Message[] };
    expect(kept.messages.find((m) => m.id === sent.id)?.text).toBe("pizza tomorrow");
  });
});
