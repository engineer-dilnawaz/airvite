import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PeerEventSchema, phoneGroupChatId, routes, type Group, type Message, type PeerEvent } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { seal, sharedKey, signedHeaders, signGroupRemoval } from "../src/pair-crypto.js";
import { laptop, pairDirectly, type Laptop } from "./peers.js";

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
  it("keeps what a paired member says and drops what anyone else says", async () => {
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

/** The fields an event carries, and their kinds, whatever the values: a map of names counts by its kind of value. */
const shape = (v: unknown, key = ""): unknown =>
  Array.isArray(v)
    ? [v.length ? shape(v[0]) : "empty"]
    : v && typeof v === "object"
      ? key === "names"
        ? { "*": "string" }
        : Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape((v as Record<string, unknown>)[k], k)]))
      : typeof v;
const groupsFixture = JSON.parse(readFileSync(join(__dirname, "../../../packages/protocol/fixtures/groups.json"), "utf8")).events as Record<string, PeerEvent>;
/** What this laptop has waiting for a device it can't reach, oldest first, as that device would open it. */
const outbox = (l: Laptop, id: string) => {
  const events: PeerEvent[] = [];
  for (let next = l.contacts.next(id); next; next = l.contacts.next(id)) {
    events.push(next.event as PeerEvent);
    l.contacts.done(next.seq);
  }
  return events;
};
const hex = () => randomBytes(16).toString("hex");
/** A member's copy of a group as it would tell of it. */
const toWireOf = (l: Laptop, id: string) => {
  const g = l.contacts.phoneGroup(id)!;
  return { id: g.id, name: g.name, members: g.members, createdBy: g.createdBy, createdAt: g.createdAt, updatedAt: g.updatedAt };
};

