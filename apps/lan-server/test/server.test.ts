import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  GROUP_CHAT_ID,
  MINE_CHAT_ID,
  MAX_AVATAR_BYTES,
  MAX_CLIP_PICTURE_BYTES,
  MAX_ATTACHMENT_BYTES,
  MAX_FOLDER_LIST_BYTES,
  MAX_FOLDER_UPLOAD_BYTES,
  MAX_ZIP_ITEMS,
  privateChatId,
  MAX_IMAGE_PREVIEW_BYTES,
  previewKind,
  PROTOCOL_VERSION,
  routes,
  describeNotification,
  type FolderFile,
  type FolderListing,
  type Group,
  type Message,
  type MessageInfo,
  type NetworkDevice,
  type Feedback,
  type ServerEvent,
} from "@landrop/protocol";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../src/chat-counts.js";
import { ChatStore, platformOf } from "../src/chat.js";
import { buildApp, contentDisposition, hotspotBridges, orderJoinAddresses, parseRange, vmBridge } from "../src/app.js";
import { startHost } from "../src/host.js";
import type { Network } from "../src/network.js";
import { hostsOf, kindOf, parseGateway, parseNeighbours, probeLanDrop, type ScannedDevice } from "../src/network.js";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

let base: string;
let dataDir: string;
let app: Awaited<ReturnType<typeof buildApp>>;

async function start(isHost?: () => boolean, liveGraceMs?: number) {
  app = await buildApp({ oldGuests: true, dataDir, isHost, liveGraceMs });
  await app.listen({ host: "127.0.0.1", port: 0 });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "landrop-test-"));
  await start();
});
afterEach(async () => {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
});

interface Identity {
  deviceId: string;
  deviceSecret: string;
  /** Sent in the hello of a browser that has just made up this identity. */
  fresh?: true;
  liveTyping?: boolean;
  /** The Android app's background connection, for notifications only. */
  background?: true;
}
const newIdentity = (): Identity => ({
  deviceId: randomBytes(16).toString("hex"),
  deviceSecret: randomBytes(32).toString("hex"),
});

interface Client {
  token: string;
  socket: WebSocket;
  /** Everything the server sent it so far. */
  events: ServerEvent[];
  welcome: Extract<ServerEvent, { type: "session:welcome" }>;
  waitFor<T extends ServerEvent["type"]>(
    type: T,
    match?: (e: Extract<ServerEvent, { type: T }>) => boolean,
  ): Promise<Extract<ServerEvent, { type: T }>>;
}

/** `tabId` stands for one open page; reusing it is that page reconnecting. */
function open(identity: Identity, name: string, tabId = randomBytes(16).toString("hex"), userAgent?: string) {
  const socket = new WebSocket(base.replace("http", "ws") + routes.ws, userAgent ? { headers: { "user-agent": userAgent } } : undefined);
  const events: ServerEvent[] = [];
  const listeners = new Set<() => void>();
  socket.on("message", (raw) => {
    events.push(JSON.parse(raw.toString()));
    listeners.forEach((l) => l());
  });
  const waitFor: Client["waitFor"] = (type, match = () => true) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const found = events.find((e) => e.type === type && match(e as never));
        if (!found) return false;
        listeners.delete(check);
        clearTimeout(timer);
        resolve(found as never);
        return true;
      };
      const timer = setTimeout(() => {
        listeners.delete(check);
        reject(new Error(`Timed out waiting for ${type}`));
      }, 3000);
      if (!check()) listeners.add(check);
    });
  const ready = new Promise<void>((r) => socket.once("open", () => r())).then(() =>
    socket.send(JSON.stringify({ type: "hello", protocolVersion: PROTOCOL_VERSION, name, tabId, ...identity })),
  );
  return { socket, waitFor, ready, events };
}

async function join_(name: string, identity = newIdentity(), tabId?: string, userAgent?: string): Promise<Client> {
  const { socket, waitFor, ready, events } = open(identity, name, tabId, userAgent);
  await ready;
  const welcome = await waitFor("session:welcome");
  return { token: welcome.token, socket, welcome, waitFor, events };
}

function api(client: Client, method: string, path: string, body?: unknown) {
  return fetch(base + path, {
    method,
    headers: {
      authorization: `Bearer ${client.token}`,
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const upload = (client: Client, id: string, data: Buffer) =>
  fetch(base + routes.attachmentData(id), {
    method: "PUT",
    headers: { authorization: `Bearer ${client.token}`, "content-type": "application/octet-stream" },
    body: new Uint8Array(data),
  });

async function attach(
  client: Client,
  data: Buffer,
  name = "video.mp4",
  mimeType = "video/mp4",
  chatId = GROUP_CHAT_ID,
): Promise<Message> {
  const res = await api(client, "POST", routes.messages, { chatId, attachment: { name, size: data.length, mimeType } });
  expect(res.status).toBe(201);
  return (await res.json()) as Message;
}

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const download = (client: Client, id: string) => fetch(base + routes.attachment(id) + `?token=${client.token}`);

describe("connection check", () => {
  it("answers a ping with a pong, so a phone waking from sleep can tell its connection is still alive", async () => {
    const phone = await join_("Phone");
    phone.socket.send(JSON.stringify({ type: "ping" }));
    await phone.waitFor("pong");
    phone.socket.close();
  });
});

describe("shared clipboard", () => {
  it("shows an entry to every device only once its owner shares it, and keeps it for devices that join later", async () => {
    // Privacy promise: nothing from a clipboard reaches other devices unless someone shares that one entry.
    const laptop = await join_("Laptop");
    const phone = await join_("Phone");
    expect(phone.welcome.clips).toEqual([]);
    laptop.socket.send(JSON.stringify({ type: "clip:share", text: "wifi password: hunter2" }));
    const { clip } = await phone.waitFor("clip:shared");
    expect(clip).toMatchObject({ text: "wifi password: hunter2", deviceId: laptop.welcome.self.id });
    const later = await join_("Tablet");
    expect(later.welcome.clips.map((c) => c.id)).toEqual([clip.id]);
    for (const c of [laptop, phone, later]) c.socket.close();
  });

  it("lets only the sharer take an entry back, not another device and not the host", async () => {
    // What you shared is yours: nobody else on the Wi-Fi, the host's own window included, can stop sharing it.
    await app.close();
    let fromHost = false;
    app = await buildApp({ oldGuests: true, dataDir, isHost: () => fromHost });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const sharer = await join_("Sharer");
    const other = await join_("Other");
    fromHost = true;
    const host = await join_("Host");
    fromHost = false;

    sharer.socket.send(JSON.stringify({ type: "clip:share", text: "first" }));
    const first = (await other.waitFor("clip:shared")).clip;
    other.socket.send(JSON.stringify({ type: "clip:unshare", id: first.id }));
    await other.waitFor("error");
    sharer.socket.send(JSON.stringify({ type: "clip:unshare", id: first.id }));
    expect((await other.waitFor("clip:unshared")).id).toBe(first.id);

    sharer.socket.send(JSON.stringify({ type: "clip:share", text: "second" }));
    const second = (await host.waitFor("clip:shared", (e) => e.clip.text === "second")).clip;
    host.socket.send(JSON.stringify({ type: "clip:unshare", id: second.id }));
    await host.waitFor("error");
    // Still shared: a device joining now is handed it.
    const late = await join_("Late");
    expect(late.welcome.clips.map((c: { id: string }) => c.id)).toContain(second.id);
    sharer.socket.send(JSON.stringify({ type: "clip:unshare", id: second.id }));
    expect((await host.waitFor("clip:unshared", (e) => e.id === second.id)).id).toBe(second.id);
    late.socket.close();
    for (const c of [sharer, other, host]) c.socket.close();
  });

  it("tells only the sharer which devices copied their entry", async () => {
    // The sharer sees who took their text; nobody else learns who copied what.
    const laptopIdentity = newIdentity();
    const laptop = await join_("Laptop", laptopIdentity);
    const phone = await join_("Phone");
    const tablet = await join_("Tablet");
    const tabletEvents: ServerEvent[] = [];
    tablet.socket.on("message", (raw) => tabletEvents.push(JSON.parse(raw.toString()) as ServerEvent));
    laptop.socket.send(JSON.stringify({ type: "clip:share", text: "meeting link" }));
    const { clip } = await phone.waitFor("clip:shared");
    phone.socket.send(JSON.stringify({ type: "clip:copied", id: clip.id }));
    const told = await laptop.waitFor("clip:copied");
    expect(told).toMatchObject({ id: clip.id, copy: { deviceId: phone.welcome.self.id } });
    // Copying your own entry isn't news, and a device that joins later sees who copied only its own entries.
    laptop.socket.send(JSON.stringify({ type: "clip:copied", id: clip.id }));
    laptop.socket.send(JSON.stringify({ type: "ping" }));
    await laptop.waitFor("pong");
    const laptopAgain = await join_("Laptop", laptopIdentity);
    expect(laptopAgain.welcome.clips.find((c) => c.id === clip.id)?.copies?.map((c) => c.deviceId)).toEqual([phone.welcome.self.id]);
    const late = await join_("Late");
    expect(late.welcome.clips.find((c) => c.id === clip.id)?.copies).toEqual([]);
    expect(tabletEvents.filter((e) => e.type === "clip:copied")).toEqual([]);
    for (const c of [laptop, phone, tablet, laptopAgain, late]) c.socket.close();
  });

  it("treats a double click on Share or Stop sharing as one press", async () => {
    // Spam-clicking must not list the same entry twice for everyone, or show an error for a removal that already happened.
    const laptop = await join_("Laptop");
    const phone = await join_("Phone");
    const events: ServerEvent[] = [];
    const errors: ServerEvent[] = [];
    phone.socket.on("message", (raw) => events.push(JSON.parse(raw.toString()) as ServerEvent));
    laptop.socket.on("message", (raw) => errors.push(...[JSON.parse(raw.toString()) as ServerEvent].filter((e) => e.type === "error")));
    laptop.socket.send(JSON.stringify({ type: "clip:share", text: "same text" }));
    laptop.socket.send(JSON.stringify({ type: "clip:share", text: "same text" }));
    const { clip } = await phone.waitFor("clip:shared");
    laptop.socket.send(JSON.stringify({ type: "clip:unshare", id: clip.id }));
    laptop.socket.send(JSON.stringify({ type: "clip:unshare", id: clip.id }));
    await phone.waitFor("clip:unshared");
    // A ping round trip: anything the repeats caused would have arrived before the pong.
    laptop.socket.send(JSON.stringify({ type: "ping" }));
    await laptop.waitFor("pong");
    await new Promise((r) => setTimeout(r, 50));
    expect(events.filter((e) => e.type === "clip:shared")).toHaveLength(1);
    expect(events.filter((e) => e.type === "clip:unshared")).toHaveLength(1);
    expect(errors).toEqual([]);
    for (const c of [laptop, phone]) c.socket.close();
  });

  const png = (fill: number, size = 2048) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(size - 8, fill)]);
  const sharePicture = (client: Client, data: Buffer, type = "image/png") =>
    fetch(base + routes.clipPictures, { method: "POST", headers: { authorization: `Bearer ${client.token}`, "content-type": type }, body: new Uint8Array(data) });
  const pictureOf = (client: Client, id: string) => fetch(`${base}${routes.clipPicture(id)}?token=${client.token}`);

  it("shares a copied picture with every device, which fetches it exactly as it was shared", async () => {
    // A picture copied on the laptop must arrive byte for byte on the phone, or pasting it there pastes something else.
    const laptop = await join_("Laptop");
    const phone = await join_("Phone");
    const bytes = png(7);
    const res = await sharePicture(laptop, bytes);
    expect(res.status).toBe(200);
    const { clip } = await phone.waitFor("clip:shared");
    expect(clip).toMatchObject({ text: "", deviceId: laptop.welcome.self.id, image: { mimeType: "image/png", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } });
    const got = await pictureOf(phone, clip.id);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await got.arrayBuffer())).toEqual(bytes);
    // A device that joins later is handed it too, and nobody without a session can fetch it.
    const later = await join_("Tablet");
    expect(later.welcome.clips.find((c) => c.id === clip.id)?.image?.sha256).toBe(clip.image!.sha256);
    expect((await fetch(base + routes.clipPicture(clip.id))).status).toBe(401);
    for (const c of [laptop, phone, later]) c.socket.close();
  });

  it("refuses a picture that is too big, or isn't really a PNG or JPEG, and says why", async () => {
    // A size cap protects the host's disk and every phone's data; the sharer must be told, not left waiting.
    const laptop = await join_("Laptop");
    const tooBig = await sharePicture(laptop, png(1, MAX_CLIP_PICTURE_BYTES + 1));
    expect(tooBig.status).toBe(413);
    expect(((await tooBig.json()) as { message: string }).message).toMatch(/too big/);
    // Labelled a picture, but it's a script: the bytes decide, never the label.
    expect((await sharePicture(laptop, Buffer.from("<svg onload=alert(1)>"), "image/png")).status).toBe(415);
    // Exactly at the cap is fine.
    expect((await sharePicture(laptop, png(2, MAX_CLIP_PICTURE_BYTES))).status).toBe(200);
    laptop.socket.close();
  });

  it("lists the same picture once per sharer, and only its sharer can take it back, its file with it", async () => {
    // Double-pressing Share must not list a picture twice; taking it back must delete it from the host, not just hide it.
    const laptop = await join_("Laptop");
    const phone = await join_("Phone");
    const bytes = png(3);
    expect((await sharePicture(laptop, bytes)).status).toBe(200);
    expect((await sharePicture(laptop, bytes)).status).toBe(409);
    const { clip } = await phone.waitFor("clip:shared");
    phone.socket.send(JSON.stringify({ type: "clip:unshare", id: clip.id }));
    await phone.waitFor("error");
    expect((await pictureOf(phone, clip.id)).status).toBe(200);
    laptop.socket.send(JSON.stringify({ type: "clip:unshare", id: clip.id }));
    await phone.waitFor("clip:unshared", (e) => e.id === clip.id);
    expect((await pictureOf(phone, clip.id)).status).toBe(404);
    for (let i = 0; i < 50 && existsSync(join(dataDir, "clips", clip.id)); i++) await new Promise((r) => setTimeout(r, 20));
    expect(existsSync(join(dataDir, "clips", clip.id))).toBe(false);
    for (const c of [laptop, phone]) c.socket.close();
  });
});

describe("typing", () => {
  /** Everything a socket hears from now on, to check what it was never sent. */
  const heard = (client: Client) => {
    const events: ServerEvent[] = [];
    client.socket.on("message", (raw) => events.push(JSON.parse(raw.toString()) as ServerEvent));
    return events;
  };
  const settle = async (client: Client) => {
    client.socket.send(JSON.stringify({ type: "ping" }));
    await client.waitFor("pong");
    await new Promise((r) => setTimeout(r, 50));
  };

  it("tells only the chat's other members that someone is typing, never the typist's own device", async () => {
    // A private chat stays private: a third device must not learn that two others are talking.
    const a = await join_("A");
    const b = await join_("B");
    const c = await join_("C");
    const aEvents = heard(a);
    const cEvents = heard(c);
    const chatId = privateChatId(a.welcome.self.id, b.welcome.self.id);
    a.socket.send(JSON.stringify({ type: "typing", chatId, typing: true }));
    expect(await b.waitFor("typing")).toMatchObject({ chatId, deviceId: a.welcome.self.id, typing: true });
    await settle(a);
    expect(cEvents.filter((e) => e.type === "typing")).toEqual([]);
    expect(aEvents.filter((e) => e.type === "typing")).toEqual([]);
    // Someone outside the chat can't pretend to type in it.
    c.socket.send(JSON.stringify({ type: "typing", chatId, typing: true }));
    await settle(c);
    expect((await b.waitFor("typing")).deviceId).toBe(a.welcome.self.id);
    for (const x of [a, b, c]) x.socket.close();
  });

  it("sends what someone is writing, and what they picked, only between two devices that both turned live typing on", async () => {
    // Privacy, both ways like read receipts: with it off you never share your draft or picks and never see anyone else's.
    const writer = await join_("Writer", { ...newIdentity(), liveTyping: true });
    const watching = await join_("Watching", { ...newIdentity(), liveTyping: true });
    const off = await join_("Off");
    writer.socket.send(JSON.stringify({ type: "typing", chatId: GROUP_CHAT_ID, typing: true, draft: "hello wor", attachments: "3 photos picked" }));
    expect(await watching.waitFor("typing")).toMatchObject({ draft: "hello wor", attachments: "3 photos picked" });
    const offSaw = await off.waitFor("typing");
    expect(offSaw.typing).toBe(true);
    expect(offSaw.draft).toBeUndefined();
    expect(offSaw.attachments).toBeUndefined();

    // Turning it off stops your draft going out, even to someone who has it on.
    writer.socket.send(JSON.stringify({ type: "liveTyping", on: false }));
    writer.socket.send(JSON.stringify({ type: "typing", chatId: GROUP_CHAT_ID, typing: true, draft: "secret", attachments: "1 file picked" }));
    const after = await watching.waitFor("typing", (e) => e.draft !== "hello wor");
    expect(after.draft).toBeUndefined();
    expect(after.attachments).toBeUndefined();
    for (const x of [writer, watching, off]) x.socket.close();
  });
});

