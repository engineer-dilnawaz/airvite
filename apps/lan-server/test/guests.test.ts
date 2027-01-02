import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { GUEST_INVITE_MS, GUEST_PLAIN_MIN_BYTES, GUEST_PLAIN_MS, GUEST_RETURN_MS, guestChatId, routes, SHARE_MAX_FILES, SHARE_MAX_PENDING, type GuestInvite, type Message, type ServerEvent, type ShareDetail } from "@landrop/protocol";
import { agree, b64u, BodyOpener, bodyKey, ephemeral, FrameCipher, GUEST_CHUNK, nonceOf, open as openSealed, seal, sealBody, sessionKeys, unb64u } from "@landrop/protocol/guest-crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { guestName, keptInvites, MAX_ASKS, MAX_INVITES, parsedInvites, mayResume, passHash, sealedPass, siteLink, whoJoins, RENAMES_PER_MINUTE, renameRefusal, REPORTS_PER_HOUR, reportAllowed, sealWhole, type GuestIssues, type HostedGuest } from "../src/guests.js";
import { connect, laptop, type Laptop } from "./peers.js";
import { browserName, setUpShares, shareDecision, ShareStore, viewerTitle } from "../src/shares.js";
import { DatabaseSync } from "node:sqlite";

// The laptop hosts browser guests exactly as the Android app does (core/Guests.kt): these speak the guest page's wire
// (docs/superpowers/specs/2026-12-27-guest-v0-contract.md) from outside, with the page's own crypto, so a laptop that
// drifted from the phone's wire, or let one guest read another's chat, fails here.

