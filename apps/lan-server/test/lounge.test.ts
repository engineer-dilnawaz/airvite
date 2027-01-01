import { createHash, randomBytes, randomUUID } from "node:crypto";
import { GROUP_CHAT_ID, LOUNGE_DELETED_TEXT, MAX_ATTACHMENT_BYTES, MINE_CHAT_ID, routes, type LoungeMessage, type Message, type MessageInfo } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { newIdentity, signLounge } from "../src/pair-crypto.js";
import { connect, laptop, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close().catch(() => {});
});
// Every laptop here has the Wi-Fi Lounge on: it's off until its owner turns it on.
async function onWifi(bus: ReturnType<typeof fakeDiscovery.bus>, name: string) {
  const l = await laptop(bus, name, undefined, "home", { lounge: true });
  open.push(l);
  return l;
}
const say = async (from: Laptop, text: string) => {
  const res = await from.window.api("POST", routes.messages, { chatId: GROUP_CHAT_ID, text });
  expect(res.status).toBe(201);
  return (await res.json()) as Message;
};
const until = async (check: () => Promise<boolean>, ms = 4000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (await check()) return;
  throw new Error("Timed out");
};
const kept = async (l: Laptop) => ((await (await fetch(l.base + routes.lounge)).json()) as { messages: LoungeMessage[] }).messages;

// The Wi-Fi Lounge belongs to no one: every LANDrop on the Wi-Fi keeps its own copy of it, so it's there
// whichever laptop is on, and nobody's laptop can take it away from the others.
describe("the Wi-Fi Lounge between LANDrops", () => {
  // Said in a laptop's own window, it's said by that LANDrop: the others know it by that id (a phone paired with it
  // opens their chat from its face), not by the window's, which means nothing anywhere else.
  it("reaches every LANDrop on the Wi-Fi, as said, with who said it", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const sent = await say(me, "Lunch at one?");
    const arrived = await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    expect(arrived.message).toMatchObject({ chatId: GROUP_CHAT_ID, senderId: me.id, senderName: "Sayyam's Mac", text: "Lunch at one?" });
  });

  // A laptop that was off missed what was said meanwhile: it catches up as soon as it finds another LANDrop.
  it("catches up a LANDrop that arrives later, without doubling anything", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const sent = await say(me, "Said before Paul came");
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    const paul = await onWifi(bus, "Paul's laptop");
    // Both laptops are found by him and both had it: he keeps it once.
    await until(async () => (await kept(paul)).some((m) => m.id === sent.id));
    await new Promise((r) => setTimeout(r, 200));
    expect((await kept(paul)).filter((m) => m.id === sent.id)).toHaveLength(1);
  });

  // Anyone on the Wi-Fi can hand a message over, so one claiming to be from a device signed in here is refused.
  it("refuses a message that claims to be from someone on this laptop", async () => {
    const bus = fakeDiscovery.bus();
    const john = await onWifi(bus, "John's MacBook");
    const fake: LoungeMessage = { id: randomUUID(), senderId: john.window.self, senderName: "John's MacBook", createdAt: Date.now(), text: "I owe everyone lunch" };
    const res = await fetch(john.base + routes.lounge, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [fake] }) });
    expect(res.status).toBe(204);
    expect((await kept(john)).some((m) => m.id === fake.id)).toBe(false);
  });

  // Its own LANDrop id is how its words reach the others, so nobody else may say something under it.
  it("refuses a message that claims to be from this LANDrop itself", async () => {
    const bus = fakeDiscovery.bus();
    const john = await onWifi(bus, "John's MacBook");
    const fake: LoungeMessage = { id: randomUUID(), senderId: john.id, senderName: "John's MacBook", createdAt: Date.now(), text: "Free coffee for all" };
    const res = await fetch(john.base + routes.lounge, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [fake] }) });
    expect(res.status).toBe(204);
    expect((await kept(john)).some((m) => m.id === fake.id)).toBe(false);
  });

  // Deleting in the Lounge is only for the one deleting: it's everyone's copy, not theirs to take back.
  it("deletes a Lounge message only for the device that deletes it", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const sent = await say(me, "Delete me if you like");
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    expect((await john.window.api("DELETE", routes.message(sent.id))).status).toBe(204);
    await john.window.waitFor("message:hidden", (e) => e.messageId === sent.id);
    // Gone from John's chat when it's read again, still on John's laptop for anyone else, and on mine as it was.
    const history = (await (await john.window.api("GET", `${routes.messages}?limit=50`)).json()) as { messages?: Message[] } | Message[];
    const messages = Array.isArray(history) ? history : (history.messages ?? []);
    expect(messages.some((m) => m.id === sent.id)).toBe(false);
    expect((await kept(me)).some((m) => m.id === sent.id)).toBe(true);
    expect(me.window.events.some((e) => e.type === "message:deleted" || e.type === "message:hidden")).toBe(false);
    // Even its sender only deletes their own copy.
    expect((await me.window.api("DELETE", routes.message(sent.id))).status).toBe(204);
    expect((await kept(john)).some((m) => m.id === sent.id)).toBe(true);
  });
});