describe("notifications", () => {
  it("tells every device that a new one joined, keeps it for a device that was away, and opens the chat with it", async () => {
    const laptopIdentity = newIdentity();
    const laptop = await join_("Laptop", laptopIdentity);
    laptop.socket.close();
    const phone = await join_("Phone");
    const back = await join_("Laptop", laptopIdentity);
    const [n] = back.welcome.notifications;
    expect(n).toMatchObject({ kind: "joined", deviceId: phone.welcome.self.id, read: false });
    expect(n.link).toBe(`#/chat/${encodeURIComponent(privateChatId(laptopIdentity.deviceId, phone.welcome.self.id))}`);
    // The one that joined isn't told about itself, and coming back isn't joining.
    expect(phone.welcome.notifications).toEqual([]);
    const again = await join_("Laptop", laptopIdentity);
    expect(again.welcome.notifications).toHaveLength(1);

    // Reading them marks them read on every tab of that device, and only that device.
    expect((await api(back, "POST", routes.notificationsRead, { upTo: n.at })).status).toBe(204);
    expect((await again.waitFor("notifications:read")).upTo).toBe(n.at);
    expect((await join_("Laptop", laptopIdentity)).welcome.notifications[0].read).toBe(true);
    for (const x of [phone, back, again]) x.socket.close();
  });

  it("tells a sharer who copied their entry, and everyone else when it stops being shared", async () => {
    const sharer = await join_("Sharer");
    const other = await join_("Other");
    sharer.socket.send(JSON.stringify({ type: "clip:share", text: "the wifi password is on the fridge" }));
    const { clip } = await other.waitFor("clip:shared");
    other.socket.send(JSON.stringify({ type: "clip:copied", id: clip.id }));
    const copied = (await sharer.waitFor("notification:created", (e) => e.notification.kind === "clip-copied")).notification;
    expect(copied).toMatchObject({ kind: "clip-copied", deviceId: other.welcome.self.id, excerpt: "the wifi password is on the fridge", link: `#/clipboard/shared/${clip.id}` });
    expect(describeNotification(copied, () => "Other")).toBe("Other copied “the wifi password is on the fridge”");

    sharer.socket.send(JSON.stringify({ type: "clip:unshare", id: clip.id }));
    const gone = (await other.waitFor("notification:created", (e) => e.notification.kind === "clip-unshared")).notification;
    expect(gone.deviceId).toBe(sharer.welcome.self.id);
    // It's gone, so its tab opens at the top rather than at the entry.
    expect(gone.link).toBe("#/clipboard/shared");
    for (const x of [sharer, other]) x.socket.close();
  });

  it("lets the Android app listen in the background without the phone showing as online or losing its live files", async () => {
    // The background connection is only for notifications: the phone must look offline once its app is closed.
    const laptop = await join_("Laptop");
    const identity = newIdentity();
    const page = await join_("Phone", identity);
    const listener = await join_("Phone", { ...identity, background: true });
    expect(listener.welcome.messages).toEqual([]);
    page.socket.close();
    const presence = await laptop.waitFor("presence:update", (e) => !e.online.some((d) => d.id === identity.deviceId));
    expect(presence.online.map((d) => d.id)).toEqual([laptop.welcome.self.id]);
    // It still hears new messages, to show them.
    await api(laptop, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "dinner?" });
    expect((await listener.waitFor("message:created")).message.text).toBe("dinner?");
    for (const x of [laptop, listener]) x.socket.close();
  });
});

describe("join QR code scans", () => {
  /** A page opened from the QR code: its first hello carries viaQr. */
  async function scan(name: string) {
    const socket = new WebSocket(base.replace("http", "ws") + routes.ws);
    await new Promise<void>((r) => socket.once("open", () => r()));
    const welcome = new Promise<Extract<ServerEvent, { type: "session:welcome" }>>((resolve) =>
      socket.on("message", (raw) => {
        const event = JSON.parse(raw.toString()) as ServerEvent;
        if (event.type === "session:welcome") resolve(event);
      }),
    );
    const hello = { type: "hello", protocolVersion: PROTOCOL_VERSION, name, tabId: randomBytes(16).toString("hex"), viaQr: true, ...newIdentity() };
    socket.send(JSON.stringify(hello));
    return { socket, welcome: await welcome };
  }

  it("counts only pages opened from the code, and tells everyone the new total at once", async () => {
    const mac = await join_("Mac");
    const before = mac.welcome.qrScans;
    // An ordinary join, like a reconnect or a typed address, is not a scan.
    const typed = await join_("Typed");
    expect(typed.welcome.qrScans).toBe(before);

    const phone = await scan("Phone");
    expect(phone.welcome.qrScans).toBe(before + 1);
    // The computer showing the code sees the count go up without reloading.
    await mac.waitFor("qr:scanned", (e) => e.scans === before + 1);
    // And it survives: a device joining later is told the same total.
    expect((await join_("Later")).welcome.qrScans).toBe(before + 1);
    phone.socket.close();
  });
});

describe("group chat", () => {
  it("shows every device who is online and drops them when they leave", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    await mac.waitFor("presence:update", (e) => e.online.some((d) => d.name === "iPhone"));
    phone.socket.close();
    await mac.waitFor("presence:update", (e) => e.online.length === 1 && e.online[0].name === "Mac");
  });

  it("delivers a text to everyone in the chat, attributed to its sender", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    await api(mac, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "hello everyone" });
    const { message } = await phone.waitFor("message:created");
    expect(message).toMatchObject({ senderId: mac.welcome.self.id, senderName: "Mac", text: "hello everyone" });
  });

  it("keeps history on the host across restarts, so devices that join later see earlier messages", async () => {
    const mac = await join_("Mac");
    await api(mac, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "sent before restart" });
    mac.socket.close();
    await app.close();
    await start();
    const latecomer = await join_("iPhone");
    expect(latecomer.welcome.messages.map((m) => m.text)).toEqual(["sent before restart"]);
  });

  // Lounge files are shared until their sender stops (0.2.27); one shared before that was offered for a day, and its
  // sender counted on that: updating mustn't offer it to everyone again.
  it("keeps the day's end of a Lounge file shared before files were shared until stopped", async () => {
    const mac = await join_("Mac");
    const res = await api(mac, "POST", routes.messages, { chatId: GROUP_CHAT_ID, attachment: { name: "old.pdf", size: 10, mimeType: "application/pdf" } });
    const { id } = (await res.json()) as Message;
    mac.socket.close();
    await app.close();
    // As an older LANDrop left it: no end stored, and the database from before the change.
    const sentAt = Date.now() - 2 * 86_400_000;
    const db = openDatabase(join(dataDir, "landrop.db"));
    db.prepare("UPDATE messages SET created_at = ?, att_expires_at = NULL WHERE id = ?").run(sentAt, id);
    db.exec("PRAGMA user_version = 0");
    db.close();
    await start();
    // One shared after the update has no end, and stays so across restarts.
    const again = await join_("Mac again");
    const fresh = (await (await api(again, "POST", routes.messages, { chatId: GROUP_CHAT_ID, attachment: { name: "new.pdf", size: 10, mimeType: "application/pdf" } })).json()) as Message;
    again.socket.close();
    await app.close();
    await start();
    const messages = (await join_("iPhone")).welcome.messages;
    expect(messages.find((m) => m.id === id)?.attachment?.expiresAt).toBe(sentAt + 86_400_000);
    expect(messages.find((m) => m.id === fresh.id)?.attachment?.expiresAt).toBeUndefined();
  });

  it("tells joining devices everyone's current name, so a rename shows on earlier messages too", async () => {
    const identity = newIdentity();
    const phone = await join_("Old name", identity);
    await api(phone, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "sent before the rename" });
    phone.socket.send(JSON.stringify({ type: "profile:update", name: "New name" }));
    await phone.waitFor("presence:update", (e) => e.online.some((d) => d.name === "New name"));
    phone.socket.close();

    const later = await join_("Laptop");
    expect(later.welcome.directory).toContainEqual(expect.objectContaining({ id: identity.deviceId, name: "New name" }));
    expect(later.welcome.messages[0].senderId).toBe(identity.deviceId);
  });

  it("refuses a device that claims another device's identity without its secret", async () => {
    const identity = newIdentity();
    await join_("Real iPhone", identity);
    const impostor = open({ deviceId: identity.deviceId, deviceSecret: newIdentity().deviceSecret }, "Fake");
    await impostor.ready;
    const code = await new Promise<number>((r) => impostor.socket.once("close", r));
    expect(code).toBe(1008);
  });

  // The Lounge belongs to no one, so deleting there takes a message out of your own chat only: its sender
  // can't take back what everyone was given, and neither can the laptop it's kept on.
  it("deletes a Lounge message only for the device that deletes it, file and all kept for the rest", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    const data = randomBytes(1000);
    const message = await attach(mac, data);
    await upload(mac, message.id, data);
    await api(mac, "POST", routes.attachmentChecksum(message.id), { sha256: sha256(data) });

    expect((await api(mac, "DELETE", routes.message(message.id))).status).toBe(204);
    expect((await mac.waitFor("message:hidden")).messageId).toBe(message.id);
    expect((await download(phone, message.id)).status).toBe(200);
    expect(phone.events.some((e) => e.type === "message:deleted" || e.type === "message:hidden")).toBe(false);
    expect((await join_("Later")).welcome.messages.map((m) => m.id)).toContain(message.id);
  });

  it("lets anyone delete any Lounge message for themselves, the host included, and no one for the others", async () => {
    await app.close();
    let hostAddressCheck = false;
    await start(() => hostAddressCheck);
    const phone = await join_("iPhone");
    const laptop = await join_("Laptop");
    const res = await api(phone, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "phone's message" });
    const { id } = (await res.json()) as Message;

    expect((await api(laptop, "DELETE", routes.message(id))).status).toBe(204);
    hostAddressCheck = true; // the same request, now coming from the host machine
    expect((await api(laptop, "DELETE", routes.message(id))).status).toBe(204);
    expect(phone.events.some((e) => e.type === "message:deleted" || e.type === "message:hidden")).toBe(false);
  });

  it("keeps a reply's quote of the original, even after the original is removed", async () => {
    const mac = await join_("Mac");
    const original = (await (await api(mac, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "Lunch at 1?" })).json()) as Message;
    const res = await api(mac, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "Yes", replyToId: original.id });
    expect(((await res.json()) as Message).replyTo).toEqual({
      id: original.id,
      senderId: mac.welcome.self.id,
      senderName: "Mac",
      preview: "Lunch at 1?",
    });

    await api(mac, "DELETE", routes.message(original.id));
    const [, reply] = (await join_("Later")).welcome.messages;
    expect(reply).toMatchObject({ text: "Yes", replyTo: { preview: "Lunch at 1?" } });
  });

  it("rejects a reply to a message that doesn't exist", async () => {
    const mac = await join_("Mac");
    const res = await api(mac, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "?", replyToId: "00000000-0000-4000-8000-000000000000" });
    expect(res.status).toBe(400);
  });

  it("refuses clients that speak a different protocol version rather than misreading them", async () => {
    const socket = new WebSocket(base.replace("http", "ws") + routes.ws);
    await new Promise((r) => socket.once("open", r));
    socket.send(JSON.stringify({ type: "hello", protocolVersion: PROTOCOL_VERSION + 1, name: "Old", ...newIdentity() }));
    expect(await new Promise<number>((r) => socket.once("close", r))).toBe(1008);
  });
});

describe("groups", () => {
  async function team() {
    const ids = { mac: newIdentity(), iphone: newIdentity(), galaxy: newIdentity(), tv: newIdentity() };
    const mac = await join_("MacBook", ids.mac);
    const iphone = await join_("iPhone", ids.iphone);
    const galaxy = await join_("Galaxy", ids.galaxy);
    const tv = await join_("Living room TV", ids.tv);
    const res = await api(mac, "POST", routes.groups, { name: "Family", members: [ids.iphone.deviceId, ids.galaxy.deviceId] });
    expect(res.status).toBe(201);
    const group = (await res.json()) as Group;
    return { ids, mac, iphone, galaxy, tv, group };
  }

  it("lets only the chosen devices see the group and what is shared in it", async () => {
    const { ids, mac, galaxy, tv, group } = await team();
    expect(group.members.sort()).toEqual([ids.mac.deviceId, ids.iphone.deviceId, ids.galaxy.deviceId].sort());
    expect((await galaxy.waitFor("group:updated")).group.name).toBe("Family");

    await api(mac, "POST", routes.messages, { chatId: group.id, text: "dinner at 8" });
    expect((await galaxy.waitFor("message:created")).message.text).toBe("dinner at 8");
    const file = await attach(mac, Buffer.from("menu"), "menu.txt", "text/plain", group.id);

    // The TV isn't in it: it can't post, read the file, or find it in its history and groups.
    expect((await api(tv, "POST", routes.messages, { chatId: group.id, text: "hi" })).status).toBe(403);
    expect((await download(tv, file.id)).status).toBe(404);
    const tvAgain = await join_("Living room TV", ids.tv);
    expect(tvAgain.welcome.groups).toEqual([]);
    expect(tvAgain.welcome.messages.some((m) => m.chatId === group.id)).toBe(false);
    // A group message is never broadcast to it either: the first thing it hears is the LANDrop group.
    await api(mac, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "hello all" });
    expect((await tv.waitFor("message:created")).message.text).toBe("hello all");
  });

  it("shows devices added later the messages from then on, not the group's history", async () => {
    const { ids, mac, iphone, tv, group } = await team();
    await api(mac, "POST", routes.messages, { chatId: group.id, text: "before the TV" });
    await new Promise((r) => setTimeout(r, 5));
    const res = await api(iphone, "PATCH", routes.group(group.id), { addMembers: [ids.tv.deviceId], name: "Home" });
    expect((await res.json()) as Group).toMatchObject({ name: "Home" });
    expect((await tv.waitFor("group:updated")).group.members).toContain(ids.tv.deviceId);
    await new Promise((r) => setTimeout(r, 5));
    await api(mac, "POST", routes.messages, { chatId: group.id, text: "welcome, TV" });
    await tv.waitFor("message:created", (e) => e.message.text === "welcome, TV");

    const tvAgain = await join_("Living room TV", ids.tv);
    expect(tvAgain.welcome.messages.filter((m) => m.chatId === group.id).map((m) => m.text)).toEqual(["welcome, TV"]);
  });

  it("stops delivering to a device that leaves, and deletes the group when the last one leaves", async () => {
    const { ids, mac, iphone, galaxy, group } = await team();
    expect((await api(galaxy, "POST", routes.leaveGroup(group.id))).status).toBe(204);
    expect(await galaxy.waitFor("group:left")).toMatchObject({ groupId: group.id });
    expect((await iphone.waitFor("group:updated", (e) => e.group.members.length === 2)).group.members).not.toContain(ids.galaxy.deviceId);
    expect((await api(galaxy, "POST", routes.messages, { chatId: group.id, text: "still here?" })).status).toBe(403);

    const file = await attach(mac, Buffer.from("photo"), "photo.png", "image/png", group.id);
    await upload(mac, file.id, Buffer.from("photo"));
    await api(iphone, "POST", routes.leaveGroup(group.id));
    await api(mac, "POST", routes.leaveGroup(group.id));
    // Nobody can see it any more, so nothing of it is kept.
    expect((await api(mac, "POST", routes.messages, { chatId: group.id, text: "anyone?" })).status).toBe(403);
    expect(await readdir(join(dataDir, "files"))).not.toContain(file.id);
  });

  it("needs at least one other device that has joined", async () => {
    const mac = await join_("MacBook");
    const res = await api(mac, "POST", routes.groups, { name: "Just me", members: [randomBytes(16).toString("hex")] });
    expect(res.status).toBe(400);
  });
});

