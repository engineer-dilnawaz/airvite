import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../src/chat-counts.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import {
  GROUP_CHAT_ID,
  MAX_STORAGE_REMOVE,
  PROTOCOL_VERSION,
  privateChatId,
  routes,
  type Message,
  type ServerEvent,
  type StorageFile,
  type StorageRemoved,
  type StorageReport,
} from "@landrop/protocol";
import { buildApp } from "../src/app.js";
import { walk } from "../src/storage.js";
import { SPACE_MARGIN_BYTES, room, roomAgain, space } from "../src/space.js";

let root: string;
let dataDir: string;
let base: string;
let app: Awaited<ReturnType<typeof buildApp>>;
/** Whether the next device to connect is this computer's own window. */
let fromHost = false;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "landrop-storage-"));
  dataDir = join(root, "networks", "home");
  app = await buildApp({ dataDir, networkId: "home", isHost: () => fromHost });
  await app.listen({ host: "127.0.0.1", port: 0 });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterEach(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true });
});

interface Client {
  id: string;
  token: string;
  events: ServerEvent[];
  waitFor<T extends ServerEvent["type"]>(type: T, match?: (e: Extract<ServerEvent, { type: T }>) => boolean): Promise<Extract<ServerEvent, { type: T }>>;
}

async function join_(name: string, host = true): Promise<Client> {
  fromHost = host;
  const id = randomBytes(16).toString("hex");
  const socket = new WebSocket(base.replace("http", "ws") + routes.ws);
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
  await new Promise<void>((r) => socket.once("open", () => r()));
  socket.send(
    JSON.stringify({ type: "hello", protocolVersion: PROTOCOL_VERSION, deviceId: id, deviceSecret: randomBytes(32).toString("hex"), tabId: randomBytes(16).toString("hex"), name }),
  );
  const welcome = await waitFor("session:welcome");
  fromHost = false;
  return { id, token: welcome.token, events, waitFor };
}