// Each LANDrop signs what's said on it, so a message can only be changed or deleted by whoever signed it, while words
// from LANDrops from before signing still come through as they did.
describe("signed Lounge messages", () => {
  const post = (l: Laptop, m: LoungeMessage) =>
    fetch(l.base + routes.lounge, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [m] }) });
  const find = async (l: Laptop, id: string) => (await kept(l)).find((m) => m.id === id);
  /** The message as a window opened on the laptop now shows it. */
  const shown = async (l: Laptop, id: string) => {
    const w = await connect(l.base, "Looking");
    const { messages } = await w.waitFor("session:welcome");
    w.close();
    return messages.find((m) => m.id === id);
  };

  // Anyone on the Wi-Fi can post a card: an edit or deletion signed by another key, or not signed, must not touch a
  // phone's signed message.
  it("refuses an edit or deletion not signed by whoever signed the message, and takes theirs", async () => {
    const john = await onWifi(fakeDiscovery.bus(), "John's MacBook");
    const [phone, other] = [newIdentity(), newIdentity()];
    const said = signLounge(phone, { id: randomUUID(), senderId: phone.id, senderName: "Pixel", createdAt: Date.now() - 1000, text: "Meet at 5" });
    await post(john, said);
    const edit = { id: said.id, senderId: phone.id, senderName: "Pixel", createdAt: said.createdAt, text: "Meet at 6", editedAt: Date.now() };
    const deletion = { ...edit, text: LOUNGE_DELETED_TEXT, deleted: true as const };
    await post(john, signLounge(other, edit));
    await post(john, edit);
    await post(john, signLounge(other, deletion));
    await post(john, { ...signLounge(phone, deletion), text: "tampered" });
    expect(await shown(john, said.id)).toMatchObject({ text: "Meet at 5" });
    expect(await find(john, said.id)).toMatchObject({ text: "Meet at 5", key: phone.publicKey });
    await post(john, signLounge(phone, deletion));
    expect(await shown(john, said.id)).toMatchObject({ deleted: true });
    expect(await find(john, said.id)).toMatchObject({ deleted: true, key: phone.publicKey });
  });

  // A 0.2.22 LANDrop signs nothing: its words and edits keep coming through, but nobody may delete them for everyone.
  it("keeps unsigned cards as before, and never deletes for an unsigned one", async () => {
    const john = await onWifi(fakeDiscovery.bus(), "John's MacBook");
    const old: LoungeMessage = { id: randomUUID(), senderId: randomBytes(16).toString("hex"), senderName: "Old Mac", createdAt: Date.now() - 1000, text: "Hello" };
    await post(john, old);
    await post(john, { ...old, text: "Hello all", editedAt: Date.now() });
    expect(await shown(john, old.id)).toMatchObject({ text: "Hello all" });
    await post(john, signLounge(newIdentity(), { ...old, text: LOUNGE_DELETED_TEXT, editedAt: Date.now() + 1, deleted: true }));
    expect(await shown(john, old.id)).toMatchObject({ text: "Hello all" });
    expect((await shown(john, old.id))?.deleted).toBeUndefined();
  });

  // Delete for everyone: only its sender asks, their laptop signs it, and a LANDrop that was away hears it too.
  it("deletes a message for everyone from its sender, also on a LANDrop arriving later", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const sent = await say(me, "Wrong chat, sorry");
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    expect((await john.window.api("POST", routes.loungeDelete(sent.id))).status).toBe(403);
    expect((await me.window.api("POST", routes.loungeDelete(sent.id))).status).toBe(204);
    await john.window.waitFor("message:deleted", (e) => e.messageId === sent.id);
    const paul = await onWifi(bus, "Paul's laptop");
    await until(async () => (await find(paul, sent.id))?.deleted === true);
    // Handed the words again later (an old copy), it stays deleted.
    await post(paul, { id: sent.id, senderId: me.id, senderName: "Sayyam's Mac", createdAt: sent.createdAt, text: "Wrong chat, sorry" });
    expect(await find(paul, sent.id)).toMatchObject({ deleted: true, text: LOUNGE_DELETED_TEXT });
  });
});