// A laptop now makes groups of paired devices too. A phone keeps them by Groups.kt's rules from what it's sent, so a
// laptop that wrote one field differently would make groups the phones silently ignore, or a different group each.
describe("groups made on this laptop", () => {
  it("are told to each phone in Android's words, field for field", async () => {
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac");
    open.push(me);
    // Phones this laptop can't reach now: what it says waits in its outbox, to be read here as they'd read it.
    const phone = hex();
    const friend = hex();
    const publicKey = me.contacts.identity().publicKey;
    me.contacts.add({ id: phone, name: "Pixel", publicKey, kind: "phone" });
    me.contacts.add({ id: friend, name: "Friend's Pixel", publicKey, kind: "phone" });

    const res = await me.window.api("POST", routes.groups, { name: "Weekend", icon: "travel", members: [phone], paired: true });
    expect(res.status).toBe(201);
    const group = (await res.json()) as Group;
    expect(group.id).toMatch(/^pgrp:[0-9a-f]{32}$/);
    expect((await me.window.api("PATCH", routes.group(group.id), { addMembers: [friend] })).status).toBe(200);
    expect((await me.window.api("PATCH", routes.group(group.id), { name: "Long weekend", icon: "party" })).status).toBe(200);
    expect((await me.window.api("POST", routes.messages, { chatId: group.id, text: "hello group" })).status).toBe(201);
    expect((await me.window.api("POST", routes.chatRead(group.id), { upTo: Date.now() })).status).toBe(204);
    expect((await me.window.api("POST", routes.removeFromGroup(group.id), { member: friend })).status).toBe(204);
    expect((await me.window.api("POST", routes.leaveGroup(group.id))).status).toBe(204);

    const sent = outbox(me, phone);
    expect(sent.map((e) => e.type)).toEqual(["group", "group", "group", "group:message", "group:read", "group:remove", "group:leave"]);
    const [create, add, rename, message, read, remove, leave] = sent;
    for (const [name, event] of Object.entries({ create, add, rename, message, read, remove, leave })) {
      expect(PeerEventSchema.safeParse(event).success, name).toBe(true);
      expect(shape(event), name).toEqual(shape(groupsFixture[name]));
    }
    // The phones' id form, and everyone in a new group counted as just added, as Paired.createGroup sends it.
    const id = group.id.slice(1);
    expect(create).toMatchObject({ group: { id, name: "Weekend", icon: "travel", members: [me.id, phone], createdBy: me.id }, added: [me.id, phone] });
    expect(add).toMatchObject({ group: { members: [me.id, phone, friend] }, added: [friend] });
    expect(rename).toMatchObject({ group: { name: "Long weekend", icon: "party" } });
    expect("added" in rename!).toBe(false);
    expect(message).toMatchObject({ message: { chatId: id, text: "hello group" } });
    expect(remove).toMatchObject({ groupId: id, member: friend });
    expect(leave).toMatchObject({ groupId: id });
    // Each change is later than the one before, so it wins on every phone whatever its clock says.
    const times = [create, add, rename].map((e) => (e as Extract<PeerEvent, { type: "group" }>).group.updatedAt);
    expect(times[1]).toBeGreaterThan(times[0]!);
    expect(times[2]).toBeGreaterThan(times[1]!);
    // The friend added later hears of the group from then on, starting with being put in it; removed, it hears that
    // last, and nothing after (not even this laptop leaving).
    const toFriend = outbox(me, friend);
    expect(toFriend[0]).toMatchObject({ type: "group", added: [friend] });
    expect(toFriend.at(-1)).toMatchObject({ type: "group:remove", member: friend });
  });

  it("only ever has paired devices in it", async () => {
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac");
    open.push(me);
    const gone = hex();
    me.contacts.add({ id: gone, name: "Old phone", publicKey: me.contacts.identity().publicKey });
    me.contacts.unpair(gone);
    expect((await me.window.api("POST", routes.groups, { name: "Nobody", members: [hex()], paired: true })).status).toBe(400);
    expect((await me.window.api("POST", routes.groups, { name: "Nobody", members: [gone], paired: true })).status).toBe(400);
  });

  it("works with the members' own copies: add, rename, typing, leave, delete and being added back", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    const phone = await laptop(bus, "Pixel");
    const friend = await laptop(bus, "Friend's Pixel");
    open.push(me, phone, friend);
    pairDirectly(me, phone);
    pairDirectly(me, friend);
    pairDirectly(phone, friend);

    const group = (await (await me.window.api("POST", routes.groups, { name: "Weekend", members: [phone.id], paired: true })).json()) as Group;
    const id = group.id.slice(1);
    await until(() => !!phone.contacts.phoneGroup(id));
    expect(phone.contacts.phoneGroup(id)!.members).toEqual([me.id, phone.id]);
    expect(friend.contacts.phoneGroup(id)).toBeUndefined();

    await me.window.api("PATCH", routes.group(group.id), { addMembers: [friend.id] });
    await until(() => !!friend.contacts.phoneGroup(id) && !!phone.contacts.phoneGroup(id)?.members.includes(friend.id));
    expect(friend.contacts.phoneGroup(id)!.members).toEqual([me.id, phone.id, friend.id]);

    await me.window.api("PATCH", routes.group(group.id), { name: "Long weekend", icon: "party" });
    await until(() => phone.contacts.phoneGroup(id)?.name === "Long weekend" && friend.contacts.phoneGroup(id)?.icon === "party");

    // Who's typing shows on each member's window under its own chat id for the group, never with a draft.
    me.window.send({ type: "typing", chatId: group.id, typing: true, draft: "secret draft" });
    const typing = await phone.window.waitFor("typing", (e) => e.chatId === group.id && e.deviceId === me.id);
    expect(typing.typing).toBe(true);
    expect(typing.draft).toBeUndefined();

    const said = (await (await me.window.api("POST", routes.messages, { chatId: group.id, text: "see you" })).json()) as Message;
    await until(() => !!friend.contacts.message(said.id));

    // Leaving keeps the chat here, read only, and the others stop counting this laptop in.
    expect((await me.window.api("POST", routes.leaveGroup(group.id))).status).toBe(204);
    const left = await me.window.waitFor("group:updated", (e) => e.group.id === group.id && !!e.group.left);
    expect(left.group.members).not.toContain(me.window.self);
    await until(() => !phone.contacts.phoneGroup(id)!.members.includes(me.id) && !friend.contacts.phoneGroup(id)!.members.includes(me.id));
    expect(me.contacts.messages(group.id).map((m) => m.text)).toEqual(["see you"]);
    expect((await me.window.api("POST", routes.messages, { chatId: group.id, text: "still here?" })).status).toBe(403);
    expect((await me.window.api("PATCH", routes.group(group.id), { name: "Mine again" })).status).toBe(404);
    // A member who hadn't heard yet can't put it back by saying what it knew.
    await forge(phone, me, { type: "group", group: { ...toWireOf(phone, id), members: [me.id, phone.id, friend.id] } });
    await new Promise((r) => setTimeout(r, 100));
    expect(me.contacts.phoneGroup(id)!.members).not.toContain(me.id);

    // Deleted, it's gone from the list and its messages from this laptop.
    expect((await me.window.api("DELETE", routes.chat(group.id))).status).toBe(204);
    await me.window.waitFor("group:left", (e) => e.groupId === group.id);
    expect(me.contacts.messages(group.id)).toEqual([]);

    // Added back by a member, it shows again.
    me.window.events.length = 0;
    expect((await phone.window.api("PATCH", routes.group(group.id), { addMembers: [me.id] })).status).toBe(200);
    const back = await me.window.waitFor("group:updated", (e) => e.group.id === group.id);
    expect(back.group.left).toBeUndefined();
    expect(back.group.members).toContain(me.window.self);
  });

  // Only whoever made a group removes anyone from it. The removed device must end up exactly as if it had left: read
  // only, refusing the group's news, so a member on an older version that keeps sending to it reaches nothing.
  it("lets only its creator remove a member: the others drop it, and it takes nothing more of the group", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    const phone = await laptop(bus, "Pixel");
    const friend = await laptop(bus, "Friend's Pixel");
    open.push(me, phone, friend);
    pairDirectly(me, phone);
    pairDirectly(me, friend);
    pairDirectly(phone, friend);
    const group = (await (await me.window.api("POST", routes.groups, { name: "Weekend", members: [phone.id, friend.id], paired: true })).json()) as Group;
    const id = group.id.slice(1);
    await until(() => !!phone.contacts.phoneGroup(id) && !!friend.contacts.phoneGroup(id));

    // Not the creator: refused on its own laptop, and ignored by the others when it says so anyway.
    expect((await phone.window.api("POST", routes.removeFromGroup(group.id), { member: friend.id })).status).toBe(403);
    expect((await forge(phone, friend, { type: "group:remove", groupId: id, member: me.id, at: Date.now() })).status).toBe(204);
    expect((await forge(phone, me, { type: "group:remove", groupId: id, member: friend.id, at: Date.now() })).status).toBe(204);
    // The creator can't remove itself (it leaves instead), nor someone not in it.
    expect((await me.window.api("POST", routes.removeFromGroup(group.id), { member: me.id })).status).toBe(400);
    expect((await me.window.api("POST", routes.removeFromGroup(group.id), { member: hex() })).status).toBe(400);
    await new Promise((r) => setTimeout(r, 100));
    expect(friend.contacts.phoneGroup(id)!.members).toContain(me.id);
    expect(me.contacts.phoneGroup(id)!.members).toContain(friend.id);

    expect((await me.window.api("POST", routes.removeFromGroup(group.id), { member: friend.id })).status).toBe(204);
    expect(me.contacts.phoneGroup(id)!.members).toEqual([me.id, phone.id]);
    await until(() => !phone.contacts.phoneGroup(id)!.members.includes(friend.id));
    // The removed one's chat is read only, saying who removed it.
    const out = await friend.window.waitFor("group:updated", (e) => e.group.id === group.id && !!e.group.left);
    expect(out.group.removedBy).toBe("Sayyam's Mac");
    expect((await friend.window.api("POST", routes.messages, { chatId: group.id, text: "still here?" })).status).toBe(403);

    // A member on an older version, that never heard, keeps sending to it: none of it is taken, nor can it put it back.
    expect((await forge(phone, friend, said(id, "missed the news"))).status).toBe(204);
    expect((await forge(phone, friend, { type: "group", group: { ...toWireOf(phone, id), members: [me.id, phone.id, friend.id] } })).status).toBe(204);
    await new Promise((r) => setTimeout(r, 100));
    expect(friend.contacts.messages(group.id).map((m) => m.text)).not.toContain("missed the news");
    expect(friend.contacts.phoneGroup(id)!.members).not.toContain(friend.id);
    // Nor does the news of an older member bring it back for the others.
    await forge(phone, me, { type: "group", group: { ...toWireOf(phone, id), members: [me.id, phone.id, friend.id], updatedAt: Date.now() } });
    await new Promise((r) => setTimeout(r, 100));
    expect(me.contacts.phoneGroup(id)!.members).not.toContain(friend.id);

    // Added back by the creator, it's in again and no longer says it was removed.
    expect((await me.window.api("PATCH", routes.group(group.id), { addMembers: [friend.id] })).status).toBe(200);
    const back = await friend.window.waitFor("group:updated", (e) => e.group.id === group.id && !e.group.left);
    expect(back.group.removedBy).toBeUndefined();
  });

  it("shows who's typing in a group made on a phone, from members only", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    const phone = await laptop(bus, "Pixel");
    const outsider = await laptop(bus, "Outsider");
    open.push(me, phone, outsider);
    pairDirectly(me, phone);
    pairDirectly(me, outsider);
    const id = `grp:${hex()}`;
    await forge(phone, me, phoneGroup(id, phone, [phone, me]));
    expect((await forge(outsider, me, { type: "group:typing", chatId: id, typing: true })).status).toBe(204);
    expect((await forge(phone, me, { ...groupsFixture.typing, chatId: id })).status).toBe(204);
    const typing = await me.window.waitFor("typing", (e) => e.chatId === phoneGroupChatId(id));
    expect(typing.deviceId).toBe(phone.id);
    expect(me.window.events.some((e) => e.type === "typing" && e.deviceId === outsider.id)).toBe(false);
  });
});

