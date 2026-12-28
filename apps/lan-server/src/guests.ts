import { createCipheriv, createDecipheriv, createECDH, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { RawData, WebSocket } from "ws";
import { DELETE_FOR_EVERYONE_MS, GUEST_INVITE_MS, GUEST_SITE, GUEST_PLAIN_MIN_BYTES, GUEST_PLAIN_MS, isMedia, MAX_DEVICE_NAME_LENGTH, MAX_TEXT_LENGTH, StreamThumbSchema, guestChatId, isGuestChat, type Attachment, type GuestAsk, type KnownDevice, type Message, type ReplyPreview, type ServerEvent } from "@landrop/protocol";
import { agree, b64u, bodyKey, chunkCount, chunkSpan, ephemeral, FrameCipher, GUEST_CHUNK, GUEST_SALT, GUEST_VERSION, nonceOf, sealedLength, sessionKeys, unb64u } from "@landrop/protocol/guest-crypto";
import { HttpError } from "./chat.js";
import type { ContactsStore } from "./contacts.js";

/**
 * Browser guests this laptop hosts, as the Android app does (android/…/core/Guests.kt, the reference, and
 * docs/superpowers/specs/2026-12-27-guest-v0-contract.md): someone on this Wi-Fi scans the QR code from "Invite a guest"
 * and chats with this laptop alone, from the guest page (/g), over a websocket (/g/ws). The same page and the same wire
 * as a phone host, byte for byte.
 *
 * ENCRYPTED AND AUTHENTICATED (ChaCha20-Poly1305, @landrop/protocol/guest-crypto): every websocket frame after the
 * handshake both ways, the hello's box, the welcome, and every body under /g/file and /g/shot. The QR's invite key sits
 * after `#` and never reaches this server in any form. PLAIN (and unauthenticated: nothing is signed): the page,
 * /g/app.apk, the `hi`, the hello's routing fields and both ephemeral public keys, `denied`/`removed` answers to a hello,
 * the ticket header on file reads, and sizes and timing. Each connection's keys take a fresh ECDH secret (wire v2), so
 * a recording doesn't open with an invite or guest key learnt later; file bodies are sealed with a random file key made
 * per connection and sent only in its sealed welcome (wire v3), so they don't either.
 *
 * A guest's chat (`guest:<id>`) is kept with the paired chats (paired.ts), so this laptop's window shows, sends to and
 * plays from it as it does a paired phone's. Files are never copied: this laptop's stay where they were picked and the
 * page reads them by range; a guest's stay in their browser and are pulled over the socket a megabyte at a time.
 */

/** A guest this laptop hosts: what their browser keeps (`token`, and `key`, their 32-byte guest key, base64url). Removed: secrets forgotten. */
export interface HostedGuest {
  id: string;
  token: string;
  name: string;
  ua: string;
  lastSeen: number;
  removed?: boolean;
  key: string;
  /** SHA-256 of the guest pass their browser joined with (passHash), never the pass; forgotten when removed. */
  pass?: string;
}

/** An issue a guest filed from their page: its id here, title and when, as the Issues list shows it. */
interface FiledIssue {
  id: string;
  title: string;
  at: number;
}

/**
 * Developer issues a guest files from their page's Developer mode, kept as this computer's own (the desktop app's
 * Developer mode). Without it a guest's report is dropped and their list is empty.
 */
export interface GuestIssues {
  /** Files a guest's report; its id, or undefined when it couldn't be kept. */
  file(title: string, points: string[], shots: Buffer[]): Promise<string | undefined>;
  /** What's known of an issue now, or undefined once it's gone. */
  get(id: string): { title: string; points: string[]; shots: number; at: number; uploaded: boolean; status?: string; fixedIn?: string; link?: string } | undefined;
  /** An issue's n-th screenshot as a JPEG at most `px` on its long side. */
  shot(id: string, n: number, px: number): Promise<Buffer | undefined>;
}

/** What the guests need of the paired chats (paired.ts), where their chats are kept. */
export interface GuestChats {
  addGuestMessage(message: Message): boolean;
  /** A guest's new words for one of their messages (checked by mayChange): kept and shown to the window as edited. */
  guestEdit(id: string, text: string): Message | undefined;
  /** A guest deleted one of their messages for everyone (checked by mayChange): "This message was deleted" here too. */
  guestDelete(id: string): Message | undefined;
  guestStream(id: string, stopped: boolean): void;
  /** Where one of this laptop's own files is on it, while it's still shared as it was sent. */
  localPath(id: string): Promise<string | undefined>;
}

export interface GuestsContext {
  contacts: ContactsStore;
  chats: GuestChats;
  selfName(): string;
  /** What picks this laptop's default face (its window's own device id), so the guest page draws the face it has. */
  selfFace?(): string | undefined;
  /** This laptop's address on the Wi-Fi, like http://192.168.0.42:4545; undefined with none. */
  address(): string | undefined;
  /** The built guest page (guest.html); none, and /g answers 404. */
  pagePath?: string;
  /** The Android app this laptop keeps with its web files (served at /LANDrop.apk); undefined when it has none. */
  apk?: { href: string; size: number };
  /** One of this laptop's own photos' or videos' pictures at most `px` on its long side. */
  thumbnail(id: string, attachment: Attachment, px: number): Promise<Buffer | undefined>;
  /**
   * To this laptop's own window: a guest changed (here, away, renamed, removed), how far they've read, or a joining
   * browser to ask about. False when no window was open to hear it.
   */
  tellWindow(event: ServerEvent): boolean | void;
  issues?: GuestIssues;
  log: FastifyBaseLogger;
}

const KEPT = "hosted_guests";
/** The guest list as it was the first time it couldn't be read: kept aside, never overwritten. */
const KEPT_BROKEN = "hosted_guests_unreadable";
/** Said to a joining browser while the guest list can't be read: nobody is let in rather than everyone forgotten. */
const LIST_BROKEN = "This computer can't read its guest list right now, so nobody can join. Try again later.";
const FILED = "guest_issues";
const MAX_GUEST_ISSUES = 200;
/** The header a guest's page shows its ticket in on /g/file and /g/shot reads. */
export const TICKET_HEADER = "x-airvite-ticket";
const UNKNOWN = "This computer doesn't know this browser any more. Ask for a new QR code.";
const OUT_OF_DATE = "This page is out of date. Reload it to keep chatting.";
const HELLO_MS = 15_000;
const PING_MS = 20_000;
/** A page that says nothing for this long (it answers every ping) is gone. */
const SILENT_MS = 3 * PING_MS;
const PULL_WAIT_MS = 20_000;
/** A pull asks for at most this much: 16 pieces of 64 KB, the contract's megabyte, chunk-aligned. */
const PULL_BYTES = 16 * GUEST_CHUNK;
const HISTORY = 200;
const MAX_ALBUM = 10_000;
const MAX_REPORT_SHOTS = 5;
const MAX_REPORT_SHOT_BYTES = 600 * 1024;
/** A guest's developer reports: at most this many an hour and a day, so one page can't flood the issues. As the phone's. */
export const REPORTS_PER_HOUR = 5;
export const REPORTS_PER_DAY = 20;
/** Browsers the window may be asked about at once ("chatted before?"); past that, a joiner is let in as someone new. */
export const MAX_ASKS = 3;
/** A guest's issue screenshot's long side, as their Issues list shows it. */
const SHOT_PX = 320;
/** The same screenshot opened full screen (`?full=1`): as taken, unless bigger than this on its long side. */
const FULL_SHOT_PX = 4096;
const ID = /^[A-Za-z0-9_-]{8,64}$/;
/** The picture sizes the page asks for: a grid tile's and a bubble's (GRID_THUMB_PX, BUBBLE_THUMB_STEPS). */
const THUMB_SIZES = new Set([480, 720, 1080, 1440]);
/** Where a laptop guest gets AirVite, and where an Android one does when this laptop keeps no copy of the app. */
export const RELEASES = "https://github.com/engineer-dilnawaz/airvite/releases/latest";
export const RELEASE_APK = `${RELEASES}/download/LANDrop.apk`;

const zip = promisify(gzip);

/** What a guest is called before they say: what their browser runs on. */
export function nameFor(ua: string): string {
  if (ua.includes("iPhone") || ua.includes("iPad")) return "iPhone guest";
  if (ua.includes("Android")) return "Android guest";
  if (ua.includes("Macintosh") || ua.includes("Mac OS")) return "Mac guest";
  if (ua.includes("Windows")) return "Windows guest";
  return "Guest";
}

/**
 * Who a browser joining with only an invite may be: guests not removed, with a login, and not here now; newest first.
 * As the phone's Guests.pastGuests.
 */
export function pastGuests(all: HostedGuest[], here: (id: string) => boolean): HostedGuest[] {
  return all.filter((g) => !g.removed && g.key && g.token && !here(g.id)).sort((a, b) => b.lastSeen - a.lastSeen);
}

/**
 * The guests kept once a joining browser is let in, and who it is: the past guest `pick` (still kept, not removed), or
 * else the one already known by `pass` (a pass hash), with a new token and key, so their old ones stop opening;
 * otherwise someone new. A pass given is kept on whoever it is. As the phone's Guests.settled.
 */
export function settled(all: HostedGuest[], pick: string | undefined, ua: string, name: string, now: number, pass?: string): { kept: HostedGuest[]; guest: HostedGuest } {
  const token = b64u(randomBytes(32));
  const key = b64u(randomBytes(32));
  const old = (pick ? all.find((g) => g.id === pick && !g.removed) : undefined) ?? (pass ? all.find((g) => g.pass === pass && !g.removed) : undefined);
  if (old) {
    const back: HostedGuest = { ...old, token, key, ua: ua || old.ua, lastSeen: now, ...(pass && { pass }) };
    return { kept: all.map((g) => (g.id === old.id ? back : g)), guest: back };
  }
  const guest: HostedGuest = { id: randomBytes(16).toString("hex"), token, name, ua, lastSeen: now, key, ...(pass && { pass }) };
  return { kept: [...all, guest], guest };
}

/** A guest pass as kept: its SHA-256, base64url; undefined for anything but a whole pass. */
export function passHash(pass: unknown): string | undefined {
  return typeof pass === "string" && /^[A-Za-z0-9_-]{43}$/.test(pass) ? createHash("sha256").update(pass).digest("base64url") : undefined;
}

/**
 * The guest pass a joining browser brought (inside its sealed box), as kept (passHash), when it's really for this host
 * and this join: GUEST_SITE sealed it to this host's identity key (`hostSecret`, the P-256 scalar; `hostPub`, its point)
 * with the address it sent the browser to and the invite id. Undefined when it doesn't open, or names another address
 * (a link that sent the browser to someone else's page, who passed it on) or another invite: that join is then as one
 * without a pass. Sealed = b64u(E ‖ AES-256-GCM(HKDF-SHA256(ECDH(hostSecret, E).x, E ‖ hostPub,
 * "airvite-guest-pass/1 seal"), 12 zero bytes, {p, h, i})), fixtures/guest-pass-vectors.json. As the phone's.
 */
export function sealedPass(sealed: unknown, hostSecret: Buffer, hostPub: Buffer, inviteId: string, own: string[]): string | undefined {
  try {
    if (typeof sealed !== "string" || sealed.length > 2000) return undefined;
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length < 65 + 16) return undefined;
    const E = raw.subarray(0, 65);
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(hostSecret);
    const key = Buffer.from(hkdfSync("sha256", ecdh.computeSecret(E), Buffer.concat([E, hostPub]), "airvite-guest-pass/1 seal", 32));
    const d = createDecipheriv("aes-256-gcm", key, Buffer.alloc(12));
    d.setAuthTag(raw.subarray(raw.length - 16));
    const what = JSON.parse(Buffer.concat([d.update(raw.subarray(65, raw.length - 16)), d.final()]).toString("utf8")) as { p?: unknown; h?: unknown; i?: unknown };
    if (what.i !== inviteId || typeof what.h !== "string" || !own.includes(what.h)) return undefined;
    return passHash(what.p);
  } catch {
    return undefined;
  }
}