// A file shared in the Lounge: only its card goes round, the bytes stay with its sender until someone asks for them,
// so nothing lands on anyone's laptop unasked; asked for while its sender is away, it comes by itself once they're back.
describe("files in the Wi-Fi Lounge", () => {
  const share = async (from: Laptop, bytes: Buffer, extra: object = {}) => {
    const res = await from.window.api("POST", routes.messages, {
      chatId: GROUP_CHAT_ID,
      attachment: { name: "deck.pdf", size: bytes.length, mimeType: "application/pdf", ...extra },
    });
    const message = (await res.json()) as Message;
    await fetch(from.base + routes.attachmentData(message.id), {
      method: "PUT",
      headers: { authorization: `Bearer ${from.window.token}`, "content-type": "application/octet-stream" },
      body: new Uint8Array(bytes),
    });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    expect((await from.window.api("POST", routes.attachmentChecksum(message.id), { sha256 })).status).toBe(200);
    return message;
  };
  const bytesOf = async (l: Laptop, id: string) =>
    Buffer.from(await (await fetch(l.base + routes.attachment(id), { headers: { authorization: `Bearer ${l.window.token}` } })).arrayBuffer());

  it("offers a file to every LANDrop and gives it to the one that asks", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const bytes = randomBytes(300_000);
    const sent = await share(me, bytes);
    const card = await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    // Only the card: nothing of it is on John's laptop until he asks (it can be read from Sayyam's meanwhile, not kept).
    expect(card.message.attachment).toMatchObject({ name: "deck.pdf", size: bytes.length, status: "remote" });
    // Shared until its sender stops, as on the phones: no end of its own.
    expect(card.message.attachment!.expiresAt).toBeUndefined();
    expect((await fetch(`${john.base}${routes.zip}?ids=${sent.id}`, { headers: { authorization: `Bearer ${john.window.token}` } })).status).not.toBe(200);
    expect((await john.window.api("POST", routes.loungeWant(sent.id))).status).toBe(204);
    await john.window.waitFor("message:updated", (e) => e.message.id === sent.id && e.message.attachment?.status === "ready");
    expect((await bytesOf(john, sent.id)).equals(bytes)).toBe(true);
  });

  // A photo shows on everyone's screen at once, from its sender's small preview, before anyone fetches it. Only a
  // small JPEG is taken: anything else in its place could be a way in.
  it("sends a photo's small preview with its card, and takes nothing else in its place", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const thumb = `data:image/jpeg;base64,${randomBytes(600).toString("base64")}`;
    const photo = { name: "team.jpg", mimeType: "image/jpeg" };
    const sent = await share(me, randomBytes(50_000), { ...photo, thumb });
    const card = await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    expect(card.message.attachment).toMatchObject({ status: "remote", thumb });
    for (const bad of ["data:image/svg+xml;base64,PHN2Zz4=", "javascript:alert(1)", `data:image/jpeg;base64,${"A".repeat(20_000)}`]) {
      expect((await me.window.api("POST", routes.messages, { chatId: GROUP_CHAT_ID, attachment: { ...photo, size: 10, thumb: bad } })).status).toBe(400);
    }
  });

  // A 1 GB video dropped in the Lounge must go: it stays on the sender's own LANDrop until asked for, so the upload
  // cap that protects a laptop from others' uploads doesn't apply. Elsewhere it still does, unless streamed live.
  it("takes a file past the upload cap in the Lounge, and only there", async () => {
    const me = await onWifi(fakeDiscovery.bus(), "Sayyam's Mac");
    const big = { name: "talk.mp4", size: MAX_ATTACHMENT_BYTES + 1, mimeType: "video/mp4" };
    expect((await me.window.api("POST", routes.messages, { chatId: GROUP_CHAT_ID, attachment: big })).status).toBe(201);
    expect((await me.window.api("POST", routes.messages, { chatId: MINE_CHAT_ID, attachment: big })).status).toBe(400);
  });

  it("fetches a file asked for while its sender was away, the moment they're back", { timeout: 15_000 }, async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const bytes = randomBytes(50_000);
    const sent = await share(me, bytes);
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    // Sayyam closes LANDrop; John asks anyway, and it waits for him.
    await me.close();
    open.splice(open.indexOf(me), 1);
    expect((await john.window.api("POST", routes.loungeWant(sent.id))).status).toBe(204);
    await until(async () => john.window.events.some((e) => e.type === "message:updated" && e.message.id === sent.id && e.message.attachment?.status === "remote" && !!e.message.attachment.wanted));
    // He opens it again, as the same LANDrop: John's copy comes without anyone touching anything.
    open.push(await laptop(bus, "Sayyam's Mac", me.dataDir));
    await john.window.waitFor("message:updated", (e) => e.message.id === sent.id && e.message.attachment?.status === "ready", 8000);
    expect((await bytesOf(john, sent.id)).equals(bytes)).toBe(true);
  });

  it("resumes from where it stopped, and refuses once its sender stops sharing", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const bytes = randomBytes(10_000);
    const sent = await share(me, bytes);
    const part = await fetch(me.base + routes.loungeFile(sent.id), { headers: { range: "bytes=4000-" } });
    expect(part.status).toBe(206);
    expect(Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(4000))).toBe(true);
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    expect((await me.window.api("POST", routes.loungeStop(sent.id))).status).toBe(204);
    expect((await fetch(me.base + routes.loungeFile(sent.id))).status).toBe(410);
    await john.window.waitFor("message:updated", (e) => e.message.id === sent.id && !!e.message.attachment?.stopped);
    expect((await john.window.api("POST", routes.loungeWant(sent.id))).status).toBe(410);
  });

  // Someone's photos show sharp and their videos play on the laptop before anyone downloads them: read from the sender
  // through this laptop as they're shown, so nothing lands here unasked. A video player asks for pieces (Safari asks for
  // two bytes first) while a phone only serves "from here to the end", so the piece asked for is cut out of that.
  it("shows another LANDrop's photo or video read from its sender, keeping none of it", { timeout: 10_000 }, async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const bytes = randomBytes(200_000);
    const sent = await share(me, bytes, { name: "beach.mp4", mimeType: "video/mp4" });
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    const read = (range?: string) =>
      fetch(john.base + routes.attachmentPreview(sent.id), { headers: { authorization: `Bearer ${john.window.token}`, ...(range && { range }) } });
    const whole = await read();
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("video/mp4");
    expect(Buffer.from(await whole.arrayBuffer()).equals(bytes)).toBe(true);
    for (const [range, from, to] of [["bytes=0-1", 0, 1], ["bytes=150000-150099", 150_000, 150_099], ["bytes=199000-", 199_000, 199_999]] as const) {
      const piece = await read(range);
      expect(piece.status).toBe(206);
      expect(piece.headers.get("content-range")).toBe(`bytes ${from}-${to}/200000`);
      expect(Buffer.from(await piece.arrayBuffer()).equals(bytes.subarray(from, to + 1))).toBe(true);
    }
    // A PDF opens in the laptop's reader the same way, but is never handed to the browser as something to show itself.
    const deck = randomBytes(30_000);
    const pdf = await share(me, deck);
    await john.window.waitFor("message:created", (e) => e.message.id === pdf.id);
    const opened = await fetch(john.base + routes.attachment(pdf.id), { headers: { authorization: `Bearer ${john.window.token}` } });
    expect(opened.headers.get("content-type")).toBe("application/octet-stream");
    expect(Buffer.from(await opened.arrayBuffer()).equals(deck)).toBe(true);
    expect((await fetch(john.base + routes.attachmentPreview(pdf.id), { headers: { authorization: `Bearer ${john.window.token}` } })).status).toBe(415);
    // Read, not fetched: John still has only the cards, and nothing kept until he asks for it.
    expect(john.window.events.some((e) => e.type === "message:updated" && e.message.id === sent.id)).toBe(false);
    expect((await fetch(`${john.base}${routes.zip}?ids=${sent.id}`, { headers: { authorization: `Bearer ${john.window.token}` } })).status).not.toBe(200);
    // Stopped: no longer shown. Its sender gone: said so, rather than left waiting.
    await me.window.api("POST", routes.loungeStop(sent.id));
    await john.window.waitFor("message:updated", (e) => e.message.id === sent.id && !!e.message.attachment?.stopped);
    expect((await read()).status).toBe(410);
    await me.window.api("POST", routes.loungeShare(sent.id), {});
    await john.window.waitFor("message:updated", (e) => e.message.id === sent.id && !e.message.attachment?.stopped);
    await me.close();
    open.splice(open.indexOf(me), 1);
    await until(async () => (await read()).status === 503);
  });

  // A Lounge photo in someone's bubble or grid is read from its sender as a picture of a few KB, not the whole file, and
  // once: kept here like any thumbnail, so it's not asked for again (and still shows with its sender gone). A sender
  // that has no picture to give (an older LANDrop or phone) gets a 404, and the window reads the file as before.
  it("shows another LANDrop's photo from its sender's small picture, fetched once", { timeout: 10_000 }, async () => {
    const bus = fakeDiscovery.bus();
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), randomBytes(500)]);
    const me = await laptop(bus, "Sayyam's Mac", undefined, "home", { thumbnail: async () => jpeg, lounge: true });
    open.push(me);
    const old = await laptop(bus, "Ann's old Mac", undefined, "home", { thumbnail: async () => undefined, lounge: true });
    open.push(old);
    const john = await onWifi(bus, "John's MacBook");
    const photo = await share(me, randomBytes(50_000), { name: "team.jpg", mimeType: "image/jpeg" });
    const pdf = await share(me, randomBytes(5_000));
    const oldPhoto = await share(old, randomBytes(50_000), { name: "cat.jpg", mimeType: "image/jpeg" });
    for (const m of [photo, pdf, oldPhoto]) await john.window.waitFor("message:created", (e) => e.message.id === m.id);
    // Its sender gives only a grid tile's and a bubble's sizes, and only of photos and videos.
    for (const px of [480, 720, 1080, 1440]) {
      const res = await fetch(me.base + routes.loungeThumb(photo.id, px));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/jpeg");
    }
    for (const px of [100, 960, 2000, "x"]) expect((await fetch(me.base + routes.loungeThumb(photo.id, px))).status).toBe(404);
    expect((await fetch(me.base + routes.loungeThumb(pdf.id, 480))).status).toBe(404);
    const thumbOf = (id: string, px: number) => fetch(`${john.base}${routes.attachmentPreview(id)}?size=${px}`, { headers: { authorization: `Bearer ${john.window.token}` } });
    // Medium previews (960) get the nearest size below that its sender gives.
    const shown = await thumbOf(photo.id, 960);
    expect(shown.status).toBe(200);
    expect(Buffer.from(await shown.arrayBuffer()).equals(jpeg)).toBe(true);
    expect((await thumbOf(pdf.id, 480)).status).toBe(404);
    expect((await thumbOf(oldPhoto.id, 720)).status).toBe(404);
    // Kept: with its sender gone it still shows, so it was never asked for twice.
    await me.close();
    open.splice(open.indexOf(me), 1);
    const again = await thumbOf(photo.id, 720);
    expect(again.status).toBe(200);
    expect(Buffer.from(await again.arrayBuffer()).equals(jpeg)).toBe(true);
    expect((await thumbOf(photo.id, 1440)).status).toBe(404);
    // Read, not fetched: still only the card on John's laptop.
    expect(john.window.events.some((e) => e.type === "message:updated" && e.message.id === photo.id)).toBe(false);
  });

  // Stopping isn't for good: its sender can share it again, and those who saw it end can fetch it after all.
  it("shares a stopped file again, and the others can fetch it once more", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const bytes = randomBytes(20_000);
    const sent = await share(me, bytes);
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    await me.window.api("POST", routes.loungeStop(sent.id));
    await john.window.waitFor("message:updated", (e) => e.message.id === sent.id && !!e.message.attachment?.stopped);
    // Only its sender can.
    expect((await john.window.api("POST", routes.loungeShare(sent.id), {})).status).not.toBe(204);
    expect((await me.window.api("POST", routes.loungeShare(sent.id), {})).status).toBe(204);
    const back = await john.window.waitFor("message:updated", (e) => e.message.id === sent.id && !e.message.attachment?.stopped);
    expect(back.message.attachment).toMatchObject({ status: "remote" });
    expect(back.message.attachment!.expiresAt).toBeUndefined();
    expect((await john.window.api("POST", routes.loungeWant(sent.id))).status).toBe(204);
    await john.window.waitFor("message:updated", (e) => e.message.id === sent.id && e.message.attachment?.status === "ready");
    expect((await bytesOf(john, sent.id)).equals(bytes)).toBe(true);
  });
});

