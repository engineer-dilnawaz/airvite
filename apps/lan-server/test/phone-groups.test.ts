import { randomBytes } from "node:crypto";
import { phoneGroupChatId, routes, type Group, type Message } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { seal, sharedKey, signedHeaders } from "../src/pair-crypto.js";
import { connect, laptop, pairDirectly, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close().catch(() => {});
});
const until = async (check: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};
/** News sent as `from` would send it, phone or laptop: sealed for `to` and signed with `from`'s key. */
const forge = (from: Laptop, to: Laptop, event: unknown) => {
  const body = JSON.stringify({ sealed: seal(sharedKey(from.contacts.identity(), to.contacts.identity().publicKey), JSON.stringify(event), `landrop-event:${from.id}`) });
  return fetch(to.base + routes.peerEvents, {
    method: "POST",
    headers: { ...signedHeaders(from.contacts.identity(), "POST", routes.peerEvents, body), "content-type": "application/landrop-peer+json", "x-landrop-to": to.id },
    body,
  });
};
/** A group as the Android app sends it (Wire.kt's WireGroup). */
const phoneGroup = (id: string, maker: Laptop, members: Laptop[]) => ({
  type: "group",
  group: { id, name: "Weekend", members: members.map((m) => m.id), createdBy: maker.id, createdAt: 1, updatedAt: 1, names: { [maker.id]: maker.name } },
  added: members.map((m) => m.id),
});
const said = (id: string, text: string) => ({ type: "group:message", message: { id: crypto.randomUUID(), chatId: id, createdAt: Date.now(), text } });

// Groups made on phones have no host: each member keeps its own copy, and only members it's paired with may speak
// in it. A laptop must never file a group's words anywhere else, above all not in one of its own groups.
describe("groups made on paired phones", () => {
  it("keeps what a paired member says, drops what anyone else says, and never mixes it with its own groups", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    const phone = await laptop(bus, "Pixel");
    const friend = await laptop(bus, "Friend's Pixel");
    const outsider = await laptop(bus, "Outsider");
    const stranger = await laptop(bus, "Stranger");
    open.push(me, phone, friend, outsider, stranger);
    // The outsider is paired, but not in the group; the stranger isn't even paired.
    for (const other of [phone, friend, outsider]) pairDirectly(me, other);

    const id = `grp:${randomBytes(16).toString("hex")}`;
    expect((await forge(phone, me, phoneGroup(id, phone, [phone, me, friend]))).status).toBe(204);
    const shown = await me.window.waitFor("group:updated", (e) => e.group.id === phoneGroupChatId(id));
    // This laptop's window sees itself as a member, and the group under its own chat id.
    expect(shown.group.members).toEqual([phone.id, me.window.self, friend.id]);

    expect((await forge(phone, me, said(id, "from a member"))).status).toBe(204);
    expect((await forge(outsider, me, said(id, "from a paired non-member"))).status).toBe(204);
    expect((await forge(stranger, me, said(id, "from a stranger"))).status).toBe(401);
    await me.window.waitFor("message:created", (e) => e.message.text === "from a member");
    await new Promise((r) => setTimeout(r, 100));
    expect(me.contacts.messages(phoneGroupChatId(id)).map((m) => [m.text, m.senderId])).toEqual([["from a member", phone.id]]);

    // A phone that names one of this laptop's own groups gets a group of its own, kept apart.
    me.flags.guests = true;
    const guest = await connect(me.base, "Guest");
    me.flags.guests = false;
    const own = (await (await me.window.api("POST", routes.groups, { name: "Office", members: [guest.self] })).json()) as Group;
    expect((await forge(phone, me, phoneGroup(own.id, phone, [phone, me]))).status).toBe(204);
    expect((await forge(phone, me, said(own.id, "not for the office"))).status).toBe(204);
    const arrived = await me.window.waitFor("message:created", (e) => e.message.text === "not for the office");
    expect(arrived.message.chatId).toBe(phoneGroupChatId(own.id));
    expect(guest.events.some((e) => e.type === "message:created" && e.message.text === "not for the office")).toBe(false);
    guest.close();
  });

  it("sends what this laptop says to each paired member, who files it in the same group", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    const phone = await laptop(bus, "Pixel");
    open.push(me, phone);
    pairDirectly(me, phone);
    const id = `grp:${randomBytes(16).toString("hex")}`;
    await forge(phone, me, phoneGroup(id, phone, [phone, me]));
    // The other side knows the group too, as a phone in it would.
    await forge(me, phone, phoneGroup(id, phone, [phone, me]));
    const res = await me.window.api("POST", routes.messages, { chatId: phoneGroupChatId(id), text: "hello group" });
    expect(res.status).toBe(201);
    const sent = (await res.json()) as Message;
    await until(() => phone.contacts.message(sent.id)?.text === "hello group");
    expect(phone.contacts.message(sent.id)).toMatchObject({ chatId: phoneGroupChatId(id), senderId: me.id });

    // Leaving: the others hear, and nothing more can be said in it here.
    expect((await me.window.api("POST", routes.leaveGroup(phoneGroupChatId(id)))).status).toBe(204);
    await until(() => !phone.contacts.phoneGroup(id)!.members.includes(me.id));
    expect((await me.window.api("POST", routes.messages, { chatId: phoneGroupChatId(id), text: "still here?" })).status).toBe(403);
  });
});