describe("private chats", () => {
  async function trio() {
    const a = newIdentity();
    const b = newIdentity();
    const alice = await join_("Alice", a);
    const bob = await join_("Bob", b);
    const eve = await join_("Eve");
    return { alice, bob, eve, chatId: privateChatId(a.deviceId, b.deviceId) };
  }

  it("delivers a private message only to its two members", async () => {
    const { alice, bob, eve, chatId } = await trio();
    await api(alice, "POST", routes.messages, { chatId, text: "just between us" });
    expect((await bob.waitFor("message:created")).message).toMatchObject({ chatId, text: "just between us" });
    // A group message sent afterwards is the first thing Eve receives, so the private one never reached her.
    await api(alice, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "hello all" });
    expect((await eve.waitFor("message:created")).message.text).toBe("hello all");
  });

  it("deletes a chat for the device that asks only: the other person keeps their copy", async () => {
    const a = newIdentity();
    const b = newIdentity();
    const alice = await join_("Alice", a);
    const aliceOtherTab = await join_("Alice", a);
    const bob = await join_("Bob", b);
    const eve = await join_("Eve");
    const chatId = privateChatId(a.deviceId, b.deviceId);
    await api(bob, "POST", routes.messages, { chatId, text: "before" });
    await alice.waitFor("message:created");

    expect((await api(eve, "DELETE", routes.chat(chatId))).status).toBe(404); // not her chat to touch
    expect((await api(alice, "DELETE", routes.chat(chatId))).status).toBe(204);
    // Alice's other open tab drops the messages too.
    expect(await aliceOtherTab.waitFor("chat:cleared")).toMatchObject({ chatId });

    await api(bob, "POST", routes.messages, { chatId, text: "after" });
    await alice.waitFor("message:created", (e) => e.message.text === "after");
    const texts = async (identity: Identity, name: string) =>
      (await join_(name, identity)).welcome.messages.filter((m) => m.chatId === chatId).map((m) => m.text);
    expect(await texts(a, "Alice")).toEqual(["after"]); // gone for good, but the conversation carries on
    expect(await texts(b, "Bob")).toEqual(["before", "after"]);
  });

  it("keeps private history out of other devices' history, even after reconnecting", async () => {
    const { alice, chatId } = await trio();
    await api(alice, "POST", routes.messages, { chatId, text: "secret" });
    const eveAgain = await join_("Eve 2");
    expect(eveAgain.welcome.messages.map((m) => m.text)).not.toContain("secret");
    const bobHistory = (await join_("Bob", undefined)).welcome.messages;
    expect(bobHistory.map((m) => m.text)).not.toContain("secret"); // a different device named Bob is not Bob
  });

  it("stops a device posting into, downloading from, or removing in a private chat it isn't in", async () => {
    const { alice, eve, chatId } = await trio();
    expect((await api(eve, "POST", routes.messages, { chatId, text: "let me in" })).status).toBe(403);

    const data = randomBytes(500);
    const photo = await attach(alice, data, "private.jpg", "image/jpeg", chatId);
    await upload(alice, photo.id, data);
    await api(alice, "POST", routes.attachmentChecksum(photo.id), { sha256: sha256(data) });
    expect((await download(eve, photo.id)).status).toBe(404);
    expect((await fetch(base + routes.attachmentPreview(photo.id) + `?token=${eve.token}`)).status).toBe(404);
    expect((await api(eve, "DELETE", routes.message(photo.id))).status).toBe(404);
  });

  it("doesn't let the host remove other people's private messages", async () => {
    const { alice, bob, chatId } = await trio(); // every test device connects from the host
    const res = await api(alice, "POST", routes.messages, { chatId, text: "mine" });
    const { id } = (await res.json()) as Message;
    expect((await api(bob, "DELETE", routes.message(id))).status).toBe(403);
    expect((await api(alice, "DELETE", routes.message(id))).status).toBe(204);
  });

  it("rejects malformed chat ids and private chats with unknown devices", async () => {
    const { alice } = await trio();
    expect((await api(alice, "POST", routes.messages, { chatId: "dm:nonsense", text: "?" })).status).toBe(400);
    const stranger = privateChatId(alice.welcome.self.id, newIdentity().deviceId);
    expect((await api(alice, "POST", routes.messages, { chatId: stranger, text: "?" })).status).toBe(404);
  });

  it("only quotes messages from the same chat in a reply", async () => {
    const { alice, chatId } = await trio();
    const group = (await (await api(alice, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "in group" })).json()) as Message;
    const res = await api(alice, "POST", routes.messages, { chatId, text: "reply", replyToId: group.id });
    expect(res.status).toBe(400);
  });
});

describe("read receipts", () => {
  async function pair() {
    const a = newIdentity();
    const b = newIdentity();
    const alice = await join_("Alice", a);
    const bob = await join_("Bob", b);
    const chatId = privateChatId(a.deviceId, b.deviceId);
    return { a, b, alice, bob, chatId };
  }
  const send = async (client: Client, chatId: string, text: string) =>
    (await (await api(client, "POST", routes.messages, { chatId, text })).json()) as Message;
  const info = async (client: Client, id: string) => (await (await api(client, "GET", routes.messageInfo(id))).json()) as MessageInfo;

  it("tells the sender when the other person reads, and remembers it for when they come back", async () => {
    const { a, b, alice, bob, chatId } = await pair();
    const sent = await send(alice, chatId, "seen this?");
    expect((await api(bob, "POST", routes.chatRead(chatId), { upTo: sent.createdAt })).status).toBe(204);
    const { read } = await alice.waitFor("chat:read");
    expect(read).toEqual({ chatId, deviceId: b.deviceId, upTo: sent.createdAt });
    alice.socket.close();
    const again = await join_("Alice", a);
    expect(again.welcome.reads).toContainEqual(read);
  });

  // The sender sees who copied their words and how often; nobody else does, and copying your own isn't counted.
  it("tells only the sender who copied their message, and how many times", async () => {
    const { a, b, alice, bob, chatId } = await pair();
    const sent = await send(alice, chatId, "the wifi password is hunter2");
    expect((await api(bob, "POST", routes.messageCopied(sent.id))).status).toBe(204);
    await alice.waitFor("message:copied", (e) => e.messageId === sent.id);
    await api(bob, "POST", routes.messageCopied(sent.id));
    await api(alice, "POST", routes.messageCopied(sent.id));
    const copies = (await info(alice, sent.id)).copies!;
    expect(copies).toEqual([{ deviceId: b.deviceId, count: 2, last: expect.any(Number) }]);
    expect(copies.some((c) => c.deviceId === a.deviceId)).toBe(false);
    // Bob can see the message's reads, but not who copied it.
    expect((await info(bob, sent.id)).copies).toBeUndefined();
  });

  it("keeps copies out of the Wi-Fi Lounge, which anyone can read", async () => {
    const { alice, bob } = await pair();
    const sent = await send(alice, GROUP_CHAT_ID, "hello all");
    expect((await api(bob, "POST", routes.messageCopied(sent.id))).status).toBe(204);
    expect((await info(alice, sent.id)).copies).toEqual([]);
  });

  it("keeps who read a private chat between its two members", async () => {
    const { alice, bob, chatId } = await pair();
    const eve = await join_("Eve");
    const sent = await send(alice, chatId, "just us");
    await api(bob, "POST", routes.chatRead(chatId), { upTo: sent.createdAt });
    expect((await api(eve, "POST", routes.chatRead(chatId), { upTo: sent.createdAt })).status).toBe(404);
    expect((await api(eve, "GET", routes.messageInfo(sent.id))).status).toBe(404);
    expect(eve.welcome.reads.some((r) => r.chatId === chatId)).toBe(false);
  });

  it("says when each message was first read, not when the chat was last opened", async () => {
    const { b, alice, bob, chatId } = await pair();
    const first = await send(alice, chatId, "one");
    await api(bob, "POST", routes.chatRead(chatId), { upTo: first.createdAt });
    const second = await send(alice, chatId, "two");
    // Not read yet: Bob read up to the first message only.
    expect((await info(alice, second.id)).reads).toEqual([]);
    await new Promise((r) => setTimeout(r, 5));
    await api(bob, "POST", routes.chatRead(chatId), { upTo: second.createdAt });
    const [firstRead] = (await info(alice, first.id)).reads;
    const [secondRead] = (await info(alice, second.id)).reads;
    expect(firstRead.deviceId).toBe(b.deviceId);
    expect(secondRead.at).toBeGreaterThan(firstRead.at!);
  });

  it("doesn't count messages sent after a read, even if a device claims to have read ahead", async () => {
    const { alice, bob, chatId } = await pair();
    await api(bob, "POST", routes.chatRead(chatId), { upTo: Date.now() + 60_000 });
    const later = await send(alice, chatId, "after");
    expect((await info(alice, later.id)).reads).toEqual([]);
  });
});

describe("shared folders", () => {
  const folder: Record<string, Buffer> = {
    "beach.jpg": Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(5000)]),
    "day 1/notes.txt": Buffer.from("Sunscreen ☀️ and towels"),
    "day 1/empty.txt": Buffer.alloc(0),
    "day 1/clips/wave.mp4": randomBytes(20_000),
    "page.html": Buffer.from("<script>alert(1)</script>"),
  };
  // What a sender sends: the list of files, and their bytes back to back in that order.
  const files = Object.entries(folder).map(([path, data]) => ({ path, size: data.length }));
  const bytes = Buffer.concat(Object.values(folder));

  const announce = (client: Client, attachment: object) => api(client, "POST", routes.messages, { chatId: GROUP_CHAT_ID, attachment });
  /** Shares the folder in the group, uploading it unless it's live. */
  async function share(client: Client, { live = false, uploaded = !live }: { live?: boolean; uploaded?: boolean } = {}): Promise<Message> {
    const res = await announce(client, { name: "Trip", size: bytes.length, mimeType: "application/zip", live, folder: { files } });
    expect(res.status).toBe(201);
    const message = (await res.json()) as Message;
    if (uploaded) {
      await upload(client, message.id, bytes);
      await api(client, "POST", routes.attachmentChecksum(message.id), { sha256: sha256(bytes) });
    }
    return message;
  }
  /** Plays the sender's page: answers the host's requests for the folder's bytes. Returns what was asked for. */
  function serveFolder(sender: Client) {
    const asked: number[] = [];
    sender.socket.on("message", (raw) => {
      const event = JSON.parse(raw.toString()) as ServerEvent;
      if (event.type !== "stream:request") return;
      asked.push(event.start);
      void fetch(base + routes.streamData(event.requestId), {
        method: "PUT",
        headers: { authorization: `Bearer ${sender.token}`, "content-type": "application/octet-stream" },
        body: new Uint8Array(bytes.subarray(event.start, event.end + 1)),
      });
    });
    return asked;
  }
  const list = async (client: Client, id: string, dir = "") =>
    (await (await api(client, "GET", routes.folderFiles(id) + `?dir=${encodeURIComponent(dir)}`)).json()) as FolderListing;
  const fileUrl = (client: Client, id: string, path: string, preview = false) =>
    base + routes.folderFile(id) + `?token=${client.token}&path=${encodeURIComponent(path)}${preview ? "&preview=1" : ""}`;
  const fileOf = async (client: Client, id: string, path: string) => Buffer.from(await (await fetch(fileUrl(client, id, path))).arrayBuffer());

  /** Unzips with macOS's own tools, checking every file's CRC; returns the folder as extracted. */
  async function unzipped(zip: Buffer): Promise<Record<string, Buffer>> {
    const dir = await mkdtemp(join(tmpdir(), "landrop-zip-"));
    try {
      await writeFile(join(dir, "Trip.zip"), zip);
      execFileSync("unzip", ["-tq", join(dir, "Trip.zip")]);
      // ditto is what Finder's Archive Utility uses.
      execFileSync("ditto", ["-x", "-k", join(dir, "Trip.zip"), join(dir, "out")]);
      const out: Record<string, Buffer> = {};
      for (const path of Object.keys(folder)) out[path] = await readFile(join(dir, "out", path));
      return out;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("lets others open a folder and get each file exactly as sent, or all of it as a zip any Mac can open", async () => {
    const alice = await join_("Alice");
    const bob = await join_("Bob");
    const sent = await share(alice);
    expect(sent.attachment).toMatchObject({ name: "Trip.zip", mimeType: "application/zip", size: bytes.length, folder: { files: 5 } });
    // Opened a level at a time: each subfolder shows what it holds in total.
    expect(await list(bob, sent.id)).toEqual({
      folders: [{ name: "day 1", files: 3, size: folder["day 1/notes.txt"].length + folder["day 1/clips/wave.mp4"].length }],
      files: [files[0], files[4]],
    });
    expect((await list(bob, sent.id, "day 1")).folders).toEqual([{ name: "clips", files: 1, size: 20_000 }]);
    for (const [path, data] of Object.entries(folder)) expect((await fileOf(bob, sent.id, path)).equals(data)).toBe(true);
    const zip = await download(bob, sent.id);
    const body = Buffer.from(await zip.arrayBuffer());
    expect(Number(zip.headers.get("content-length"))).toBe(body.length);
    expect(await unzipped(body)).toEqual(folder);
  });

  it("shows photos and videos inside a folder inline and in ranges, but everything else only as a download", async () => {
    const alice = await join_("Alice");
    const sent = await share(alice);
    const photo = await fetch(fileUrl(alice, sent.id, "beach.jpg", true));
    expect(photo.headers.get("content-type")).toBe("image/jpeg");
    expect(photo.headers.get("content-security-policy")).toContain("sandbox");
    const clip = await fetch(fileUrl(alice, sent.id, "day 1/clips/wave.mp4", true), { headers: { range: "bytes=100-199" } });
    expect(clip.status).toBe(206);
    expect(Buffer.from(await clip.arrayBuffer()).equals(folder["day 1/clips/wave.mp4"].subarray(100, 200))).toBe(true);
    const page = await fetch(fileUrl(alice, sent.id, "page.html", true));
    expect(page.headers.get("content-type")).toBe("application/octet-stream");
    expect(page.headers.get("content-disposition")).toMatch(/^attachment/);
  });

  it("lists a live folder without asking the sender, then streams each file and the zip from the sender's page", async () => {
    const alice = await join_("Alice");
    const bob = await join_("Bob");
    const asked = serveFolder(alice);
    const sent = await share(alice, { live: true });
    // Opening the folder is instant: the host already knows what's in it.
    expect((await list(bob, sent.id)).files.map((f) => f.path)).toEqual(["beach.jpg", "page.html"]);
    expect(asked).toEqual([]);
    expect((await fileOf(bob, sent.id, "day 1/notes.txt")).equals(folder["day 1/notes.txt"])).toBe(true);
    expect(await unzipped(Buffer.from(await (await download(bob, sent.id)).arrayBuffer()))).toEqual(folder);
  });

  it("can be opened the moment it's sent: while it uploads, the sender's page serves it", async () => {
    const alice = await join_("Alice");
    const bob = await join_("Bob");
    serveFolder(alice);
    const sent = await share(alice, { uploaded: false });
    expect(sent.attachment?.status).toBe("uploading");
    expect((await fileOf(bob, sent.id, "beach.jpg")).equals(folder["beach.jpg"])).toBe(true);
    // A plain file still can't be read half-uploaded; only folders have their sender to fall back on.
    const plain = await attach(alice, randomBytes(100));
    expect((await download(bob, plain.id)).status).toBe(409);
  });

  it("shares a folder of any number of files, listed gzipped, and zips it so any Mac can open it", async () => {
    const alice = await join_("Alice");
    // Over 65,535 files, the most a plain zip holds, so the zip needs its zip64 records.
    const many = Array.from({ length: 70_000 }, (_, i) => ({ path: `node_modules/pkg-${i % 700}/file-${i}.js`, size: 1 }));
    const body = gzipSync(JSON.stringify({ chatId: GROUP_CHAT_ID, attachment: { name: "Huge", size: many.length, live: true, folder: { files: many } } }));
    const res = await fetch(base + routes.messages, {
      method: "POST",
      headers: { authorization: `Bearer ${alice.token}`, "content-type": "application/json", "content-encoding": "gzip" },
      body: new Uint8Array(body),
    });
    expect(res.status).toBe(201);
    const sent = (await res.json()) as Message;
    expect(sent.attachment?.folder).toEqual({ files: 70_000 });
    const top = await list(alice, sent.id, "node_modules");
    expect(top.folders.length).toBe(700);
    expect(top.folders[2]).toEqual({ name: "pkg-2", files: 100, size: 100 });
    // The sender's page serves each file's single byte.
    alice.socket.on("message", (raw) => {
      const event = JSON.parse(raw.toString()) as ServerEvent;
      if (event.type !== "stream:request") return;
      void fetch(base + routes.streamData(event.requestId), {
        method: "PUT",
        headers: { authorization: `Bearer ${alice.token}`, "content-type": "application/octet-stream" },
        body: new Uint8Array(event.end - event.start + 1).fill(120),
      });
    });
    const dir = await mkdtemp(join(tmpdir(), "landrop-zip-"));
    try {
      await writeFile(join(dir, "Huge.zip"), Buffer.from(await (await download(alice, sent.id)).arrayBuffer()));
      execFileSync("unzip", ["-tq", join(dir, "Huge.zip")]);
      expect(execFileSync("unzip", ["-p", join(dir, "Huge.zip"), "node_modules/pkg-5/file-69305.js"]).toString()).toBe("x");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("lets a page from another LAN address send a gzipped list (the browser asks first)", async () => {
    const res = await fetch(base + routes.messages, {
      method: "OPTIONS",
      headers: {
        origin: "http://192.168.0.20:3001",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization,content-type,content-encoding",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toContain("content-encoding");
  });

  it("refuses a list that would unpack past the limit, however small it is compressed", async () => {
    const alice = await join_("Alice");
    const bomb = gzipSync(Buffer.alloc(MAX_FOLDER_LIST_BYTES + 1, " "));
    const res = await fetch(base + routes.messages, {
      method: "POST",
      headers: { authorization: `Bearer ${alice.token}`, "content-type": "application/json", "content-encoding": "gzip" },
      body: new Uint8Array(bomb),
    });
    expect(res.status).toBe(413);
  });

  it("uploads folders up to 2 GB, where single files must go live past 500 MB", async () => {
    const alice = await join_("Alice");
    const big = MAX_ATTACHMENT_BYTES + 1;
    const one = (size: number) => ({ files: [{ path: "film.mp4", size }] });
    expect((await announce(alice, { name: "Trip", size: big, folder: one(big) })).status).toBe(201);
    expect((await api(alice, "POST", routes.messages, { chatId: MINE_CHAT_ID, attachment: { name: "film.mp4", size: big, mimeType: "video/mp4" } })).status).toBe(400);
    const tooBig = MAX_FOLDER_UPLOAD_BYTES + 1;
    expect((await announce(alice, { name: "Trip", size: tooBig, folder: one(tooBig) })).status).toBe(400);
    expect((await announce(alice, { name: "Trip", size: tooBig, live: true, folder: one(tooBig) })).status).toBe(201);
  });

  // Why: a folder's bytes are its files back to back; zipped as one entry they'd be one unusable blob.
  it("won't put a shared folder in a zip of chosen files", async () => {
    const alice = await join_("Alice");
    const sent = await share(alice);
    const res = await fetch(`${base}${routes.zip}?ids=${sent.id}&token=${alice.token}`);
    expect(res.status).toBe(415);
    alice.socket.close();
  });

  it("refuses a folder whose list could escape it when unzipped, or doesn't match its bytes", async () => {
    const alice = await join_("Alice");
    const send = (list: FolderFile[], size = list.reduce((sum, f) => sum + f.size, 0)) =>
      announce(alice, { name: "Trip", size, folder: { files: list } }).then((r) => r.status);
    expect(await send([{ path: "../../.ssh/authorized_keys", size: 1 }])).toBe(400);
    expect(await send([{ path: "/etc/passwd", size: 1 }])).toBe(400);
    expect(await send([{ path: "a\\..\\b", size: 1 }])).toBe(400);
    expect(await send([{ path: "a.txt", size: 1 }, { path: "a.txt", size: 1 }])).toBe(400);
    expect(await send([{ path: "a.txt", size: 1 }], 2)).toBe(400);
  });

  it("won't list a file that isn't a folder, or serve paths that aren't in the folder", async () => {
    const alice = await join_("Alice");
    const data = randomBytes(100);
    const plain = await attach(alice, data);
    await upload(alice, plain.id, data);
    await api(alice, "POST", routes.attachmentChecksum(plain.id), { sha256: sha256(data) });
    expect((await api(alice, "GET", routes.folderFiles(plain.id))).status).toBe(415);
    const sent = await share(alice);
    expect((await fetch(fileUrl(alice, sent.id, "../landrop.db"))).status).toBe(404);
  });
});

describe("profile photos", () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(200)]);
  const putPhoto = (client: Client, id: string, body: Buffer, type = "image/jpeg") =>
    fetch(base + routes.deviceAvatar(id), {
      method: "PUT",
      headers: { authorization: `Bearer ${client.token}`, "content-type": type },
      body: new Uint8Array(body),
    });

  it("shows everyone a device's new photo, and the photo is exactly what was uploaded", async () => {
    const a = newIdentity();
    const alice = await join_("Alice", a);
    const bob = await join_("Bob");
    expect((await putPhoto(alice, a.deviceId, jpeg)).status).toBe(200);
    const { device } = await bob.waitFor("device:updated");
    expect(device).toMatchObject({ id: a.deviceId, avatarAt: expect.any(Number) });
    const photo = await fetch(base + routes.deviceAvatar(a.deviceId) + `?token=${bob.token}`);
    expect(photo.headers.get("content-type")).toBe("image/jpeg");
    expect(Buffer.from(await photo.arrayBuffer()).equals(jpeg)).toBe(true);
  });

  it("only lets a device change its own photo, and only to a real image", async () => {
    const a = newIdentity();
    const alice = await join_("Alice", a);
    const bob = await join_("Bob");
    expect((await putPhoto(bob, a.deviceId, jpeg)).status).toBe(403);
    // Labelled as an image, but it's a web page: refused rather than served back as one.
    expect((await putPhoto(alice, a.deviceId, Buffer.from("<script>alert(1)</script>"))).status).toBe(415);
    expect((await putPhoto(alice, a.deviceId, Buffer.concat([jpeg, Buffer.alloc(MAX_AVATAR_BYTES)]))).status).toBe(413);
  });

  it("removes a photo for everyone", async () => {
    const a = newIdentity();
    const alice = await join_("Alice", a);
    await putPhoto(alice, a.deviceId, jpeg);
    expect((await api(alice, "DELETE", routes.deviceAvatar(a.deviceId))).status).toBe(200);
    expect((await fetch(base + routes.deviceAvatar(a.deviceId) + `?token=${alice.token}`)).status).toBe(404);
    const later = await join_("Bob");
    expect(later.welcome.directory.find((d) => d.id === a.deviceId)?.avatarAt).toBeUndefined();
  });
});

describe("attachments", () => {
  it("lets everyone download exactly the sender's bytes once the SHA-256 is verified", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    const data = randomBytes(5 * 1024 * 1024);
    const message = await attach(mac, data);
    expect((await phone.waitFor("message:created")).message.attachment?.status).toBe("uploading");

    // Not downloadable until verified: a half-uploaded file must never be handed out.
    expect((await download(phone, message.id)).status).toBe(409);
    expect(await (await upload(mac, message.id, data)).json()).toEqual({ sha256: sha256(data) });
    await api(mac, "POST", routes.attachmentChecksum(message.id), { sha256: sha256(data) });

    const ready = await phone.waitFor("message:updated");
    expect(ready.message.attachment).toMatchObject({ status: "ready", sha256: sha256(data) });
    await phone.waitFor("attachment:progress", (e) => e.messageId === message.id && e.bytesReceived === data.length);
    const res = await download(phone, message.id);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(sha256(Buffer.from(await res.arrayBuffer()))).toBe(sha256(data));
  });

  it("marks the attachment failed when the checksum does not match", async () => {
    const mac = await join_("Mac");
    const data = randomBytes(64 * 1024);
    const message = await attach(mac, data);
    await upload(mac, message.id, data);
    expect((await api(mac, "POST", routes.attachmentChecksum(message.id), { sha256: "0".repeat(64) })).status).toBe(422);
    expect((await mac.waitFor("message:updated")).message.attachment?.status).toBe("failed");
    expect((await download(mac, message.id)).status).toBe(409);
  });

  it("caps uploads at 500 MB so one upload can't fill the host's disk; bigger files must go live", async () => {
    const mac = await join_("Mac");
    const file = { name: "huge.iso", size: MAX_ATTACHMENT_BYTES + 1, mimeType: "application/octet-stream" };
    // Not the Wi-Fi Lounge, which keeps a file on its sender's own LANDrop whatever its size (lounge.test.ts).
    expect((await api(mac, "POST", routes.messages, { chatId: MINE_CHAT_ID, attachment: file })).status).toBe(400);
    const res = await api(mac, "POST", routes.messages, { chatId: GROUP_CHAT_ID, attachment: { ...file, live: true } });
    expect(res.status).toBe(201);
    expect(((await res.json()) as Message).attachment?.status).toBe("live");
  });

  it("only accepts a body whose length matches what was announced to the chat", async () => {
    const mac = await join_("Mac");
    const message = await attach(mac, randomBytes(1000));
    const chunked = await fetch(base + routes.attachmentData(message.id), {
      method: "PUT",
      headers: { authorization: `Bearer ${mac.token}`, "content-type": "application/octet-stream" },
      body: new Blob([randomBytes(1000)]).stream(),
      duplex: "half",
    } as RequestInit);
    expect(chunked.status).toBe(411);
    expect((await upload(mac, message.id, randomBytes(2000))).status).toBe(400);
  });

  it("only lets the sender upload the bytes for its own attachment", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    const data = randomBytes(100);
    const message = await attach(mac, data);
    expect((await upload(phone, message.id, data)).status).toBe(403);
  });

  it("fails an unfinished attachment when its sender leaves, so nobody waits forever", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    const message = await attach(mac, randomBytes(100));
    mac.socket.close();
    const failed = await phone.waitFor("message:updated", (e) => e.message.id === message.id);
    expect(failed.message.attachment?.status).toBe("failed");
  });
});