// "Who viewed my message": in the Lounge, which anyone on the Wi-Fi can read, its sender sees who on the other LANDrops
// had it on screen, and when. Only ever the Lounge: nothing here may say who saw a private message.
describe("who has seen a Lounge message", () => {
  const info = async (l: Laptop, id: string) => (await (await l.window.api("GET", routes.messageInfo(id))).json()) as MessageInfo;
  const seenNote = (messageId: string, viewerId: string, viewerName: string) => ({ seen: [{ messageId, viewerId, viewerName, at: Date.now() }] });
  const postSeen = (l: Laptop, body: unknown) =>
    fetch(l.base + routes.loungeSeen, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  // Reading the Lounge on one laptop is what tells the sender's laptop: nobody has to do anything more.
  it("shows the sender who on another LANDrop read it, and when", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const sent = await say(me, "Anyone for coffee?");
    const arrived = await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    expect((await john.window.api("POST", routes.chatRead(GROUP_CHAT_ID), { upTo: arrived.message.createdAt })).status).toBe(204);
    await until(async () => ((await info(me, sent.id)).seen ?? []).length > 0);
    const [seen] = (await info(me, sent.id)).seen!;
    // His laptop's own window speaks as his LANDrop, so it's that he's known by, as in the Lounge itself.
    expect(seen).toMatchObject({ id: john.id, name: "John's MacBook" });
    expect(seen!.at).toBeGreaterThanOrEqual(sent.createdAt);
    expect(seen!.at).toBeLessThanOrEqual(Date.now());
    // Only its sender sees who: to anyone else it's just the message.
    expect((await info(john, sent.id)).seen).toBeUndefined();
  });

  // Each device says it once, not every time it opens the Lounge, so a busy Lounge doesn't flood the Wi-Fi.
  it("says each message was seen once per device", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const john = await onWifi(bus, "John's MacBook");
    const sent = await say(me, "Once is enough");
    const arrived = await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    await john.window.api("POST", routes.chatRead(GROUP_CHAT_ID), { upTo: arrived.message.createdAt });
    await until(async () => ((await info(me, sent.id)).seen ?? []).length > 0);
    const first = (await info(me, sent.id)).seen![0]!.at;
    // Read further later (something newer came): this one isn't said again, so its time stays the first.
    await new Promise((r) => setTimeout(r, 20));
    await say(me, "Something newer");
    await john.window.api("POST", routes.chatRead(GROUP_CHAT_ID), { upTo: Date.now() });
    await new Promise((r) => setTimeout(r, 200));
    expect((await info(me, sent.id)).seen).toEqual([expect.objectContaining({ at: first })]);
  });

  // Anyone on the Wi-Fi can post a note, so it must never reach a private chat's message, nor speak for a device here.
  it("ignores notes about private messages and notes claiming to be from here", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const res = await me.window.api("POST", routes.messages, { chatId: MINE_CHAT_ID, text: "Note to self" });
    const secret = (await res.json()) as Message;
    expect((await postSeen(me, seenNote(secret.id, randomUUID(), "Snoop"))).status).toBe(204);
    expect((await info(me, secret.id)).seen).toBeUndefined();
    const sent = await say(me, "Public words");
    await postSeen(me, seenNote(sent.id, me.id, "Not really me"));
    await postSeen(me, seenNote(sent.id, me.window.self, "Not really my window"));
    expect((await info(me, sent.id)).seen).toEqual([]);
  });

  // A phone following this laptop (it can't always be reached back) learns who saw its messages through it, but only
  // when it asked: an older phone would take the note for a message.
  it("passes notes on to followers that asked for them", async () => {
    const bus = fakeDiscovery.bus();
    const me = await onWifi(bus, "Sayyam's Mac");
    const ctrl = new AbortController();
    const res = await fetch(me.base + routes.loungeLive + "?files=1&seen=1", { signal: ctrl.signal });
    const reader = res.body!.getReader();
    const note = seenNote(randomUUID(), randomUUID(), "Ana's phone");
    await postSeen(me, note);
    let text = "";
    for (const end = Date.now() + 4000; !text.includes("event: seen") && Date.now() < end; ) text += new TextDecoder().decode((await reader.read()).value);
    ctrl.abort();
    expect(text).toContain(`event: seen\ndata: ${JSON.stringify(note)}`);
  });
});

