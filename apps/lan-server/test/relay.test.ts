import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import WebSocket from "ws";
import { PROTOCOL_VERSION, privateChatId, routes, type KnownDevice, type Message, type PeerEvent, type ServerEvent } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { ContactsStore } from "../src/contacts.js";
import { fakeDiscovery } from "../src/discovery.js";
import { open as unseal, openStream, seal, sealStream, sharedKey, signedHeaders } from "../src/pair-crypto.js";
import { connect, laptop, type Laptop } from "./peers.js";

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close().catch(() => {});
});
const until = async (check: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};
const body = async (req: IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part as Buffer);
  return Buffer.concat(parts).toString();
};

/**
 * The Android app as a laptop sees it: a paired phone that hears sealed news, answers who it is, and keeps the files it
 * sends. `older` is one from before relayed chats, which refuses news it doesn't know, as the app's parser does.
 */
async function phone(name: string, l: Laptop, { older = false } = {}) {
  const own = await ContactsStore.open(await mkdtemp(join(tmpdir(), "landrop-phone-")));
  closers.push(async () => own.close());
  const identity = own.identity();
  const key = sharedKey(identity, l.contacts.identity().publicKey);
  const heard: PeerEvent[] = [];
  const files = new Map<string, Buffer>();
  const server = createServer(async (req, res) => {
    const path = req.url!.split("?")[0]!;
    if (path === routes.health) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, protocolVersion: PROTOCOL_VERSION, id: identity.id }));
    if (path === routes.peerEvents && req.method === "POST") {
      const event = JSON.parse(unseal(key, JSON.parse(await body(req)).sealed, `landrop-event:${l.id}`).toString()) as PeerEvent;
      if (older && ["guests", "relay", "relay:read"].includes(event.type)) return res.writeHead(400).end();
      heard.push(event);
      return res.writeHead(204).end();
    }
    const file = path.startsWith(routes.peerFile("")) && files.get(path.slice(routes.peerFile("").length));
    if (file) return Readable.from(file).pipe(sealStream(key, `landrop-file:${path.slice(routes.peerFile("").length)}`)).pipe(res.writeHead(200));
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  closers.push(() => new Promise((r) => server.close(r)));
  // Paired earlier, and heard on the Wi-Fi now, saying it's a phone.
  l.contacts.add({ id: identity.id, name, publicKey: identity.publicKey, url: base });
  l.contacts.markPhone(identity.id);
  l.discovery.seen({ id: identity.id, name, url: base, v: PROTOCOL_VERSION, k: "phone" });
  return {
    id: identity.id,
    heard,
    files,
    /** What the phone hears of `type`, once it has. */
    async next<T extends PeerEvent["type"]>(type: T, match: (e: Extract<PeerEvent, { type: T }>) => boolean = () => true) {
      const find = () => heard.find((e) => e.type === type && match(e as never)) as Extract<PeerEvent, { type: T }> | undefined;
      await until(() => !!find());
      return find()!;
    },
    /** News from the phone, sealed and signed by it. */
    tell(event: unknown) {
      const sealed = JSON.stringify({ sealed: seal(key, JSON.stringify(event), `landrop-event:${identity.id}`) });
      return fetch(l.base + routes.peerEvents, {
        method: "POST",
        headers: { ...signedHeaders(identity, "POST", routes.peerEvents, sealed), "content-type": "application/landrop-peer+json", "x-landrop-to": l.id },
        body: sealed,
      });
    },
    /** A file the laptop keeps, fetched as the phone fetches one. */
    async fetch(id: string, size: number) {
      const path = routes.peerFile(id);
      const res = await fetch(l.base + path, { headers: signedHeaders(identity, "GET", path, "") });
      if (!res.ok) return res.status;
      const parts: Buffer[] = [];
      for await (const part of Readable.fromWeb(res.body as never).pipe(openStream(key, `landrop-file:${id}`, size))) parts.push(part as Buffer);
      return Buffer.concat(parts);
    },
  };
}