/** Byte i of a test live file; deterministic so any range can be checked. */
const liveByte = (i: number) => i % 251;
const liveBytes = (start: number, end: number) => Buffer.from(Array.from({ length: end - start + 1 }, (_, k) => liveByte(start + k)));

/** Plays the sender's tab: answers each stream request with exactly the bytes asked for. */
function serveLive(sender: Client) {
  const requests: { start: number; end: number }[] = [];
  sender.socket.on("message", (raw) => {
    const event = JSON.parse(raw.toString()) as ServerEvent;
    if (event.type !== "stream:request") return;
    requests.push({ start: event.start, end: event.end });
    void fetch(base + routes.streamData(event.requestId), {
      method: "PUT",
      headers: { authorization: `Bearer ${sender.token}`, "content-type": "application/octet-stream" },
      body: new Uint8Array(liveBytes(event.start, event.end)),
    });
  });
  return requests;
}

async function goLive(sender: Client, size: number, chatId = GROUP_CHAT_ID): Promise<Message> {
  const res = await api(sender, "POST", routes.messages, {
    chatId,
    attachment: { name: "movie.mp4", size, mimeType: "video/mp4", live: true },
  });
  expect(res.status).toBe(201);
  return (await res.json()) as Message;
}

describe("live files", () => {
  it("streams a file of any size straight from the sender's tab, never storing it on the host", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    const requests = serveLive(mac);
    const size = 20 * 1024 * 1024 + 7; // several relay pieces, with an uneven tail
    const message = await goLive(mac, size);

    const res = await download(phone, message.id);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(liveBytes(0, size - 1))).toBe(true);
    expect(requests.length).toBeGreaterThan(1);
    expect(await readdir(join(dataDir, "files"))).toEqual([]);
  });

  it("serves only the requested range, so a phone can start a huge video anywhere without fetching the rest", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    const requests = serveLive(mac);
    const size = 40 * 1024 ** 3; // 40 GB: only what's watched ever crosses the network
    const message = await goLive(mac, size);

    const res = await fetch(base + routes.attachmentPreview(message.id) + `?token=${phone.token}`, {
      headers: { range: "bytes=30000000000-30000000099" },
    });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 30000000000-30000000099/${size}`);
    expect(Buffer.from(await res.arrayBuffer()).equals(liveBytes(30_000_000_000, 30_000_000_099))).toBe(true);
    expect(requests).toEqual([{ start: 30_000_000_000, end: 30_000_000_099 }]);
  });

  it("stops asking the sender for more once a viewer stops reading, like a paused or closed video", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    const requests = serveLive(mac);
    const message = await goLive(mac, 200 * 1024 * 1024);

    const reader = (await download(phone, message.id)).body!.getReader();
    await reader.read();
    await reader.cancel();
    await new Promise((r) => setTimeout(r, 300));
    const afterStop = requests.length;
    await new Promise((r) => setTimeout(r, 300));
    expect(requests.length).toBe(afterStop);
    expect(afterStop).toBeLessThan(10); // nowhere near the ~100 pieces of the whole file
  });

  // Why: a streamed file vanishing from the chat left people unsure what had been sent. It stays,
  // marked offline, so everyone sees what it was and its sender can share it again.
  it("keeps a live file in the chat, marked offline, when its sender leaves", async () => {
    await app.close();
    await start(undefined, 50);
    const mac = await join_("Mac");
    const phoneIdentity = newIdentity();
    const phone = await join_("iPhone", phoneIdentity);
    const message = await goLive(mac, 1000);

    mac.socket.close();
    const offline = await phone.waitFor("message:updated", (e) => e.message.id === message.id);
    expect(offline.message.attachment?.status).toBe("offline");
    expect((await download(phone, message.id)).status).toBe(410);
    const later = await join_("iPhone", phoneIdentity);
    expect(later.welcome.messages.find((m) => m.id === message.id)?.attachment?.status).toBe("offline");
  });

  it("lets the sender share an offline file again from a new page, which then serves it", async () => {
    await app.close();
    await start(undefined, 50);
    const identity = newIdentity();
    const mac = await join_("Mac", identity);
    const phone = await join_("iPhone");
    const message = await goLive(mac, 1000);
    mac.socket.close();
    await phone.waitFor("message:updated", (e) => e.message.id === message.id && e.message.attachment?.status === "offline");

    // Someone else can't claim it.
    expect((await api(phone, "POST", routes.rehost(message.id))).status).toBe(403);

    const reloaded = await join_("Mac", identity);
    serveLive(reloaded);
    expect((await api(reloaded, "POST", routes.rehost(message.id))).status).toBe(204);
    const back = await phone.waitFor("message:updated", (e) => e.message.id === message.id && e.message.attachment?.status === "live");
    expect(back.message.attachment?.name).toBe("movie.mp4");
    const res = await download(phone, message.id);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(liveBytes(0, 999))).toBe(true);
  });

  it("brings a page's files back on their own when that same page reconnects after going offline", async () => {
    await app.close();
    await start(undefined, 50);
    const identity = newIdentity();
    const tabId = randomBytes(16).toString("hex");
    const mac = await join_("Mac", identity, tabId);
    const phone = await join_("iPhone");
    const message = await goLive(mac, 1000);
    mac.socket.close();
    await phone.waitFor("message:updated", (e) => e.message.id === message.id && e.message.attachment?.status === "offline");

    // A long Wi-Fi drop, not a reload: the page still holds the file.
    const back = await join_("Mac", identity, tabId);
    serveLive(back);
    await phone.waitFor("message:updated", (e) => e.message.id === message.id && e.message.attachment?.status === "live");
    expect((await download(phone, message.id)).status).toBe(200);
  });

  it("keeps a live file through a brief reconnect of the same page, which still holds the file", async () => {
    await app.close();
    await start(undefined, 500);
    const identity = newIdentity();
    const tabId = randomBytes(16).toString("hex");
    const mac = await join_("Mac", identity, tabId);
    const phone = await join_("iPhone");
    const message = await goLive(mac, 1000);

    mac.socket.close();
    await phone.waitFor("presence:update", (e) => e.online.length === 1);
    const back = await join_("Mac", identity, tabId);
    serveLive(back);
    await new Promise((r) => setTimeout(r, 700)); // past the grace period
    const res = await download(phone, message.id);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(liveBytes(0, 999))).toBe(true);
  });

  it("tells a viewer the sender is gone with an error, not an empty file", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    const message = await goLive(mac, 1000);
    mac.socket.close();
    await phone.waitFor("presence:update", (e) => e.online.length === 1);
    expect((await download(phone, message.id)).status).toBe(503); // within the grace period
  });

  it("only lets the sender's own page answer for its live file, and keeps private ones private", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    const laptop = await join_("Laptop");
    const message = await goLive(mac, 1000, privateChatId(mac.welcome.self.id, phone.welcome.self.id));

    expect((await download(laptop, message.id)).status).toBe(404);
    // Another device can't slip its own bytes into the sender's stream.
    const pending = download(phone, message.id);
    const request = await mac.waitFor("stream:request");
    const forged = await fetch(base + routes.streamData(request.requestId), {
      method: "PUT",
      headers: { authorization: `Bearer ${laptop.token}`, "content-type": "application/octet-stream" },
      body: new Uint8Array(1000),
    });
    expect(forged.status).toBe(404);
    serveLive(mac);
    await fetch(base + routes.streamData(request.requestId), {
      method: "PUT",
      headers: { authorization: `Bearer ${mac.token}`, "content-type": "application/octet-stream" },
      body: new Uint8Array(liveBytes(0, 999)),
    });
    expect(Buffer.from(await (await pending).arrayBuffer()).equals(liveBytes(0, 999))).toBe(true);
  });
});

describe("previews", () => {
  async function sendReady(client: Client, data: Buffer, name: string, mimeType: string) {
    const message = await attach(client, data, name, mimeType);
    await upload(client, message.id, data);
    await api(client, "POST", routes.attachmentChecksum(message.id), { sha256: sha256(data) });
    return message;
  }
  const preview = (client: Client, id: string, headers: Record<string, string> = {}) =>
    fetch(base + routes.attachmentPreview(id) + `?token=${client.token}`, { headers });

  it("shows photos inline, labelled with their type and locked down so they can't run script", async () => {
    const mac = await join_("Mac");
    const photo = await sendReady(mac, randomBytes(2048), "IMG_1.jpeg", "image/jpeg");
    const res = await preview(mac, photo.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    await res.arrayBuffer();
  });

  it("never lets a preview run code, even if the sender labels it that way", async () => {
    const mac = await join_("Mac");
    const page = await sendReady(mac, Buffer.from("<script>alert(1)</script>"), "x.html", "text/html");
    expect((await preview(mac, page.id)).status).toBe(415);
    // A drawing shows as a picture, which runs nothing; opened on its own in a tab, the sandbox stops its script.
    const svg = await sendReady(mac, Buffer.from("<svg onload='alert(1)'/>"), "x.svg", "image/svg+xml");
    const res = await preview(mac, svg.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    await res.arrayBuffer();
  });

  it("streams video in byte ranges so iPhone Safari can play and seek", async () => {
    const mac = await join_("Mac");
    const data = randomBytes(10_000);
    const video = await sendReady(mac, data, "clip.mp4", "video/mp4");
    const res = await preview(mac, video.id, { range: "bytes=100-199" });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 100-199/10000");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(data.subarray(100, 200));
    const beyond = await preview(mac, video.id, { range: "bytes=20000-" });
    expect(beyond.status).toBe(416);
  });

  it("plays voice messages in the chat, as browsers record them, with seeking", async () => {
    const mac = await join_("Mac");
    const data = randomBytes(4000);
    // Chrome records WebM; Safari records MP4. Both must play inline, not download.
    for (const [name, type] of [["Voice message 10.42.webm", "audio/webm"], ["Voice message 10.43.m4a", "audio/mp4"]]) {
      const voice = await sendReady(mac, data, name, type);
      const res = await preview(mac, voice.id, { range: "bytes=0-99" });
      expect(res.status).toBe(206);
      expect(res.headers.get("content-type")).toBe(type);
      expect(res.headers.get("content-disposition")).toMatch(/^inline;/);
      await res.arrayBuffer();
    }
  });

  it("keeps very large photos as downloads instead of decoding them inline on a phone", () => {
    expect(previewKind({ mimeType: "image/png", size: MAX_IMAGE_PREVIEW_BYTES })).toBe("image");
    expect(previewKind({ mimeType: "image/png", size: MAX_IMAGE_PREVIEW_BYTES + 1 })).toBeUndefined();
    expect(previewKind({ mimeType: "VIDEO/MP4", size: MAX_ATTACHMENT_BYTES })).toBe("video");
  });

  it("parses the range forms browsers send", () => {
    expect(parseRange("bytes=0-", 10)).toEqual({ start: 0, end: 9 });
    expect(parseRange("bytes=-3", 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange("bytes=5-50", 10)).toEqual({ start: 5, end: 9 });
    expect(parseRange("bytes=0-1,4-5", 10)).toBeUndefined();
    expect(parseRange("bytes=10-", 10)).toBe("unsatisfiable");
  });
});

describe("one address for everything", () => {
  it("tells a page opened as localhost which network addresses phones can scan to join", async () => {
    const { urls } = (await (await fetch(base + routes.join)).json()) as { urls: string[] };
    const port = new URL(base).port;
    // A phone can't open "localhost", and a wrong port would reach nothing.
    for (const url of urls) {
      expect(url).toMatch(new RegExp(`^http://\\d+\\.\\d+\\.\\d+\\.\\d+:${port}$`));
      expect(url).not.toContain("127.0.0.1");
    }
  });

  it("serves the app and the API from the same port, so phones only need one address", async () => {
    const webDir = join(dataDir, "web");
    await mkdir(join(webDir, "_next", "static"), { recursive: true });
    await writeFile(join(webDir, "index.html"), "<!doctype html><title>LANDrop</title>");
    await writeFile(join(webDir, "_next", "static", "app-3f9a.js"), "console.log(1)");
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, webDir });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;

    const page = await fetch(base + "/");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<title>LANDrop</title>");
    // An updated LANDrop must reach phones on their next visit…
    expect(page.headers.get("cache-control")).toBe("no-cache");
    // …while content-hashed build files are fetched once and never again.
    const asset = await fetch(base + "/_next/static/app-3f9a.js");
    expect(asset.headers.get("cache-control")).toContain("immutable");

    expect((await fetch(base + routes.health)).status).toBe(200);
    const phone = await join_("iPhone");
    expect(phone.welcome.self.name).toBe("iPhone");
  });
});