// The Lounge is a public chat anyone on the Wi-Fi can read and write in, so it's off until this computer's owner turns
// it on. Off, it must not exist here for anyone: not shown, not posted to, nothing taken from the other LANDrops, and
// nothing given to them. They're answered as by a LANDrop with an empty Lounge, so none of them keeps trying again.
describe("the Wi-Fi Lounge turned off", () => {
  const settings = (l: Laptop, lounge: boolean) => l.window.api("PUT", routes.pairedSettings, { lounge });

  it("is off until its owner turns it on: not shown, not posted to, and the other LANDrops get nothing from it", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    open.push(me);
    const john = await onWifi(bus, "John's MacBook");
    expect((await me.window.waitFor("session:welcome")).loungeOff).toBe(true);
    expect(await (await me.window.api("GET", routes.pairedSettings)).json()).toMatchObject({ lounge: false });

    // Nobody joined to this computer can say anything there, nor read it: refused cleanly.
    expect((await me.window.api("POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "Anyone?" })).status).toBe(403);
    expect((await me.window.api("GET", routes.chatPage(GROUP_CHAT_ID))).status).toBe(404);

    // Handed a card, or who saw what, it takes them and keeps nothing; asked for its Lounge, it has nothing.
    const card: LoungeMessage = { id: randomUUID(), senderId: randomBytes(16).toString("hex"), senderName: "Old Mac", createdAt: Date.now() - 1000, text: "Hello" };
    const json = { "content-type": "application/json" };
    expect((await fetch(me.base + routes.lounge, { method: "POST", headers: json, body: JSON.stringify({ messages: [card] }) })).status).toBe(204);
    expect((await fetch(me.base + routes.loungeSeen, { method: "POST", headers: json, body: JSON.stringify({ seen: [] }) })).status).toBe(204);
    const sent = await say(john, "Lunch at one?");
    await new Promise((r) => setTimeout(r, 300));
    expect(await kept(me)).toEqual([]);
    expect((await fetch(me.base + routes.loungeFile(randomUUID()))).status).toBe(404);
    expect(me.window.events.some((e) => e.type === "message:created")).toBe(false);

    // Turned on, every page hears at once, and it catches up on what John's LANDrop keeps; the card handed over while
    // it was off was never kept.
    expect((await settings(me, true)).status).toBe(200);
    await me.window.waitFor("presence:update", (e) => !e.loungeOff);
    await me.window.waitFor("message:created", (e) => e.message.id === sent.id);
    expect((await kept(me)).map((m) => m.id)).toEqual([sent.id]);

    // Off again: gone for every page, and nothing is given or taken.
    expect((await settings(me, false)).status).toBe(200);
    await me.window.waitFor("presence:update", (e) => e.loungeOff === true);
    expect(await kept(me)).toEqual([]);
    expect((await me.window.api("POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "Still there?" })).status).toBe(403);
    const welcome = await connect(me.base, "Sayyam's Mac");
    expect(welcome.events.find((e) => e.type === "session:welcome")).toMatchObject({ loungeOff: true });
    expect((welcome.events.find((e) => e.type === "session:welcome") as { messages: Message[] }).messages.some((m) => m.chatId === GROUP_CHAT_ID)).toBe(false);
    welcome.close();
  });
});