// Who made a group used to be taken on the word of whoever first told a device of it, so a dishonest member could
// claim to have made it and remove people on the others' copies; and a removal reached only members paired with the
// creator. Now a group's id is made from its creator's key, removals are signed with that key, and members pass them on.
describe("removals signed by a group's creator", () => {
  const three = async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    const phone = await laptop(bus, "Pixel");
    const friend = await laptop(bus, "Friend's Pixel");
    open.push(me, phone, friend);
    return { me, phone, friend };
  };

  it("reach a member not paired with the creator through one that is, and say who removed whom", async () => {
    const { me, phone, friend } = await three();
    // The friend is paired only with the phone, never with the group's creator.
    pairDirectly(me, phone);
    pairDirectly(phone, friend);
    const group = (await (await me.window.api("POST", routes.groups, { name: "Weekend", members: [phone.id], paired: true })).json()) as Group;
    const id = group.id.slice(1);
    await until(() => !!phone.contacts.phoneGroup(id));
    // Added by the phone, not the creator: the friend still knows for sure who made it, from the key the id was made from.
    expect((await phone.window.api("PATCH", routes.group(group.id), { addMembers: [friend.id] })).status).toBe(200);
    await until(() => !!friend.contacts.phoneGroup(id) && !!me.contacts.phoneGroup(id)?.members.includes(friend.id));
    expect(friend.contacts.phoneGroup(id)).toMatchObject({ createdBy: me.id, creatorKey: me.contacts.identity().publicKey });

    expect((await me.window.api("POST", routes.removeFromGroup(group.id), { member: friend.id })).status).toBe(204);
    await until(() => !phone.contacts.phoneGroup(id)!.members.includes(friend.id));
    // The phone passed it on, so the friend is out too, and knows it was the creator who removed it.
    await until(() => !friend.contacts.phoneGroup(id)!.members.includes(friend.id));
    expect(friend.contacts.phoneGroup(id)!.removedBy).toBe(me.id);
    // Each other member's chat says so: "You" on the creator's own.
    const onPhone = await phone.window.waitFor("group:updated", (e) => e.group.id === group.id && !!e.group.events?.length);
    expect(onPhone.group.events).toEqual([expect.objectContaining({ kind: "group-removed", by: "Sayyam's Mac", member: "Friend's Pixel" })]);
    const onMine = await me.window.waitFor("group:updated", (e) => e.group.id === group.id && !!e.group.events?.length);
    expect(onMine.group.events).toEqual([expect.objectContaining({ kind: "group-removed", by: "You", member: "Friend's Pixel" })]);
  });

  it("are refused from anyone but the creator, however they're dressed up", async () => {
    const { me, phone, friend } = await three();
    pairDirectly(me, phone);
    pairDirectly(me, friend);
    pairDirectly(phone, friend);
    const group = (await (await me.window.api("POST", routes.groups, { name: "Weekend", members: [phone.id, friend.id], paired: true })).json()) as Group;
    const id = group.id.slice(1);
    await until(() => !!phone.contacts.phoneGroup(id) && !!friend.contacts.phoneGroup(id));
    const at = Date.now() + 1000;
    const phoneKey = phone.contacts.identity();
    // Unsigned; signed by the phone with its own key (which didn't make the id); or with the creator's key named but
    // the phone's signature: neither the friend nor the creator takes the friend out.
    for (const forged of [
      { type: "group:remove", groupId: id, member: friend.id, at },
      { type: "group:remove", groupId: id, member: friend.id, at, sig: signGroupRemoval(phoneKey, id, friend.id, at), creatorKey: phoneKey.publicKey, creatorSalt: "AAECAwQFBgcICQoLDA0ODw" },
      { type: "group:remove", groupId: id, member: friend.id, at, sig: signGroupRemoval(phoneKey, id, friend.id, at), creatorKey: me.contacts.identity().publicKey, creatorSalt: me.contacts.phoneGroup(id)!.creatorSalt },
    ]) {
      expect((await forge(phone, friend, forged)).status).toBe(204);
      expect((await forge(phone, me, forged)).status).toBe(204);
    }
    // Nor does a group sent by the phone claiming the phone made it change who did.
    await forge(phone, friend, { type: "group", group: { ...toWireOf(phone, id), createdBy: phone.id, updatedAt: Date.now() } });
    await new Promise((r) => setTimeout(r, 150));
    expect(friend.contacts.phoneGroup(id)!.members).toContain(friend.id);
    expect(me.contacts.phoneGroup(id)!.members).toContain(friend.id);
    expect(friend.contacts.phoneGroup(id)!.createdBy).toBe(me.id);
  });

  it("can't be replayed once the member is back, and are taken once however often they come", async () => {
    const { me, phone, friend } = await three();
    pairDirectly(me, phone);
    pairDirectly(me, friend);
    pairDirectly(phone, friend);
    const group = (await (await me.window.api("POST", routes.groups, { name: "Weekend", members: [phone.id, friend.id], paired: true })).json()) as Group;
    const id = group.id.slice(1);
    await until(() => !!phone.contacts.phoneGroup(id) && !!friend.contacts.phoneGroup(id));
    expect((await me.window.api("POST", routes.removeFromGroup(group.id), { member: friend.id })).status).toBe(204);
    await until(() => !phone.contacts.phoneGroup(id)!.members.includes(friend.id) && !friend.contacts.phoneGroup(id)!.members.includes(friend.id));
    const { creatorKey, creatorSalt, left } = me.contacts.phoneGroup(id)!;
    const old = { type: "group:remove", groupId: id, member: friend.id, at: left[friend.id]!, sig: signGroupRemoval(me.contacts.identity(), id, friend.id, left[friend.id]!), creatorKey, creatorSalt };
    // Heard again while already out: nothing changes, and the phone's chat still says it once.
    expect((await forge(friend, phone, old)).status).toBe(204);
    await new Promise((r) => setTimeout(r, 100));
    expect(phone.contacts.phoneGroup(id)!.removals).toHaveLength(1);

    expect((await me.window.api("PATCH", routes.group(group.id), { addMembers: [friend.id] })).status).toBe(200);
    await until(() => !!friend.contacts.phoneGroup(id)!.members.includes(friend.id) && !!phone.contacts.phoneGroup(id)!.members.includes(friend.id));
    // The phone holds on to the old removal and sends it again: signed by the creator, but from before the friend came
    // back, so nobody takes it.
    expect((await forge(phone, friend, old)).status).toBe(204);
    expect((await forge(phone, me, old)).status).toBe(204);
    await new Promise((r) => setTimeout(r, 150));
    expect(friend.contacts.phoneGroup(id)!.members).toContain(friend.id);
    expect(me.contacts.phoneGroup(id)!.members).toContain(friend.id);
  });

  it("can't be made in a group made before ids came from the creator's key, nor taken in one", async () => {
    const { me, phone } = await three();
    pairDirectly(me, phone);
    const id = `grp:${hex()}`;
    me.contacts.savePhoneGroup({ id, name: "Old", createdBy: me.id, createdAt: 1, updatedAt: 1, members: [me.id, phone.id], names: {}, left: {} });
    expect((await me.window.api("POST", routes.removeFromGroup(phoneGroupChatId(id)), { member: phone.id })).status).toBe(400);
    expect(me.contacts.phoneGroup(id)!.members).toContain(phone.id);
    // One the phone says it made, removing this laptop as before (unsigned): no longer taken.
    const theirs = `grp:${hex()}`;
    await forge(phone, me, phoneGroup(theirs, phone, [phone, me]));
    await until(() => !!me.contacts.phoneGroup(theirs));
    expect((await forge(phone, me, { type: "group:remove", groupId: theirs, member: me.id, at: Date.now() })).status).toBe(204);
    await new Promise((r) => setTimeout(r, 100));
    expect(me.contacts.phoneGroup(theirs)!.members).toContain(me.id);
  });
});