describe("other devices on the network", () => {
  async function startWithScan(scan: () => Promise<NetworkDevice[]>) {
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, scanNetwork: scan, neighboursReadable: async () => true });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  }
  const list = async (token?: string) =>
    fetch(base + routes.network, { headers: token ? { authorization: `Bearer ${token}` } : {} });

  it("lists only devices not already on LANDrop, so the picker doesn't show anyone twice", async () => {
    // Test clients connect from 127.0.0.1, so that address stands for a device using LANDrop.
    await startWithScan(async () => [{ address: "127.0.0.1" }, { address: "192.168.0.50", name: "Living-Room-TV" }]);
    const alice = await join_("Alice");
    const res = await list(alice.token);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ devices: [{ address: "192.168.0.50", name: "Living-Room-TV" }] });
  });

  it("leaves out a phone that joined before but has LANDrop closed, so it isn't listed twice", async () => {
    // A phone keeps its hardware address on one Wi-Fi, so the scan finding it again is the same phone.
    const macs = ["4a:11:22:33:44:55", "9e:66:77:88:99:00"];
    await app.close();
    app = await buildApp({ oldGuests: true,
      dataDir,
      machineOf: async () => macs.shift(),
      neighboursReadable: async () => true,
      scanNetwork: async () => [
        { address: "192.168.0.60", mac: "4a:11:22:33:44:55" },
        { address: "192.168.0.61", mac: "02:aa:bb:cc:dd:ee" },
      ],
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;

    const phone = await join_("Pixel");
    await phone.waitFor("presence:update", (e) => e.online.some((d) => !!d.machine));
    phone.socket.close();
    const laptop = await join_("Laptop");
    const res = await list(laptop.token);
    // Only the device LANDrop has never seen, and without its hardware address (other devices only compare hashes).
    expect(await res.json()).toEqual({ devices: [{ address: "192.168.0.61" }] });
  });

  // macOS hands an app without Local Network access an empty device table instead of an error, so
  // the host has to say so: otherwise the empty list looks like an empty Wi-Fi.
  it("says when the system won't let LANDrop see the network, so the app can ask for access", async () => {
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, scanNetwork: async () => [], neighboursReadable: async () => false });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const alice = await join_("Alice");
    expect(await (await list(alice.token)).json()).toEqual({ devices: [], localNetworkBlocked: true });
  });

  it("says nothing extra when devices were found by asking them, even though the table is hidden", async () => {
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, scanNetwork: async () => [{ address: "192.168.0.1", kind: "router" }], neighboursReadable: async () => false });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const alice = await join_("Alice");
    expect(await (await list(alice.token)).json()).toEqual({ devices: [{ address: "192.168.0.1", kind: "router" }] });
  });

  it("says nothing extra when the network can be seen", async () => {
    await startWithScan(async () => []);
    const alice = await join_("Alice");
    expect(await (await list(alice.token)).json()).toEqual({ devices: [] });
  });

  it("is only for devices that joined: the network's contents are not for passers-by", async () => {
    await startWithScan(async () => [{ address: "192.168.0.50" }]);
    expect((await list()).status).toBe(401);
  });

  it("reuses a recent scan, so many people opening the picker don't flood the network", async () => {
    let scans = 0;
    await startWithScan(async () => (scans++, [{ address: "192.168.0.50" }]));
    const alice = await join_("Alice");
    await Promise.all([list(alice.token), list(alice.token), list(alice.token)]);
    expect(scans).toBe(1);
  });

  it("scans afresh on Scan again, so a phone that just woke up can appear", async () => {
    let scans = 0;
    await startWithScan(async () => (scans++, [{ address: "192.168.0.50" }]));
    const alice = await join_("Alice");
    await list(alice.token);
    const res = await fetch(base + routes.network + "?fresh=1", { headers: { authorization: `Bearer ${alice.token}` } });
    expect(res.status).toBe(200);
    expect(scans).toBe(2);
  });

  it("reads the neighbour tables of macOS, Windows and Linux, skipping who didn't answer", () => {
    const mac = [
      "? (192.168.0.1) at 30:b5:c2:5c:fd:20 on en0 ifscope [ethernet]",
      "? (192.168.0.2) at (incomplete) on en0 ifscope [ethernet]",
      "? (192.168.0.100) at 46:55:ef:65:44:a3 on en0 ifscope [ethernet]",
      "? (192.168.0.255) at ff:ff:ff:ff:ff:ff on en0 ifscope [ethernet]",
      "? (224.0.0.251) at 1:0:5e:0:0:fb on en0 ifscope permanent [ethernet]",
    ].join("\n");
    expect(parseNeighbours(mac).map((n) => n.address)).toEqual(["192.168.0.1", "192.168.0.100"]);

    const windows = [
      "Interface: 192.168.0.102 --- 0x5",
      "  Internet Address      Physical Address      Type",
      "  192.168.0.1           30-b5-c2-5c-fd-20     dynamic",
      "  192.168.0.255         ff-ff-ff-ff-ff-ff     static",
    ].join("\n");
    expect(parseNeighbours(windows)).toEqual([{ address: "192.168.0.1", mac: "30:b5:c2:5c:fd:20" }]);

    const linux = [
      "IP address       HW type     Flags       HW address            Mask     Device",
      "192.168.0.1      0x1         0x2         30:b5:c2:5c:fd:20     *        wlan0",
      "192.168.0.7      0x1         0x0         00:00:00:00:00:00     *        wlan0",
    ].join("\n");
    expect(parseNeighbours(linux).map((n) => n.address)).toEqual(["192.168.0.1"]);
  });

  it("knocks on every address of a home network, but only around this machine on a huge one", () => {
    const home = hostsOf({ address: "192.168.0.102", netmask: "255.255.255.0" });
    expect(home).toHaveLength(254);
    expect(home[0]).toBe("192.168.0.1");
    expect(home.at(-1)).toBe("192.168.0.254");
    // A /8 would be 16 million packets; the /24 around this machine is where home devices are.
    const huge = hostsOf({ address: "10.20.30.40", netmask: "255.0.0.0" });
    expect(huge).toHaveLength(254);
    expect(huge[0]).toBe("10.20.30.1");
  });
});

// Without macOS's Local Network permission the host can't read hardware addresses. Safari, Chrome
// and the home-screen app on one iPhone then each looked like a different phone in Devices.
describe("one phone, several browsers, no hardware address", () => {
  const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile Safari/604.1";
  const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 CriOS/131.0 Mobile Safari/604.1";
  const ANDROID = "Mozilla/5.0 (Linux; Android 15; SM-S731B) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";

  beforeEach(async () => {
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, machineOf: async () => undefined });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  });
  const machineOf = async (client: Client, id: string) =>
    (await client.waitFor("presence:update", (e) => !!e.online.find((d) => d.id === id)?.machine)).online.find((d) => d.id === id)!.machine;

  it("groups browsers of the same kind that connect from one address", async () => {
    const safari = await join_("iPhone · Safari", newIdentity(), undefined, IPHONE_SAFARI);
    const chrome = await join_("iPhone · Chrome", newIdentity(), undefined, IPHONE_CHROME);
    const a = await machineOf(chrome, safari.welcome.self.id);
    const b = await machineOf(chrome, chrome.welcome.self.id);
    expect(a).toBeDefined();
    expect(b).toBe(a);
  });

  it("keeps an iPhone and an Android phone apart, whatever their address", async () => {
    const iphone = await join_("iPhone", newIdentity(), undefined, IPHONE_SAFARI);
    const android = await join_("Android", newIdentity(), undefined, ANDROID);
    const a = await machineOf(android, iphone.welcome.self.id);
    const b = await machineOf(android, android.welcome.self.id);
    expect(b).not.toBe(a);
  });

  it("doesn't group with a browser last seen from that address over a day ago, which may have been another phone", async () => {
    const old = await join_("Old iPhone", newIdentity(), undefined, IPHONE_SAFARI);
    const oldId = old.welcome.self.id;
    const oldMachine = await machineOf(old, oldId);
    old.socket.close();
    await new Promise((r) => setTimeout(r, 100));
    const db = openDatabase(join(dataDir, "landrop.db"));
    db.prepare("UPDATE devices SET last_seen = ? WHERE id = ?").run(Date.now() - 2 * 24 * 60 * 60 * 1000, oldId);
    db.close();
    const fresh = await join_("New iPhone", newIdentity(), undefined, IPHONE_CHROME);
    expect(await machineOf(fresh, fresh.welcome.self.id)).not.toBe(oldMachine);
  });

  it("makes no guess for a browser it can't tell the kind of", async () => {
    const a = await join_("Unknown A");
    const b = await join_("Unknown B");
    await new Promise((r) => setTimeout(r, 200));
    const online = (await b.waitFor("presence:update", (e) => e.online.length === 2)).online;
    expect(online.every((d) => !d.machine)).toBe(true);
    void a;
  });
});

// Many phones announce no name at all, so the host can give one to anything on the Wi-Fi.
describe("naming devices that aren't on LANDrop", () => {
  let scan: ScannedDevice[] = [];
  async function startNaming(isHost: () => boolean) {
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, isHost, machineOf: async () => undefined, neighboursReadable: async () => true, scanNetwork: async () => scan });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  }
  const rename = (client: Client, address: string, name: string) => api(client, "POST", routes.networkName, { address, name });
  const listed = async (client: Client) =>
    ((await (await api(client, "GET", routes.network + "?fresh=1")).json()) as { devices: NetworkDevice[] }).devices;

  it("shows the host's name for a device from then on", async () => {
    scan = [{ address: "192.168.0.60", mac: "3e:41:c2:83:2a:60", kind: "phone" }];
    await startNaming(() => true);
    const host = await join_("Mac");
    await listed(host);
    expect((await rename(host, "192.168.0.60", "Ali's iPhone")).status).toBe(200);
    expect(await listed(host)).toEqual([{ address: "192.168.0.60", kind: "phone", name: "Ali's iPhone" }]);
  });

  it("keeps the name when the phone comes back on another address", async () => {
    scan = [{ address: "192.168.0.60", mac: "3e:41:c2:83:2a:60" }];
    await startNaming(() => true);
    const host = await join_("Mac");
    await listed(host);
    await rename(host, "192.168.0.60", "Ali's iPhone");
    scan = [{ address: "192.168.0.77", mac: "3e:41:c2:83:2a:60" }];
    expect((await listed(host))[0].name).toBe("Ali's iPhone");
  });

  it("goes back to the device's own name when the host clears it", async () => {
    scan = [{ address: "192.168.0.158", mac: "d6:fc:e9:da:ac:75", name: "Android_29GODV8G" }];
    await startNaming(() => true);
    const host = await join_("Mac");
    await listed(host);
    await rename(host, "192.168.0.158", "Sara's Galaxy");
    await rename(host, "192.168.0.158", "  ");
    expect((await listed(host))[0].name).toBe("Android_29GODV8G");
  });

  it("is only for the host, and only for devices the scan found", async () => {
    scan = [{ address: "192.168.0.60", mac: "3e:41:c2:83:2a:60" }];
    await startNaming(() => false);
    const guest = await join_("Guest");
    await listed(guest);
    expect((await rename(guest, "192.168.0.60", "Mine now")).status).toBe(403);
    await startNaming(() => true);
    const host = await join_("Mac");
    await listed(host);
    expect((await rename(host, "192.168.0.99", "Nobody")).status).toBe(404);
  });
});

// The fallback when LANDrop can't tell on its own: the host says "these are one device".
describe("merging devices by hand", () => {
  let nextMac: string | undefined;
  async function startHostApp(isHost: () => boolean) {
    await app.close();
    nextMac = undefined;
    app = await buildApp({ oldGuests: true, dataDir, isHost, machineOf: async () => nextMac });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  }
  const merge = (client: Client, deviceIds: string[]) => api(client, "POST", routes.mergeDevices, { deviceIds });

  it("lets the host mark several devices as one and tells everyone", async () => {
    await startHostApp(() => true);
    const host = await join_("Mac");
    const safari = await join_("iPhone · Safari");
    const chrome = await join_("iPhone · Chrome");
    const ids = [safari.welcome.self.id, chrome.welcome.self.id];
    const updates = Promise.all(ids.map((id) => host.waitFor("device:updated", (e) => e.device.id === id && !!e.device.machine)));
    expect((await merge(host, ids)).status).toBe(200);
    const [a, b] = await updates;
    expect(a.device.machine).toBeDefined();
    expect(b.device.machine).toBe(a.device.machine);
  });

  it("keeps the merge when a merged device connects again", async () => {
    await startHostApp(() => true);
    const host = await join_("Mac");
    const identity = newIdentity();
    const safari = await join_("iPhone · Safari", identity);
    const chrome = await join_("iPhone · Chrome");
    const ids = [safari.welcome.self.id, chrome.welcome.self.id];
    const merged = host.waitFor("device:updated", (e) => e.device.id === ids[0] && !!e.device.machine);
    await merge(host, ids);
    const machine = (await merged).device.machine;
    safari.socket.close();
    // Its hardware address can be read this time, which on its own would give it another machine.
    nextMac = "4a:11:22:33:44:55";
    const again = await join_("iPhone · Safari", identity);
    const seen = await again.waitFor("presence:update", (e) => !!e.online.find((d) => d.id === ids[0])?.machine);
    expect(seen.online.find((d) => d.id === ids[0])!.machine).toBe(machine);
  });

  it("is only for the host, so a guest can't rearrange everyone's contacts", async () => {
    await startHostApp(() => false);
    const guest = await join_("Guest");
    const other = await join_("Other");
    expect((await merge(guest, [guest.welcome.self.id, other.welcome.self.id])).status).toBe(403);
  });

  it("needs at least two devices that have joined", async () => {
    await startHostApp(() => true);
    const host = await join_("Mac");
    const phone = await join_("Phone");
    expect((await merge(host, [phone.welcome.self.id])).status).toBe(400);
    expect((await merge(host, [phone.welcome.self.id, "f".repeat(32)])).status).toBe(400);
  });
});