const passVectors = JSON.parse(readFileSync(new URL("../../../packages/protocol/fixtures/guest-pass-vectors.json", import.meta.url), "utf8"));
/** A pass sealed to a host's identity key as the site's hop page seals it (apps/site/lib/guest-hop.ts sealPass). */
function sealPass(hostKey: string, what: { p: string; h: string; i: string }): string {
  const eph = createECDH("prime256v1");
  eph.generateKeys();
  const G = Buffer.from(hostKey, "base64url");
  const E = eph.getPublicKey();
  const key = Buffer.from(hkdfSync("sha256", eph.computeSecret(G), Buffer.concat([E, G]), "airvite-guest-pass/1 seal", 32));
  const c = createCipheriv("aes-256-gcm", key, Buffer.alloc(12));
  return Buffer.concat([E, c.update(JSON.stringify(what), "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
}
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
  const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", dir, "home", { ownUrls: (port) => [`http://127.0.0.1:${port}`], guestPage: page, ...options });
  open.push(me);
  return me;
}
async function invite(me: Laptop) {
  const res = await me.window.api("POST", routes.guestInvite);
  expect(res.status).toBe(200);
  const { url, direct } = (await res.json()) as GuestInvite;
  const hash = new URLSearchParams(new URL(direct).hash.slice(1));
  return { url, direct, i: hash.get("i")!, k: unb64u(hash.get("k")!), g: new URLSearchParams(new URL(url).hash.slice(1)).get("g")!, h: new URL(direct).host };
}

type Frame = Record<string, unknown>;
/** A browser on the guest page, speaking its wire with its crypto. */
async function guest(base: string, join: { invite?: { i: string; k: Uint8Array }; pass?: string; creds?: { guestId: string; token: string; key: string }; name?: string; ua?: string; hello?: Frame }) {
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
  const box = out.sealJson({ t: "box", ua: join.ua ?? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", ...(join.name && { name: join.name }), ...(join.creds && { token: join.creds.token }), ...(join.pass && { pass: join.pass }) });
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
    expect(inv.direct).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/g#i=[A-Za-z0-9_-]+&k=[A-Za-z0-9_-]{43}$/);
    // The QR goes through the site for the guest's pass, carrying the same invite after `#` only, and this laptop's name
    // for the site to label the saved chat with.
    expect(inv.url).toBe(`https://airvite.vercel.app/g#h=${new URL(inv.direct).host}&${inv.direct.split("#")[1]}&g=${inv.g}&n=Sayyam's%20Mac`);
    expect(unb64u(inv.g).length).toBe(65);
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
    // The first guest has gone, so the window is asked who this is: someone new.
    const { ask } = await eventOf(me, "guest:asking");
    expect((await me.window.api("POST", routes.guestAnswer(ask.id), {})).status).toBe(204);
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
    // They stop sharing it from their page: the window shows the stream off at once and nothing more is read, though the
    // page still has the file; offered again, it carries on.
    g.send({ t: "stop", id: "guestfile0000001" });
    await eventOf(me, "message:updated", (e) => e.message.id === "guestfile0000001" && !!e.message.attachment?.stopped);
    expect((await me.window.api("GET", routes.attachment("guestfile0000001"))).status).toBe(410);
    g.send({ t: "offer", id: "guestfile0000001", file: { name: "clip.mp4", size: bytes.length, mime: "video/mp4" } });
    await eventOf(me, "message:updated", (e) => e.message.id === "guestfile0000001" && !e.message.attachment?.stopped);
    // Gone from the Wi-Fi: it can't be read until they're back.
    g.socket.close();
    await eventOf(me, "device:updated", (e) => e.device.id === w.guestId && !e.device.here);
    expect((await me.window.api("GET", routes.attachment("guestfile0000001"))).status).toBe(503);
  });

  // A guest changes or takes back only their own words, and only for as long as anyone in the app may (two days): the
  // host's messages, and anything older, stay exactly as said. What either side changes shows on the other at once.
  it("lets a guest edit their own messages any time and delete them for everyone within two days, and shows the host's changes on their page", async () => {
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

    // Older than two days: its words can still be edited, as in the app, but it can't be deleted for everyone.
    g.send({ t: "send", id: "guestmsg00000011", text: "long ago" });
    await g.waitFor((f) => f.t === "msg" && (f.msg as Frame).id === "guestmsg00000011");
    me.contacts.updateMessage({ ...me.contacts.message("guestmsg00000011")!, createdAt: Date.now() - 3 * 24 * 60 * 60 * 1000 });
    const mark = g.frames.length;
    g.send({ t: "edit", id: "guestmsg00000011", text: "rewritten" });
    g.send({ t: "delete", id: "guestmsg00000011" });
    await until(() => g.frames.slice(mark).filter((f) => f.t === "msg").length >= 2);
    expect(me.contacts.message("guestmsg00000011")).toMatchObject({ text: "rewritten" });
    expect(me.contacts.message("guestmsg00000011")?.deleted).toBeUndefined();
    expect(latest("guestmsg00000011")).toMatchObject({ text: "rewritten" });
    expect(latest("guestmsg00000011")!.deleted).toBeUndefined();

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
    const me = await host();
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

  // A guest's pass (from the site's cookie, per browser and per host, sealed by the site to this host's identity key with
  // the address and invite it's for) is how a browser that lost its saved login (Safari's 7-day wipe, the host's address
  // changed) gets its chat back without the owner being asked. It still needs a live invite, a removed guest's pass is
  // forgotten, and a pass no one has is someone new, never a past guest's chat.
  it("lets a browser back in by its guest pass without asking, and a new pass in as someone new", async () => {
    const me = await host();
    const pass = b64u(randomBytes(32));
    const sealedFor = (inv: Awaited<ReturnType<typeof invite>>, p = pass) => sealPass(inv.g, { p, h: inv.h, i: inv.i });
    const inv1 = await invite(me);
    const first = await guest(me.base, { invite: inv1, name: "Cousin", pass: sealedFor(inv1) });
    const w = await welcomeOf(first);
    first.send({ t: "send", id: "guestmsg00000020", text: "from before" });
    await first.waitFor((f) => f.t === "msg");
    first.socket.close();
    await until(() => first.closed());
    await eventOf(me, "device:updated", (e) => e.device.id === w.guestId && !e.device.here);

    // Saved login gone, same browser (same pass): straight back in, new secrets, no question.
    const inv2 = await invite(me);
    const again = await guest(me.base, { invite: inv2, pass: sealedFor(inv2) });
    const back = await welcomeOf(again);
    expect(again.frames.some((f) => f.t === "wait")).toBe(false);
    expect(back).toMatchObject({ guestId: w.guestId, name: "Cousin", history: [{ id: "guestmsg00000020" }] });
    expect(back.key).not.toBe(w.key);
    // The old login stops opening, as when the owner picks a past guest.
    const old = await guest(me.base, { creds: { guestId: w.guestId, token: w.token, key: w.key! } });
    await old.waitFor((f) => f.t === "denied", old.plain);

    // Another browser's pass: someone new at once, since the only past guest is known by a pass already.
    again.socket.close();
    await until(() => again.closed());
    const inv3 = await invite(me);
    const other = await guest(me.base, { invite: inv3, pass: sealedFor(inv3, b64u(randomBytes(32))) });
    const fresh = await welcomeOf(other);
    expect(other.frames.some((f) => f.t === "wait")).toBe(false);
    expect(fresh.guestId).not.toBe(w.guestId);
    expect(fresh.history).toEqual([]);

    // A pass alone with an expired or unknown invite opens nothing.
    const noInvite = await guest(me.base, { invite: { i: "nosuchinvite", k: randomBytes(32) }, pass: sealedFor(inv3) });
    await noInvite.waitFor((f) => f.t === "denied", noInvite.plain);

    // Removed: their pass is forgotten, so the same browser comes back as a stranger, never into the old chat.
    expect((await me.window.api("POST", routes.guestRemove(w.guestId))).status).toBe(204);
    other.socket.close();
    await until(() => other.closed());
    const inv4 = await invite(me);
    const removed = await guest(me.base, { invite: inv4, pass: sealedFor(inv4) });
    const stranger = await welcomeOf(removed);
    expect(removed.frames.some((f) => f.t === "wait")).toBe(false);
    expect(stranger.guestId).not.toBe(w.guestId);
    expect(stranger.history).toEqual([]);
  });

  // A QR seen once may be reused for 10 minutes by anyone in the room; after that a stranger who photographed it must not
  // get in (nor make the owner answer a question), but the guest who joined with it, whose browser lost its login, may
  // come back by their pass for 30 days, across a restart of this laptop, and never after.
  it("lets a known guest back in on an invite past its ten minutes by their pass, for 30 days and after a restart, and nobody else", async () => {
    let me = await host();
    const pass = b64u(randomBytes(32));
    const inv = await invite(me);
    const sealedFor = (h: string, p = pass) => sealPass(inv.g, { p, h, i: inv.i });
    const first = await guest(me.base, { invite: inv, name: "Cousin", pass: sealedFor(inv.h) });
    const w = await welcomeOf(first);
    first.socket.close();
    await until(() => first.closed());
    await eventOf(me, "device:updated", (e) => e.device.id === w.guestId && !e.device.here);

    const real = Date.now.bind(Date);
    let later = vi.spyOn(Date, "now").mockImplementation(() => real() + GUEST_INVITE_MS + 60_000);
    try {
      const refused = async (join: Parameters<typeof guest>[1]) => {
        const g = await guest(me.base, join);
        await g.waitFor((f) => f.t === "denied", g.plain);
        expect(g.plain.find((f) => f.t === "denied")!.why).toBe("This invite has expired. Ask for a new QR code.");
        expect(g.frames.some((f) => f.t === "wait")).toBe(false);
      };
      // A stranger's pass, or none: expired as before, and the owner isn't asked even though a past guest exists.
      await refused({ invite: inv, pass: sealedFor(inv.h, b64u(randomBytes(32))) });
      await refused({ invite: inv });
      // The guest it knows by that pass: back into their own chat.
      const back = await guest(me.base, { invite: inv, pass: sealedFor(inv.h) });
      expect((await welcomeOf(back)).guestId).toBe(w.guestId);
      back.socket.close();
      await until(() => back.closed());

      // Restarted: the invite's key was kept, so the same guest still gets back in (sealed for the address it now has).
      open.splice(open.indexOf(me), 1);
      await me.close();
      me = await laptop(fakeDiscovery.bus(), me.name, me.dataDir, "home", { ownUrls: (port) => [`http://127.0.0.1:${port}`], guestPage: join(me.dataDir, "guest.html") });
      open.push(me);
      const h = new URL(me.base).host;
      const again = await guest(me.base, { invite: inv, pass: sealedFor(h) });
      expect((await welcomeOf(again)).guestId).toBe(w.guestId);
      again.socket.close();
      await until(() => again.closed());

      // Past 30 days the key is gone: even the guest it knows needs a fresh QR.
      later.mockRestore();
      later = vi.spyOn(Date, "now").mockImplementation(() => real() + GUEST_RETURN_MS + 60_000);
      await refused({ invite: inv, pass: sealedFor(h) });
    } finally {
      later.mockRestore();
    }
  });

  // A link made with someone else's address `h` sends the victim's browser (and its sealed pass) to that someone's page,
  // who may pass it on to the real host with a QR they saw. The host must take a pass only when it was sealed to its own
  // key for its own address and for the invite joining; otherwise the join is as one without a pass (the owner is asked).
  it("ignores a pass sealed for another address, another invite, or another host's key", async () => {
    const me = await host();
    const pass = b64u(randomBytes(32));
    const inv1 = await invite(me);
    const first = await guest(me.base, { invite: inv1, name: "Cousin", pass: sealPass(inv1.g, { p: pass, h: inv1.h, i: inv1.i }) });
    const w = await welcomeOf(first);
    first.socket.close();
    await until(() => first.closed());
    await eventOf(me, "device:updated", (e) => e.device.id === w.guestId && !e.device.here);

    const otherKey = createECDH("prime256v1");
    otherKey.generateKeys();
    const inv = await invite(me);
    const forged = [
      sealPass(inv.g, { p: pass, h: "192.168.9.9:4545", i: inv.i }),
      sealPass(inv.g, { p: pass, h: inv.h, i: inv1.i }),
      sealPass(otherKey.getPublicKey().toString("base64url"), { p: pass, h: inv.h, i: inv.i }),
      pass,
    ];
    for (const sealed of forged) {
      const relayed = await guest(me.base, { invite: inv, pass: sealed });
      // Not let in as Cousin: the owner is asked, as for a browser that brought no pass.
      expect(await relayed.waitFor((f) => f.t === "wait")).toEqual({ t: "wait", host: { name: "Sayyam's Mac" } });
      expect(relayed.frames.some((f) => f.t === "welcome")).toBe(false);
      relayed.socket.close();
      await until(() => relayed.closed());
      await eventOf(me, "guest:asked");
    }
  });

  it("lets a browser with only an invite in as someone new when the window says so", async () => {
    const me = await host();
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

  });

  // Only the owner's answer decides who a joining browser is: no clock may hand it a chat (or make it someone new)
  // behind their back, and a window opened later (the first closed, or reloaded) is asked the same open question.
  it("keeps a browser with only an invite waiting until the window answers, asking a window opened later too", async () => {
    const me = await host();
    const a = await guest(me.base, { invite: await invite(me), name: "Cousin" });
    const wa = await welcomeOf(a);
    a.socket.close();
    await until(() => a.closed());
    await eventOf(me, "device:updated", (e) => e.device.id === wa.guestId && !e.device.here);

    const b = await guest(me.base, { invite: await invite(me) });
    await b.waitFor((f) => f.t === "wait");
    const { ask } = await eventOf(me, "guest:asking");
    // Well past the old minute's worth of a short wait: still waiting, nothing settled.
    await new Promise((r) => setTimeout(r, 500));
    expect(b.frames.some((f) => f.t === "welcome")).toBe(false);
    expect(me.window.events.some((e) => e.type === "guest:asked")).toBe(false);

    const later = await connect(me.base, "Sayyam's Mac");
    try {
      const again = await later.waitFor("guest:asking", (e) => e.ask.id === ask.id);
      expect(again.ask.past).toEqual([{ id: wa.guestId, name: "Cousin", lastSeen: expect.any(Number) }]);
    } finally {
      later.close();
    }
    expect((await me.window.api("POST", routes.guestAnswer(ask.id), { guestId: wa.guestId })).status).toBe(204);
    expect((await welcomeOf(b)).guestId).toBe(wa.guestId);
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
    const me = await host();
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

describe("a guest renaming themselves", () => {
  // The host is the truth for a guest's name: the window, their later messages and their next welcome all follow it,
  // and an untrusted page can't take another guest's name or rename in a loop.
  it("keeps a new name for the window, later messages and the next welcome, and refuses another guest's", async () => {
    const me = await host();
    const cousin = await guest(me.base, { invite: await invite(me), name: "Cousin" });
    await welcomeOf(cousin);
    const g = await guest(me.base, { invite: await invite(me) });
    const w = await welcomeOf(g);

    // Taken by the other guest, in any case: refused in words the page toasts, keeping the name it has.
    g.send({ t: "rename", name: "  cousin " });
    const refused = await g.waitFor((f) => f.t === "name");
    expect(refused).toEqual({ t: "name", name: "iPhone guest", why: "Someone here is already called “cousin”. Pick another name." });

    g.send({ t: "rename", name: "  Aunt May\n" });
    await g.waitFor((f) => f.t === "name" && f.name === "Aunt May" && !f.why);
    await eventOf(me, "device:updated", (e) => e.device.id === w.guestId && e.device.name === "Aunt May");
    g.send({ t: "send", id: "guestmsg00000100", text: "it's me" });
    const created = await eventOf(me, "message:created", (e) => e.message.id === "guestmsg00000100");
    expect(created.message.senderName).toBe("Aunt May");

    g.socket.close();
    await until(() => g.closed());
    const back = await guest(me.base, { creds: { guestId: w.guestId, token: w.token, key: w.key! } });
    expect((await welcomeOf(back)).name).toBe("Aunt May");
  });

  it("refuses an empty or too long name, and more than a few renames a minute", async () => {
    const me = await host();
    const g = await guest(me.base, { invite: await invite(me) });
    await welcomeOf(g);
    g.send({ t: "rename", name: "   " });
    await g.waitFor((f) => f.t === "name" && f.why === "Your name can't be empty.");
    g.send({ t: "rename", name: "x".repeat(65) });
    await g.waitFor((f) => f.t === "name" && f.why === "Your name can be at most 64 characters.");
    // Two tries used; the rest of the minute's allowance renames, and the next is refused.
    for (let i = 2; i < RENAMES_PER_MINUTE; i++) g.send({ t: "rename", name: `Name ${i}` });
    g.send({ t: "rename", name: "One too many" });
    await g.waitFor((f) => f.t === "name" && f.why === "You've changed your name a lot. Try again in a minute.");
    const last = g.frames.filter((f) => f.t === "name").at(-1)!;
    expect(last.name).toBe(`Name ${RENAMES_PER_MINUTE - 1}`);

    // The rule itself: a minute on, renames are allowed again; removed guests' names are free.
    const now = 10 * 60_000;
    const all: HostedGuest[] = [{ id: "a", token: "", key: "", name: "Bea", ua: "", lastSeen: 0, removed: true }];
    expect(renameRefusal(all, "b", "bea", Array.from({ length: RENAMES_PER_MINUTE }, () => now - 60_000), now)).toBeUndefined();
    expect(guestName("\u0007 Al\u0000i \t")).toBe("Ali");
  });
});

describe("plain links for saving a big file on an iPhone", () => {
  // The one way a host's file leaves unencrypted: so it must be asked for over the sealed socket, work once, soon,
  // only while the connection that asked lasts, for that file in that guest's chat, and only for files too big to
  // open on the phone. A link that outlives any of these is a plain copy of the owner's file for anyone on the Wi-Fi.
  async function bigFile(me: Laptop, guestId: string, name: string, size: number) {
    const path = join(me.dataDir, name);
    await writeFile(path, "");
    await truncate(path, size); // sparse: no half a gigabyte written
    const res = await me.window.api("POST", routes.messages, { chatId: guestChatId(guestId), attachment: { name, size, mimeType: "video/mp4", live: true, path } });
    expect(res.status).toBe(201);
    return (await res.json()) as Message;
  }
  const ask = async (g: Awaited<ReturnType<typeof guest>>, id: string) => {
    const before = g.frames.length;
    g.send({ t: "plain", id });
    await until(() => g.frames.slice(before).some((f) => f.t === "plain" && f.id === id));
    return g.frames.slice(before).find((f) => f.t === "plain" && f.id === id)! as { token?: string; why?: string };
  };
  const fetchPlain = async (me: Laptop, token: string) => {
    const res = await fetch(`${me.base}/g/plain/${token}`);
    await res.body?.cancel();
    return res;
  };

  it("gives a one-use link to a big file, plain, as a download, and never a second time", async () => {
    const me = await host();
    const g = await guest(me.base, { invite: await invite(me) });
    const w = await welcomeOf(g);
    const sent = await bigFile(me, w.guestId, "Holiday \u00e9t\u00e9.mp4", GUEST_PLAIN_MIN_BYTES);
    const { token } = await ask(g, sent.id);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const res = await fetchPlain(me, token!);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="Holiday _t_.mp4"; filename*=UTF-8''${encodeURIComponent("Holiday \u00e9t\u00e9.mp4")}`);
    expect(Number(res.headers.get("content-length"))).toBe(GUEST_PLAIN_MIN_BYTES);
    // Used: gone.
    expect((await fetchPlain(me, token!)).status).toBe(404);
    expect((await fetchPlain(me, "made-up")).status).toBe(404);
  });

  it("refuses a small file, another guest's file, a link past its minute, and one whose connection ended", async () => {
    const me = await host();
    const a = await guest(me.base, { invite: await invite(me) });
    const wa = await welcomeOf(a);
    const b = await guest(me.base, { invite: await invite(me), ua: "Mozilla/5.0 (Linux; Android 15)" });
    const wb = await welcomeOf(b);
    // Below the limit it opens sealed in the page: no plain link for it.
    const small = await bigFile(me, wa.guestId, "small.mp4", GUEST_PLAIN_MIN_BYTES - 1);
    expect(await ask(a, small.id)).toEqual(expect.objectContaining({ why: expect.any(String) }));
    expect((await ask(a, small.id)).token).toBeUndefined();
    // Another guest can't get a link to a file in someone else's chat.
    const big = await bigFile(me, wa.guestId, "big.mp4", GUEST_PLAIN_MIN_BYTES);
    expect((await ask(b, big.id)).token).toBeUndefined();

    // Past GUEST_PLAIN_MS: refused, even unused.
    const late = (await ask(a, big.id)).token!;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + GUEST_PLAIN_MS + 1000);
      expect((await fetchPlain(me, late)).status).toBe(404);
    } finally {
      vi.useRealTimers();
    }

    // The connection that asked ends: its links die with it.
    const orphan = (await ask(a, big.id)).token!;
    a.socket.close();
    await until(() => a.closed());
    await until(() => true, 50);
    expect((await fetchPlain(me, orphan)).status).toBe(404);
    expect(wb.guestId).not.toBe(wa.guestId);
  });
});

describe("guest passes on the laptop", () => {
  const g = (id: string, extra: Partial<HostedGuest> = {}): HostedGuest => ({ id, token: "t", key: "k", name: id, ua: "", lastSeen: 1, ...extra });
  const nobody = () => false;

  // Only a hash is kept: the pass itself is a bearer secret and must not sit in the host's storage.
  it("keeps a pass as its hash, and only a pass of the right shape", () => {
    const pass = b64u(randomBytes(32));
    expect(passHash(pass)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(passHash(pass)).not.toBe(pass);
    expect(passHash(pass)).toBe(passHash(pass));
    expect(passHash("short")).toBeUndefined();
    expect(passHash(42)).toBeUndefined();
  });

  it("lets a known pass straight in, never a removed guest's, and asks only about guests without one", () => {
    const all = [g("a", { pass: "P1" }), g("b"), g("c", { pass: "P3", removed: true, key: "", token: "" })];
    expect(whoJoins(all, "P1", nobody, 0)).toEqual({ known: "a", ask: [] });
    expect(whoJoins(all, "P3", nobody, 0).known).toBeUndefined();
    // A new pass: only "b" (no pass yet, so maybe this browser before it had one) is asked about.
    expect(whoJoins(all, "P9", nobody, 0).ask.map((x) => x.id)).toEqual(["b"]);
    // No pass (no internet at the join): every past guest, as before.
    expect(whoJoins(all, undefined, nobody, 0).ask.map((x) => x.id).sort()).toEqual(["a", "b"]);
    // Too many asks open: someone new.
    expect(whoJoins(all, "P9", nobody, MAX_ASKS)).toEqual({ ask: [] });
  });

  it("makes the site link from the direct one and this host's identity key alone", () => {
    const direct = `http://192.168.0.5:4545/g#i=${"A".repeat(22)}&k=${"B".repeat(43)}`;
    expect(siteLink(direct, "G".repeat(87))).toBe(`https://airvite.vercel.app/g#h=192.168.0.5:4545&i=${"A".repeat(22)}&k=${"B".repeat(43)}&g=${"G".repeat(87)}`);
    expect(siteLink("http://192.168.0.5:4545/elsewhere", "G".repeat(87))).toBeUndefined();
  });

  // Kept invite keys are secrets on disk: they must age out after 30 days and never pile up past a fixed count, and a
  // damaged list must cost only known guests' returns, never a crash or a refused fresh invite.
  it("keeps invites only for 30 days, at most MAX_INVITES of the newest, and reads a damaged list as none", () => {
    const now = 10 * GUEST_RETURN_MS;
    const j = (n: number, at: number) => ({ id: `id${n}`, key: "k", at, until: at + GUEST_INVITE_MS });
    expect(keptInvites([j(1, now - GUEST_RETURN_MS), j(2, now - GUEST_RETURN_MS + 1)], now).map((x) => x.id)).toEqual(["id2"]);
    const many = Array.from({ length: MAX_INVITES + 5 }, (_, n) => j(n, now - n));
    const kept = keptInvites(many, now);
    expect(kept.length).toBe(MAX_INVITES);
    expect(kept[0]!.id).toBe("id0");
    expect(parsedInvites(JSON.stringify(kept))).toEqual(kept);
    expect(parsedInvites("{not json")).toEqual([]);
    expect(parsedInvites(JSON.stringify([{ id: 1 }, null, j(7, now)]))).toEqual([j(7, now)]);
    expect(parsedInvites(undefined)).toEqual([]);
  });

  it("names the host in the site link as n, its first 40 characters encoded, and never throws on a broken name", () => {
    const direct = `http://192.168.0.5:4545/g#i=${"A".repeat(22)}&k=${"B".repeat(43)}`;
    const n = (name: string) => new URLSearchParams(new URL(siteLink(direct, "G", name)!).hash.slice(1)).get("n");
    expect(n("Sayyam's Mac & co")).toBe("Sayyam's Mac & co");
    expect(n("x".repeat(50))).toBe("x".repeat(40));
    expect(n("\ud800 Mac")).toBe(" Mac");
    expect(siteLink(direct, "G", "")).toBe(siteLink(direct, "G"));
  });

  // The site seals with WebCrypto and the phone opens with its platform crypto: all three must agree byte for byte.
  it("opens the shared sealed-pass vector, and only for its own address and invite", () => {
    const secret = Buffer.from(passVectors.hostSecret, "hex");
    const pub = Buffer.from(passVectors.hostPub, "base64url");
    const { p, h, i } = JSON.parse(passVectors.plain);
    expect(sealedPass(passVectors.sealed, secret, pub, i, [h])).toBe(passHash(p));
    expect(sealedPass(passVectors.sealed, secret, pub, i, ["192.168.0.6:4545"])).toBeUndefined();
    expect(sealedPass(passVectors.sealed, secret, pub, "B".repeat(22), [h])).toBeUndefined();
    expect(sealedPass(passVectors.sealed.slice(0, -2) + "AA", secret, pub, i, [h])).toBeUndefined();
    expect(sealedPass(p, secret, pub, i, [h])).toBeUndefined();
  });
});

// Share links ride the guest channel (contract, "Share links"): a viewer's hello carries `s` (the share id) and its box is
// sealed with the share key from the link. These speak that wire from outside, so a host that let one share's viewer read
// another's files, ignored a Reject, or kept serving a stopped link fails here.
describe("share links", () => {
  /** A share made in the window, with its links' parts. */
  async function share(me: Laptop, body: { files?: { path: string; folder?: string }[]; text?: string; private?: boolean; expiry?: number | null }) {
    const res = await me.window.api("POST", routes.shares, { files: [], text: "", private: false, expiry: 24 * 3600_000, ...body });
    expect(res.status).toBe(200);
    const detail = (await res.json()) as ShareDetail;
    const hash = new URLSearchParams(new URL(detail.direct!).hash.slice(1));
    const site = new URLSearchParams(new URL(detail.url!).hash.slice(1));
    return { detail, s: hash.get("s")!, k: unb64u(hash.get("k")!), g: site.get("g")!, h: site.get("h")! };
  }
  /** A browser opening a share link: the guest page's hello with `s` in place of `i`, sealed with the share key. */
  const viewer = (me: Laptop, sh: { s: string; k: Uint8Array }, join: { name?: string; pass?: string; ua?: string } = {}) =>
    guest(me.base, { invite: { i: "", k: sh.k }, ...join, hello: { i: undefined, s: sh.s } });
  const file = async (me: Laptop, name: string, bytes: Buffer) => {
    const path = join(me.dataDir, name);
    await writeFile(path, bytes);
    return path;
  };

  it("shows a public link to anyone with it, counts the view, and serves its files sealed for that connection only", async () => {
    const me = await host();
    const bytes = randomBytes(GUEST_CHUNK + 777);
    const sh = await share(me, { files: [{ path: await file(me, "notes.bin", bytes) }], text: "Slides from today" });
    // The QR goes through the site for the pass; the offline code comes straight here. The key only ever after `#`.
    expect(sh.detail.url).toBe(`https://airvite.vercel.app/s#h=${sh.h}&s=${sh.s}&k=${b64u(sh.k)}&g=${sh.g}`);
    expect(sh.detail.direct).toBe(`http://${sh.h}/g#s=${sh.s}&k=${b64u(sh.k)}`);
    const v = await viewer(me, sh);
    const shared = (await v.waitFor((f) => f.t === "shared")) as { ticket: string; fileKey: string; host: { name: string }; share: { id: string; text: string; files: { id: string; name: string; size: number }[]; private: boolean } };
    expect(shared.host.name).toBe("Sayyam's Mac");
    expect(shared.share).toMatchObject({ id: sh.s, text: "Slides from today", private: false, files: [{ name: "notes.bin", size: bytes.length }] });
    // Where the file is on this computer never reaches the page.
    expect(JSON.stringify(shared)).not.toContain(me.dataDir);
    await eventOf(me, "share:updated", (e) => e.share.id === sh.s && e.share.views === 1);

    const url = `${me.base}/g/file/${shared.share.files[0]!.id}`;
    expect((await fetch(url)).status).toBe(401);
    const whole = await fetch(url, { headers: { "x-airvite-ticket": shared.ticket } });
    expect(whole.status).toBe(200);
    const body = Buffer.from(await whole.arrayBuffer());
    expect(body.includes(bytes.subarray(0, 64))).toBe(false);
    const opener = new BodyOpener(unb64u(shared.fileKey), `file:${shared.share.files[0]!.id}`);
    expect(Buffer.concat([...opener.push(body), opener.end()])).toEqual(bytes);
    // A range, as a guest's: whole chunks at their own indexes.
    const part = await fetch(url, { headers: { "x-airvite-ticket": shared.ticket, range: `bytes=${GUEST_CHUNK + 1}-` } });
    expect(part.status).toBe(206);
    const ranged = new BodyOpener(unb64u(shared.fileKey), `file:${shared.share.files[0]!.id}`, 1);
    expect(Buffer.concat([...ranged.push(Buffer.from(await part.arrayBuffer())), ranged.end()])).toEqual(bytes.subarray(GUEST_CHUNK));

    // A box sealed with anything but the share key is an invalid link, said plainly, and nothing about the share.
    const wrong = await guest(me.base, { invite: { i: "", k: randomBytes(32) }, hello: { i: undefined, s: sh.s } });
    await wrong.waitFor((f) => f.t === "denied", wrong.plain);
    expect(wrong.plain.find((f) => f.t === "denied")!.why).toBe("This link isn't valid. Ask for a new one.");
  });

  it("asks the owner about a private link, lets in whoever they allow, and keeps a rejected browser out under any name", async () => {
    const me = await host();
    const sh = await share(me, { text: "Wi-Fi password: hunter2", private: true });
    const passOf = (p: string, forId = sh.s) => sealPass(sh.g, { p, h: sh.h, i: forId });
    // No name, no request: the owner is never asked about nobody.
    const anon = await viewer(me, sh);
    expect((await anon.waitFor((f) => f.t === "refused")).why).toBe("Type your name to ask for this link.");
    await until(() => anon.closed());

    const amy = b64u(randomBytes(32));
    const a = await viewer(me, sh, { name: "Amy", pass: passOf(amy) });
    expect(await a.waitFor((f) => f.t === "waiting")).toMatchObject({ host: { name: "Sayyam's Mac" } });
    const asked = await eventOf(me, "share:request", (e) => e.shareId === sh.s && e.request.name === "Amy");
    expect(asked.request).toMatchObject({ state: "pending", ua: "iPhone" });
    // Waiting, it's shown nothing: no words, no ticket.
    expect(a.frames.some((f) => f.t === "shared")).toBe(false);
    expect((await me.window.api("POST", routes.shareAnswer(sh.s), { who: asked.request.who, allow: true })).status).toBe(204);
    const shared = await a.waitFor((f) => f.t === "shared");
    expect((shared.share as { text: string }).text).toBe("Wi-Fi password: hunter2");
    // Allowed, the same browser (its pass) comes straight in next time.
    const again = await viewer(me, sh, { name: "Amy", pass: passOf(amy) });
    await again.waitFor((f) => f.t === "shared");

    const bob = b64u(randomBytes(32));
    const b = await viewer(me, sh, { name: "Bob", pass: passOf(bob) });
    await b.waitFor((f) => f.t === "waiting");
    const bobAsked = await eventOf(me, "share:request", (e) => e.request.name === "Bob");
    expect((await me.window.api("POST", routes.shareAnswer(sh.s), { who: bobAsked.request.who, allow: false })).status).toBe(204);
    expect((await b.waitFor((f) => f.t === "refused")).why).toBe("Sayyam's Mac didn't let you in.");
    await until(() => b.closed());
    // Another name changes nothing: the decision is about the browser (its pass), not what it types.
    const b2 = await viewer(me, sh, { name: "Robert", pass: passOf(bob) });
    expect((await b2.waitFor((f) => f.t === "refused")).why).toBe("Sayyam's Mac didn't let you in.");

    // A pass sealed for another share is no pass here: Amy's allowed pass, sealed for another link, isn't let straight in.
    const other = await share(me, { text: "other", private: true });
    const c = await viewer(me, sh, { name: "Amy", pass: passOf(amy, other.s) });
    await c.waitFor((f) => f.t === "waiting");
    expect(c.frames.some((f) => f.t === "shared")).toBe(false);

    const detail = (await (await me.window.api("GET", routes.share(sh.s))).json()) as ShareDetail;
    expect(detail.requests.map((r) => [r.name, r.state]).sort()).toEqual([["Amy", "allowed"], ["Amy", "pending"], ["Bob", "rejected"]].sort());
    expect(detail.views).toBe(1);
  });

  it("tells open pages a stopped link has stopped, refuses it after, and serves none of its files", async () => {
    const me = await host();
    const sh = await share(me, { files: [{ path: await file(me, "a.txt", Buffer.from("hello")) }] });
    const v = await viewer(me, sh);
    const shared = (await v.waitFor((f) => f.t === "shared")) as { ticket: string; share: { files: { id: string }[] } };
    const url = `${me.base}/g/file/${shared.share.files[0]!.id}`;
    expect((await fetch(url, { headers: { "x-airvite-ticket": shared.ticket } })).status).toBe(200);
    // Deleting needs it stopped first.
    expect((await me.window.api("POST", routes.shareDelete(sh.s))).status).toBe(409);
    expect((await me.window.api("POST", routes.shareStop(sh.s))).status).toBe(204);
    await v.waitFor((f) => f.t === "stopped");
    await until(() => v.closed());
    expect((await fetch(url, { headers: { "x-airvite-ticket": shared.ticket } })).status).toBe(401);
    const late = await viewer(me, sh);
    await late.waitFor((f) => f.t === "denied", late.plain);
    expect(late.plain.find((f) => f.t === "denied")!.why).toBe("This link was stopped.");
    expect((await me.window.api("POST", routes.shareDelete(sh.s))).status).toBe(204);
    const gone = await viewer(me, sh);
    await gone.waitFor((f) => f.t === "denied", gone.plain);
    expect(gone.plain.find((f) => f.t === "denied")!.why).toBe("This link isn't valid. Ask for a new one.");
  });

  it("deletes a picture the app made for a link along with the link, but never a file of the user's", async () => {
    // A Clipboard picture is written into the app's own folder for the link; nothing else uses it, so it must not pile
    // up after the link is gone. A file picked from the computer is the user's and must survive.
    const made = await mkdtemp(join(tmpdir(), "landrop-made-"));
    const me = await host({ shareFilesDir: made });
    const pictureDir = join(made, "one");
    await mkdir(pictureDir);
    const picture = join(pictureDir, "Clipboard picture.png");
    await writeFile(picture, Buffer.from("png"));
    const mine = await file(me, "mine.txt", Buffer.from("keep me"));
    const sh = await share(me, { files: [{ path: picture }, { path: mine }] });
    expect((await me.window.api("POST", routes.shareStop(sh.s))).status).toBe(204);
    expect((await me.window.api("POST", routes.shareDelete(sh.s))).status).toBe(204);
    await until(() => !existsSync(pictureDir));
    expect(existsSync(mine)).toBe(true);
    expect(existsSync(made)).toBe(true);
  });

  it("refuses an expired link and stops serving its files at its end", async () => {
    const me = await host();
    const sh = await share(me, { files: [{ path: await file(me, "a.txt", Buffer.from("hello")) }], expiry: 3600_000 });
    const v = await viewer(me, sh);
    const shared = (await v.waitFor((f) => f.t === "shared")) as { ticket: string; share: { files: { id: string }[] } };
    const url = `${me.base}/g/file/${shared.share.files[0]!.id}`;
    // An hour and a minute on.
    const real = Date.now.bind(Date);
    const later = vi.spyOn(Date, "now").mockImplementation(() => real() + 3660_000);
    try {
      expect((await fetch(url, { headers: { "x-airvite-ticket": shared.ticket } })).status).toBe(404);
      const late = await viewer(me, sh);
      await late.waitFor((f) => f.t === "denied", late.plain);
      expect(late.plain.find((f) => f.t === "denied")!.why).toBe("This link has expired.");
      const listed = (await (await me.window.api("GET", routes.shares)).json()) as { shares: { id: string; state: string }[] };
      expect(listed.shares.find((x) => x.id === sh.s)!.state).toBe("expired");
    } finally {
      later.mockRestore();
    }
  });

  it("tells a viewer which shared folder each file was in, and takes no folder that climbs out of itself", async () => {
    const me = await host();
    const path = await file(me, "a.txt", Buffer.from("hello"));
    const sh = await share(me, { files: [{ path, folder: "Trip/Day 1" }, { path }] });
    const shared = (await (await viewer(me, sh)).waitFor((f) => f.t === "shared")) as { share: { files: { folder?: string }[] } };
    expect(shared.share.files.map((f) => f.folder)).toEqual(["Trip/Day 1", undefined]);
    // Only a name to show, but never one that points outside its folder.
    for (const folder of ["../up", "/etc", "a//b", ""]) {
      const res = await me.window.api("POST", routes.shares, { files: [{ path, folder }], text: "", private: false, expiry: null });
      expect(res.status).toBe(400);
    }
  });

  it("serves a viewer only its own share's files, a guest none of them, and nothing moved or changed since", async () => {
    const me = await host();
    const a = await share(me, { files: [{ path: await file(me, "a.txt", Buffer.from("for a")) }] });
    const bPath = await file(me, "b.txt", Buffer.from("for b"));
    const b = await share(me, { files: [{ path: bPath }] });
    const va = (await (await viewer(me, a)).waitFor((f) => f.t === "shared")) as { ticket: string };
    const vb = (await (await viewer(me, b)).waitFor((f) => f.t === "shared")) as { ticket: string; share: { files: { id: string }[] } };
    const bFile = `${me.base}/g/file/${vb.share.files[0]!.id}`;
    expect((await fetch(bFile, { headers: { "x-airvite-ticket": va.ticket } })).status).toBe(404);
    const g = await guest(me.base, { invite: await invite(me) });
    const w = await welcomeOf(g);
    expect((await fetch(bFile, { headers: { "x-airvite-ticket": w.ticket } })).status).toBe(404);
    expect((await fetch(bFile, { headers: { "x-airvite-ticket": vb.ticket } })).status).toBe(200);
    // Changed where it is: no longer what was shared, so it reads as gone rather than as it is now.
    await writeFile(bPath, Buffer.from("changed, longer"));
    expect((await fetch(bFile, { headers: { "x-airvite-ticket": vb.ticket } })).status).toBe(404);
  });

  it("decides a hello by the browser's own request for that share, and lets no more than SHARE_MAX_PENDING wait", () => {
    expect(shareDecision(false, { state: "rejected" }, false, 0)).toBe("shared");
    expect(shareDecision(true, { state: "allowed" }, false, 0)).toBe("shared");
    expect(shareDecision(true, { state: "rejected" }, true, 0)).toBe("rejected");
    expect(shareDecision(true, undefined, false, 0)).toBe("noName");
    expect(shareDecision(true, undefined, true, SHARE_MAX_PENDING - 1)).toBe("waiting");
    expect(shareDecision(true, undefined, true, SHARE_MAX_PENDING)).toBe("full");
    // Already waiting: asked again, it keeps its place rather than being turned away.
    expect(shareDecision(true, { state: "pending" }, true, SHARE_MAX_PENDING)).toBe("waiting");
    // Already waiting and back with no name (moved to waiting when its link went private, reloading the old public
    // link, which never asks a name): it's still waiting, not told to type a name it already gave.
    expect(shareDecision(true, { state: "pending" }, false, 0)).toBe("waiting");
  });

  // ---------- Editing a live link (contract, "Share link editing") ----------

  type Shared = { t: string; ticket: string; share: { files: { id: string; name: string }[]; until: number | null; text: string; private: boolean } };

  it("moves everyone not allowed to waiting when a link goes private, reads nothing for them until allowed, and keeps a no-name reload waiting", async () => {
    // Making a link private must not leave strangers already in reading on: their pages drop to waiting and their
    // tickets read nothing, until the owner lets them in.
    const me = await host();
    const sh = await share(me, { files: [{ path: await file(me, "a.txt", Buffer.from("hello")) }] });
    const passOf = (p: string) => sealPass(sh.g, { p, h: sh.h, i: sh.s });
    const sam = b64u(randomBytes(32));
    // A public link never asks a name: Sam came without one.
    const a = await viewer(me, sh, { pass: passOf(sam) });
    const shown = (await a.waitFor((f) => f.t === "shared")) as Shared;
    const url = `${me.base}/g/file/${shown.share.files[0]!.id}`;
    expect((await fetch(url, { headers: { "x-airvite-ticket": shown.ticket } })).status).toBe(200);
    const opened = await eventOf(me, "share:viewer", (e) => e.shareId === sh.s);
    expect(opened.viewer).toMatchObject({ name: "iPhone", ua: "iPhone" });

    const res = await me.window.api("POST", routes.shareAccess(sh.s), { private: true });
    expect(res.status).toBe(200);
    const detail = (await res.json()) as ShareDetail;
    expect(detail.private).toBe(true);
    // Named by their browser, as they gave no name; the owner is asked as for any request.
    expect(detail.requests).toMatchObject([{ name: "iPhone", state: "pending" }]);
    expect(detail.viewers).toMatchObject([{ name: "iPhone", ua: "iPhone" }]);
    await a.waitFor((f) => f.t === "waiting");
    expect((await fetch(url, { headers: { "x-airvite-ticket": shown.ticket } })).status).toBe(404);

    // Reloading the old public link (no name, no &m=p): still waiting under their request, not asked for a name.
    const reload = await viewer(me, sh, { pass: passOf(sam) });
    await reload.waitFor((f) => f.t === "waiting");
    expect(reload.frames.some((f) => f.t === "refused")).toBe(false);
    // Someone new without a name still can't ask.
    const anon = await viewer(me, sh);
    expect((await anon.waitFor((f) => f.t === "refused")).why).toBe("Type your name to ask for this link.");

    expect((await me.window.api("POST", routes.shareAnswer(sh.s), { who: detail.requests[0]!.who, allow: true })).status).toBe(204);
    await until(() => a.frames.filter((f) => f.t === "shared").length === 2);
    expect((await fetch(url, { headers: { "x-airvite-ticket": shown.ticket } })).status).toBe(200);
    await reload.waitFor((f) => f.t === "shared");

    // Private → public: whoever is still waiting is let in at once.
    const bea = await viewer(me, sh, { name: "Bea", pass: passOf(b64u(randomBytes(32))) });
    await bea.waitFor((f) => f.t === "waiting");
    const back = (await (await me.window.api("POST", routes.shareAccess(sh.s), { private: false })).json()) as ShareDetail;
    expect(back.private).toBe(false);
    expect(back.requests.find((r) => r.name === "Bea")!.state).toBe("allowed");
    await bea.waitFor((f) => f.t === "shared");
  });

  it("takes a removed file out at once: its reads 404, a read in progress is cut off, and a link keeps something to show", async () => {
    const me = await host();
    const big = randomBytes(48 * 1024 * 1024);
    const sh = await share(me, { files: [{ path: await file(me, "big.bin", big) }, { path: await file(me, "small.txt", Buffer.from("hi")) }] });
    const v = await viewer(me, sh);
    const shown = (await v.waitFor((f) => f.t === "shared")) as Shared;
    const bigId = shown.share.files.find((f) => f.name === "big.bin")!.id;
    const url = `${me.base}/g/file/${bigId}`;
    const res = await fetch(url, { headers: { "x-airvite-ticket": shown.ticket } });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    let got = (await reader.read()).value!.length;

    const removed = await me.window.api("POST", routes.shareRemoveFile(sh.s, bigId));
    expect(removed.status).toBe(200);
    expect(((await removed.json()) as ShareDetail).fileList.map((f) => f.name)).toEqual(["small.txt"]);
    // The download going on stops short: it never gets the whole file.
    let cut = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length;
      }
    } catch {
      cut = true;
    }
    expect(cut || got < big.length).toBe(true);
    expect(got).toBeLessThan(big.length);
    expect((await fetch(url, { headers: { "x-airvite-ticket": shown.ticket } })).status).toBe(404);
    // Open pages get the share again without it, in place (same ticket).
    const again = (await v.waitFor((f) => f.t === "shared" && (f as Shared).share.files.length === 1)) as Shared;
    expect(again.ticket).toBe(shown.ticket);

    // The last file of a link without a note can't go: there'd be nothing to show.
    const last = again.share.files[0]!.id;
    expect((await me.window.api("POST", routes.shareRemoveFile(sh.s, last))).status).toBe(409);
  });

  it("counts a new length from when it's changed, not from when the link was made", async () => {
    // Giving a link made 10 hours ago "1 hour" must not end it at once.
    const me = await host();
    const sh = await share(me, { files: [{ path: await file(me, "a.txt", Buffer.from("hello")) }], expiry: 24 * 3600_000 });
    const v = await viewer(me, sh);
    const shown = (await v.waitFor((f) => f.t === "shared")) as Shared;
    const url = `${me.base}/g/file/${shown.share.files[0]!.id}`;
    const real = Date.now.bind(Date);
    let shift = 10 * 3600_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
    try {
      expect((await me.window.api("POST", routes.shareLasts(sh.s), { expiry: 12345 })).status).toBe(400);
      const res = await me.window.api("POST", routes.shareLasts(sh.s), { expiry: 3600_000 });
      expect(res.status).toBe(200);
      const detail = (await res.json()) as ShareDetail;
      expect(detail.lasts).toBe(3600_000);
      expect(Math.abs(detail.until! - (real() + shift + 3600_000))).toBeLessThan(5000);
      expect(detail.state).toBe("open");
      // Open pages are told the new end in place.
      const told = (await v.waitFor((f) => f.t === "shared" && (f as Shared).share.until === detail.until)) as Shared;
      expect(told.ticket).toBe(shown.ticket);
      shift += 59 * 60_000;
      expect((await fetch(url, { headers: { "x-airvite-ticket": shown.ticket } })).status).toBe(200);
      shift += 2 * 60_000;
      expect((await fetch(url, { headers: { "x-airvite-ticket": shown.ticket } })).status).toBe(404);
    } finally {
      clock.mockRestore();
    }
    // Until stopped: no end at all.
    const sh2 = await share(me, { text: "note", expiry: 3600_000 });
    const forever = (await (await me.window.api("POST", routes.shareLasts(sh2.s), { expiry: null })).json()) as ShareDetail;
    expect(forever).toMatchObject({ until: null, lasts: null, state: "open" });
  });

  it("uses an ended link again as a new link with a new key, and leaves the old one ended", async () => {
    // Anyone holding the old link (stopped for a reason) must not get into the new one.
    const me = await host();
    const sh = await share(me, { files: [{ path: await file(me, "a.txt", Buffer.from("hello")) }], text: "Slides", private: true, expiry: 7 * 24 * 3600_000 });
    expect((await me.window.api("POST", routes.shareStop(sh.s))).status).toBe(204);
    const res = await me.window.api("POST", routes.shareAgain(sh.s));
    expect(res.status).toBe(200);
    const made = (await res.json()) as ShareDetail;
    const hash = new URLSearchParams(new URL(made.direct!).hash.slice(1));
    expect(made.id).not.toBe(sh.s);
    expect(hash.get("k")).not.toBe(b64u(sh.k));
    expect(made).toMatchObject({ text: "Slides", private: true, lasts: 7 * 24 * 3600_000, state: "open" });
    expect(made.fileList.map((f) => f.name)).toEqual(["a.txt"]);
    expect(Math.abs(made.until! - (Date.now() + 7 * 24 * 3600_000))).toBeLessThan(5000);
    // The old link is still stopped for everyone who has it.
    const old = await viewer(me, sh, { name: "Amy" });
    await old.waitFor((f) => f.t === "denied", old.plain);
    expect(old.plain.find((f) => f.t === "denied")!.why).toBe("This link was stopped.");
    // The old key doesn't open the new link.
    const wrong = await viewer(me, { s: made.id, k: sh.k }, { name: "Amy" });
    await wrong.waitFor((f) => f.t === "denied", wrong.plain);
  });

  it("keeps how long each link was given for links made before lengths were kept", () => {
    // A laptop updated with links already made: they must keep working and last as long as they were given.
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE shares (id TEXT PRIMARY KEY, key TEXT NOT NULL, text TEXT NOT NULL, files TEXT NOT NULL, private INTEGER NOT NULL, until INTEGER, created_at INTEGER NOT NULL, stopped_at INTEGER);
      CREATE TABLE share_views (share_id TEXT NOT NULL, who TEXT NOT NULL, PRIMARY KEY (share_id, who));
      INSERT INTO shares VALUES ('a', 'k', 'note', '[]', 0, 1000 + 86400000, 1000, NULL), ('b', 'k', 'note', '[]', 1, NULL, 1000, NULL);
      INSERT INTO share_views VALUES ('a', 'old-viewer');`);
    setUpShares(db);
    setUpShares(db);
    const store = new ShareStore(db);
    expect(store.get("a")!.lasts).toBe(86400000);
    expect(store.get("b")!.lasts).toBeNull();
    // Kept before names and browsers were: named as a browser, not left blank.
    expect(store.viewers("a")).toEqual([{ who: "old-viewer", name: "Browser", ua: "Browser" }]);
  });

  it("puts more files in a live link where they are: open pages get them in place, and an ended or full link refuses", async () => {
    // The owner adds to a link people already have open: they must see the new files without reopening it, read them
    // with the ticket they hold, and nothing must be copied. A stopped link stays closed: adding never revives it.
    const me = await host();
    const sh = await share(me, { files: [{ path: await file(me, "a.txt", Buffer.from("hello")) }] });
    const v = await viewer(me, sh);
    const shown = (await v.waitFor((f) => f.t === "shared")) as Shared;
    const added = await file(me, "b.txt", Buffer.from("more"));
    const res = await me.window.api("POST", routes.shareAddFiles(sh.s), { files: [{ path: added }] });
    expect(res.status).toBe(200);
    expect(((await res.json()) as ShareDetail).fileList.map((f) => f.name)).toEqual(["a.txt", "b.txt"]);
    const again = (await v.waitFor((f) => f.t === "shared" && (f as Shared).share.files.length === 2)) as Shared;
    expect(again.ticket).toBe(shown.ticket);
    const b = again.share.files.find((f) => f.name === "b.txt")!;
    expect((await fetch(`${me.base}/g/file/${b.id}`, { headers: { "x-airvite-ticket": shown.ticket } })).status).toBe(200);

    // Something that isn't a file, or nothing at all, is refused and the link stays as it was.
    expect((await me.window.api("POST", routes.shareAddFiles(sh.s), { files: [{ path: join(me.dataDir, "gone.txt") }] })).status).toBe(400);
    expect((await me.window.api("POST", routes.shareAddFiles(sh.s), { files: [] })).status).toBe(400);
    // Past the most a link holds, counted with what it has.
    const many = Array.from({ length: SHARE_MAX_FILES - 1 }, () => ({ path: added }));
    expect((await me.window.api("POST", routes.shareAddFiles(sh.s), { files: many })).status).toBe(409);
    const kept = (await (await me.window.api("GET", routes.share(sh.s))).json()) as ShareDetail;
    expect(kept.fileList.map((f) => f.name)).toEqual(["a.txt", "b.txt"]);

    expect((await me.window.api("POST", routes.shareStop(sh.s))).status).toBe(204);
    expect((await me.window.api("POST", routes.shareAddFiles(sh.s), { files: [{ path: added }] })).status).toBe(409);
  });

  it("names someone who opened a link without a name by their browser", () => {
    // Two people on the same kind of phone must not both read as "Browser" in Opened by.
    const androidChrome = "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    const iPhoneSafari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
    const samsung = "Mozilla/5.0 (Linux; Android 14; SM-S731B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36";
    const edge = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
    expect(browserName(androidChrome)).toBe("Chrome on Android");
    expect(browserName(iPhoneSafari)).toBe("Safari on iPhone");
    expect(browserName(samsung)).toBe("Samsung Internet on Android");
    expect(browserName(edge)).toBe("Edge on Windows");
    expect(browserName("")).toBe("Browser");
    // A name they typed wins; the bare device older versions kept as a name reads as their browser.
    expect(viewerTitle("Sam", androidChrome)).toBe("Sam");
    expect(viewerTitle(null, androidChrome)).toBe("Chrome on Android");
    expect(viewerTitle("Android", androidChrome)).toBe("Chrome on Android");
  });
});

// The Mac and Windows apps run this server inside Electron, whose crypto has no ChaCha20-Poly1305, so file bodies are
// sealed there with guest-crypto's seal instead. A guest's page or a link's viewer can open them only if both give the
// very same bytes; when they didn't, every picture and file on a laptop's link page stayed blank.
describe("sealing file bodies without the platform's cipher", () => {
  it("gives exactly the bytes Node's ChaCha20-Poly1305 gives, last chunk mark and all", () => {
    const key = randomBytes(32);
    for (const [index, last] of [[0, false], [7, false], [2 ** 33 + 5, true]] as const) {
      const plain = randomBytes(1000 + index % 97);
      const cipher = createCipheriv("chacha20-poly1305", key, nonceOf(index, last), { authTagLength: 16 });
      const native = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
      expect(Buffer.from(seal(key, index, plain, last))).toEqual(native);
    }
  });
});