/**
 * Who a browser joining with an invite is: `known`, the guest its pass (hash) belongs to, let straight back in; else
 * `ask`, the past guests the owner is asked about (only those not known by a pass yet when it brings one, since a pass
 * that matches none of those is someone new), under MAX_ASKS open asks; else someone new. As the phone's Guests.whoJoins.
 */
export function whoJoins(all: HostedGuest[], pass: string | undefined, here: (id: string) => boolean, asking: number): { known?: string; ask: HostedGuest[] } {
  const known = pass ? all.find((g) => g.pass === pass && !g.removed && g.key && g.token) : undefined;
  if (known) return { known: known.id, ask: [] };
  const past = pastGuests(all, here).filter((g) => !pass || !g.pass);
  return { ask: asking < MAX_ASKS ? past : [] };
}

/**
 * An invite's link through GUEST_SITE, from its direct one (http://<ip:port>/g#i=…&k=…) and this host's identity
 * public key (b64u point), which the site seals the guest's pass to: undefined for any other link.
 */
export function siteLink(direct: string, hostKey: string): string | undefined {
  const m = /^http:\/\/([^/#]+)\/g#(i=[A-Za-z0-9_-]+&k=[A-Za-z0-9_-]+)$/.exec(direct);
  return m ? `${GUEST_SITE}/g#h=${m[1]}&${m[2]}&g=${hostKey}` : undefined;
}

/**
 * Whether a guest may edit (`edit`) or delete for everyone one of the messages in their chat: only their own, still there;
 * an edit any time (as in the app), words without a file; a delete within DELETE_FOR_EVERYONE_MS of sending. As the
 * phone's Guests.mayChange.
 */
export function mayChange(m: Message | undefined, chatId: string, guestId: string, now: number, edit: boolean): boolean {
  if (!m || m.chatId !== chatId || m.senderId !== guestId || m.deleted) return false;
  if (edit) return m.text !== undefined && !m.attachment;
  return now - m.createdAt <= DELETE_FOR_EVERYONE_MS;
}

/**
 * Whether a guest who filed reports at `times` (epoch ms) may file one more at `now`: under REPORTS_PER_HOUR in the last
 * hour and REPORTS_PER_DAY in the last day. As the phone's Guests.reportAllowed.
 */
export function reportAllowed(times: number[], now: number): boolean {
  const day = times.filter((t) => now - t < 86_400_000);
  return day.length < REPORTS_PER_DAY && day.filter((t) => now - t < 3_600_000).length < REPORTS_PER_HOUR;
}

/** Renames a guest may make in a minute: past that, refused until the minute's over. As the phone's. */
export const RENAMES_PER_MINUTE = 5;

/** A name a guest asked for, as it's kept: no control characters, trimmed. */
export function guestName(raw: string): string {
  return raw.replace(/\p{Cc}/gu, "").trim();
}

/**
 * Why a guest can't be called `name` (already cleaned by guestName), or undefined when they can: not empty, at most
 * MAX_DEVICE_NAME_LENGTH, under RENAMES_PER_MINUTE tries in the last minute (`times`, epoch ms), and not another kept
 * guest's name (any case). As the phone's Guests.renameRefusal.
 */
export function renameRefusal(all: HostedGuest[], guestId: string, name: string, times: number[], now: number): string | undefined {
  if (times.filter((t) => now - t < 60_000).length >= RENAMES_PER_MINUTE) return "You've changed your name a lot. Try again in a minute.";
  if (!name) return "Your name can't be empty.";
  if (name.length > MAX_DEVICE_NAME_LENGTH) return `Your name can be at most ${MAX_DEVICE_NAME_LENGTH} characters.`;
  const lower = name.toLowerCase();
  if (all.some((g) => g.id !== guestId && !g.removed && g.name.toLowerCase() === lower)) return `Someone here is already called “${name}”. Pick another name.`;
  return undefined;
}

/**
 * Whether a guest's offer of a file already in their chat may share it again (un-stop it): only their own, still there,
 * stopped, the same size. Never the host's own file, which a guest could otherwise make readable again by its id.
 */
export function mayResume(old: Message | undefined, chatId: string, guestId: string, size: number): boolean {
  return !!old && old.chatId === chatId && old.senderId === guestId && !old.deleted && !!old.attachment?.streamed && !!old.attachment.stopped && old.attachment.size === size;
}

class Denied extends Error {}
/** A hello from a guest the owner removed: told so, with who ended it. */
class Removed extends Error {}

/** One chunk of a file body sealed with the platform's ChaCha20-Poly1305 (the same RFC 8439 the page opens). */
function sealChunk(key: Uint8Array, index: number, plain: Buffer, last: boolean): Buffer {
  const cipher = createCipheriv("chacha20-poly1305", key, nonceOf(index, last), { authTagLength: 16 });
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

/** Chunks [first, last] of a body of `size`, sealed as they're read: its fresh salt, then each chunk and its tag. */
async function* sealedChunks(read: (into: Buffer, at: number) => Promise<number>, fileKey: Uint8Array, what: string, size: number, first: number, last: number): AsyncGenerator<Buffer> {
  const salt = randomBytes(GUEST_SALT);
  const key = bodyKey(fileKey, salt, what);
  const total = chunkCount(size);
  yield salt;
  const buf = Buffer.alloc(GUEST_CHUNK);
  for (let i = first; i <= last; i++) {
    const want = Math.min(GUEST_CHUNK, size - i * GUEST_CHUNK);
    let got = 0;
    while (got < want) {
      const n = await read(buf.subarray(got, want), i * GUEST_CHUNK + got);
      if (n <= 0) throw new Error("File shorter than it said");
      got += n;
    }
    yield sealChunk(key, i, buf.subarray(0, want), i === total - 1);
  }
}

/** A small body (a picture made for the page), sealed whole. */
export function sealWhole(fileKey: Uint8Array, what: string, plain: Buffer, salt: Buffer = randomBytes(GUEST_SALT)): Buffer {
  const key = bodyKey(fileKey, salt, what);
  const total = chunkCount(plain.length);
  const parts: Buffer[] = [salt];
  for (let i = 0; i < total; i++) parts.push(sealChunk(key, i, plain.subarray(i * GUEST_CHUNK, (i + 1) * GUEST_CHUNK), i === total - 1));
  return Buffer.concat(parts);
}

const str = (o: Record<string, unknown>, key: string) => (typeof o[key] === "string" ? (o[key] as string) : undefined);
const num = (o: Record<string, unknown>, key: string) => (typeof o[key] === "number" && Number.isFinite(o[key]) ? (o[key] as number) : undefined);

/**
 * A guest's connection after its handshake: frames opened in order with the guest-to-host key, and sealed and sent at
 * once with the host-to-guest key, so sealing order is sending order. `ticket`: what the page shows on its file reads
 * while this connection lasts; `fileKey`: what every file body for this connection is sealed with, sent only in the
 * sealed welcome and forgotten with the connection.
 */
interface Session {
  socket: WebSocket;
  guestId: string;
  inbound: FrameCipher;
  outbound: FrameCipher;
  ticket: string;
  fileKey: Uint8Array;
}

interface Pull {
  guestId: string;
  /** The message whose file it reads. */
  id: string;
  want: number;
  parts: Buffer[];
  got: number;
  resolve(bytes: Buffer): void;
  reject(err: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

/** A HEIC or HEIF photo, by its type or name. */
const isHeic = (a: Attachment) => /^image\/hei[cf]/i.test(a.mimeType) || /\.hei[cf]$/i.test(a.name);

export function registerGuests(app: FastifyInstance, ctx: GuestsContext) {
  const { contacts } = ctx;
  let closed = false;
  /** Invites, by their public id: the key (in the QR after `#`, never sent here) and until when it can be joined with. */
  const joins = new Map<string, { key: Uint8Array; until: number }>();
  const sockets = new Map<string, Session>();
  /** Live connections by their tickets, gone with the connection. */
  const tickets = new Map<string, Session>();
  const pulls = new Map<number, Pull>();
  /**
   * Plain download links (/g/plain/<token>) a guest asked for over their sealed socket: each for one of this laptop's
   * own files in their chat, used once, within GUEST_PLAIN_MS, and only while the connection that asked (its ticket) lasts.
   */
  const plains = new Map<string, { ticket: string; guestId: string; id: string; until: number }>();
  let reqs = 0;
  /** Browsers waiting for the window to say who they are: each ask, and how it's settled (a past guest's id, or none). */
  const asks = new Map<string, { ask: GuestAsk; settle(pick: string | undefined): void }>();

  /**
   * Every guest kept, removed ones too (their chats stay until cleared); undefined when the list is there but can't be
   * read, which is then kept aside once (KEPT_BROKEN) and logged.
   */
  const read = (): HostedGuest[] | undefined => {
    const kept = contacts.setting(KEPT);
    if (!kept) return [];
    try {
      const list = JSON.parse(kept) as unknown;
      if (Array.isArray(list)) return list as HostedGuest[];
    } catch {
      // Below.
    }
    if (!contacts.setting(KEPT_BROKEN)) {
      contacts.setSetting(KEPT_BROKEN, kept);
      ctx.log.error("the guest list can't be read; it's kept aside and no guest can join until it's fixed");
    }
    return undefined;
  };
  const all = (): HostedGuest[] => read() ?? [];
  /** Fails closed: an unreadable list is never written over, or every guest would be forgotten. */
  const keep = (guests: HostedGuest[]) => {
    if (read() === undefined) return;
    contacts.setSetting(KEPT, JSON.stringify(guests));
  };
  const filed = (): Record<string, FiledIssue[]> => {
    try {
      const kept = contacts.setting(FILED);
      return kept ? (JSON.parse(kept) as Record<string, FiledIssue[]>) : {};
    } catch {
      return {};
    }
  };

  /** A guest as this laptop's window lists it: in Devices' Guests (unless removed) and as their chat's name. */
  const listed = (g: HostedGuest): KnownDevice => {
    const here = sockets.has(g.id);
    return { id: g.id, name: g.name, lastSeen: here ? Date.now() : g.lastSeen, guest: true, here, ...(g.removed && { removed: true as const }) };
  };
  const changed = (guestId: string) => {
    const g = all().find((x) => x.id === guestId);
    if (g) ctx.tellWindow({ type: "device:updated", device: listed(g) });
  };

  const send = (s: Session, value: unknown) => {
    if (s.socket.readyState === s.socket.OPEN) s.socket.send(s.outbound.sealJson(value));
  };
  const removedFrame = () => ({ t: "removed", host: { name: ctx.selfName() } });

  /** Every pull waiting on a guest's page fails: they've gone, or been removed. */
  const dropPulls = (guestId: string, err: Error, id?: string) => {
    for (const [req, p] of pulls) {
      if (p.guestId !== guestId || (id !== undefined && p.id !== id)) continue;
      clearTimeout(p.timer);
      pulls.delete(req);
      p.reject(err);
    }
  };

  // ---------- Messages ----------

  /** A message as the guest's page reads it. */
  const wire = (m: Message) => {
    const a = m.attachment;
    const host = m.senderId === "self";
    // This laptop's own file it stopped streaming: drawn blurred there, as the apps draw a stopped stream.
    const stopped = host && !!a?.streamed && !!a.stopped;
    // Its JPEG preview, only where the page can't read one: stopped, or a HEIC photo (no browser but Safari draws those, and
    // this laptop may have no maker of its own for /g/file?size=). Every other one reads its picture from here when shown.
    const thumb = host && a?.thumb && isMedia(a.mimeType) && (stopped || isHeic(a)) ? a.thumb : undefined;
    const album = m.albumId && m.albumCount !== undefined && m.albumIndex !== undefined && m.albumCount > 1 ? m : undefined;
    return {
      id: m.id,
      from: m.senderId === "self" ? "host" : "guest",
      ...(m.text !== undefined && { text: m.text }),
      // What it answers: its id, whose it was and a line of it, so the page quotes it even when it's not loaded there.
      ...(m.replyTo && { replyTo: { id: m.replyTo.id, from: m.replyTo.senderId === "self" ? "host" : "guest", preview: m.replyTo.preview } }),
      // Its shape and length, so its bubble is drawn at its size before its picture comes (/g/file?size=).
      ...(a && { file: { name: a.name, size: a.size, mime: a.mimeType, ...(a.ratio && { ratio: a.ratio }), ...(a.seconds && { seconds: a.seconds }), ...(thumb && { thumb }), ...(stopped && { stopped: true }) } }),
      // A guest's own album goes back with the id their page gave it.
      ...(album && { album: { id: album.albumId!.startsWith("guest:") ? album.albumId!.split(":").slice(2).join(":") : album.albumId!, count: album.albumCount!, index: album.albumIndex! } }),
      // Changed by its sender, when; deleted for everyone: only who and when are left, shown as "This message was deleted".
      ...(m.editedAt && !m.deleted && { edited: m.editedAt }),
      ...(m.deleted && { deleted: true }),
      at: m.createdAt,
    };
  };
  /** What a guest's page is shown of a chat: messages with words or a file, and those deleted for everyone, as such. */
  const shownToGuest = (m: Message) => m.deleted || m.text !== undefined || !!m.attachment;

  /** The message a guest's reply answers, in their chat, quoted as this laptop's own replies are. */
  const quoted = (chatId: string, replyTo: unknown): Pick<Message, "replyTo"> => {
    if (typeof replyTo !== "string" || !ID.test(replyTo)) return {};
    const original = contacts.message(replyTo);
    if (!original || original.chatId !== chatId || original.deleted) return {};
    const reply: ReplyPreview = { id: original.id, senderId: original.senderId, senderName: original.senderName, preview: (original.text ?? "📄 Attachment").slice(0, 120) };
    return { replyTo: reply };
  };

  /** A guest's message: kept, shown to the window with a notification, and echoed back as the contract says. */
  const said = (s: Session, m: Message) => {
    ctx.chats.addGuestMessage(m);
    const kept = contacts.message(m.id);
    if (kept?.chatId === m.chatId) send(s, { t: "msg", msg: wire(kept) });
  };

  async function heard(s: Session, guest: HostedGuest, o: Record<string, unknown>) {
    const chatId = guestChatId(guest.id);
    const now = Date.now();
    const id = () => {
      const v = str(o, "id");
      if (!v || !ID.test(v)) throw new Error("Bad id");
      return v;
    };
    switch (o.t) {
      case "send": {
        const text = str(o, "text")?.slice(0, MAX_TEXT_LENGTH);
        if (!text?.trim()) return;
        return said(s, { id: id(), chatId, senderId: guest.id, senderName: guest.name, createdAt: now, text, ...quoted(chatId, o.replyTo) });
      }
      case "offer": {
        const file = o.file && typeof o.file === "object" ? (o.file as Record<string, unknown>) : undefined;
        if (!file) throw new Error("No file");
        const name = str(file, "name")?.slice(0, 255).trim() || "File";
        const size = num(file, "size");
        if (size === undefined || size < 0 || !Number.isSafeInteger(size)) throw new Error("No size");
        const mime = str(file, "mime")?.slice(0, 255);
        const mimeType = mime?.includes("/") ? mime : "application/octet-stream";
        // A photo's or video's small preview from the browser, its shape and length, so it's drawn as one, as a paired
        // phone's stream is; anything off, and it's left out.
        const thumb = StreamThumbSchema.safeParse(file.thumb).success && isMedia(mimeType) ? (file.thumb as string) : undefined;
        const ratio = num(file, "ratio");
        const seconds = num(file, "seconds");
        // Sent with others: one album, its full count shown at once. Anything off about it, and it's a file alone.
        const a = o.album && typeof o.album === "object" ? (o.album as Record<string, unknown>) : undefined;
        const albumId = a && str(a, "id");
        const count = a && num(a, "count");
        const index = a && num(a, "index");
        const album =
          albumId && ID.test(albumId) && Number.isInteger(count) && count! >= 2 && count! <= MAX_ALBUM && Number.isInteger(index) && index! >= 0 && index! < count!
            ? { albumId: `guest:${guest.id}:${albumId}`, albumCount: count!, albumIndex: index! }
            : undefined;
        const messageId = id();
        // The same file offered again after a refresh: its stream carries on instead of staying stopped.
        const old = contacts.message(messageId);
        if (mayResume(old, chatId, guest.id, size)) ctx.chats.guestStream(messageId, false);
        const attachment: Attachment = {
          name,
          size,
          mimeType,
          status: "live",
          streamed: true,
          ...(thumb && { thumb }),
          ...(ratio !== undefined && ratio >= 0.1 && ratio <= 10 && isMedia(mimeType) && { ratio }),
          ...(seconds !== undefined && Number.isInteger(Math.round(seconds)) && seconds >= 0 && seconds <= 1_000_000 && { seconds: Math.round(seconds) }),
        };
        return said(s, { id: messageId, chatId, senderId: guest.id, senderName: guest.name, createdAt: now, attachment, ...quoted(chatId, o.replyTo), ...album });
      }
      case "edit":
      case "delete": {
        const messageId = id();
        const old = contacts.message(messageId);
        const text = o.t === "edit" ? str(o, "text")?.slice(0, MAX_TEXT_LENGTH) : undefined;
        // Refused (not theirs, too old to delete, nothing left to say): their page is shown it as it is here, undoing its change.
        if (!mayChange(old, chatId, guest.id, now, o.t === "edit") || (o.t === "edit" && !text?.trim())) {
          if (old?.chatId === chatId && shownToGuest(old)) send(s, { t: "msg", msg: wire(old) });
          return;
        }
        if (o.t === "edit") {
          if (text === old!.text) return void send(s, { t: "msg", msg: wire(old!) });
          const edited = ctx.chats.guestEdit(messageId, text!);
          if (edited) send(s, { t: "msg", msg: wire(edited) });
          return;
        }
        // A file of theirs deleted: it's no longer read from their page.
        dropPulls(guest.id, new HttpError(410, "No longer shared"), messageId);
        const gone = ctx.chats.guestDelete(messageId);
        if (gone) send(s, { t: "msg", msg: wire(gone) });
        return;
      }
      case "seen": {
        contacts.markRead(chatId, guest.id, now);
        ctx.tellWindow({ type: "chat:read", read: { chatId, deviceId: guest.id, upTo: now } });
        return;
      }
      case "report":
        return void report(s, guest, str(o, "text") ?? "", o.shots);
      case "issues":
        return void issues(s, guest);
      case "plain": {
        // A Save on an iPhone of a file too big to open there: a one-use link to it, served UNENCRYPTED. Asked for
        // only over this sealed socket (never with the plain ticket header, which anyone on the Wi-Fi can see), and
        // only for a file at least GUEST_PLAIN_MIN_BYTES, after the guest said yes on their page.
        const messageId = id();
        const a = hostFile(guest.id, messageId);
        if (!a || a.size < GUEST_PLAIN_MIN_BYTES) return send(s, { t: "plain", id: messageId, why: "This file can't be saved that way." });
        for (const [k, p] of plains) if (p.until < now) plains.delete(k);
        const token = b64u(randomBytes(32));
        plains.set(token, { ticket: s.ticket, guestId: guest.id, id: messageId, until: now + GUEST_PLAIN_MS });
        return send(s, { t: "plain", id: messageId, token });
      }
      case "gone": {
        const req = num(o, "req");
        const p = req === undefined ? undefined : pulls.get(req);
        if (!p || p.guestId !== guest.id) return;
        clearTimeout(p.timer);
        pulls.delete(req!);
        p.reject(new HttpError(410, "No longer shared"));
        return;
      }
      default:
        return;
    }
  }

  /** A sealed pull answer, opened: that pull's next bytes; none ends it. */
  function answered(guestId: string, req: number, payload: Uint8Array) {
    const p = pulls.get(req);
    if (!p || p.guestId !== guestId) return;
    clearTimeout(p.timer);
    const done = (err?: Error) => {
      pulls.delete(req);
      if (err) p.reject(err);
      else p.resolve(Buffer.concat(p.parts, p.got));
    };
    if (!payload.length) return done(p.got === p.want ? undefined : new HttpError(503, "Cut short"));
    p.parts.push(Buffer.from(payload));
    p.got += payload.length;
    if (p.got > p.want) return done(new HttpError(502, "Too much"));
    p.timer = setTimeout(() => done(new HttpError(503, "Not answering")), PULL_WAIT_MS);
  }

  /** Bytes [start, end] of a guest's offered file `id`, asked of their page. */
  function pull(s: Session, id: string, start: number, end: number): Promise<Buffer> {
    const req = (reqs = (reqs + 1) % 0x7fffffff);
    return new Promise((resolve, reject) => {
      const p: Pull = { guestId: s.guestId, id, want: end - start + 1, parts: [], got: 0, resolve, reject, timer: setTimeout(() => {
        pulls.delete(req);
        reject(new HttpError(503, "Not answering"));
      }, PULL_WAIT_MS) };
      pulls.set(req, p);
      try {
        send(s, { t: "pull", req, id, start, end });
      } catch {
        clearTimeout(p.timer);
        pulls.delete(req);
        reject(new HttpError(503, "Not here"));
      }
    });
  }

  // ---------- Names ----------

  /** When each guest asked to be renamed, this run: for renameRefusal. */
  const renames = new Map<string, number[]>();

  /**
   * A guest asks to be called `name`: kept, shown to the window (Devices, Chats, the chat's title) and said back with the
   * name they have now, and why not when refused. Their guest as kept now.
   */
  function rename(s: Session, guest: HostedGuest, raw: unknown): HostedGuest {
    const now = Date.now();
    const name = guestName(typeof raw === "string" ? raw.slice(0, 1000) : "");
    const times = (renames.get(guest.id) ?? []).filter((t) => now - t < 60_000);
    renames.set(guest.id, [...times, now]);
    const guests = read();
    const kept = guests?.find((g) => g.id === guest.id && !g.removed);
    const why = !guests || !kept ? "Couldn't change your name. Try again later." : renameRefusal(guests, guest.id, name, times, now);
    if (why || !kept || name === kept.name) {
      send(s, { t: "name", name: kept?.name ?? guest.name, ...(why && { why }) });
      return kept ?? guest;
    }
    const now2 = { ...kept, name };
    keep(guests!.map((g) => (g.id === guest.id ? now2 : g)));
    send(s, { t: "name", name });
    changed(guest.id);
    return now2;
  }

  // ---------- Developer issues ----------

  /** When each guest's reports were filed, this run: for reportAllowed. */
  const reported = new Map<string, number[]>();

  async function report(s: Session, guest: HostedGuest, text: string, shotsJson: unknown) {
    if (!text.trim() || !ctx.issues) return;
    const now = Date.now();
    const times = (reported.get(guest.id) ?? []).filter((t) => now - t < 86_400_000);
    if (!reportAllowed(times, now)) return void reported.set(guest.id, times);
    reported.set(guest.id, [...times, now]);
    const title = `Guest: ${text.split("\n")[0]!.slice(0, 80)}`;
    // Up to 5 base64 JPEGs; a bad or oversized one is skipped, never fails the report.
    const shots = (Array.isArray(shotsJson) ? shotsJson : []).slice(0, MAX_REPORT_SHOTS).flatMap((b64) => {
      if (typeof b64 !== "string" || b64.length > (MAX_REPORT_SHOT_BYTES / 3) * 4 + 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return [];
      const bytes = Buffer.from(b64, "base64");
      return bytes.length && bytes.length <= MAX_REPORT_SHOT_BYTES && bytes[0] === 0xff && bytes[1] === 0xd8 ? [bytes] : [];
    });
    const id = await ctx.issues.file(title, [text.slice(0, 20_000), guest.ua], shots).catch((err) => void ctx.log.warn(err, "couldn't file a guest's issue"));
    if (!id || closed) return;
    try {
      const mine = filed();
      mine[guest.id] = [{ id, title, at: Date.now() }, ...(mine[guest.id] ?? [])].slice(0, MAX_GUEST_ISSUES);
      contacts.setSetting(FILED, JSON.stringify(mine));
    } catch (err) {
      ctx.log.warn(err, "couldn't keep a guest's issue");
    }
    send(s, { t: "reported", id });
  }

  function issues(s: Session, guest: HostedGuest) {
    const list = (filed()[guest.id] ?? [])
      .slice()
      .sort((a, b) => b.at - a.at)
      .map((g) => {
        const i = ctx.issues?.get(g.id);
        return {
          id: g.id,
          title: i?.title ?? g.title,
          points: i?.points ?? [],
          at: i?.at ?? g.at,
          // How many screenshots: the page reads each, small, from /g/shot/<id>/<n>.
          shots: i?.shots ?? 0,
          uploaded: !!i?.uploaded,
          ...(i?.status && { status: i.status }),
          ...(i?.fixedIn && { fixedIn: i.fixedIn }),
          ...(i?.uploaded && i.link && { link: i.link }),
        };
      });
    send(s, { t: "issues", list });
  }

  // ---------- The socket ----------

  /** The guest a hello is from, and its connection's keys; throws Denied or Removed. */
  function admit(
    hello: Record<string, unknown>,
    serverRandom: Uint8Array,
    eph: { secret: Uint8Array; pub: Uint8Array },
  ): { guest?: HostedGuest; isNew: boolean; inbound: FrameCipher; h2g: Uint8Array; joining?: { ua: string; name: string; past: HostedGuest[]; pass?: string } } {
    const now = Date.now();
    if (hello.v !== GUEST_VERSION) throw new Denied(OUT_OF_DATE);
    let clientRandom: Uint8Array;
    let box: Uint8Array;
    let guestPub: Uint8Array;
    let shared: Uint8Array;
    try {
      clientRandom = unb64u(str(hello, "r") ?? "");
      box = unb64u(str(hello, "box") ?? "");
      guestPub = unb64u(str(hello, "e") ?? "");
      // Throws on anything but a point on the curve.
      shared = agree(eph.secret, guestPub);
    } catch {
      throw new Denied(UNKNOWN);
    }
    if (clientRandom.length !== 32) throw new Denied(UNKNOWN);
    /** The box opened with keys from `base`, as the connection's first guest-to-host frame; undefined when it doesn't. */
    const opened = (base: Uint8Array) => {
      try {
        const { g2h, h2g } = sessionKeys(base, serverRandom, clientRandom, eph.pub, guestPub, shared);
        const inbound = new FrameCipher(g2h);
        const inner = inbound.open(box);
        if (inner.kind !== "json" || !inner.value || typeof inner.value !== "object") return undefined;
        return { inner: inner.value as Record<string, unknown>, inbound, h2g };
      } catch {
        return undefined;
      }
    };
    // An unreadable guest list: nobody joins (fail closed), rather than a write that forgets every guest.
    const guests = read();
    if (!guests) throw new Denied(LIST_BROKEN);
    const id = str(hello, "g");
    if (id !== undefined) {
      // Removed: their secrets are forgotten, so they're known by their id alone, only to be told it's over.
      if (guests.some((g) => g.id === id && g.removed)) throw new Removed();
      const known = guests.find((g) => !g.removed && g.id === id && g.key && g.token);
      if (!known) throw new Denied(UNKNOWN);
      const got = opened(unb64u(known.key));
      if (!got) throw new Denied(UNKNOWN);
      const token = Buffer.from(str(got.inner, "token") ?? "");
      const want = Buffer.from(known.token);
      if (token.length !== want.length || !timingSafeEqual(token, want)) throw new Denied(UNKNOWN);
      const ua = (str(got.inner, "ua") ?? "").slice(0, 400);
      const now2 = { ...known, ua: ua || known.ua, lastSeen: now };
      keep(guests.map((g) => (g.id === id ? now2 : g)));
      return { guest: now2, isNew: false, inbound: got.inbound, h2g: got.h2g };
    }
    const inviteId = str(hello, "i");
    const invite = inviteId !== undefined ? joins.get(inviteId) : undefined;
    if (!invite || invite.until < now) throw new Denied(inviteId !== undefined ? "This invite has expired. Ask for a new QR code." : UNKNOWN);
    const got = opened(invite.key);
    if (!got) throw new Denied("This invite can't be used. Ask for a new QR code.");
    const ua = (str(got.inner, "ua") ?? "").slice(0, 400);
    const name = str(got.inner, "name")?.trim().slice(0, 40) || nameFor(ua);
    // Its guest pass, when it came through GUEST_SITE sealed to this laptop, for this address and invite: a known one is
    // that guest, back without asking the owner.
    const me = contacts.identity();
    const at = ctx.address()?.replace(/^http:\/\//, "");
    const pass = at ? sealedPass(got.inner.pass, Buffer.from(me.privateKey.export({ format: "jwk" }).d!, "base64url"), Buffer.from(me.publicKey, "base64url"), inviteId!, [at]) : undefined;
    // Else past guests not here now: it may be one of them, whose saved login this browser lost. Only the owner can
    // say. At most MAX_ASKS asks at once: past that, someone new (as an unanswered ask would be), so no one queues.
    const who = whoJoins(guests, pass, (g) => sockets.has(g), asks.size);
    if (who.ask.length) return { isNew: true, inbound: got.inbound, h2g: got.h2g, joining: { ua, name, past: who.ask, pass } };
    const { kept, guest } = settled(guests, who.known, ua, name, now, pass);
    keep(kept);
    return { guest, isNew: true, inbound: got.inbound, h2g: got.h2g };
  }

  /** Sealed: their id, token and this connection's ticket and file key, a new guest's key, and the chat's last messages. */
  function welcome(s: Session, guest: HostedGuest, isNew: boolean) {
    const chatId = guestChatId(guest.id);
    const history = contacts.recentMessages(chatId, HISTORY).filter(shownToGuest);
    send(s, {
      t: "welcome",
      guestId: guest.id,
      token: guest.token,
      name: guest.name,
      ticket: s.ticket,
      fileKey: b64u(s.fileKey),
      ...(isNew && { key: guest.key }),
      // The app a guest on Android installs from /g/app.apk: its size, when this laptop keeps one, for the install sheet.
      host: { name: ctx.selfName(), ...(ctx.apk && { apkSize: ctx.apk.size }), ...(ctx.selfFace?.() && { face: ctx.selfFace()! }) },
      history: history.map(wire),
    });
  }

  /**
   * One guest's socket, from its handshake to its end: a fresh random value in `hi`; the hello answers with the
   * guest's and a sealed box; from then on every frame both ways is sealed (binary), and a plain one, or one that
   * doesn't open as the next, closes it. Anything wrong closes this socket, and only it.
   */
  function serve(socket: WebSocket) {
    const serverRandom = randomBytes(32);
    // This connection's ephemeral ECDH key: its secret is forgotten with this closure.
    const eph = ephemeral();
    let session: Session | undefined;
    let guest: HostedGuest | undefined;
    /** Waiting for the window to say who this browser is: its ask's id. */
    let asking: string | undefined;
    let heardAt = Date.now();
    const end = () => {
      try {
        socket.close();
      } catch {
        // Already gone.
      }
    };
    const helloWait = setTimeout(end, HELLO_MS);
    const ping = setInterval(() => {
      if (!session) return;
      if (Date.now() - heardAt > SILENT_MS) return socket.terminate();
      send(session, { t: "ping" });
    }, PING_MS);
    socket.send(JSON.stringify({ t: "hi", v: GUEST_VERSION, r: b64u(serverRandom), e: b64u(eph.pub) }));

    socket.on("message", (data: RawData, isBinary: boolean) => {
      heardAt = Date.now();
      try {
        if (closed) return end();
        const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
        if (!session) {
          if (isBinary) return end();
          const hello = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
          if (!hello || hello.t !== "hello") return end();
          clearTimeout(helloWait);
          let admitted: ReturnType<typeof admit>;
          try {
            admitted = admit(hello, serverRandom, eph);
          } catch (err) {
            if (err instanceof Removed) socket.send(JSON.stringify(removedFrame()));
            else if (err instanceof Denied) socket.send(JSON.stringify({ t: "denied", why: err.message }));
            else ctx.log.warn(err, "a guest's hello failed");
            return end();
          }
          session = { socket, guestId: "", inbound: admitted.inbound, outbound: new FrameCipher(admitted.h2g), ticket: b64u(randomBytes(32)), fileKey: randomBytes(32) };
          if (admitted.guest) return void letIn(admitted.guest, admitted.isNew);
          return ask(session, admitted.joining!);
        }
        if (!isBinary) throw new Error("Plain frame after the handshake");
        const frame = session.inbound.open(bytes);
        // Still waiting to be let in: nothing it says counts yet.
        if (!guest) return;
        if (frame.kind === "pull") return answered(session.guestId, frame.req, frame.payload);
        if (!frame.value || typeof frame.value !== "object") return;
        const o = frame.value as Record<string, unknown>;
        // A new name: what later messages of theirs carry, too.
        if (o.t === "rename") return void (guest = rename(session, guest, o.name));
        void heard(session, guest!, o).catch((err) => {
          ctx.log.debug(err, "a guest's frame was refused");
          end();
        });
      } catch (err) {
        ctx.log.debug(err, "a guest's socket closed on a bad frame");
        end();
      }
    });

    /** Let in as `who`: this connection is theirs, and their page is welcomed with their history. */
    function letIn(who: HostedGuest, isNew: boolean) {
      const s = session!;
      guest = who;
      s.guestId = who.id;
      tickets.set(s.ticket, s);
      // The same guest in a second tab: the newest one is theirs, the older one ends.
      const old = sockets.get(who.id);
      sockets.set(who.id, s);
      if (old) {
        tickets.delete(old.ticket);
        old.socket.close();
      }
      // A new guest's key, or a past one's new key, handed to this browser: the only time it travels.
      welcome(s, who, isNew);
      changed(who.id);
    }

    /**
     * The window is asked who a joining browser is, while its page says it's waiting, for as long as it takes: only an
     * answer decides (closing the question in the window doesn't), and a window opened later is asked too. With no
     * window open to ask, it's someone new at once. Picked, a past guest is handed to this browser with a new key and token
     * (their old ones stop working) and their history; anyone else is a new guest.
     */
    function ask(s: Session, joining: { ua: string; name: string; past: HostedGuest[]; pass?: string }) {
      const id = randomBytes(16).toString("hex");
      const entry: GuestAsk = { id, name: joining.name, past: joining.past.map((g) => ({ id: g.id, name: g.name, lastSeen: g.lastSeen })) };
      const settle = (pick: string | undefined, gone = false) => {
        if (asking !== id) return;
        asking = undefined;
        asks.delete(id);
        ctx.tellWindow({ type: "guest:asked", askId: id });
        if (gone || closed || socket.readyState !== socket.OPEN) return;
        try {
          const { kept, guest: who } = settled(all(), pick, joining.ua, joining.name, Date.now(), joining.pass);
          keep(kept);
          letIn(who, true);
        } catch (err) {
          ctx.log.warn(err, "couldn't let a guest in");
          end();
        }
      };
      asking = id;
      asks.set(id, { ask: entry, settle: (pick) => settle(pick) });
      send(s, { t: "wait", host: { name: ctx.selfName() } });
      if (ctx.tellWindow({ type: "guest:asking", ask: entry }) === false) return settle(undefined);
      socket.once("close", () => settle(undefined, true));
    }

    socket.on("close", () => {
      clearTimeout(helloWait);
      clearInterval(ping);
      if (!session || !guest) return;
      tickets.delete(session.ticket);
      for (const [k, p] of plains) if (p.ticket === session.ticket) plains.delete(k);
      if (sockets.get(guest.id) !== session) return;
      sockets.delete(guest.id);
      dropPulls(guest.id, new HttpError(503, "Its sender isn't here"));
      if (closed) return;
      try {
        // When they were last here, kept as their socket ends.
        const guests = all();
        if (guests.some((g) => g.id === guest!.id && !g.removed)) keep(guests.map((g) => (g.id === guest!.id ? { ...g, lastSeen: Date.now() } : g)));
        changed(guest.id);
      } catch (err) {
        ctx.log.debug(err, "couldn't note when a guest left");
      }
    });
    socket.on("error", () => end());
  }

  // ---------- HTTP ----------

  /** The guest page, gzipped once: it doesn't change while the app runs. */
  let page: Promise<{ plain: Buffer; gzipped: Buffer } | undefined> | undefined;
  const readPage = () =>
    (page ??= (async () => {
      if (!ctx.pagePath) return undefined;
      const plain = await readFile(ctx.pagePath);
      return { plain, gzipped: await zip(plain) };
    })().catch(() => (page = undefined)));

  app.get("/g", async (request, reply) => {
    const built = await readPage();
    if (!built) return reply.code(404).type("text/plain; charset=utf-8").send("The guest page isn't built.");
    const gzipped = String(request.headers["accept-encoding"] ?? "").includes("gzip");
    reply.header("cache-control", "no-store").header("vary", "accept-encoding").type("text/html; charset=utf-8");
    if (gzipped) reply.header("content-encoding", "gzip");
    return reply.send(gzipped ? built.gzipped : built.plain);
  });

  app.get("/g/ws", { websocket: true }, (socket) => serve(socket));

  /** The app for a guest on Android: this laptop's own copy when it keeps one, else the release's. */
  app.get("/g/app.apk", async (_request, reply) => reply.redirect(ctx.apk?.href ?? RELEASE_APK, 302));

  /** One of this laptop's own files in that guest's chat, still shared as sent: what /g/file and /g/plain may serve. */
  const hostFile = (guestId: string, id: string): Attachment | undefined => {
    const m = contacts.message(id);
    const a = m?.chatId === guestChatId(guestId) && m.senderId === "self" && !m.deleted ? m.attachment : undefined;
    return a && !(a.streamed && a.stopped) && a.status === "ready" ? a : undefined;
  };

  /**
   * The guest a file read is from: by the ticket header their page got in its sealed welcome, alive only while their
   * connection is, with that connection's file key. Seeing it on the Wi-Fi only gets someone sealed bytes they can't open.
   */
  const ticketed = (request: FastifyRequest): { guest: HostedGuest; key: Uint8Array } | undefined => {
    const s = tickets.get(String(request.headers[TICKET_HEADER] ?? ""));
    const guest = s ? all().find((g) => g.id === s.guestId && !g.removed && g.key) : undefined;
    return guest && { guest, key: s!.fileKey };
  };

  /**
   * One of this laptop's own files in a guest's chat, to that guest alone, sealed (a fresh salt, then 64 KB chunks), by
   * range of whole chunks. Plain octets with no name: its type and name are in the sealed chat.
   */
  app.get<{ Params: { id: string }; Querystring: { size?: string } }>("/g/file/:id", async (request, reply) => {
    const who = ticketed(request);
    if (!who) return reply.code(401).send();
    const a = hostFile(who.guest.id, request.params.id);
    const m = a && contacts.message(request.params.id);
    if (!m || !a) return reply.code(404).send();
    reply.header("cache-control", "no-store");
    // `?size=`: a photo's or video's picture at a bubble's or grid tile's size, a few KB instead of the whole file.
    if (request.query.size !== undefined) {
      const px = Number(request.query.size);
      if (!THUMB_SIZES.has(px) || !isMedia(a.mimeType)) return reply.code(404).send();
      const jpeg = await ctx.thumbnail(m.id, a, px).catch(() => undefined);
      if (!jpeg) return reply.code(404).send();
      return reply.type("application/octet-stream").send(sealWhole(who.key, `thumb:${m.id}:${px}`, jpeg));
    }
    const path = await ctx.chats.localPath(m.id).catch(() => undefined);
    if (!path) return reply.code(404).send();
    return sealedRanged(request, reply, path, a.size, who.key, `file:${m.id}`);
  });

  /**
   * One of this laptop's own files by a plain link its guest asked for (case "plain"), UNENCRYPTED, as a download: the
   * link works once, within GUEST_PLAIN_MS, while the connection that asked for it lasts, for that file alone. No
   * ranges: a used link is gone, so a broken download is asked for again from the page.
   */
  app.get<{ Params: { token: string } }>("/g/plain/:token", async (request, reply) => {
    const p = plains.get(request.params.token);
    plains.delete(request.params.token);
    const s = p && tickets.get(p.ticket);
    const guest = p && s && s.guestId === p.guestId ? all().find((g) => g.id === p.guestId && !g.removed && g.key) : undefined;
    const a = p && guest && p.until >= Date.now() ? hostFile(guest.id, p.id) : undefined;
    if (!p || !a || a.size < GUEST_PLAIN_MIN_BYTES) return reply.code(404).send();
    const path = await ctx.chats.localPath(p.id).catch(() => undefined);
    const file = path && (await open(path, "r").catch(() => undefined));
    if (!file) return reply.code(404).send();
    const ascii = a.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return reply
      .header("cache-control", "no-store")
      .header("content-disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.name)}`)
      .header("content-length", a.size)
      .type(a.mimeType || "application/octet-stream")
      .send(file.createReadStream());
  });

  /** A screenshot of one of the guest's own issues, small (or at full size with `?full=1`), sealed as a file body. Only that guest's issues. */
  app.get<{ Params: { issue: string; n: string }; Querystring: { full?: string } }>("/g/shot/:issue/:n", async (request, reply) => {
    const who = ticketed(request);
    if (!who) return reply.code(401).send();
    const n = Number(request.params.n);
    if (!Number.isInteger(n) || n < 0 || !(filed()[who.guest.id] ?? []).some((i) => i.id === request.params.issue)) return reply.code(404).send();
    const jpeg = await ctx.issues?.shot(request.params.issue, n, request.query.full === "1" ? FULL_SHOT_PX : SHOT_PX).catch(() => undefined);
    if (!jpeg) return reply.code(404).send();
    return reply.header("cache-control", "no-store").type("application/octet-stream").send(sealWhole(who.key, `shot:${request.params.issue}:${n}`, jpeg));
  });

  /** A file's bytes sealed for a guest: all of them, or the whole chunks covering the one range asked for. */
  async function sealedRanged(request: FastifyRequest, reply: FastifyReply, path: string, size: number, key: Uint8Array, what: string) {
    const asked = size > 0 ? /^bytes=(\d+)-(\d*)$/.exec(String(request.headers.range ?? "").trim()) : null;
    const span = asked ? chunkSpan(size, Number(asked[1]), asked[2] ? Number(asked[2]) : size - 1) : { first: 0, last: chunkCount(size) - 1, from: 0, to: size - 1 };
    if (!span) return reply.code(416).header("content-range", `bytes */${size}`).send();
    const file = await open(path, "r").catch(() => undefined);
    if (!file) return reply.code(404).send();
    const read = async (into: Buffer, at: number) => (await file.read(into, 0, into.length, at)).bytesRead;
    const body = Readable.from(
      (async function* () {
        try {
          yield* sealedChunks(read, key, what, size, span.first, span.last);
        } finally {
          await file.close().catch(() => {});
        }
      })(),
    );
    reply
      .code(asked ? 206 : 200)
      .header("accept-ranges", "bytes")
      .header("content-length", sealedLength(size, span.first, span.last))
      .type("application/octet-stream");
    if (asked) reply.header("content-range", `bytes ${span.from}-${span.to}/${size}`);
    return reply.send(body);
  }

  return {
    /**
     * A fresh invite, joinable for GUEST_INVITE_MS and as often as needed meanwhile; undefined without a Wi-Fi address.
     * `url` goes through GUEST_SITE for the guest's pass; `direct`, the same invite straight here, works without internet.
     */
    invite(): { url: string; direct: string; until: number } | undefined {
      const at = ctx.address();
      if (!at) return undefined;
      const now = Date.now();
      for (const [id, j] of joins) if (j.until < now) joins.delete(id);
      const id = b64u(randomBytes(16));
      const key = randomBytes(32);
      const until = now + GUEST_INVITE_MS;
      joins.set(id, { key, until });
      const direct = `${at}/g#i=${id}&k=${b64u(key)}`;
      return { url: siteLink(direct, contacts.identity().publicKey) ?? direct, direct, until };
    },

    /** Every guest as the window lists them, removed ones too (their chats keep their names). */
    listed: () => all().map(listed),

    /** Guest chats for the window's lists: each guest's, a removed one's until it's cleared. */
    chats: () => all().map((g) => guestChatId(g.id)),

    here: (id: string) => sockets.has(id),

    /** Joining browsers still waiting for the window's answer, oldest first: told again to a window that opens. */
    asking: (): GuestAsk[] => [...asks.values()].map((a) => a.ask),

    /** The window's answer to a GuestAsk: `guestId` one of its past guests, or none for someone new. */
    answer(askId: string, guestId: string | undefined) {
      const waiting = asks.get(askId);
      if (!waiting) throw new HttpError(404, "They've already joined");
      if (guestId !== undefined && !waiting.ask.past.some((g) => g.id === guestId)) throw new HttpError(404, "No such guest");
      waiting.settle(guestId);
    },

    /**
     * The owner removes a guest: their secrets are forgotten so their saved credentials stop working, their page is
     * told `removed` and closed, and they leave Devices' Guests. Their chat stays until cleared.
     */
    remove(guestId: string) {
      const guests = all();
      if (!guests.some((g) => g.id === guestId)) throw new HttpError(404, "No such guest");
      keep(guests.map((g) => (g.id === guestId ? { ...g, token: "", key: "", pass: undefined, removed: true } : g)));
      const s = sockets.get(guestId);
      if (s) {
        sockets.delete(guestId);
        tickets.delete(s.ticket);
        dropPulls(guestId, new HttpError(503, "Its sender isn't here"));
        send(s, removedFrame());
        s.socket.close();
      }
      changed(guestId);
    },

    /** A guest's chat was cleared here: their page empties too, now if they're here. */
    cleared(chatId: string) {
      if (!isGuestChat(chatId)) return;
      const s = sockets.get(chatId.slice("guest:".length));
      if (s) send(s, { t: "cleared" });
    },

    /**
     * One of this laptop's own messages in a guest's chat, new, edited or deleted for everyone: to them now if they're
     * here, else with their history.
     */
    sent(m: Message) {
      if (!isGuestChat(m.chatId)) return;
      const s = sockets.get(m.chatId.slice("guest:".length));
      if (s && shownToGuest(m)) send(s, { t: "msg", msg: wire(m) });
    },

    /**
     * Bytes [start, end] of a file a guest offered, pulled from their browser a chunk-aligned megabyte at a time.
     * 503 while they're away, 410 once their page can't read it any more (and it shows as stopped).
     */
    async *bytes(message: Message, start: number, end: number): AsyncGenerator<Buffer> {
      const a = message.attachment;
      if (!a?.streamed || a.status !== "live" || message.senderId === "self" || message.deleted) throw new HttpError(404, "Attachment not found");
      if (a.stopped) throw new HttpError(410, "No longer shared");
      const last = Math.min(end, a.size - 1);
      for (let at = Math.floor(start / GUEST_CHUNK) * GUEST_CHUNK; at <= last; at += PULL_BYTES) {
        const s = sockets.get(message.senderId);
        if (!s || closed) throw new HttpError(503, "Its sender isn't here");
        // Deleted for everyone by its sender meanwhile: no more of it is read.
        if (contacts.message(message.id)?.deleted) throw new HttpError(410, "No longer shared");
        // Up to the chunk holding what's wanted last: no more than needed, still whole chunks.
        const to = Math.min(a.size - 1, at + PULL_BYTES - 1, (Math.floor(last / GUEST_CHUNK) + 1) * GUEST_CHUNK - 1);
        let bytes: Buffer;
        try {
          bytes = await pull(s, message.id, at, to);
        } catch (err) {
          if (err instanceof HttpError && err.statusCode === 410) ctx.chats.guestStream(message.id, true);
          throw err;
        }
        const cut = bytes.subarray(Math.max(0, start - at), last - at + 1);
        if (cut.length) yield cut;
      }
    },

    close() {
      closed = true;
      asks.clear();
      for (const s of sockets.values()) s.socket.close();
      sockets.clear();
      tickets.clear();
      plains.clear();
      for (const p of pulls.values()) {
        clearTimeout(p.timer);
        p.reject(new HttpError(503, "Its sender isn't here"));
      }
      pulls.clear();
    },
  };
}
export type Guests = ReturnType<typeof registerGuests>;