describe("one phone, several browsers", () => {
  it("gives every browser on one phone the same machine id, so lists can show that phone once", async () => {
    // Joins happen in order, so each lookup answers for the next browser to join.
    const machines = ["4a:11:22:33:44:55", "4a:11:22:33:44:55", "9e:66:77:88:99:00"];
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, machineOf: async () => machines.shift() });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;

    const samsungInternet = await join_("Samsung");
    const samsungChrome = await join_("Android phone · Chrome");
    const laptop = await join_("Windows PC · Edge");
    const known = await laptop.waitFor("presence:update", (e) => e.online.filter((d) => d.machine).length === 3);
    const machineOf = (c: Client) => known.online.find((d) => d.id === c.welcome.self.id)?.machine;

    expect(machineOf(samsungInternet)).toBe(machineOf(samsungChrome));
    expect(machineOf(laptop)).not.toBe(machineOf(samsungInternet));
    // Others only need to compare machines; the phone's hardware address isn't handed out.
    expect(machineOf(samsungInternet)).not.toContain("4a:11");

    // Remembered while the phone is away, so it still shows once under "Not online".
    samsungInternet.socket.close();
    samsungChrome.socket.close();
    const later = await join_("Mac · Safari");
    const directory = later.welcome.directory.filter((d) => d.id !== later.welcome.self.id && d.id !== laptop.welcome.self.id);
    expect(new Set(directory.map((d) => d.machine)).size).toBe(1);
  });
});

describe("recognising a phone that comes back as new", () => {
  // A browser's identity lives in its storage, which Safari clears after a week unused, a reinstalled
  // Home Screen app loses, and another browser doesn't share. The phone's hardware address survives all
  // of these on one Wi-Fi, so the host can give the phone back the device it was, with its chats.
  const PHONE = "4a:11:22:33:44:55";
  async function startWith(machineOf: () => Promise<string | undefined>) {
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, isHost: () => false, machineOf });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  }
  /** Waits until the host has looked up which phone this device is on. */
  const known = (c: Client) => c.waitFor("presence:update", (e) => e.online.some((d) => d.id === c.welcome.self.id && !!d.machine));
  /** A browser that has just made up its identity says hello; resolves with what the host answers first. */
  async function freshHello() {
    const { waitFor, ready } = open({ ...newIdentity(), fresh: true }, "iPhone · Safari");
    await ready;
    return Promise.race([waitFor("session:restore"), waitFor("session:welcome")]);
  }

  it("gives a fresh browser on a known phone that phone's device back, history and all", async () => {
    await startWith(async () => PHONE);
    const before = await join_("Sam's iPhone");
    await known(before);
    await api(before, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "from before" });
    before.socket.close();

    const answer = await freshHello();
    expect(answer).toMatchObject({ type: "session:restore", deviceId: before.welcome.self.id, name: "Sam's iPhone" });
    const restored = answer as Extract<typeof answer, { type: "session:restore" }>;
    const again = await join_(restored.name, { deviceId: restored.deviceId, deviceSecret: restored.deviceSecret });
    expect(again.welcome.self.id).toBe(before.welcome.self.id);
    expect(again.welcome.messages.map((m) => m.text)).toContain("from before");
  });

  it("keeps the phone's other browser signed in after restoring, since both are the same device", async () => {
    await startWith(async () => PHONE);
    const identity = newIdentity();
    const chrome = await join_("Sam's iPhone", identity);
    await known(chrome);
    chrome.socket.close();
    expect((await freshHello()).type).toBe("session:restore");
    expect((await join_("Sam's iPhone", identity)).welcome.self.id).toBe(chrome.welcome.self.id);
  });

  it("joins as a new device when the hardware address is unknown, since an address alone may be another phone's now", async () => {
    await startWith(async () => undefined);
    const before = await join_("Sam's iPhone");
    before.socket.close();
    const answer = await freshHello();
    expect(answer.type).toBe("session:welcome");
  });

  it("joins as a new device on a phone the host hasn't seen", async () => {
    const macs = [PHONE, "9e:66:77:88:99:00"];
    await startWith(async () => macs.shift());
    const other = await join_("Alex's Pixel");
    await other.waitFor("presence:update", (e) => e.online.some((d) => !!d.machine));
    expect((await freshHello()).type).toBe("session:welcome");
  });

  it("gives the Android app back its device's name after a reinstall, instead of the name it guessed", async () => {
    // The app's identity is fixed by the phone, so a reinstall says hello as a known device that has lost its name.
    await startWith(async () => undefined);
    const identity = newIdentity();
    (await join_("Sam's Pixel", identity)).socket.close();
    const { waitFor, ready } = open({ ...identity, fresh: true }, "Android phone");
    await ready;
    expect(await waitFor("session:restore")).toMatchObject({ deviceId: identity.deviceId, deviceSecret: identity.deviceSecret, name: "Sam's Pixel" });
    expect((await join_("Sam's Pixel", identity)).welcome.self.name).toBe("Sam's Pixel");
  });

  it("doesn't hand a known device's name to someone without its secret", async () => {
    await startWith(async () => undefined);
    const identity = newIdentity();
    (await join_("Sam's Pixel", identity)).socket.close();
    const { waitFor, ready } = open({ deviceId: identity.deviceId, deviceSecret: newIdentity().deviceSecret, fresh: true }, "Intruder");
    await ready;
    expect((await waitFor("error")).message).toMatch(/already used/);
  });

  it("leaves an identity the browser already had alone, even on a known phone", async () => {
    await startWith(async () => PHONE);
    const before = await join_("Sam's iPhone");
    await known(before);
    before.socket.close();
    // No fresh flag: this browser kept its own identity, e.g. one made on another Wi-Fi.
    const kept = await join_("Sam's iPhone · Chrome");
    expect(kept.welcome.self.id).not.toBe(before.welcome.self.id);
  });
});

describe("moving a device to the computer's .local address", () => {
  // Browsers keep saved data per address, so going from http://<ip> to http://<name>.local would make a new
  // device; the page hands its identity and settings across instead.
  it("gives the page at the other address the same device and its settings, once", async () => {
    const phone = await join_("Sam's iPhone");
    const res = await api(phone, "POST", routes.handover, { storage: { "landrop.theme": "dark" } });
    const { code } = (await res.json()) as { code: string };
    const claim = () => fetch(base + routes.handoverClaim, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    const first = await claim();
    expect(first.status).toBe(200);
    const claimed = (await first.json()) as { deviceId: string; deviceSecret: string; name: string; storage: Record<string, string> };
    expect(claimed).toMatchObject({ deviceId: phone.welcome.self.id, name: "Sam's iPhone", storage: { "landrop.theme": "dark" } });
    expect((await join_(claimed.name, { deviceId: claimed.deviceId, deviceSecret: claimed.deviceSecret })).welcome.self.id).toBe(phone.welcome.self.id);
    // A code that leaked can't be used again.
    expect((await claim()).status).toBe(404);
  });

  it("only hands over the device that asked, which needs its session", async () => {
    const res = await fetch(base + routes.handover, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ storage: {} }) });
    expect(res.status).toBe(401);
  });
});

describe("Face ID restore", () => {
  // The phone's passkey lives on LANDrop's website (passkeys need HTTPS); the host trusts only the phone's
  // signature, checked against the public key it kept, so the website can't hand anyone a device.
  const SITE = "https://landdrop.vercel.app";
  const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
  const phoneKey = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" });

  async function challenge(client: Client, purpose: "create" | "get") {
    return ((await (await api(client, "POST", routes.passkeyChallenge, { purpose })).json()) as { challenge: string }).challenge;
  }
  async function setUp(client: Client, keys = phoneKey(), credentialId = b64(randomBytes(16))) {
    const c = await challenge(client, "create");
    const clientDataJSON = b64(JSON.stringify({ type: "webauthn.create", challenge: c, origin: SITE }));
    const publicKey = b64(keys.publicKey.export({ type: "spki", format: "der" }));
    const res = await api(client, "POST", routes.passkeyRegister, { challenge: c, credentialId, publicKey, clientDataJSON });
    return { res, keys, credentialId };
  }
  function assertion(keys: ReturnType<typeof phoneKey>, c: string, opts: { origin?: string; rpId?: string; flags?: number } = {}) {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: c, origin: opts.origin ?? SITE }));
    const authData = Buffer.concat([createHash("sha256").update(opts.rpId ?? "landdrop.vercel.app").digest(), Buffer.from([opts.flags ?? 0x05]), Buffer.alloc(4)]);
    const signature = sign("sha256", Buffer.concat([authData, createHash("sha256").update(clientDataJSON).digest()]), keys.privateKey);
    return { clientDataJSON: b64(clientDataJSON), authenticatorData: b64(authData), signature: b64(signature) };
  }
  async function restore(client: Client, keys: ReturnType<typeof phoneKey>, credentialId: string, opts = {}) {
    const c = await challenge(client, "get");
    return api(client, "POST", routes.passkeyRestore, { challenge: c, credentialId, ...assertion(keys, c, opts) });
  }

  it("gives a new phone its old device back after Face ID", async () => {
    const old = await join_("Sam's iPhone");
    const { res, keys, credentialId } = await setUp(old);
    expect(res.status).toBe(204);
    expect(await (await api(old, "GET", routes.passkey)).json()).toEqual({ enabled: true });
    old.socket.close();

    const fresh = await join_("iPhone");
    const answer = await restore(fresh, keys, credentialId);
    expect(answer.status).toBe(200);
    const restored = (await answer.json()) as { deviceId: string; deviceSecret: string; name: string };
    expect(restored).toMatchObject({ deviceId: old.welcome.self.id, name: "Sam's iPhone" });
    expect((await join_(restored.name, restored)).welcome.self.id).toBe(old.welcome.self.id);
  });

  it("refuses a signature from a key that isn't the passkey's", async () => {
    const old = await join_("Sam's iPhone");
    const { credentialId } = await setUp(old);
    expect((await restore(await join_("Thief"), phoneKey(), credentialId)).status).toBe(403);
  });

  it("refuses an answer made on another website, or without Face ID", async () => {
    const old = await join_("Sam's iPhone");
    const { keys, credentialId } = await setUp(old);
    const other = await join_("Other");
    expect((await restore(other, keys, credentialId, { origin: "https://evil.example" })).status).toBe(403);
    expect((await restore(other, keys, credentialId, { rpId: "evil.example" })).status).toBe(403);
    // Present but not verified: the phone wasn't unlocked with Face ID, a fingerprint or the passcode.
    expect((await restore(other, keys, credentialId, { flags: 0x01 })).status).toBe(403);
  });

  it("won't take the same signed answer twice", async () => {
    const old = await join_("Sam's iPhone");
    const { keys, credentialId } = await setUp(old);
    const other = await join_("Other");
    const c = await challenge(other, "get");
    const body = { challenge: c, credentialId, ...assertion(keys, c) };
    expect((await api(other, "POST", routes.passkeyRestore, body)).status).toBe(200);
    expect((await api(other, "POST", routes.passkeyRestore, body)).status).toBe(400);
  });

  it("only lets a device set up Face ID for itself", async () => {
    const sam = await join_("Sam's iPhone");
    const alex = await join_("Alex's Pixel");
    const c = await challenge(sam, "create");
    const keys = phoneKey();
    const res = await api(alex, "POST", routes.passkeyRegister, {
      challenge: c,
      credentialId: b64(randomBytes(16)),
      publicKey: b64(keys.publicKey.export({ type: "spki", format: "der" })),
      clientDataJSON: b64(JSON.stringify({ type: "webauthn.create", challenge: c, origin: SITE })),
    });
    expect(res.status).toBe(400);
  });
});

describe("network boundary", () => {
  it("rejects browser pages served from outside the local network", async () => {
    expect((await fetch(base + routes.health, { headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await fetch(base + routes.health, { headers: { origin: "http://192.168.1.20:3000" } })).status).toBe(200);
    const socket = new WebSocket(base.replace("http", "ws") + routes.ws, { headers: { origin: "https://evil.example" } });
    const status = await new Promise<number>((r) =>
      socket.once("unexpected-response", (req, res) => {
        req.destroy();
        r(res.statusCode!);
      }),
    );
    expect(status).toBe(403);
  });

  it("never lets a received file name carry a path or break the header", () => {
    const header = contentDisposition("../../etc/passwd\r\nSet-Cookie: x");
    expect(header).not.toMatch(/[\r\n]/);
    expect(header).toContain('filename=".._.._etc_passwdSet-Cookie: x"');
    expect(contentDisposition("résumé.pdf")).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9.pdf");
  });
});

describe("history per network", () => {
  // A free port, so the restarted server can listen on the same one.
  const freePort = async () => {
    const probe = await buildApp({ oldGuests: true, dataDir: await mkdtemp(join(tmpdir(), "landrop-port-")) });
    await probe.listen({ host: "127.0.0.1", port: 0 });
    const { port } = probe.server.address() as { port: number };
    await probe.close();
    return port;
  };
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 20));
    expect(done()).toBe(true);
  };

  // Two different Wi-Fis whose routers use the same common address, as most home routers do.
  const home = { gateway: "192.168.0.1", router: "3c:78:95:1e:4d:9c" };
  const office = { gateway: "192.168.0.1", router: "a4:2b:b0:11:22:33" };
  const homeId = "3c-78-95-1e-4d-9c";
  const officeId = "a4-2b-b0-11-22-33";
  const pause = () => new Promise((r) => setTimeout(r, 50));

  it("keeps each network's history in its own folder, and switches when the computer changes network", async () => {
    let network: Network | undefined = home;
    const host = await startHost({ dataDir, port: await freePort(), readNetwork: async () => network, checkMs: 10 });
    try {
      expect(existsSync(join(dataDir, "networks", homeId, "landrop.db"))).toBe(true);

      // Dropping off Wi-Fi for a moment isn't a new network: home's history stays open.
      network = undefined;
      await pause();
      expect(host.networkId()).toBe(homeId);

      // Same router address, different router: a different network, so a different history.
      network = office;
      await until(() => host.networkId() === officeId);
      expect(existsSync(join(dataDir, "networks", officeId, "landrop.db"))).toBe(true);
    } finally {
      await host.close();
    }
  });

  // The Android app keeps a separate space per Wi-Fi, which it can only tell apart by asking the computer.
  it("says which network's history it's serving, so phones can keep each network apart", async () => {
    let network: Network | undefined = home;
    const port = await freePort();
    const host = await startHost({ dataDir, port, readNetwork: async () => network, checkMs: 10 });
    const health = async () => (await (await fetch(`http://127.0.0.1:${port}${routes.health}`)).json()) as { network?: string };
    try {
      expect((await health()).network).toBe(homeId);
      network = office;
      await until(() => host.networkId() === officeId);
      // The server reopens on the same port with the office's history; ask until it answers again.
      let seen: string | undefined;
      for (let i = 0; i < 100 && seen !== officeId; i++) {
        seen = (await health().catch(() => ({}) as { network?: string })).network;
        if (seen !== officeId) await new Promise((r) => setTimeout(r, 20));
      }
      expect(seen).toBe(officeId);
    } finally {
      await host.close();
    }
  });

  it("stays on the same history when the router's hardware address can't be read for a moment", async () => {
    let network: Network | undefined = home;
    const host = await startHost({ dataDir, port: await freePort(), readNetwork: async () => network, checkMs: 10 });
    try {
      network = { gateway: home.gateway };
      await pause();
      expect(host.networkId()).toBe(homeId);
      // But a different router address is a different network, even unidentified: never home's history.
      network = { gateway: "10.0.0.1" };
      await until(() => host.networkId() === "10-0-0-1");
    } finally {
      await host.close();
    }
  });

  it("moves history kept under the router's address to the router, once its hardware address can be read", async () => {
    // Kept while macOS hadn't given LANDrop Local Network access, so only the address was known.
    let network: Network = { gateway: home.gateway };
    let host = await startHost({ dataDir, port: await freePort(), readNetwork: async () => network, checkMs: 60_000 });
    await host.close();
    await writeFile(join(dataDir, "networks", "192-168-0-1", "files", "m1"), "attachment");

    network = home;
    host = await startHost({ dataDir, port: await freePort(), readNetwork: async () => network, checkMs: 60_000 });
    await host.close();
    expect(existsSync(join(dataDir, "networks", homeId, "files", "m1"))).toBe(true);
    expect(existsSync(join(dataDir, "networks", "192-168-0-1"))).toBe(false);
  });

  it("clears an older LANDrop's data once, before opening any history, and says so", async () => {
    // An install from before pairing kept everything directly in the data folder.
    await (await buildApp({ oldGuests: true, dataDir })).close();
    await writeFile(join(dataDir, "files", "m1"), "attachment");
    const resets: true[] = [];

    let host = await startHost({ dataDir, port: await freePort(), readNetwork: async () => home, checkMs: 60_000, onReset: () => resets.push(true) });
    await host.close();
    expect(existsSync(join(dataDir, "landrop.db"))).toBe(false);
    expect(existsSync(join(dataDir, "files"))).toBe(false);
    expect(existsSync(join(dataDir, "networks", homeId, "landrop.db"))).toBe(true);

    host = await startHost({ dataDir, port: await freePort(), readNetwork: async () => home, checkMs: 60_000, onReset: () => resets.push(true) });
    await host.close();
    expect(resets).toHaveLength(1);
    expect(existsSync(join(dataDir, "networks", homeId, "landrop.db"))).toBe(true);
  });
});