const api = (client: Client, method: string, path: string, body?: unknown) =>
  fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${client.token}`, ...(body !== undefined && { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** Sends a file that is stored on the host, ready for everyone. */
async function sendFile(client: Client, size: number, name: string, mimeType: string, chatId = GROUP_CHAT_ID): Promise<Message> {
  const data = randomBytes(size);
  const message = (await (await api(client, "POST", routes.messages, { chatId, attachment: { name, size, mimeType } })).json()) as Message;
  await fetch(base + routes.attachmentData(message.id), {
    method: "PUT",
    headers: { authorization: `Bearer ${client.token}`, "content-type": "application/octet-stream" },
    body: new Uint8Array(data),
  });
  const res = await api(client, "POST", routes.attachmentChecksum(message.id), { sha256: createHash("sha256").update(data).digest("hex") });
  expect(res.status).toBe(200);
  return message;
}

const report = async (host: Client) => (await (await api(host, "GET", routes.storage)).json()) as StorageReport;
const remove = async (host: Client, body: unknown) => {
  const res = await api(host, "POST", routes.storageRemove, body);
  expect(res.status).toBe(200);
  return (await res.json()) as StorageRemoved;
};

/** Makes a message look as if it was sent `days` ago, as only time could. */
function age(messageId: string, days: number) {
  const db = openDatabase(join(dataDir, "landrop.db"));
  db.prepare("UPDATE messages SET created_at = ? WHERE id = ?").run(Date.now() - days * 86_400_000, messageId);
  db.close();
}

describe("measuring", () => {
  it("splits this Wi-Fi's files into photos and videos versus documents, and lists chats biggest first", async () => {
    // The bar and Manage storage must add up to what is really on disk, or people delete the wrong things.
    const host = await join_("Mac", true);
    const phone = await join_("iPhone");
    await sendFile(phone, 3000, "beach.jpg", "image/jpeg");
    await sendFile(phone, 2000, "clip.mp4", "video/mp4");
    await sendFile(phone, 1500, "notes.pdf", "application/pdf");
    const dm = privateChatId(host.id, phone.id);
    await sendFile(phone, 9000, "big.zip", "application/zip", dm);

    const r = await report(host);
    expect(r.photosVideos).toBe(5000);
    expect(r.documents).toBe(10_500);
    expect(r.chats).toBeGreaterThan(0);
    expect(r.byChat).toEqual([
      { chatId: dm, files: 1, bytes: 9000 },
      { chatId: GROUP_CHAT_ID, files: 3, bytes: 6500 },
    ]);
    expect(host.events.some((e) => e.type === "storage:progress")).toBe(true);

    const { files } = (await (await api(host, "GET", routes.storageChat(GROUP_CHAT_ID))).json()) as { files: StorageFile[] };
    expect(files.map((f) => f.name)).toEqual(["beach.jpg", "clip.mp4", "notes.pdf"]);
  });

  it("walks tens of thousands of files a slice at a time, so the server keeps answering while it measures", async () => {
    // Measuring must never freeze chats: other work has to get turns while the folder is read.
    const dir = join(root, "many");
    for (let d = 0; d < 20; d++) {
      await mkdir(join(dir, `d${d}`), { recursive: true });
      await Promise.all(Array.from({ length: 250 }, (_, i) => writeFile(join(dir, `d${d}`, `f${i}`), "xx")));
    }
    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    const progress: number[] = [];
    const walked = await walk(dir, undefined, (n) => progress.push(n));
    clearInterval(timer);
    expect(walked).toEqual({ files: 5000, bytes: 10_000 });
    expect(ticks).toBeGreaterThan(5);
    expect(progress.at(-1)).toBe(5000);
  });
});

describe("removing files for everyone", () => {
  it("leaves each message as a placeholder and frees the space", async () => {
    const host = await join_("Mac", true);
    const phone = await join_("iPhone");
    const photo = await sendFile(phone, 4000, "beach.jpg", "image/jpeg");
    const video = await sendFile(phone, 6000, "clip.mp4", "video/mp4");
    const kept = await sendFile(phone, 1000, "notes.pdf", "application/pdf");

    expect(await remove(host, { messageIds: [photo.id, video.id] })).toEqual({ files: 2, bytes: 10_000 });

    // The message itself stays, so the conversation still makes sense; only the file is gone.
    const { messages } = await phone.waitFor("messages:updated", (e) => e.chatId === GROUP_CHAT_ID);
    const placeholder = messages.find((m) => m.id === photo.id)!;
    expect(placeholder.removed).toEqual({ by: host.id, name: "beach.jpg", mimeType: "image/jpeg" });
    expect(placeholder.attachment).toBeUndefined();
    expect(messages.map((m) => m.id).sort()).toEqual([photo.id, video.id].sort());
    expect((await fetch(base + routes.attachment(photo.id) + `?token=${phone.token}`)).status).toBe(404);
    expect(existsSync(join(dataDir, "files", photo.id))).toBe(false);
    expect(existsSync(join(dataDir, "files", kept.id))).toBe(true);

    // The host did it: no news for itself.
    expect(host.events.some((e) => e.type === "notification:created" && e.notification.kind === "files-removed")).toBe(false);

    // Someone joining later sees the placeholder too, and it can't be forwarded as if it still had its file.
    const later = await join_("iPad");
    const welcome = await later.waitFor("session:welcome");
    expect(welcome.messages.find((m) => m.id === video.id)?.removed?.name).toBe("clip.mp4");
    expect((await api(later, "POST", routes.forward, { messageId: video.id, chatId: GROUP_CHAT_ID })).status).toBe(409);

    expect((await report(host)).photosVideos).toBe(0);
  });

  it("deletes only files older than the chosen age, freeing exactly what it said it would", async () => {
    const host = await join_("Mac", true);
    const phone = await join_("iPhone");
    const ancient = await sendFile(phone, 3000, "old.mov", "video/mp4");
    const middling = await sendFile(phone, 2000, "mid.jpg", "image/jpeg");
    const fresh = await sendFile(phone, 1000, "new.jpg", "image/jpeg");
    age(ancient.id, 200);
    age(middling.id, 100);

    const promised = (await report(host)).olderThan;
    expect(promised).toEqual([
      { days: 30, files: 2, bytes: 5000, removable: { files: 2, bytes: 5000 } },
      { days: 90, files: 2, bytes: 5000, removable: { files: 2, bytes: 5000 } },
      { days: 180, files: 1, bytes: 3000, removable: { files: 1, bytes: 3000 } },
    ]);
    expect(await remove(host, { olderThanDays: 180 })).toEqual({ files: 1, bytes: 3000 });
    expect(await remove(host, { olderThanDays: 90 })).toEqual({ files: 1, bytes: 2000 });
    expect(existsSync(join(dataDir, "files", fresh.id))).toBe(true);
    expect((await report(host)).olderThan.every((o) => o.files === 0)).toBe(true);
  });
});

describe("removing a great many files", () => {
  it("removes at most one batch by age, oldest first, telling each chat once, and keeps answering meanwhile", async () => {
    // 20,000 old files must not become 20,000 broadcasts in one request, nor hold up everyone else's chats.
    const host = await join_("Mac", true);
    const phone = await join_("iPhone");
    const old = Date.now() - 200 * 86_400_000;
    const db = openDatabase(join(dataDir, "landrop.db"));
    const insert = db.prepare(
      `INSERT INTO messages (id, chat_id, sender_id, sender_name, created_at, att_name, att_size, att_mime, att_status)
       VALUES (?, 'group', ?, 'iPhone', ?, ?, 10, 'image/jpeg', 'ready')`,
    );
    const ids: string[] = [];
    db.exec("BEGIN");
    for (let i = 0; i < 20_000; i++) {
      const id = randomUUID();
      ids.push(id);
      insert.run(id, phone.id, old + i, `photo-${i}.jpg`);
    }
    db.exec("COMMIT");
    db.close();
    // The oldest few have files on disk, so it's plain they go first.
    await Promise.all(ids.slice(0, 5).map((id) => writeFile(join(dataDir, "files", id), "x")));
    await writeFile(join(dataDir, "files", ids.at(-1)!), "x");

    const promised = (await report(host)).olderThan.find((o) => o.days === 180)!;
    expect(promised).toEqual({ days: 180, files: 20_000, bytes: 200_000, removable: { files: MAX_STORAGE_REMOVE, bytes: MAX_STORAGE_REMOVE * 10 } });

    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    let removedAt = 0;
    const removing = remove(host, { olderThanDays: 180 }).then((freed) => ((removedAt = performance.now()), freed));
    // Another device asking something meanwhile is answered before the removal is done.
    await new Promise((resolve) => setImmediate(resolve));
    const health = await fetch(base + routes.health);
    const answeredAt = performance.now();
    const freed = await removing;
    clearInterval(timer);

    expect(health.status).toBe(200);
    expect(answeredAt).toBeLessThan(removedAt);
    expect(ticks).toBeGreaterThan(5);
    // Exactly what the confirmation promised: the oldest batch, and no more.
    expect(freed).toEqual({ files: MAX_STORAGE_REMOVE, bytes: MAX_STORAGE_REMOVE * 10 });
    expect(ids.slice(0, 5).some((id) => existsSync(join(dataDir, "files", id)))).toBe(false);
    expect(existsSync(join(dataDir, "files", ids.at(-1)!))).toBe(true);

    // One event for the chat, carrying every changed message, rather than one per file.
    await phone.waitFor("messages:updated");
    const updates = phone.events.filter((e) => e.type === "messages:updated");
    expect(updates).toHaveLength(1);
    expect(updates[0].type === "messages:updated" && updates[0].messages.length).toBe(MAX_STORAGE_REMOVE);
    expect(phone.events.some((e) => e.type === "message:updated")).toBe(false);

    expect((await report(host)).olderThan.find((o) => o.days === 180)!.files).toBe(20_000 - MAX_STORAGE_REMOVE);
  }, 30_000);
});

describe("other Wi-Fi networks", () => {
  it("measures and deletes the chats kept for other networks, never this one's", async () => {
    const host = await join_("Mac", true);
    const phone = await join_("iPhone");
    const here = await sendFile(phone, 100, "here.jpg", "image/jpeg");
    const office = join(root, "networks", "office");
    await mkdir(join(office, "files"), { recursive: true });
    await writeFile(join(office, "landrop.db"), Buffer.alloc(4000));
    await writeFile(join(office, "files", "x"), Buffer.alloc(6000));

    expect((await report(host)).otherNetworks).toEqual({ count: 1, bytes: 10_000 });
    const res = await api(host, "POST", routes.storageOtherNetworks);
    expect(await res.json()).toEqual({ files: 2, bytes: 10_000 });
    expect(existsSync(office)).toBe(false);
    expect(existsSync(join(dataDir, "files", here.id))).toBe(true);
    expect((await report(host)).otherNetworks).toEqual({ count: 0, bytes: 0 });
  });
});

describe("a folder that isn't where it should be", () => {
  it("refuses to touch anything beside it rather than deleting what might not be other networks", async () => {
    // The recursive delete is only safe while this Wi-Fi's folder really is networks/<networkId>.
    await app.close();
    const elsewhere = join(root, "somewhere");
    const neighbour = join(root, "precious");
    await mkdir(neighbour, { recursive: true });
    await writeFile(join(neighbour, "keep.txt"), "mine");
    app = await buildApp({ dataDir: elsewhere, networkId: "home", isHost: () => fromHost });
    await app.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const host = await join_("Mac", true);
    expect((await api(host, "POST", routes.storageOtherNetworks)).status).toBe(500);
    expect(existsSync(join(neighbour, "keep.txt"))).toBe(true);
  });
});

describe("clearing a browser's cache", () => {
  it("asks the browser to drop only its cache, never its saved identity", async () => {
    // Clearing storage too would make a phone rejoin as a stranger.
    const res = await fetch(base + routes.clearCache);
    expect(res.status).toBe(204);
    expect(res.headers.get("clear-site-data")).toBe('"cache"');
  });
});

// A disk filled by a big file left the chats unable to save. What would leave less than the margin free is refused
// before a byte of it is written; a message still saves, and a file that fits still comes in.
describe("a disk nearly full", () => {
  // The full state is the process's: each test starts with room.
  beforeEach(() => {
    clearInterval(room.timer);
    Object.assign(room, { full: false, needed: Infinity, onChange: undefined });
  });

  it("refuses a file that would leave too little room, writing none of it, and takes one that fits", async () => {
    const host = await join_("Sayyam's Mac");
    const full = vi.spyOn(space, "free").mockResolvedValue(SPACE_MARGIN_BYTES + 1_000);
    try {
      const big = (await (await api(host, "POST", routes.messages, { chatId: GROUP_CHAT_ID, attachment: { name: "big.bin", size: 5_000, mimeType: "application/octet-stream" } })).json()) as Message;
      const refused = await fetch(base + routes.attachmentData(big.id), {
        method: "PUT",
        headers: { authorization: `Bearer ${host.token}`, "content-type": "application/octet-stream" },
        body: new Uint8Array(randomBytes(5_000)),
      });
      expect(refused.status).toBe(507);
      expect(((await refused.json()) as { message: string }).message).toMatch(/no room/);
      expect(existsSync(join(dataDir, "files", big.id))).toBe(false);
      await sendFile(host, 500, "small.bin", "application/octet-stream");
      expect((await api(host, "POST", routes.messages, { chatId: GROUP_CHAT_ID, text: "still saves" })).status).toBe(201);
    } finally {
      full.mockRestore();
    }
  });

  // The laptop's window says the disk is full until there's room for what was refused, not merely any room: a pill
  // that cleared at 1 byte free would flicker back with the file's next try.
  it("says the disk is full until the file refused would fit, then says so once", async () => {
    const told: boolean[] = [];
    room.onChange = (full) => told.push(full);
    const free = vi.spyOn(space, "free").mockResolvedValue(SPACE_MARGIN_BYTES + 1_000);
    try {
      const host = await join_("Sayyam's Mac");
      const big = (await (await api(host, "POST", routes.messages, { chatId: GROUP_CHAT_ID, attachment: { name: "big.bin", size: 5_000, mimeType: "application/octet-stream" } })).json()) as Message;
      const put = () =>
        fetch(base + routes.attachmentData(big.id), { method: "PUT", headers: { authorization: `Bearer ${host.token}`, "content-type": "application/octet-stream" }, body: new Uint8Array(randomBytes(5_000)) });
      expect((await put()).status).toBe(507);
      expect((await put()).status).toBe(507);
      expect(told).toEqual([true]);
      free.mockResolvedValue(SPACE_MARGIN_BYTES + 4_999);
      await roomAgain(dataDir);
      expect(room.full).toBe(true);
      free.mockResolvedValue(SPACE_MARGIN_BYTES + 5_000);
      await roomAgain(dataDir);
      expect(told).toEqual([true, false]);
    } finally {
      free.mockRestore();
    }
  });
});