async function setUp() {
  const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac");
  closers.push(() => me.close());
  const s25 = await phone("Dilnawaz's S25 FE", me);
  // From here on, whoever opens the page is a guest: the browser of someone who scanned the laptop's QR code.
  me.flags.guests = true;
  const ana = await connect(me.base, "Ana's iPhone");
  closers.push(async () => ana.close());
  return { me, s25, ana };
}
const upload = async (base: string, token: string, message: Message, bytes: Buffer) => {
  await fetch(base + routes.attachmentData(message.id), { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" }, body: new Uint8Array(bytes) });
};

// Someone scans a laptop's QR code and uses LANDrop in their browser; a phone paired with that laptop chats with them,
// the laptop passing everything on. No internet: just the Wi-Fi, and the pairing the phone and laptop already have.
describe("a paired phone and the laptop's guests", () => {
  // The phone lists them under the laptop. The laptop's own windows are the laptop, which the phone has a chat with
  // already; they're never offered as someone else.
  it("tells the paired phone who its guests are, as they come and go, never naming its own window", async () => {
    const { me, s25, ana } = await setUp();
    const listed = await s25.next("guests", (e) => e.guests.some((g) => g.id === ana.self && g.online));
    expect(listed.guests.find((g) => g.id === ana.self)).toMatchObject({ name: "Ana's iPhone", online: true });
    expect(listed.guests.some((g) => g.id === me.window.self)).toBe(false);
    ana.close();
    await s25.next("guests", (e) => e.guests.some((g) => g.id === ana.self && !g.online));
  });

  // The guest sees the phone as one to chat with, and is told plainly that the laptop passes the chat on.
  it("shows guests the paired phone, saying which laptop passes their chat on", async () => {
    const { s25, ana } = await setUp();
    const welcome = await ana.waitFor("session:welcome");
    expect(welcome.directory.find((d) => d.id === s25.id)).toMatchObject({ name: "Dilnawaz's S25 FE", kind: "phone", relayedBy: "Sayyam's Mac" } satisfies Partial<KnownDevice>);
    // Not a paired chat of theirs: those belong to the laptop's own window.
    expect(welcome.directory.find((d) => d.id === s25.id)?.paired).toBeUndefined();
    await until(() => ana.events.some((e) => e.type === "presence:update" && e.online.some((d) => d.id === s25.id)));
  });

  it("passes texts, replies and read ticks both ways", async () => {
    const { s25, ana } = await setUp();
    const chatId = privateChatId(ana.self, s25.id);
    const res = await ana.api("POST", routes.messages, { chatId, text: "Hi from my iPhone" });
    expect(res.status).toBe(201);
    const sent = (await res.json()) as Message;
    const relayed = await s25.next("relay", (e) => e.message.id === sent.id);
    expect(relayed.message).toMatchObject({ chatId, text: "Hi from my iPhone", senderName: "Ana's iPhone" });

    // The phone answers, quoting her.
    const answer = randomUUID();
    const reply = { id: sent.id, senderId: ana.self, senderName: "Ana's iPhone", preview: "Hi from my iPhone" };
    expect((await s25.tell({ type: "relay", message: { id: answer, chatId, createdAt: Date.now(), text: "Hi Ana", replyTo: reply } })).status).toBe(204);
    const arrived = await ana.waitFor("message:created", (e) => e.message.id === answer);
    expect(arrived.message).toMatchObject({ chatId, senderId: s25.id, senderName: "Dilnawaz's S25 FE", text: "Hi Ana", replyTo: { id: sent.id, preview: "Hi from my iPhone" } });

    // Each side's reading turns the other's ticks.
    await s25.tell({ type: "relay:read", chatId, upTo: sent.createdAt });
    await ana.waitFor("chat:read", (e) => e.read.chatId === chatId && e.read.deviceId === s25.id);
    await ana.api("POST", routes.chatRead(chatId), { upTo: arrived.message.createdAt });
    await s25.next("relay:read", (e) => e.chatId === chatId);

    // Sent twice after a lost answer, it's kept once.
    await s25.tell({ type: "relay", message: { id: answer, chatId, createdAt: Date.now(), text: "Hi Ana" } });
    await new Promise((r) => setTimeout(r, 100));
    expect(ana.events.filter((e) => e.type === "message:created" && e.message.id === answer)).toHaveLength(1);
  });

  // Files travel as they do between paired devices: kept whole on the laptop first, checked against their checksum.
  it("passes files both ways, each checked against what its sender sent", async () => {
    const { me, s25, ana } = await setUp();
    const chatId = privateChatId(ana.self, s25.id);

    const photo = randomBytes(200_000);
    const created = (await (await ana.api("POST", routes.messages, { chatId, attachment: { name: "beach.jpg", size: photo.length, mimeType: "image/jpeg" } })).json()) as Message;
    await upload(me.base, ana.token, created, photo);
    const sha256 = createHash("sha256").update(photo).digest("hex");
    expect((await ana.api("POST", routes.attachmentChecksum(created.id), { sha256 })).status).toBe(200);
    const told = await s25.next("relay", (e) => e.message.id === created.id);
    expect(told.message.attachment).toEqual({ name: "beach.jpg", size: photo.length, mimeType: "image/jpeg", sha256 });
    expect(await s25.fetch(created.id, photo.length)).toEqual(photo);

    const notes = Buffer.from("Notes from the phone");
    const id = randomUUID();
    s25.files.set(id, notes);
    const notesSha = createHash("sha256").update(notes).digest("hex");
    await s25.tell({ type: "relay", message: { id, chatId, createdAt: Date.now(), attachment: { name: "notes.txt", size: notes.length, mimeType: "text/plain", sha256: notesSha } } });
    await ana.waitFor("message:updated", (e) => e.message.id === id && e.message.attachment?.status === "ready");
    const download = await fetch(me.base + routes.attachment(id), { headers: { authorization: `Bearer ${ana.token}` } });
    expect(Buffer.from(await download.arrayBuffer())).toEqual(notes);

    // One that isn't what the phone said it sent is never kept.
    const bad = randomUUID();
    s25.files.set(bad, Buffer.from("not the notes"));
    await s25.tell({ type: "relay", message: { id: bad, chatId, createdAt: Date.now(), attachment: { name: "notes.txt", size: 13, mimeType: "text/plain", sha256: notesSha } } });
    await ana.waitFor("message:updated", (e) => e.message.id === bad && e.message.attachment?.status === "failed");
  });

  // The phone fetches files itself, as a paired device does: nothing streams from the guest's browser.
  it("refuses streamed files and folders for the phone, saying why", async () => {
    const { s25, ana } = await setUp();
    const chatId = privateChatId(ana.self, s25.id);
    const live = await ana.api("POST", routes.messages, { chatId, attachment: { name: "film.mov", size: 10, mimeType: "video/quicktime", live: true } });
    expect(live.status).toBe(400);
  });

  // What the laptop passes on is private to the three: the phone can't speak in anyone else's chat through it, the
  // laptop's own window isn't a guest, and no browser can take the phone's place.
  it("keeps the phone to its own chats with guests, and no browser can pose as the phone", async () => {
    const { me, s25, ana } = await setUp();
    const otherGuest = await connect(me.base, "Paul's Pixel");
    closers.push(async () => otherGuest.close());
    // Ana and Paul's own chat: the phone isn't in it.
    const theirs = privateChatId(ana.self, otherGuest.self);
    await s25.tell({ type: "relay", message: { id: randomUUID(), chatId: privateChatId(ana.self, otherGuest.self), createdAt: Date.now(), text: "Sneaking in" } });
    // The laptop's own window: it has its paired chat with the phone already.
    const toWindow = randomUUID();
    await s25.tell({ type: "relay", message: { id: toWindow, chatId: privateChatId(me.window.self, s25.id), createdAt: Date.now(), text: "Wrong chat" } });
    await new Promise((r) => setTimeout(r, 150));
    expect(ana.events.some((e) => e.type === "message:created" && e.message.chatId === theirs)).toBe(false);
    expect(me.window.events.some((e) => e.type === "message:created" && e.message.id === toWindow)).toBe(false);

    // A browser joining with the phone's id is turned away.
    const socket = new WebSocket(me.base.replace("http", "ws") + routes.ws);
    closers.push(async () => socket.close());
    const answers: ServerEvent[] = [];
    socket.on("message", (raw) => answers.push(JSON.parse(raw.toString())));
    await new Promise((r) => socket.once("open", r));
    socket.send(JSON.stringify({ type: "hello", protocolVersion: PROTOCOL_VERSION, name: "Not the S25", deviceId: s25.id, deviceSecret: randomBytes(32).toString("hex"), tabId: randomBytes(16).toString("hex") }));
    await until(() => answers.length > 0);
    expect(answers[0]).toMatchObject({ type: "error" });

    // Nor can a guest fetch the phone's way in: files go to the phone only, signed by it.
    const res = await fetch(me.base + routes.peerFile(randomUUID()));
    expect(res.status).toBe(401);
  });

  // A phone on an older LANDrop doesn't know these chats: it refuses the news, which is dropped, and everything else
  // still reaches it in order.
  it("doesn't hold up an older phone's other news", async () => {
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac");
    closers.push(() => me.close());
    const old = await phone("Old phone", me, { older: true });
    me.flags.guests = true;
    const ana = await connect(me.base, "Ana's iPhone");
    closers.push(async () => ana.close());
    expect((await ana.api("POST", routes.messages, { chatId: privateChatId(ana.self, old.id), text: "Hello?" })).status).toBe(201);
    await until(() => me.contacts.withNews().length === 0);
    me.flags.guests = false;
    expect((await me.window.api("POST", routes.messages, { chatId: `pair:${old.id}`, text: "Still here" })).status).toBe(201);
    await old.next("message", (e) => e.message.text === "Still here");
  });

  // Only phones are offered: a paired laptop has its own guests, and chats with the laptop's window as it always has.
  it("never offers guests a paired laptop", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    closers.push(() => me.close());
    const john = await laptop(bus, "John's MacBook");
    closers.push(() => john.close());
    me.contacts.add({ id: john.id, name: john.name, publicKey: john.contacts.identity().publicKey, url: john.base });
    me.flags.guests = true;
    const ana = await connect(me.base, "Ana's iPhone");
    closers.push(async () => ana.close());
    const welcome = await ana.waitFor("session:welcome");
    expect(welcome.directory.some((d) => d.id === john.id)).toBe(false);
    expect((await ana.api("POST", routes.messages, { chatId: privateChatId(ana.self, john.id), text: "Hi" })).status).toBe(404);
  });
});