// Laptops find each other this way instead of scanning QR codes, so a wrong answer either hides a
// colleague's LANDrop or offers a Join button that opens something that isn't LANDrop.
describe("finding other LANDrop computers", () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  });
  async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<number> {
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as AddressInfo).port;
  }

  it("recognises a LANDrop computer by its health answer and names it", async () => {
    const other = await buildApp({ oldGuests: true, dataDir: await mkdtemp(join(tmpdir(), "landrop-other-")) });
    try {
      await other.listen({ host: "127.0.0.1", port: 0 });
      const port = (other.server.address() as AddressInfo).port;
      expect(await probeLanDrop("127.0.0.1", port)).toEqual({
        name: hostname().replace(/\.local$/, ""),
        url: `http://127.0.0.1:${port}`,
      });
    } finally {
      await other.close();
    }
  });

  // The Android app serves no page: a browser guest given Join for it would open a blank one.
  it("knows the Android app as a phone from its health answer", async () => {
    const port = await serve((_req, res) => res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true,"host":"Pixel","id":"p1","kind":"phone"}'));
    expect(await probeLanDrop("127.0.0.1", port)).toEqual({ name: "Pixel", url: `http://127.0.0.1:${port}`, id: "p1", phone: true });
  });

  it("ignores a web server that isn't LANDrop", async () => {
    const port = await serve((_req, res) => res.writeHead(200, { "content-type": "application/json" }).end('{"hello":1}'));
    expect(await probeLanDrop("127.0.0.1", port)).toBeUndefined();
  });

  it("gives up quickly on a computer that doesn't answer", async () => {
    const port = await serve(() => {}); // never responds
    const started = Date.now();
    expect(await probeLanDrop("127.0.0.1", port, 200)).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("returns nothing when no LANDrop is listening", async () => {
    const port = await serve(() => {});
    await new Promise((resolve) => servers.pop()!.close(resolve));
    expect(await probeLanDrop("127.0.0.1", port)).toBeUndefined();
  });
});

// The "Not on LANDrop" list labels devices by these guesses, so a wrong rule mislabels real devices.
describe("kindOf", () => {
  const gateway = "192.168.0.1";
  const builtIn = "3c:78:95:1e:4d:9c"; // a manufacturer's address, as routers and most computers use
  const made = "96:58:e5:77:1a:89"; // a private address, as iPhones and Android phones use by default

  it("labels the router by its address, whatever its name or hardware address", () => {
    expect(kindOf({ address: gateway, mac: made, name: "iPhone" }, gateway)).toBe("router");
  });

  it("trusts a telling name over the hardware address", () => {
    expect(kindOf({ address: "192.168.0.5", mac: builtIn, name: "Dilnawazs-iPhone" }, gateway)).toBe("phone");
    expect(kindOf({ address: "192.168.0.6", mac: made, name: "Dilnawazs-MacBook-Pro" }, gateway)).toBe("computer");
    expect(kindOf({ address: "192.168.0.7", mac: builtIn, name: "DESKTOP-4F2K9" }, gateway)).toBe("computer");
  });

  it("takes an unnamed device with a private hardware address for a phone", () => {
    expect(kindOf({ address: "192.168.0.8", mac: made }, gateway)).toBe("phone");
  });

  it("makes no guess when there's nothing to go on", () => {
    expect(kindOf({ address: "192.168.0.9", mac: builtIn }, gateway)).toBeUndefined();
    expect(kindOf({ address: "192.168.0.9", mac: builtIn, name: "living-room" }, gateway)).toBeUndefined();
  });
});

// The QR code and copied link use the first address. On a Windows laptop with WSL or VirtualBox, a
// virtual adapter could come first, so phones and other computers got an address they can't reach.
describe("which address to share", () => {
  const nic = (address: string, netmask: string, internal = false) => ({ address, netmask, family: "IPv4" as const, internal, mac: "", cidr: null });
  const windowsLaptop = {
    "vEthernet (WSL)": [nic("172.28.0.1", "255.255.240.0")],
    "VirtualBox Host-Only Network": [nic("192.168.56.1", "255.255.255.0")],
    "Ethernet 3": [nic("169.254.12.5", "255.255.0.0")],
    "Wi-Fi": [nic("192.168.0.153", "255.255.255.0")],
    "Loopback Pseudo-Interface 1": [nic("127.0.0.1", "255.0.0.0", true)],
  };

  it("puts the address on the router's network first", () => {
    expect(orderJoinAddresses(windowsLaptop, "192.168.0.1")).toEqual(["192.168.0.153", "172.28.0.1", "192.168.56.1"]);
  });

  it("still prefers the real Wi-Fi over virtual adapters while the router isn't known yet", () => {
    expect(orderJoinAddresses(windowsLaptop, undefined)[0]).toBe("192.168.0.153");
  });

  it("never offers a self-assigned 169.254 address, which no other device can reach", () => {
    expect(orderJoinAddresses({ "Ethernet 3": [nic("169.254.12.5", "255.255.0.0")] }, undefined)).toEqual([]);
  });

  it("keeps a Mac's Wi-Fi ahead of its VPN tunnel", () => {
    const mac = { utun4: [nic("10.100.85.124", "255.255.255.255")], en0: [nic("192.168.0.153", "255.255.255.0")] };
    expect(orderJoinAddresses(mac, "192.168.0.1")).toEqual(["192.168.0.153", "10.100.85.124"]);
    expect(orderJoinAddresses(mac, undefined)[0]).toBe("192.168.0.153");
  });

  // A VPN that takes all traffic routes the default gateway down its tunnel: the router "is" on the tunnel's
  // network, yet a phone on the Wi-Fi can only reach the Wi-Fi address (the phone app leaves tunnels out the same way).
  it("never puts a VPN tunnel first, even when the default route goes through it", () => {
    const fullTunnel = { tun0: [nic("10.8.0.6", "255.255.255.0")], en0: [nic("192.168.0.153", "255.255.255.0")] };
    expect(orderJoinAddresses(fullTunnel, "10.8.0.1")).toEqual(["192.168.0.153", "10.8.0.6"]);
  });

  // Phones on a Mac's own hotspot can't reach its address on the router's network, so the QR window offers the
  // bridge's address as a second code. The router's network still goes first: a VM's bridge looks the same.
  it("finds a Mac's hotspot bridge without ranking it ahead of the Wi-Fi", () => {
    const sharing = {
      en0: [nic("192.168.0.153", "255.255.255.0")],
      bridge100: [nic("192.168.2.1", "255.255.255.0"), { ...nic("fe80::1", "ffff:ffff:ffff:ffff::"), family: "IPv6" as const, scopeid: 0 }],
      bridge0: [nic("192.168.3.1", "255.255.255.0")],
      bridge101: [nic("169.254.4.4", "255.255.0.0")],
    };
    expect(hotspotBridges(sharing)).toEqual([{ name: "bridge100", address: "192.168.2.1" }]);
    expect(orderJoinAddresses(sharing, "192.168.0.1")[0]).toBe("192.168.0.153");
    expect(hotspotBridges(windowsLaptop)).toEqual([]);
  });

  it("tells a virtual machine's bridge from the hotspot's by its members", () => {
    expect(vmBridge("bridge100: flags=8863<UP>\n\tmember: vmenet0 flags=3<LEARNING,DISCOVER>\n\tinet 10.211.55.2")).toBe(true);
    expect(vmBridge("bridge100: flags=8863<UP>\n\tmember: ap1 flags=3<LEARNING,DISCOVER>\n\tinet 192.168.2.1")).toBe(false);
  });
});

describe("parseGateway", () => {
  it("reads the router from macOS, Windows and Linux routing tables", () => {
    expect(parseGateway("   route to: default\ndestination: default\n    gateway: 192.168.0.1\n  interface: en0\n")).toBe("192.168.0.1");
    expect(
      parseGateway("Network Destination        Netmask          Gateway       Interface  Metric\n          0.0.0.0          0.0.0.0      10.0.0.138       10.0.0.12     25\n"),
    ).toBe("10.0.0.138");
    expect(
      parseGateway("Iface\tDestination\tGateway \tFlags\nwlan0\t00000000\t0100A8C0\t0003\nwlan0\t0000A8C0\t00000000\t0001\n"),
    ).toBe("192.168.0.1");
    expect(parseGateway("")).toBeUndefined();
  });
});

describe("host message hook", () => {
  // Why: the host app turns this into a system notification, so it must fire for what others send
  // to the host, and never echo the host's own messages or leak chats the host isn't part of.
  async function startWithHook(liveGraceMs?: number) {
    await app.close();
    const seen: { message: Message; groupName?: string; again?: true; mentioned?: true }[] = [];
    let fromHost = false;
    app = await buildApp({ oldGuests: true, dataDir, isHost: () => fromHost, onMessage: (e) => seen.push(e), liveGraceMs });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    return { seen, asHost: (on: boolean) => (fromHost = on) };
  }
  const post = (client: Client, chatId: string, text: string) => api(client, "POST", routes.messages, { chatId, text });

  // Why: whoever was waiting for a streamed file should hear it's back without watching the chat.
  it("reports a streamed file shared again after its sender went offline", async () => {
    const { seen, asHost } = await startWithHook(50);
    asHost(true);
    const host = await join_("Host");
    asHost(false);
    const identity = newIdentity();
    const guest = await join_("Guest", identity);
    const message = await goLive(guest, 1000);
    guest.socket.close();
    await host.waitFor("message:updated", (e) => e.message.id === message.id && e.message.attachment?.status === "offline");

    const reloaded = await join_("Guest", identity);
    expect((await api(reloaded, "POST", routes.rehost(message.id))).status).toBe(204);
    expect(seen.map((e) => [e.message.id, e.again])).toEqual([
      [message.id, undefined],
      [message.id, true],
    ]);
    // Asked again while it's live: nothing new to tell.
    expect((await api(reloaded, "POST", routes.rehost(message.id))).status).toBe(204);
    expect(seen).toHaveLength(2);
  });

  it("reports what a guest sends to everyone, but not the host's own messages", async () => {
    const { seen, asHost } = await startWithHook();
    asHost(true);
    const host = await join_("Host");
    asHost(false);
    const guest = await join_("Guest");

    await post(guest, GROUP_CHAT_ID, "hello host");
    expect(seen.map((e) => e.message.text)).toEqual(["hello host"]);

    asHost(true);
    await post(host, GROUP_CHAT_ID, "hello guests");
    asHost(false);
    expect(seen).toHaveLength(1);
  });

  // Why: in a busy Lounge or group, a message naming the host's user is the one they must not miss; the notification
  // says so only when it's really their name after an "@", not an email address or someone else's name.
  it("marks a Lounge message that @mentions the host's user, and names the Lounge for it", async () => {
    const { seen, asHost } = await startWithHook();
    asHost(true);
    await join_("Host Mac");
    asHost(false);
    const guest = await join_("Guest");

    await post(guest, GROUP_CHAT_ID, "hi @host mac, lunch?");
    await post(guest, GROUP_CHAT_ID, "mail me at me@Host Mac or @Hosting");
    expect(seen.map((e) => [e.mentioned, e.groupName])).toEqual([
      [true, "Wi-Fi Lounge"],
      [undefined, undefined],
    ]);
  });

  it("stays quiet about private chats the host isn't in", async () => {
    const { seen, asHost } = await startWithHook();
    asHost(true);
    await join_("Host");
    asHost(false);
    const alice = await join_("Alice");
    const bob = await join_("Bob");

    await post(alice, privateChatId(alice.welcome.self.id, bob.welcome.self.id), "secret");
    expect(seen).toEqual([]);
  });
});

describe("forwarding messages", () => {
  // Why: "forward" must hand the other chat its own copy, so removing the original later doesn't
  // break it, and it must never expose a chat or a file the forwarder couldn't already see.
  const forward = (client: Client, messageId: string, chatId: string) => api(client, "POST", routes.forward, { messageId, chatId });

  it("copies a text message into another chat as the forwarder's own", async () => {
    const alice = await join_("Alice");
    const bob = await join_("Bob");
    const sent = (await (await api(alice, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "see you at 5" })).json()) as Message;
    const chatId = privateChatId(bob.welcome.self.id, alice.welcome.self.id);

    const res = await forward(bob, sent.id, chatId);

    expect(res.status).toBe(201);
    const copy = (await res.json()) as Message;
    expect(copy).toMatchObject({ chatId, text: "see you at 5", senderId: bob.welcome.self.id });
    expect(copy.id).not.toBe(sent.id);
  });

  it("copies a stored file, which stays downloadable after the original is removed", async () => {
    const alice = await join_("Alice");
    const bob = await join_("Bob");
    const data = Buffer.from("forwarded bytes");
    const original = await attach(alice, data, "notes.txt", "text/plain");
    await upload(alice, original.id, data);
    await api(alice, "POST", routes.attachmentChecksum(original.id), { sha256: sha256(data) });
    const chatId = privateChatId(bob.welcome.self.id, alice.welcome.self.id);

    const copy = (await (await forward(bob, original.id, chatId)).json()) as Message;
    await api(alice, "DELETE", routes.message(original.id));

    expect(copy.attachment).toMatchObject({ name: "notes.txt", status: "ready", sha256: sha256(data) });
    const res = await download(bob, copy.id);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(data);
  });

  it("refuses a file that isn't stored on the host yet", async () => {
    const alice = await join_("Alice");
    const pending = await attach(alice, Buffer.from("not uploaded"));

    expect((await forward(alice, pending.id, GROUP_CHAT_ID)).status).toBe(409);
  });

  it("refuses messages from chats the forwarder can't see", async () => {
    const alice = await join_("Alice");
    const bob = await join_("Bob");
    const eve = await join_("Eve");
    const secret = (await (await api(alice, "POST", routes.messages, { chatId: privateChatId(alice.welcome.self.id, bob.welcome.self.id), text: "private" })).json()) as Message;

    expect((await forward(eve, secret.id, GROUP_CHAT_ID)).status).toBe(404);
  });
});

