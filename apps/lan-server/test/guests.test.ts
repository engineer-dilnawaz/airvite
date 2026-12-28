import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { guestChatId, routes, type GuestInvite, type Message, type ServerEvent } from "@landrop/protocol";
import { agree, b64u, BodyOpener, bodyKey, ephemeral, FrameCipher, GUEST_CHUNK, open as openSealed, sealBody, sessionKeys, unb64u } from "@landrop/protocol/guest-crypto";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { MAX_ASKS, mayResume, REPORTS_PER_HOUR, reportAllowed, sealWhole, type GuestIssues } from "../src/guests.js";
import { laptop, type Laptop } from "./peers.js";

// The laptop hosts browser guests exactly as the Android app does (core/Guests.kt): these speak the guest page's wire
// (docs/superpowers/specs/2026-12-27-guest-v0-contract.md) from outside, with the page's own crypto, so a laptop that
// drifted from the phone's wire, or let one guest read another's chat, fails here.

const vectors = JSON.parse(readFileSync(new URL("../../../packages/protocol/fixtures/guest-vectors.json", import.meta.url), "utf8"));
const hex = (s: string) => Buffer.from(s, "hex");

const open: Laptop[] = [];
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  for (const l of open.splice(0)) await l.close().catch(() => {});
});
const until = async (check: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  expect(check()).toBe(true);
};

async function host(options: Parameters<typeof laptop>[4] = {}) {
  const dir = await mkdtemp(join(tmpdir(), "landrop-guests-"));
  const page = join(dir, "guest.html");
  await writeFile(page, "<!doctype html><title>AirVite</title><p>guest page</p>");
  const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", dir, "home", { ownUrls: (port) => [`http://127.0.0.1:${port}`], guestPage: page, oldGuests: false, guestAskMs: 200, ...options });
  open.push(me);
  return me;
}
async function invite(me: Laptop) {
  const res = await me.window.api("POST", routes.guestInvite);
  expect(res.status).toBe(200);
  const { url } = (await res.json()) as GuestInvite;
  const hash = new URLSearchParams(new URL(url).hash.slice(1));
  return { url, i: hash.get("i")!, k: unb64u(hash.get("k")!) };
}