describe("idle devices", () => {
  const WEEK = 7 * 24 * 60 * 60 * 1000;

  it("forgets devices away a week with no private chat, keeping their shared-chat messages, so the list can't grow forever", async () => {
    const dir = await mkdtemp(join(tmpdir(), "landrop-idle-"));
    const ids = { idle: "a".repeat(32), talker: "b".repeat(32), listener: "c".repeat(32), recent: "d".repeat(32) };
    try {
      const first = await ChatStore.open(dir, () => {});
      for (const [name, id] of Object.entries(ids)) first.authenticateDevice(id, "secret", name);
      first.close();

      const db = openDatabase(join(dir, "landrop.db"));
      const old = Date.now() - WEEK - 60_000;
      for (const id of [ids.idle, ids.talker, ids.listener]) db.prepare("UPDATE devices SET last_seen = ? WHERE id = ?").run(old, id);
      const message = db.prepare("INSERT INTO messages (id, sender_id, sender_name, created_at, text, chat_id) VALUES (?, ?, ?, ?, 'hi', ?)");
      message.run("m1", ids.talker, "talker", old, "group");
      // A device that only ever received a private message still belongs to that chat.
      message.run("m2", ids.recent, "recent", old, privateChatId(ids.recent, ids.listener));
      db.close();

      const second = await ChatStore.open(dir, () => {});
      // The talker only posted to the shared chat, so it goes; the listener is still in a private chat.
      expect(second.directory().map((d) => d.id).sort()).toEqual([ids.listener, ids.recent].sort());
      expect(second.history(ids.recent, 10).map((m) => m.id)).toContain("m1");
      second.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("shared pins and name", () => {
  async function trio() {
    const a = newIdentity();
    const b = newIdentity();
    const alice = await join_("Alice", a);
    const bob = await join_("Bob", b);
    const eve = await join_("Eve");
    return { alice, bob, eve, b, chatId: privateChatId(a.deviceId, b.deviceId) };
  }
  const patch = (client: Client, chatId: string, body: unknown) => api(client, "PATCH", routes.chatMeta(chatId), body);

  it("shows a pinned message to the other person in a private chat, and to nobody else", async () => {
    const { alice, bob, eve, b, chatId } = await trio();
    const sent = (await (await api(alice, "POST", routes.messages, { chatId, text: "remember this" })).json()) as { id: string };
    expect((await patch(alice, chatId, { pinnedMessageId: sent.id })).status).toBe(200);
    expect((await bob.waitFor("chat:meta")).meta).toEqual({ chatId, pinnedMessageId: sent.id });
    // Eve isn't in the chat: she can't pin there and never hears of it.
    expect((await patch(eve, chatId, { pinnedMessageId: sent.id })).status).toBe(404);
    // Bob opening LANDrop in another tab is told what is already pinned.
    const late = await join_("Bob", b);
    expect(late.welcome.chatMeta).toContainEqual({ chatId, pinnedMessageId: sent.id });
  });

  it("unpins for both, and only accepts a message from that chat", async () => {
    const { alice, bob, chatId } = await trio();
    const sent = (await (await api(alice, "POST", routes.messages, { chatId, text: "pin me" })).json()) as { id: string };
    const elsewhere = (await (await api(alice, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "other chat" })).json()) as { id: string };
    expect((await patch(alice, chatId, { pinnedMessageId: elsewhere.id })).status).toBe(404);
    await patch(alice, chatId, { pinnedMessageId: sent.id });
    await bob.waitFor("chat:meta");
    await patch(bob, chatId, { pinnedMessageId: null });
    expect((await alice.waitFor("chat:meta", (e) => !e.meta.pinnedMessageId)).meta).toEqual({ chatId });
  });

  it("renames the LANDrop group for every device, and refuses a name for private chats", async () => {
    const { alice, bob, eve, chatId } = await trio();
    expect((await patch(alice, GROUP_CHAT_ID, { name: "Movie night" })).status).toBe(200);
    expect((await eve.waitFor("chat:meta")).meta).toEqual({ chatId: GROUP_CHAT_ID, name: "Movie night" });
    expect((await bob.waitFor("chat:meta")).meta.name).toBe("Movie night");
    expect((await patch(alice, chatId, { name: "Nope" })).status).toBe(400);
    await patch(bob, GROUP_CHAT_ID, { name: null });
    expect((await alice.waitFor("chat:meta", (e) => !e.meta.name)).meta).toEqual({ chatId: GROUP_CHAT_ID });
  });
});

describe("anonymous usage counts", () => {
  it("gives the host totals for its guests and nothing else, and refuses everyone else", async () => {
    // Privacy promise: the usage ping is only ever counts. Nobody but the host's own app may read even those.
    await app.close();
    let fromHost = false;
    app = await buildApp({ oldGuests: true, dataDir, isHost: () => fromHost });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const phone = await join_("Alex's Galaxy");
    expect((await api(phone, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "a private secret" })).status).toBe(201);
    await attach(phone, Buffer.from("x"), "holiday-photo.jpg", "image/jpeg");

    expect((await fetch(base + routes.usage)).status).toBe(403);
    fromHost = true;
    const answer = await fetch(base + routes.usage);
    const counts = await answer.json();
    expect(counts).toEqual({ devices: 1, messages: 2, files: 1, platforms: { ios: 0, android: 0, desktop: 0, other: 1 } });
    const raw = JSON.stringify(counts);
    expect(raw).not.toContain("secret");
    expect(raw).not.toContain("holiday");
    expect(raw).not.toContain("Galaxy");
  });
});

describe("feedback", () => {
  async function withHook(onFeedback?: (f: Feedback & { platform: string }) => Promise<boolean>) {
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, isHost: () => false, onFeedback });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  }

  it("passes a device's words to the developer with its kind of device, and nothing from its chats", async () => {
    // Privacy promise: only what the person typed leaves, never their name or conversations.
    const sent: (Feedback & { platform: string })[] = [];
    await withHook(async (f) => (sent.push(f), true));
    const phone = await join_("Alex's Galaxy");
    await api(phone, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "a private secret" });
    const res = await api(phone, "POST", routes.feedback, { kind: "problem", message: "  Photos will not send  ", email: "" });
    expect(res.status).toBe(204);
    expect(sent).toEqual([{ kind: "problem", message: "Photos will not send", email: undefined, platform: "other" }]);
    // Ticks alone are enough, and unknown choices are refused.
    const ticks = { kind: "problem", area: "sending", frequency: "always", tags: ["slow", "failed"] };
    expect((await api(phone, "POST", routes.feedback, ticks)).status).toBe(204);
    expect(sent[1]).toMatchObject({ kind: "problem", area: "sending", frequency: "always", tags: ["slow", "failed"] });
    expect((await api(phone, "POST", routes.feedback, { ...ticks, tags: ["made-up"] })).status).toBe(400);
    // The device details the person was shown go along, and only short ones.
    const device = { device: "iPhone", os: "iOS 18.2", browser: "Safari 18.2", screen: "393×852", language: "en-US" };
    expect((await api(phone, "POST", routes.feedback, { ...ticks, device })).status).toBe(204);
    expect(sent[2]).toMatchObject({ device });
    expect((await api(phone, "POST", routes.feedback, { ...ticks, device: { ...device, os: "x".repeat(41) } })).status).toBe(400);
    expect((await api(phone, "POST", routes.feedback, { kind: "problem", area: "sending" })).status).toBe(400);
    expect(JSON.stringify(sent)).not.toContain("secret");
    expect(JSON.stringify(sent)).not.toContain("Galaxy");
  });

  it("refuses empty, oversized or unsigned feedback, and says so when this build cannot send it", async () => {
    await withHook(async () => true);
    const phone = await join_("Alex");
    expect((await api(phone, "POST", routes.feedback, { kind: "problem", message: "x" })).status).toBe(400);
    expect((await api(phone, "POST", routes.feedback, { kind: "spam", message: "hello there" })).status).toBe(400);
    expect((await api(phone, "POST", routes.feedback, { kind: "idea", message: "a".repeat(2001) })).status).toBe(400);
    expect((await fetch(base + routes.feedback, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "idea", message: "hello there" }) })).status).toBe(401);
    await withHook();
    const again = await join_("Alex");
    expect((await api(again, "POST", routes.feedback, { kind: "idea", message: "hello there" })).status).toBe(503);
  });

  it("reports a failed send, and stops one device sending more than a few an hour", async () => {
    let works = false;
    await withHook(async () => works);
    const phone = await join_("Alex");
    const body = { kind: "idea", message: "hello there" };
    expect((await api(phone, "POST", routes.feedback, body)).status).toBe(502);
    works = true;
    for (let i = 0; i < 5; i++) expect((await api(phone, "POST", routes.feedback, body)).status).toBe(204);
    expect((await api(phone, "POST", routes.feedback, body)).status).toBe(429);
  });
});

describe("kinds of device", () => {
  it("sorts a browser into iPhone or iPad, Android, computer or other, and keeps nothing else", () => {
    expect(platformOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari")).toBe("ios");
    expect(platformOf("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("ios");
    expect(platformOf("Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/130 Mobile Safari/537.36")).toBe("android");
    expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130")).toBe("desktop");
    expect(platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/130")).toBe("desktop");
    expect(platformOf(undefined)).toBe("other");
    expect(platformOf("curl/8.0")).toBe("other");
  });
});

describe("when the history folder gets in the way", () => {
  // The crash this guards against: a write after the folder became unusable threw out of a socket handler.
  it("keeps working after its folder is deleted, starting it afresh and telling the host app", async () => {
    const dir = await mkdtemp(join(tmpdir(), "landrop-gone-"));
    const problems: string[] = [];
    try {
      const store = await ChatStore.open(dir, () => {}, (p) => problems.push(p.kind));
      store.authenticateDevice("a".repeat(32), "secret", "Phone");
      await rm(dir, { recursive: true, force: true });

      expect(store.authenticateDevice("b".repeat(32), "secret", "Laptop")).toBe(true);
      expect(store.directory().map((d) => d.name)).toEqual(["Laptop"]);
      expect(existsSync(join(dir, "landrop.db"))).toBe(true);
      expect(problems).toEqual(["lost"]);
      store.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("answers with an error the user can act on while the folder can't be written, and recovers once it can", async () => {
    const dir = await mkdtemp(join(tmpdir(), "landrop-locked-"));
    const problems: string[] = [];
    try {
      const store = await ChatStore.open(dir, () => {}, (p) => problems.push(p.kind));
      await chmod(dir, 0o555);
      expect(() => store.authenticateDevice("a".repeat(32), "secret", "Phone")).toThrow(/can't save on this computer/);
      expect(problems).toEqual(["unreachable"]);

      await chmod(dir, 0o755);
      expect(store.authenticateDevice("a".repeat(32), "secret", "Phone")).toBe(true);
      store.close();
    } finally {
      await chmod(dir, 0o755).catch(() => {});
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("browser caching of shared files", () => {
  it("tells this computer's own window not to keep a copy, since the file is already on its disk, while phones keep theirs", async () => {
    // A second copy in the chat window's cache doubled the disk a photo used on the host Mac.
    let fromHost = false;
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, isHost: () => fromHost });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;

    const phone = await join_("Phone");
    const data = randomBytes(500);
    const photo = await attach(phone, data, "photo.jpg", "image/jpeg");
    await upload(phone, photo.id, data);
    await api(phone, "POST", routes.attachmentChecksum(photo.id), { sha256: sha256(data) });
    const preview = () => fetch(base + routes.attachmentPreview(photo.id) + `?token=${phone.token}`);

    // Phones keep it for a while, so scrolling back doesn't fetch it over the Wi-Fi again.
    expect((await preview()).headers.get("cache-control")).toBe("private, max-age=3600");
    expect((await download(phone, photo.id)).headers.get("cache-control")).toBeNull();

    fromHost = true;
    expect((await preview()).headers.get("cache-control")).toBe("no-store");
    expect((await download(phone, photo.id)).headers.get("cache-control")).toBe("no-store");
    phone.socket.close();
  });
});

describe("zip of chosen files", () => {
  const shared = async (client: Client, data: Buffer, name: string, chatId = GROUP_CHAT_ID) => {
    const m = await attach(client, data, name, "image/jpeg", chatId);
    await upload(client, m.id, data);
    await api(client, "POST", routes.attachmentChecksum(m.id), { sha256: sha256(data) });
    return m;
  };
  const zipOf = (client: Client, ids: string[], name?: string) =>
    fetch(`${base}${routes.zip}?ids=${ids.join(",")}${name ? `&name=${encodeURIComponent(name)}` : ""}&token=${client.token}`);

  /** Unzips with macOS's own tools, checking every CRC; returns every file by its path inside the zip. */
  async function contents(zip: Buffer): Promise<Record<string, Buffer>> {
    const dir = await mkdtemp(join(tmpdir(), "landrop-zip-"));
    try {
      await writeFile(join(dir, "a.zip"), zip);
      execFileSync("unzip", ["-tq", join(dir, "a.zip")]);
      execFileSync("ditto", ["-x", "-k", join(dir, "a.zip"), join(dir, "out")]);
      const out: Record<string, Buffer> = {};
      for (const e of await readdir(join(dir, "out"), { recursive: true, withFileTypes: true })) {
        if (e.isFile()) out[join(e.parentPath, e.name).slice(join(dir, "out").length + 1)] = await readFile(join(e.parentPath, e.name));
      }
      return out;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // Why: two phones both name photos IMG_0001.jpg; saving both must keep both, byte for byte (no quality loss).
  it("zips the chosen files byte for byte, inside the named folder, with duplicate names kept apart", async () => {
    const phone = await join_("Phone");
    const a = randomBytes(3000);
    const b = randomBytes(5000);
    const m1 = await shared(phone, a, "IMG_0001.jpg");
    const m2 = await shared(phone, b, "IMG_0001.jpg");
    const res = await zipOf(phone, [m1.id, m2.id], "Sam · 4 Dec 2026");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("Sam");
    const zip = Buffer.from(await res.arrayBuffer());
    expect(Number(res.headers.get("content-length"))).toBe(zip.length);
    expect(await contents(zip)).toEqual({ "Sam · 4 Dec 2026/IMG_0001.jpg": a, "Sam · 4 Dec 2026/IMG_0001 (2).jpg": b });
    phone.socket.close();
  });

  it("puts loose files at the zip's root when no folder is named, and a folder name can't climb out", async () => {
    const phone = await join_("Phone");
    const a = randomBytes(100);
    const m = await shared(phone, a, "a.jpg");
    expect(await contents(Buffer.from(await (await zipOf(phone, [m.id])).arrayBuffer()))).toEqual({ "a.jpg": a });
    const climbing = await contents(Buffer.from(await (await zipOf(phone, [m.id], "../..")).arrayBuffer()));
    // Unpacked where it was asked to be: the name becomes one harmless folder, never "../..".
    expect(Object.keys(climbing)).toEqual([".._../a.jpg"]);
    phone.socket.close();
  });

  // Why: leaving a file out silently would hand someone a zip that looks complete but isn't.
  it("refuses a file the device can't see instead of leaving it out silently", async () => {
    const a = newIdentity();
    const b = newIdentity();
    const alice = await join_("Alice", a);
    const bob = await join_("Bob", b);
    const eve = await join_("Eve");
    const secret = await shared(alice, randomBytes(100), "secret.jpg", privateChatId(a.deviceId, b.deviceId));
    const open = await shared(alice, randomBytes(100), "open.jpg");
    expect((await zipOf(eve, [open.id, secret.id])).status).toBe(404);
    expect((await zipOf(bob, [open.id, secret.id])).status).toBe(200);
    for (const c of [alice, bob, eve]) c.socket.close();
  });

  it("refuses an empty list and more than 300 files in one zip", async () => {
    const phone = await join_("Phone");
    const m = await shared(phone, randomBytes(10), "a.jpg");
    expect((await zipOf(phone, [])).status).toBe(400);
    expect((await zipOf(phone, Array.from({ length: MAX_ZIP_ITEMS + 1 }, (_, i) => (i ? `x${i}` : m.id)))).status).toBe(400);
    phone.socket.close();
  });

  it("includes a live file while its sender is online", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    serveLive(mac);
    const size = 3 * 1024 * 1024 + 5;
    const message = await goLive(mac, size);
    const stored = await shared(mac, randomBytes(50), "b.jpg");
    const res = await zipOf(phone, [message.id, stored.id]);
    expect(res.status).toBe(200);
    const out = await contents(Buffer.from(await res.arrayBuffer()));
    expect(out["movie.mp4"]!.equals(liveBytes(0, size - 1))).toBe(true);
    for (const c of [mac, phone]) c.socket.close();
  });

  // Why: a zip that ends short but looks finished would lose files without anyone noticing.
  it("fails the download, never a short zip, when a live sender disconnects part-way", async () => {
    const mac = await join_("Mac");
    const phone = await join_("iPhone");
    let served = 0;
    mac.socket.on("message", (raw) => {
      const event = JSON.parse(raw.toString()) as ServerEvent;
      if (event.type !== "stream:request") return;
      // Answers the first piece, then the sender's page goes away.
      if (served++ > 0) return mac.socket.close();
      void fetch(base + routes.streamData(event.requestId), {
        method: "PUT",
        headers: { authorization: `Bearer ${mac.token}`, "content-type": "application/octet-stream" },
        body: new Uint8Array(liveBytes(event.start, event.end)),
      });
    });
    const message = await goLive(mac, 50 * 1024 * 1024);
    const res = await zipOf(phone, [message.id]);
    expect(res.status).toBe(200);
    await expect(res.arrayBuffer()).rejects.toThrow();
    phone.socket.close();
  });

  it("tells this computer's own window not to keep a copy", async () => {
    let fromHost = false;
    await app.close();
    app = await buildApp({ oldGuests: true, dataDir, isHost: () => fromHost });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const phone = await join_("Phone");
    const m = await shared(phone, randomBytes(10), "a.jpg");
    expect((await zipOf(phone, [m.id])).headers.get("cache-control")).toBeNull();
    fromHost = true;
    expect((await zipOf(phone, [m.id])).headers.get("cache-control")).toBe("no-store");
    phone.socket.close();
  });
});