type Frame = Record<string, unknown>;
/** A browser on the guest page, speaking its wire with its crypto. */
async function guest(base: string, join: { invite?: { i: string; k: Uint8Array }; creds?: { guestId: string; token: string; key: string }; name?: string; ua?: string; hello?: Frame }) {
  const socket = new WebSocket(base.replace("http", "ws") + "/g/ws");
  sockets.push(socket);
  const plain: Frame[] = [];
  const frames: Frame[] = [];
  /** Bytes this browser shares, by offered id: what it answers pulls with. */
  const files = new Map<string, Buffer>();
  let closed = false;
  let session: { out: FrameCipher; in: FrameCipher } | undefined;
  const hi = new Promise<Frame>((resolve) => socket.once("message", (raw) => resolve(JSON.parse(raw.toString()))));
  socket.on("close", () => (closed = true));
  const r = await hi;
  expect(r).toMatchObject({ t: "hi", v: 3 });
  socket.on("message", (raw, isBinary) => {
    if (!isBinary) return void plain.push(JSON.parse(raw.toString()));
    const opened = session!.in.open(new Uint8Array(raw as Buffer));
    if (opened.kind !== "json") return;
    const f = opened.value as Frame;
    frames.push(f);
    if (f.t === "pull") {
      const bytes = files.get(f.id as string);
      if (!bytes) return send({ t: "gone", req: f.req });
      const piece = bytes.subarray(f.start as number, (f.end as number) + 1);
      for (let at = 0; at < piece.length; at += 256 * 1024) socket.send(session!.out.sealPull(f.req as number, piece.subarray(at, at + 256 * 1024)));
      socket.send(session!.out.sealPull(f.req as number, null));
    }
  });
  const base32 = join.creds ? unb64u(join.creds.key) : join.invite!.k;
  const clientRandom = randomBytes(32);
  const eph = ephemeral();
  const hostPub = unb64u(r.e as string);
  const keys = sessionKeys(base32, unb64u(r.r as string), clientRandom, hostPub, eph.pub, agree(eph.secret, hostPub));
  const out = new FrameCipher(keys.g2h);
  const box = out.sealJson({ t: "box", ua: join.ua ?? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", ...(join.name && { name: join.name }), ...(join.creds && { token: join.creds.token }) });
  session = { out, in: new FrameCipher(keys.h2g) };
  socket.send(JSON.stringify({ t: "hello", v: 3, r: b64u(clientRandom), e: b64u(eph.pub), box: b64u(box), ...(join.creds ? { g: join.creds.guestId } : { i: join.invite!.i }), ...join.hello }));
  const send = (value: unknown) => socket.send(session!.out.sealJson(value));
  const waitFor = async (match: (f: Frame) => boolean, from: Frame[] = frames) => {
    await until(() => from.some(match));
    return from.find(match)!;
  };
  return { socket, plain, frames, files, send, waitFor, closed: () => closed };
}

const welcomeOf = async (g: Awaited<ReturnType<typeof guest>>) => {
  const w = await g.waitFor((f) => f.t === "welcome");
  return w as { guestId: string; token: string; key?: string; ticket: string; fileKey: string; name: string; host: { name: string }; history: Frame[] };
};
const eventOf = <T extends ServerEvent["type"]>(me: Laptop, type: T, match: (e: Extract<ServerEvent, { type: T }>) => boolean = () => true) => me.window.waitFor(type, match);

describe("the guest wire's crypto on the laptop", () => {
  it("seals file bodies with the platform's ChaCha20-Poly1305 exactly as the shared vectors say", () => {
    // Shared with the page and the phone: a laptop sealing differently would show guests garbage.
    const f = vectors.file;
    expect(Buffer.from(bodyKey(hex(f.fileKey), hex(f.salt), f.what))).toEqual(hex(f.key));
    expect(sealWhole(hex(f.fileKey), f.what, Buffer.from(f.small.plain), hex(f.salt))).toEqual(hex(f.small.body));
    expect(sealWhole(hex(f.fileKey), f.what, Buffer.alloc(0), hex(f.salt))).toEqual(hex(f.empty.body));
    const big = Buffer.from(Array.from({ length: f.big.size }, (_, i) => i % 251));
    const sealed = sealWhole(hex(f.fileKey), f.what, big, hex(f.salt));
    expect(sealed.length).toBe(f.big.bodyLength);
    expect(sealed).toEqual(Buffer.from(sealBody(hex(f.fileKey), hex(f.salt), f.what, big)));
  });

  it("derives a connection's keys as the vectors do, so the page's hello box opens here", () => {
    const { g2h, h2g } = sessionKeys(hex(vectors.inviteKey), hex(vectors.serverRandom), hex(vectors.clientRandom), hex(vectors.hostPub), hex(vectors.guestPub), hex(vectors.shared));
    expect(Buffer.from(g2h)).toEqual(hex(vectors.g2hKey));
    expect(Buffer.from(h2g)).toEqual(hex(vectors.h2gKey));
    expect(Buffer.from(openSealed(g2h, 0, hex(vectors.helloBox))).toString()).toBe(vectors.helloBoxPlain);
  });
});

describe("hosting browser guests", () => {
  it("lets a new guest in with a fresh invite, chats both ways, and keeps the chat for the window", async () => {
    const me = await host();
    const inv = await invite(me);
    expect(inv.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/g#i=[A-Za-z0-9_-]+&k=[A-Za-z0-9_-]{43}$/);
    const g = await guest(me.base, { invite: inv });
    const w = await welcomeOf(g);
    expect(w.guestId).toMatch(/^[0-9a-f]{32}$/);
    expect(w.key && unb64u(w.key).length).toBe(32);
    expect(w).toMatchObject({ name: "iPhone guest", host: { name: "Sayyam's Mac" }, history: [] });
    const chatId = guestChatId(w.guestId);
    // The window lists them as here, under their chat.
    await eventOf(me, "device:updated", (e) => e.device.id === w.guestId && !!e.device.guest && !!e.device.here);

    g.send({ t: "send", id: "guestmsg00000001", text: "hello from the browser" });
    const echo = await g.waitFor((f) => f.t === "msg");
    expect(echo.msg).toMatchObject({ id: "guestmsg00000001", from: "guest", text: "hello from the browser" });
    const created = await eventOf(me, "message:created", (e) => e.message.chatId === chatId);
    expect(created.message).toMatchObject({ senderId: w.guestId, senderName: "iPhone guest", text: "hello from the browser" });

    // The window answers, quoting them: the page gets it with the quote.
    const res = await me.window.api("POST", routes.messages, { chatId, text: "hi guest", replyToId: "guestmsg00000001" });
    expect(res.status).toBe(201);
    const reply = await g.waitFor((f) => f.t === "msg" && (f.msg as Frame).from === "host");
    expect(reply.msg).toMatchObject({ text: "hi guest", replyTo: { id: "guestmsg00000001", from: "guest", preview: "hello from the browser" } });

    // Seen: the window hears how far they've read.
    g.send({ t: "seen" });
    await eventOf(me, "chat:read", (e) => e.read.chatId === chatId && e.read.deviceId === w.guestId);
  });

  it("knows a returning guest by their saved key and token, and gives them their history without a new key", async () => {
    const me = await host();
    const first = await guest(me.base, { invite: await invite(me), name: "Cousin" });
    const w = await welcomeOf(first);
    first.send({ t: "send", id: "guestmsg00000002", text: "remember me" });
    await first.waitFor((f) => f.t === "msg");
    first.socket.close();
    await until(() => first.closed());

    const back = await guest(me.base, { creds: { guestId: w.guestId, token: w.token, key: w.key! } });
    const again = await welcomeOf(back);
    expect(again.guestId).toBe(w.guestId);
    expect(again.key).toBeUndefined();
    expect(again.name).toBe("Cousin");
    expect(again.history).toMatchObject([{ id: "guestmsg00000002", from: "guest", text: "remember me" }]);
    // Each connection's ticket and file key are its own.
    expect(again.ticket).not.toBe(w.ticket);
    expect(again.fileKey).not.toBe(w.fileKey);
  });

  it("refuses an unknown invite, a wrong token, and another version, in plain words the page shows", async () => {
    const me = await host();
    const forged = await guest(me.base, { invite: { i: "nosuchinvite", k: randomBytes(32) } });
    await forged.waitFor((f) => f.t === "denied", forged.plain);
    expect(forged.plain[0]).toEqual({ t: "denied", why: "This invite has expired. Ask for a new QR code." });

    // The right invite id with the wrong key: the box doesn't open, so nobody without the QR gets in.
    const inv = await invite(me);
    const wrongKey = await guest(me.base, { invite: { i: inv.i, k: randomBytes(32) } });
    await wrongKey.waitFor((f) => f.t === "denied", wrongKey.plain);
    expect(wrongKey.plain[0]).toEqual({ t: "denied", why: "This invite can't be used. Ask for a new QR code." });

    const ok = await guest(me.base, { invite: inv });
    const w = await welcomeOf(ok);
    const stolen = await guest(me.base, { creds: { guestId: w.guestId, token: "not their token", key: w.key! } });
    await stolen.waitFor((f) => f.t === "denied", stolen.plain);
    expect(stolen.plain[0]).toEqual({ t: "denied", why: "This computer doesn't know this browser any more. Ask for a new QR code." });

    // A v1 page (no ephemeral key) or v2 page (file bodies under the guest key) is told to reload, as is any other version.
    for (const v of [0, 1, 2]) {
      const old = await guest(me.base, { invite: inv, hello: { v } });
      await old.waitFor((f) => f.t === "denied", old.plain);
      expect(old.plain[0]).toEqual({ t: "denied", why: "This page is out of date. Reload it to keep chatting." });
    }
  });

  it("closes a socket on a plain frame after the handshake, or a replayed sealed one", async () => {
    const me = await host();
    const inv = await invite(me);
    const plainAfter = await guest(me.base, { invite: inv });
    await welcomeOf(plainAfter);
    plainAfter.socket.send(JSON.stringify({ t: "send", id: "guestmsg00000003", text: "in the clear" }));
    await until(() => plainAfter.closed());

    const replayer = await guest(me.base, { invite: inv });
    await welcomeOf(replayer);
    // Sealed as the next frame, then sent again: the counter has moved on, so the copy doesn't open.
    const sent: Buffer[] = [];
    const real = replayer.socket.send.bind(replayer.socket);
    replayer.socket.send = ((data: Buffer) => (sent.push(data), real(data))) as typeof replayer.socket.send;
    replayer.send({ t: "seen" });
    real(sent[0]!);
    await until(() => replayer.closed());
  });

  it("serves the laptop's own file to that guest alone, sealed, whole and by range, behind the ticket", async () => {
    const me = await host();
    const a = await guest(me.base, { invite: await invite(me) });
    const wa = await welcomeOf(a);
    const b = await guest(me.base, { invite: await invite(me), ua: "Mozilla/5.0 (Linux; Android 15)" });
    const wb = await welcomeOf(b);
    // A file picked in the window streams from where it is on this computer: nothing is copied.
    const bytes = randomBytes(GUEST_CHUNK * 2 + 1234);
    const path = join(me.dataDir, "movie.bin");
    await writeFile(path, bytes);
    const res = await me.window.api("POST", routes.messages, { chatId: guestChatId(wa.guestId), attachment: { name: "movie.bin", size: bytes.length, mimeType: "application/octet-stream", live: true, path } });
    expect(res.status).toBe(201);
    const sent = (await res.json()) as Message;
    const offered = await a.waitFor((f) => f.t === "msg" && (f.msg as Frame).id === sent.id);
    expect(offered.msg).toMatchObject({ from: "host", file: { name: "movie.bin", size: bytes.length } });

    const url = `${me.base}/g/file/${sent.id}`;
    expect((await fetch(url)).status).toBe(401);
    expect((await fetch(url, { headers: { "x-airvite-ticket": "made up" } })).status).toBe(401);
    // The other guest's ticket is real, but the file isn't in their chat.
    expect((await fetch(url, { headers: { "x-airvite-ticket": wb.ticket } })).status).toBe(404);

    const whole = await fetch(url, { headers: { "x-airvite-ticket": wa.ticket } });
    expect(whole.status).toBe(200);
    const body = Buffer.from(await whole.arrayBuffer());
    expect(body.includes(bytes.subarray(0, 64))).toBe(false);
    const opener = new BodyOpener(unb64u(wa.fileKey), `file:${sent.id}`);
    const got = Buffer.concat([...opener.push(body), opener.end()]);
    expect(got).toEqual(bytes);
    // Sealed with this connection's file key, not the guest key (which their browser keeps) nor another connection's:
    // a recorded download stays shut to whoever steals either later.
    expect(unb64u(wa.fileKey).length).toBe(32);
    expect(wa.fileKey).not.toBe(wb.fileKey);
    for (const k of [wa.key!, wb.fileKey]) {
      const wrong = new BodyOpener(unb64u(k), `file:${sent.id}`);
      expect(() => [...wrong.push(body), wrong.end()]).toThrow();
    }

    // A range: the whole chunks that cover it, at their own indexes, with Content-Range in plaintext offsets.
    const part = await fetch(url, { headers: { "x-airvite-ticket": wa.ticket, range: `bytes=${GUEST_CHUNK + 10}-${GUEST_CHUNK + 20}` } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes ${GUEST_CHUNK}-${GUEST_CHUNK * 2 - 1}/${bytes.length}`);
    const ranged = new BodyOpener(unb64u(wa.fileKey), `file:${sent.id}`, 1);
    const piece = Buffer.concat([...ranged.push(Buffer.from(await part.arrayBuffer())), ranged.end(false)]);
    expect(piece).toEqual(bytes.subarray(GUEST_CHUNK, GUEST_CHUNK * 2));

    // Once their connection ends, so does the ticket.
    a.socket.close();
    await until(() => a.closed());
    await until(() => true, 50);
    expect((await fetch(url, { headers: { "x-airvite-ticket": wa.ticket } })).status).toBe(401);
  });

  it("plays a guest's file in the window by pulling it from their browser, and shows it stopped when they lose it", async () => {
    const me = await host();
    const g = await guest(me.base, { invite: await invite(me) });
    const w = await welcomeOf(g);
    const bytes = randomBytes(1024 * 1024 + 5000);
    g.files.set("guestfile0000001", bytes);
    g.send({ t: "offer", id: "guestfile0000001", file: { name: "clip.mp4", size: bytes.length, mime: "video/mp4", ratio: 1.5, seconds: 12 } });
    const created = await eventOf(me, "message:created", (e) => e.message.id === "guestfile0000001");
    expect(created.message).toMatchObject({ chatId: guestChatId(w.guestId), attachment: { name: "clip.mp4", status: "live", streamed: true, ratio: 1.5, seconds: 12 } });

    // Read as any streamed file is, whole and by range: each range a pull over the guest's socket.
    const whole = await me.window.api("GET", routes.attachment("guestfile0000001"));
    expect(whole.status).toBe(200);
    expect(Buffer.from(await whole.arrayBuffer())).toEqual(bytes);
    const ranged = await fetch(me.base + routes.attachment("guestfile0000001"), { headers: { authorization: `Bearer ${me.window.token}`, range: "bytes=1048570-1048590" } });
    expect(ranged.status).toBe(206);
    expect(Buffer.from(await ranged.arrayBuffer())).toEqual(bytes.subarray(1048570, 1048591));
    // Every pull asked for whole 64 KB chunks, a megabyte at most.
    for (const p of g.frames.filter((f) => f.t === "pull")) {
      expect((p.start as number) % GUEST_CHUNK).toBe(0);
      expect((p.end as number) - (p.start as number) + 1).toBeLessThanOrEqual(1024 * 1024);
    }

    // Their page lost the file (a reload): it answers gone, and the window shows the stream off.
    g.files.delete("guestfile0000001");
    expect((await me.window.api("GET", routes.attachment("guestfile0000001"))).status).toBeGreaterThanOrEqual(400);
    await eventOf(me, "message:updated", (e) => e.message.id === "guestfile0000001" && !!e.message.attachment?.stopped);
    // Offered again: it carries on.
    g.files.set("guestfile0000001", bytes);
    g.send({ t: "offer", id: "guestfile0000001", file: { name: "clip.mp4", size: bytes.length, mime: "video/mp4" } });
    await eventOf(me, "message:updated", (e) => e.message.id === "guestfile0000001" && !e.message.attachment?.stopped);
    // Gone from the Wi-Fi: it can't be read until they're back.
    g.socket.close();
    await eventOf(me, "device:updated", (e) => e.device.id === w.guestId && !e.device.here);
    expect((await me.window.api("GET", routes.attachment("guestfile0000001"))).status).toBe(503);
  });

  // A guest changes or takes back only their own words, and only for as long as anyone in the app may (two days): the
  // host's messages, and anything older, stay exactly as said. What either side changes shows on the other at once.
  it("lets a guest edit and delete for everyone only their own recent messages, and shows the host's changes on their page", async () => {
    const me = await host();
    const g = await guest(me.base, { invite: await invite(me) });
    const w = await welcomeOf(g);
    const chatId = guestChatId(w.guestId);
    const latest = (id: string) => [...g.frames].reverse().find((f) => f.t === "msg" && (f.msg as Frame).id === id)?.msg as Frame | undefined;

    g.send({ t: "send", id: "guestmsg00000010", text: "helo" });
    await g.waitFor((f) => f.t === "msg" && (f.msg as Frame).id === "guestmsg00000010");
    // Their edit: the window shows it edited, and their page gets it back marked edited.
    g.send({ t: "edit", id: "guestmsg00000010", text: "hello" });
    const edited = await eventOf(me, "message:updated", (e) => e.message.id === "guestmsg00000010");
    expect(edited.message).toMatchObject({ text: "hello", senderId: w.guestId });
    expect(edited.message.editedAt).toBeGreaterThan(0);
    await until(() => latest("guestmsg00000010")?.text === "hello");
    expect(latest("guestmsg00000010")!.edited).toBe(edited.message.editedAt);

    // The host's message: a guest can neither edit it nor delete it; their page is shown it as it is.
    const res = await me.window.api("POST", routes.messages, { chatId, text: "from the host" });
    const hostMsg = (await res.json()) as Message;
    await g.waitFor((f) => f.t === "msg" && (f.msg as Frame).id === hostMsg.id);
    const before = g.frames.length;
    g.send({ t: "edit", id: hostMsg.id, text: "hijacked" });
    g.send({ t: "delete", id: hostMsg.id });
    await until(() => g.frames.slice(before).filter((f) => f.t === "msg").length >= 2);
    expect(me.contacts.message(hostMsg.id)).toMatchObject({ text: "from the host" });
    expect(me.contacts.message(hostMsg.id)?.deleted).toBeUndefined();

    // Older than two days: theirs all the same, but it stays as said.
    g.send({ t: "send", id: "guestmsg00000011", text: "long ago" });
    await g.waitFor((f) => f.t === "msg" && (f.msg as Frame).id === "guestmsg00000011");
    me.contacts.updateMessage({ ...me.contacts.message("guestmsg00000011")!, createdAt: Date.now() - 3 * 24 * 60 * 60 * 1000 });
    const mark = g.frames.length;
    g.send({ t: "edit", id: "guestmsg00000011", text: "rewritten" });
    g.send({ t: "delete", id: "guestmsg00000011" });
    await until(() => g.frames.slice(mark).filter((f) => f.t === "msg").length >= 2);
    expect(me.contacts.message("guestmsg00000011")).toMatchObject({ text: "long ago" });
    expect(me.contacts.message("guestmsg00000011")?.deleted).toBeUndefined();

    // Their delete for everyone: "This message was deleted" in the window and on their page.
    g.send({ t: "delete", id: "guestmsg00000010" });
    await eventOf(me, "message:deleted", (e) => e.messageId === "guestmsg00000010");
    expect(me.contacts.message("guestmsg00000010")).toMatchObject({ deleted: true });
    expect(me.contacts.message("guestmsg00000010")?.text).toBeUndefined();
    await until(() => latest("guestmsg00000010")?.deleted === true);
    expect(latest("guestmsg00000010")!.text).toBeUndefined();

    // The host's edit and delete for everyone reach the page live.
    expect((await me.window.api("PATCH", routes.message(hostMsg.id), { text: "from the host, edited" })).status).toBe(200);
    await until(() => latest(hostMsg.id)?.text === "from the host, edited" && typeof latest(hostMsg.id)?.edited === "number");
    expect((await me.window.api("DELETE", routes.message(hostMsg.id))).status).toBe(204);
    await until(() => latest(hostMsg.id)?.deleted === true);

    // A returning page's history keeps them as deleted, not gone.
    const back = await guest(me.base, { creds: { guestId: w.guestId, token: w.token, key: w.key! } });
    const history = (await welcomeOf(back)).history;
    expect(history.find((m) => m.id === "guestmsg00000010")).toMatchObject({ from: "guest", deleted: true });
    expect(history.find((m) => m.id === hostMsg.id)).toMatchObject({ from: "host", deleted: true });
  });

  it("stops reading a guest's file once they delete it for everyone", async () => {
    const me = await host();
    const g = await guest(me.base, { invite: await invite(me) });
    await welcomeOf(g);
    const bytes = randomBytes(200_000);
    g.files.set("guestfile0000002", bytes);
    g.send({ t: "offer", id: "guestfile0000002", file: { name: "notes.bin", size: bytes.length, mime: "application/octet-stream" } });
    await eventOf(me, "message:created", (e) => e.message.id === "guestfile0000002");
    expect((await me.window.api("GET", routes.attachment("guestfile0000002"))).status).toBe(200);
    g.send({ t: "delete", id: "guestfile0000002" });
    await eventOf(me, "message:deleted", (e) => e.messageId === "guestfile0000002");
    const pulls = g.frames.filter((f) => f.t === "pull").length;
    expect((await me.window.api("GET", routes.attachment("guestfile0000002"))).status).toBeGreaterThanOrEqual(400);
    // Not asked of their page again.
    expect(g.frames.filter((f) => f.t === "pull").length).toBe(pulls);
  });

  it("empties the guest's page when the chat is cleared, and ends it when they're removed", async () => {
    const me = await host();
    const g = await guest(me.base, { invite: await invite(me) });
    const w = await welcomeOf(g);
    g.send({ t: "send", id: "guestmsg00000004", text: "something" });
    await g.waitFor((f) => f.t === "msg");
    expect((await me.window.api("DELETE", routes.chat(guestChatId(w.guestId)))).status).toBeLessThan(300);
    await g.waitFor((f) => f.t === "cleared");

    expect((await me.window.api("POST", routes.guestRemove(w.guestId))).status).toBe(204);
    await g.waitFor((f) => f.t === "removed");
    expect(g.frames.find((f) => f.t === "removed")).toEqual({ t: "removed", host: { name: "Sayyam's Mac" } });
    await until(() => g.closed());
    await eventOf(me, "device:updated", (e) => e.device.id === w.guestId && !!e.device.removed);
    // Their saved link no longer works: they're told it's over, in plain, by their id alone.
    const back = await guest(me.base, { creds: { guestId: w.guestId, token: w.token, key: w.key! } });
    await back.waitFor((f) => f.t === "removed", back.plain);
    await until(() => back.closed());
  });

  // A browser that lost its saved login (storage cleared, Safari's 7-day wipe, another browser) comes back with only a
  // fresh invite. Only the owner may say it's someone from before: a QR seen over a shoulder must never be enough to
  // read a past guest's chat, and once handed over, the old login must stop working.
  it("asks the window who a browser with only an invite is, and a past guest picked carries on there with new secrets", async () => {
    const me = await host({ guestAskMs: 10_000 });
    const first = await guest(me.base, { invite: await invite(me), name: "Cousin" });
    const w = await welcomeOf(first);
    first.send({ t: "send", id: "guestmsg00000010", text: "from before" });
    await first.waitFor((f) => f.t === "msg");
    first.socket.close();
    await until(() => first.closed());
    await eventOf(me, "device:updated", (e) => e.device.id === w.guestId && !e.device.here);

    const again = await guest(me.base, { invite: await invite(me) });
    // The page waits, sealed, while the window is asked.
    expect(await again.waitFor((f) => f.t === "wait")).toEqual({ t: "wait", host: { name: "Sayyam's Mac" } });
    const { ask } = await eventOf(me, "guest:asking");
    expect(ask.past).toEqual([{ id: w.guestId, name: "Cousin", lastSeen: expect.any(Number) }]);
    expect(again.frames.some((f) => f.t === "welcome")).toBe(false);

    expect((await me.window.api("POST", routes.guestAnswer(ask.id), { guestId: w.guestId })).status).toBe(204);
    await eventOf(me, "guest:asked", (e) => e.askId === ask.id);
    const back = await welcomeOf(again);
    expect(back.guestId).toBe(w.guestId);
    expect(back.name).toBe("Cousin");
    expect(back.history).toMatchObject([{ id: "guestmsg00000010", text: "from before" }]);
    // New secrets for this browser alone.
    expect(back.key && unb64u(back.key).length).toBe(32);
    expect(back.key).not.toBe(w.key);
    expect(back.token).not.toBe(w.token);
    // Answered once: a second answer finds nothing to settle.
    expect((await me.window.api("POST", routes.guestAnswer(ask.id), {})).status).toBe(404);

    // The old browser's saved login no longer opens; the new one does.
    const old = await guest(me.base, { creds: { guestId: w.guestId, token: w.token, key: w.key! } });
    await old.waitFor((f) => f.t === "denied", old.plain);
    again.socket.close();
    await until(() => again.closed());
    const later = await guest(me.base, { creds: { guestId: w.guestId, token: back.token, key: back.key! } });
    expect((await welcomeOf(later)).guestId).toBe(w.guestId);
  });

  it("lets a browser with only an invite in as someone new when the window says so, or doesn't answer in time", async () => {
    const me = await host({ guestAskMs: 10_000 });
    const first = await guest(me.base, { invite: await invite(me), name: "Cousin" });
    const w = await welcomeOf(first);
    first.socket.close();
    await until(() => first.closed());
    await eventOf(me, "device:updated", (e) => e.device.id === w.guestId && !e.device.here);

    const stranger = await guest(me.base, { invite: await invite(me) });
    const { ask } = await eventOf(me, "guest:asking");
    // Only one of the guests asked about can be picked.
    expect((await me.window.api("POST", routes.guestAnswer(ask.id), { guestId: "f".repeat(32) })).status).toBe(404);
    expect((await me.window.api("POST", routes.guestAnswer(ask.id), {})).status).toBe(204);
    const fresh = await welcomeOf(stranger);
    expect(fresh.guestId).not.toBe(w.guestId);
    expect(fresh.history).toEqual([]);
    expect(fresh.key && unb64u(fresh.key).length).toBe(32);
    // Cousin's own login still works: nobody took their chat.
    const cousin = await guest(me.base, { creds: { guestId: w.guestId, token: w.token, key: w.key! } });
    expect((await welcomeOf(cousin)).guestId).toBe(w.guestId);

    // Unanswered: in as someone new once the wait is over.
    const quick = await host();
    const a = await guest(quick.base, { invite: await invite(quick) });
    const wa = await welcomeOf(a);
    a.socket.close();
    await until(() => a.closed());
    await eventOf(quick, "device:updated", (e) => e.device.id === wa.guestId && !e.device.here);
    const b = await guest(quick.base, { invite: await invite(quick) });
    await b.waitFor((f) => f.t === "wait");
    const { ask: unanswered } = await eventOf(quick, "guest:asking");
    await eventOf(quick, "guest:asked", (e) => e.askId === unanswered.id);
    const wb = await welcomeOf(b);
    expect(wb.guestId).not.toBe(wa.guestId);
    expect(wb.history).toEqual([]);
  });

  it("gives a browser elsewhere on the Wi-Fi the guest page, never the app (the old guest mode is off)", async () => {
    let fromHost = true;
    const other = await host({ isHost: () => fromHost });
    fromHost = false;
    // A browser elsewhere can't open the app any more: it's refused at hello and sent to the guest page.
    const socket = new WebSocket(other.base.replace("http", "ws") + "/api/v1/ws");
    sockets.push(socket);
    const said: Frame[] = [];
    socket.on("message", (raw) => said.push(JSON.parse(raw.toString())));
    await new Promise((r) => socket.once("open", r));
    socket.send(JSON.stringify({ type: "hello", protocolVersion: (await import("@landrop/protocol")).PROTOCOL_VERSION, name: "Browser", deviceId: randomBytes(16).toString("hex"), deviceSecret: randomBytes(32).toString("hex"), tabId: randomBytes(16).toString("hex") }));
    await until(() => said.some((e) => e.type === "error"));
    expect(said[0]).toMatchObject({ type: "error", message: "Scan the QR code on the computer to chat with it." });
    const page = await fetch(other.base + "/", { redirect: "manual" });
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe("/g");
    const guestPage = await fetch(other.base + "/g");
    expect(guestPage.status).toBe(200);
    expect(guestPage.headers.get("cache-control")).toBe("no-store");
    expect(await guestPage.text()).toContain("guest page");
  });
});


describe("what a guest can't do", () => {
  // A guest's offer may un-stop only their own file. The host's own stopped file must stay unreadable: re-offering its id
  // would otherwise make /g/file serve what the owner stopped sharing.
  it("refuses a guest re-offering the host's stopped file's id: it stays stopped and isn't served", async () => {
    const me = await host();
    const g = await guest(me.base, { invite: await invite(me) });
    const w = await welcomeOf(g);
    const bytes = randomBytes(5000);
    const path = join(me.dataDir, "mine.bin");
    await writeFile(path, bytes);
    const res = await me.window.api("POST", routes.messages, { chatId: guestChatId(w.guestId), attachment: { name: "mine.bin", size: bytes.length, mimeType: "application/octet-stream", live: true, path } });
    const sent = (await res.json()) as Message;
    await g.waitFor((f) => f.t === "msg" && (f.msg as Frame).id === sent.id);
    const url = `${me.base}/g/file/${sent.id}`;
    expect((await fetch(url, { headers: { "x-airvite-ticket": w.ticket } })).status).toBe(200);
    // The owner stops sharing it.
    const kept = me.contacts.message(sent.id)!;
    expect(kept.attachment?.streamed).toBe(true);
    me.contacts.updateMessage({ ...kept, attachment: { ...kept.attachment!, stopped: true } });
    expect((await fetch(url, { headers: { "x-airvite-ticket": w.ticket } })).status).toBe(404);

    g.send({ t: "offer", id: sent.id, file: { name: "mine.bin", size: bytes.length, mime: "application/octet-stream" } });
    // The page is shown the message as the host has it (the host's), and nothing changes.
    await g.waitFor((f) => f.t === "msg" && (f.msg as Frame).id === sent.id && g.frames.filter((x) => x.t === "msg" && (x.msg as Frame).id === sent.id).length >= 2);
    expect(me.contacts.message(sent.id)?.attachment?.stopped).toBe(true);
    expect(me.contacts.message(sent.id)?.senderId).toBe("self");
    expect((await fetch(url, { headers: { "x-airvite-ticket": w.ticket } })).status).toBe(404);
    // The rule itself: only the guest's own stopped file, never the host's (here its status also keeps it safe).
    const stopped = me.contacts.message(sent.id)!;
    expect(mayResume(stopped, guestChatId(w.guestId), w.guestId, bytes.length)).toBe(false);
    const theirs = { ...stopped, senderId: w.guestId };
    expect(mayResume(theirs, guestChatId(w.guestId), w.guestId, bytes.length)).toBe(true);
    expect(mayResume({ ...theirs, deleted: true }, guestChatId(w.guestId), w.guestId, bytes.length)).toBe(false);
  });

  // One page in a loop mustn't flood the developer's issues: a few an hour, a day's worth at most.
  it("files at most a few developer reports an hour from one guest", async () => {
    const filed: string[] = [];
    const issues: GuestIssues = { file: async (title) => (filed.push(title), `issue${filed.length}`), get: () => undefined, shot: async () => undefined };
    const me = await host({ guestIssues: issues });
    const g = await guest(me.base, { invite: await invite(me) });
    await welcomeOf(g);
    for (let i = 0; i < REPORTS_PER_HOUR + 3; i++) g.send({ t: "report", text: `report ${i}` });
    await until(() => g.frames.filter((f) => f.t === "reported").length === REPORTS_PER_HOUR);
    await new Promise((r) => setTimeout(r, 200));
    expect(filed).toHaveLength(REPORTS_PER_HOUR);
    // And the day's cap holds when spread over hours.
    const hour = 3_600_000;
    const now = 100 * hour;
    expect(reportAllowed(Array.from({ length: 19 }, (_, i) => now - (i + 1) * hour), now)).toBe(true);
    expect(reportAllowed(Array.from({ length: 20 }, (_, i) => now - (i + 1) * hour + 1), now)).toBe(false);
    expect(reportAllowed([now - 25 * hour], now)).toBe(true);
  });

  // A guest list that can't be read must never be written over: that would forget every guest (and their keys) at once.
  it("lets nobody join while the guest list can't be read, and never writes over it", async () => {
    const me = await host();
    const a = await guest(me.base, { invite: await invite(me) });
    const w = await welcomeOf(a);
    a.socket.close();
    await until(() => a.closed());
    const broken = '[{"id":"' + w.guestId + '", cut off';
    me.contacts.setSetting("hosted_guests", broken);
    const b = await guest(me.base, { invite: await invite(me) });
    await b.waitFor((f) => f.t === "denied", b.plain);
    expect(b.plain[0]).toEqual({ t: "denied", why: "This computer can't read its guest list right now, so nobody can join. Try again later." });
    const back = await guest(me.base, { creds: { guestId: w.guestId, token: w.token, key: w.key! } });
    await back.waitFor((f) => f.t === "denied", back.plain);
    expect(me.contacts.setting("hosted_guests")).toBe(broken);
    expect(me.contacts.setting("hosted_guests_unreadable")).toBe(broken);
  });

  // A QR holder opening many tabs mustn't pile questions on the owner: past MAX_ASKS at once, a joiner is someone new.
  it("asks the window about at most a few joining browsers at once; the rest join as someone new", async () => {
    const me = await host({ guestAskMs: 10_000 });
    const first = await guest(me.base, { invite: await invite(me) });
    await welcomeOf(first);
    first.socket.close();
    await until(() => first.closed());
    const inv = await invite(me);
    const waiting = [];
    for (let i = 0; i < MAX_ASKS; i++) {
      const j = await guest(me.base, { invite: inv });
      await j.waitFor((f) => f.t === "wait");
      waiting.push(j);
    }
    const extra = await guest(me.base, { invite: inv });
    const w = await welcomeOf(extra);
    expect(extra.frames.some((f) => f.t === "wait")).toBe(false);
    expect(w.history).toEqual([]);
    for (const j of waiting) expect(j.frames.some((f) => f.t === "welcome")).toBe(false);
  });
});
