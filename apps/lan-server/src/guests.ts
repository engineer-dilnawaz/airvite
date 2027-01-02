import { createCipheriv, createDecipheriv, createECDH, createHash, getCiphers, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { journal } from "./journal.js";
import { open, readFile, rm, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { RawData, WebSocket } from "ws";
import { isReactionEmoji, DELETE_FOR_EVERYONE_MS, GUEST_INVITE_MS, GUEST_RETURN_MS, GUEST_SITE, GUEST_PLAIN_MIN_BYTES, GUEST_PLAIN_MS, isMedia, MAX_DEVICE_NAME_LENGTH, MAX_TEXT_LENGTH, StreamThumbSchema, guestChatId, isGuestChat, type Attachment, type GuestAsk, type KnownDevice, type Message, type ReplyPreview, type ServerEvent, type ShareDetail, type ShareRequest, type ShareSummary, SHARE_EXPIRY_MS, SHARE_MAX_FILES } from "@landrop/protocol";
import { agree, b64u, bodyKey, chunkCount, chunkSpan, ephemeral, FrameCipher, GUEST_CHUNK, GUEST_SALT, GUEST_VERSION, nonceOf, seal, sealedLength, sessionKeys, unb64u } from "@landrop/protocol/guest-crypto";
import { HttpError } from "./chat.js";
import type { ContactsStore } from "./contacts.js";
import { reactable } from "./reactions.js";
import { browserName, canRemove, viewerTitle, deviceOf, freshShare, mustAsk, relast, shareDecision, shareLinks, shareState, shownFile, viewerShown, type KeptShareFile, type Share, type ShareStore } from "./shares.js";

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
/** A file picked for a link, by where it is on this computer, named and typed by the route. */
interface PickedShareFile {
  path: string;
  name: string;
  mime: string;
  ratio?: number;
  seconds?: number;
  folder?: string;
}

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
  /** A guest's reaction to a message in their chat (checked by mayReact; null takes it back), kept as "guest". */
  guestReact(id: string, emoji: string | null, name: string): Message | undefined;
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
  /** Share links made on this Wi-Fi (shares.ts); none, and a share hello is answered as an unknown link. */
  shares?: ShareStore;
  /** A share file's picture at most `px` on its long side, from where it is on this computer. */
  shareThumbnail?(id: string, path: string, px: number, name: string): Promise<Buffer | undefined>;
  /** The host app's folder of files made for share links: a deleted link's files in it are deleted too. */
  shareFilesDir?: string;
  /** Someone asks to open a private share link: the desktop app says so (an OS notification opening that link). */
  onShareRequest?(request: { shareId: string; name: string }): void;
  log: FastifyBaseLogger;
}

const KEPT = "hosted_guests";
/** The guest list as it was the first time it couldn't be read: kept aside, never overwritten. */
const KEPT_BROKEN = "hosted_guests_unreadable";
/** Said to a joining browser while the guest list can't be read: nobody is let in rather than everyone forgotten. */
const LIST_BROKEN = "This computer can't read its guest list right now, so nobody can join. Try again later.";
const FILED = "guest_issues";
/** Invites kept (KeptInvite[]), as the guest list is: their keys open a known guest's hello for GUEST_RETURN_MS. */
const INVITES = "guest_invites";
/** Invites kept at most: the newest, so the list can't grow forever. As the phone's. */
export const MAX_INVITES = 200;
const EXPIRED = "This invite has expired. Ask for a new QR code.";
const MAX_GUEST_ISSUES = 200;
/** The header a guest's page shows its ticket in on /g/file and /g/shot reads. */
export const TICKET_HEADER = "x-airvite-ticket";
const UNKNOWN = "This computer doesn't know this browser any more. Ask for a new QR code.";
/** Said (plain) to a share hello for a link this computer doesn't have, or whose box doesn't open with its key. */
const LINK_INVALID = "This link isn't valid. Ask for a new one.";
/** A share id: 16 random bytes, base64url. */
const SHARE_ID = /^[A-Za-z0-9_-]{22}$/;
/** setTimeout's longest wait; a share's expiry further off is looked at again then. */
const MAX_TIMER_MS = 2 ** 31 - 1;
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
 * public key (b64u point), which the site seals the guest's pass to: undefined for any other link. `name`, this host's,
 * rides along as `n` (its first 40 characters, URL-encoded; PLAIN and unauthenticated, only a label for the site's saved
 * chat), as the phone's.
 */
export function siteLink(direct: string, hostKey: string, name?: string): string | undefined {
  const m = /^http:\/\/([^/#]+)\/g#(i=[A-Za-z0-9_-]+&k=[A-Za-z0-9_-]+)$/.exec(direct);
  // Lone surrogates out first: encodeURIComponent throws on them.
  const n = Array.from((name ?? "").replace(/\p{Cs}/gu, "")).slice(0, 40).join("");
  return m ? `${GUEST_SITE}/g#h=${m[1]}&${m[2]}&g=${hostKey}${n ? `&n=${encodeURIComponent(n)}` : ""}` : undefined;
}

/** An invite as kept: its public id, its key (b64u; in the QR after `#`), when it was made and until when anyone may join. */
export interface KeptInvite {
  id: string;
  key: string;
  at: number;
  until: number;
}

/** The invites to keep at `now`: made within GUEST_RETURN_MS, the newest MAX_INVITES. As the phone's Guests.keptInvites. */
export function keptInvites(list: KeptInvite[], now: number): KeptInvite[] {
  return list.filter((j) => now - j.at < GUEST_RETURN_MS).sort((a, b) => b.at - a.at).slice(0, MAX_INVITES);
}

/** The kept invites from their saved text; anything unreadable is left out (only known guests' returns are lost). */
export function parsedInvites(raw: string | undefined): KeptInvite[] {
  try {
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((j): j is KeptInvite => typeof j?.id === "string" && typeof j.key === "string" && Number.isFinite(j.at) && Number.isFinite(j.until)) : [];
  } catch {
    return [];
  }
}

/**
 * Who may join with an invite at `now`: "anyone" until its `until` (GUEST_INVITE_MS); then "known", only a guest this
 * host already knows by their pass, until GUEST_RETURN_MS after it was made; undefined after that, or with no invite.
 * As the phone's Guests.inviteOpenTo.
 */
export function inviteOpenTo(j: KeptInvite | undefined, now: number): "anyone" | "known" | undefined {
  if (!j || now - j.at >= GUEST_RETURN_MS) return undefined;
  return j.until >= now ? "anyone" : "known";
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
 * Whether a guest may react with `emoji` (null: take theirs back) to a message: one in their chat that says or carries
 * something and wasn't deleted for everyone, either side's; `emoji` one emoji (isReactionEmoji). As the phone's.
 */
export function mayReact(m: Message | undefined, chatId: string, emoji: unknown): emoji is string | null {
  if (!reactable(m) || m.chatId !== chatId) return false;
  return emoji === null || (typeof emoji === "string" && isReactionEmoji(emoji));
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

/** Whether this runtime's crypto has ChaCha20-Poly1305: Node's does, Electron's (BoringSSL) doesn't. */
const NATIVE_CHACHA = getCiphers().includes("chacha20-poly1305");

/**
 * One chunk of a file body sealed with ChaCha20-Poly1305 (the same RFC 8439 the page opens): the platform's where it
 * has it, else the page's own (@noble/ciphers, via guest-crypto's seal), which gives the same bytes.
 */
function sealChunk(key: Uint8Array, index: number, plain: Buffer, last: boolean): Buffer {
  if (!NATIVE_CHACHA) return Buffer.from(seal(key, index, plain, last));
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

/**
 * A browser open on a share link (guest contract, "Share links"): its sealed connection (`s`, whose `guestId` is empty:
 * a viewer is no guest), the share, and who it is to that share (`who`: its guest pass hash, or a per-connection id
 * when it came without one). `shown` once it got `shared`; `end` tells it the link stopped or expired and closes it.
 */
interface Viewer {
  s: Session;
  shareId: string;
  who: string;
  /** The name in its hello ("" without one) and its browser's user agent: what it's called if it must ask. */
  name: string;
  ua: string;
  shown: boolean;
  /** Its end while it's open (told `stopped`, then closed), started again when the link's end changes. */
  arm(until: number | null): void;
  /** Refuses it with `why` (sealed `refused`) and closes it. */
  refuse(why: string): void;
  /** Its share stopped or expired: sealed `stopped`, then closed. */
  end(): void;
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
  /**
   * Invites, by their public id: the key (in the QR after `#`, never sent here) and until when anyone can join with it
   * (inviteOpenTo). Kept in INVITES as the guest list's secrets are, so a known guest can come back after a restart.
   */
  const joins = new Map(parsedInvites(contacts.setting(INVITES)).map((j) => [j.id, j]));
  const sockets = new Map<string, Session>();
  /** Live connections by their tickets, gone with the connection. */
  const tickets = new Map<string, Session>();
  const pulls = new Map<number, Pull>();
  /**
   * Plain download links (/g/plain/<token>) a guest asked for over their sealed socket: each for one of this laptop's
   * own files in their chat, used once, within GUEST_PLAIN_MS, and only while the connection that asked (its ticket) lasts.
   */
  const plains = new Map<string, { ticket: string; guestId: string; id: string; until: number; share?: string }>();
  let reqs = 0;
  /** Browsers waiting for the window to say who they are: each ask, and how it's settled (a past guest's id, or none). */
  const asks = new Map<string, { ask: GuestAsk; settle(pick: string | undefined): void }>();
  /** Browsers open on a share link now, shown it or waiting to be let in. */
  const viewers = new Set<Viewer>();
  /** Viewers shown their share (and, once shown, still theirs if moved back to waiting), by their connection's ticket: what /g/file and /g/plain serve them by. */
  const viewerTickets = new Map<string, Viewer>();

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
      // Who of the two reacted with what, oldest first; none once deleted.
      ...(!m.deleted && reactionsWired(m)),
      at: m.createdAt,
    };
  };
  /** A message's reactions as the guest's page reads them, `by` "guest" or "host": read with its page, or now. */
  const reactionsWired = (m: Message) => {
    const reactions = (m.reactions ?? contacts.reactionsOf(m.id)).filter((r) => r.by === "guest" || r.by === "host").map((r) => ({ by: r.by, emoji: r.emoji }));
    return reactions.length ? { reactions } : {};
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
      case "react": {
        // Refused (not in their chat, deleted, not one emoji): their page is shown it as it is here, undoing its change.
        const messageId = id();
        const old = contacts.message(messageId);
        const emoji = o.emoji === undefined ? null : o.emoji;
        if (!mayReact(old, chatId, emoji)) {
          if (old?.chatId === chatId && shownToGuest(old)) send(s, { t: "msg", msg: wire(old) });
          return;
        }
        const kept = ctx.chats.guestReact(messageId, emoji, guest.name);
        if (kept) send(s, { t: "msg", msg: wire(kept) });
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
      case "stop": {
        // Their page stopped sharing one of its files: nothing more is read of it, and it shows as stopped, until offered again.
        const messageId = id();
        const old = contacts.message(messageId);
        if (old?.chatId !== chatId || old.senderId !== guest.id || old.deleted || !old.attachment?.streamed || old.attachment.stopped) return;
        dropPulls(guest.id, new HttpError(410, "No longer shared"), messageId);
        ctx.chats.guestStream(messageId, true);
        return;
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

  // ---------- Share links ----------

  /**
   * The guest pass (as kept: passHash) a box brought, sealed to this computer's identity key for `forId` (an invite's or
   * a share's id) and this computer's own address; undefined otherwise (sealedPass). Encrypted + authenticated to this
   * computer's key, not signed.
   */
  const passFor = (sealed: unknown, forId: string): string | undefined => {
    const at = ctx.address()?.replace(/^http:\/\//, "");
    if (!at || sealed === undefined) return undefined;
    const me = contacts.identity();
    return sealedPass(sealed, Buffer.from(me.privateKey.export({ format: "jwk" }).d!, "base64url"), Buffer.from(me.publicKey, "base64url"), forId, [at]);
  };

  /** A request as this computer's window lists it: what the browser runs on rather than its whole user agent. */
  const requestShown = (r: ShareRequest): ShareRequest => ({ ...r, ua: deviceOf(r.ua) });
  const shareChanged = (id: string) => {
    const share = ctx.shares?.get(id);
    if (share) ctx.tellWindow({ type: "share:updated", share: ctx.shares!.summary(share, Date.now()) });
  };
  const requestChanged = (shareId: string, r: ShareRequest) => ctx.tellWindow({ type: "share:request", shareId, request: requestShown(r) });

  /**
   * Where one of a share's files is, while it's still there as it was picked (same size, not changed since): a file
   * moved, deleted or changed reads as gone (404) rather than as it is now.
   */
  const stillThere = async (f: KeptShareFile): Promise<string | undefined> => {
    const now = await stat(f.path).catch(() => undefined);
    return now?.isFile() && now.size === f.size && now.mtimeMs === f.changedAt ? f.path : undefined;
  };

  /**
   * Picked files as a link keeps them, each looked at where it is (it must be a file), a slice at a time so a big pick
   * never holds everything else up. Read from there, never copied.
   */
  const keptFiles = async (picked: PickedShareFile[]): Promise<KeptShareFile[]> => {
    const files: KeptShareFile[] = [];
    for (let at = 0; at < picked.length; at += 32) {
      const slice = picked.slice(at, at + 32);
      const found = await Promise.all(slice.map((f) => stat(f.path).catch(() => undefined)));
      for (const [i, info] of found.entries()) {
        const f = slice[i]!;
        if (!info?.isFile()) throw new HttpError(400, `${f.name} isn't a file AirVite can share. It may have moved.`);
        files.push({
          id: b64u(randomBytes(12)),
          name: f.name.slice(0, 255),
          size: info.size,
          mime: f.mime,
          ...(f.ratio !== undefined && isMedia(f.mime) && { ratio: f.ratio }),
          ...(f.seconds !== undefined && { seconds: f.seconds }),
          ...(f.folder && { folder: f.folder }),
          path: f.path,
          changedAt: info.mtimeMs,
        });
      }
    }
    return files;
  };

  /** A file the host app made for a link (a Clipboard picture) goes, with its folder, once no link has it. */
  const dropOwnFile = (path: string) => {
    const own = ctx.shareFilesDir && resolve(ctx.shareFilesDir);
    const dir = dirname(resolve(path));
    if (own && dirname(dir) === own && !ctx.shares?.pathUsed(path)) void rm(dir, { recursive: true, force: true }).catch(() => undefined);
  };

  /** A share open now, for a viewer's file read; undefined once it's stopped, expired or deleted. */
  const openShare = (id: string): Share | undefined => {
    const share = ctx.shares?.get(id);
    return share && shareState(share, Date.now()) === "open" ? share : undefined;
  };

  /** The window hears of shares that expired, at their `until`: one timer, for the soonest. */
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let expiryCheckedAt = Date.now();
  const watchExpiry = () => {
    clearTimeout(expiryTimer);
    if (closed || !ctx.shares) return;
    const now = Date.now();
    for (const share of ctx.shares.expiredBetween(expiryCheckedAt, now)) shareChanged(share.id);
    expiryCheckedAt = now;
    const next = ctx.shares.nextExpiry(now);
    if (next === undefined) return;
    expiryTimer = setTimeout(watchExpiry, Math.min(MAX_TIMER_MS, next - now + 10));
    expiryTimer.unref?.();
  };
  try {
    watchExpiry();
  } catch (err) {
    ctx.log.warn(err, "couldn't read the share links");
  }

  // ---------- The socket ----------

  /**
   * A hello's ECDH with this connection's ephemeral key, and how to open its box with keys from a `base` (an invite key,
   * a guest key or a share key) as the connection's first guest-to-host frame: undefined when it doesn't open. Throws
   * Denied(`why`) for a hello whose fields are off, or whose key isn't a point on the curve.
   */
  function handshake(hello: Record<string, unknown>, serverRandom: Uint8Array, eph: { secret: Uint8Array; pub: Uint8Array }, why: string) {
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
      throw new Denied(why);
    }
    if (clientRandom.length !== 32) throw new Denied(why);
    return (base: Uint8Array) => {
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
  }

  /** The guest a hello is from, and its connection's keys; throws Denied or Removed. */
  function admit(
    hello: Record<string, unknown>,
    serverRandom: Uint8Array,
    eph: { secret: Uint8Array; pub: Uint8Array },
  ): { guest?: HostedGuest; isNew: boolean; inbound: FrameCipher; h2g: Uint8Array; joining?: { ua: string; name: string; past: HostedGuest[]; pass?: string } } {
    const now = Date.now();
    if (hello.v !== GUEST_VERSION) throw new Denied(OUT_OF_DATE);
    const opened = handshake(hello, serverRandom, eph, UNKNOWN);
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
    const open = inviteOpenTo(invite, now);
    if (!open) throw new Denied(inviteId !== undefined ? EXPIRED : UNKNOWN);
    const got = opened(unb64u(invite!.key));
    if (!got) throw new Denied(open === "anyone" ? "This invite can't be used. Ask for a new QR code." : EXPIRED);
    const ua = (str(got.inner, "ua") ?? "").slice(0, 400);
    const name = str(got.inner, "name")?.trim().slice(0, 40) || nameFor(ua);
    // Its guest pass, when it came through GUEST_SITE sealed to this laptop, for this address and invite: a known one is
    // that guest, back without asking the owner.
    const pass = passFor(got.inner.pass, inviteId!);
    // Else past guests not here now: it may be one of them, whose saved login this browser lost. Only the owner can
    // say. At most MAX_ASKS asks at once: past that, someone new (as an unanswered ask would be), so no one queues.
    const who = whoJoins(guests, pass, (g) => sockets.has(g), asks.size);
    // Past GUEST_INVITE_MS only a guest known by their pass (sealed by GUEST_SITE to this laptop's key, for this address
    // and this invite: encrypted + authenticated, not signed) comes back; anyone else, as today, is told it expired, and
    // the owner is never asked.
    if (open === "known" && !who.known) throw new Denied(EXPIRED);
    if (who.ask.length) return { isNew: true, inbound: got.inbound, h2g: got.h2g, joining: { ua, name, past: who.ask, pass } };
    const { kept, guest } = settled(guests, who.known, ua, name, now, pass);
    keep(kept);
    return { guest, isNew: true, inbound: got.inbound, h2g: got.h2g };
  }

  /**
   * The share a share hello (`s` in place of `i`) is for, its box opened with that share's key; throws Denied with the
   * contract's plain answers: an unknown share or a box that doesn't open (checked before anything about the share is
   * said), then stopped, then expired.
   */
  function admitViewer(hello: Record<string, unknown>, serverRandom: Uint8Array, eph: { secret: Uint8Array; pub: Uint8Array }) {
    if (hello.v !== GUEST_VERSION) throw new Denied(OUT_OF_DATE);
    const id = str(hello, "s");
    const share = id && SHARE_ID.test(id) ? ctx.shares?.get(id) : undefined;
    if (!share) throw new Denied(LINK_INVALID);
    const got = handshake(hello, serverRandom, eph, LINK_INVALID)(unb64u(share.key));
    if (!got) throw new Denied(LINK_INVALID);
    const state = shareState(share, Date.now());
    if (state === "stopped") throw new Denied("This link was stopped.");
    if (state === "expired") throw new Denied("This link has expired.");
    return { share, ...got };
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
      host: hostInfo(),
      history: history.map(wire),
    });
  }

  /** This computer as a guest's or viewer's page draws it: its name, its default face, and the app's size for Android. */
  const hostInfo = () => ({ name: ctx.selfName(), ...(ctx.apk && { apkSize: ctx.apk.size }), ...(ctx.selfFace?.() && { face: ctx.selfFace()! }) });

  /**
   * A viewer is shown its share (sealed `shared`): this connection's ticket and file key for its file reads, and what's
   * in it (never where its files are on this computer). Counted as a view once per browser.
   */
  function show(v: Viewer, share: Share) {
    if (v.shown) return;
    v.shown = true;
    viewerTickets.set(v.s.ticket, v);
    sendShared(v, share);
    const name = v.name || ctx.shares!.request(share.id, v.who)?.name || browserName(v.ua);
    const at = Date.now();
    if (ctx.shares!.view(share.id, v.who, name, v.ua, at)) {
      shareChanged(share.id);
      ctx.tellWindow({ type: "share:viewer", shareId: share.id, viewer: viewerShown({ who: v.who, name, ua: v.ua, at }) });
    }
  }

  /**
   * `shared` with this connection's ticket and file key: when it's first shown the share, and again to one already shown
   * it after the owner changed it (its end, its files), so the page replaces what it shows in place.
   */
  function sendShared(v: Viewer, share: Share) {
    send(v.s, {
      t: "shared",
      ticket: v.s.ticket,
      fileKey: b64u(v.s.fileKey),
      host: hostInfo(),
      share: { id: share.id, text: share.text, files: share.files.map(shownFile), until: share.until, private: share.private },
    });
  }

  /** Every open page shown `id` gets it again as it is now ("Share link editing"). */
  function reshow(id: string) {
    const share = openShare(id);
    if (!share) return;
    for (const v of viewers) if (v.shareId === id && v.shown) sendShared(v, share);
  }

  /** Files taken out of a live link ("share id/file id"), so a read of one still going is cut off mid-body. */
  const removed = new Set<string>();
  /** Whether a viewer's read going on may go on: its connection still open and shown the share, and the file still in it. */
  const stillReads = (v: Viewer, fileId: string) => () => viewerTickets.get(v.s.ticket) === v && v.shown && !removed.has(`${v.shareId}/${fileId}`);

  /**
   * One guest's socket, from its handshake to its end: a fresh random value in `hi`; the hello answers with the
   * guest's and a sealed box; from then on every frame both ways is sealed (binary), and a plain one, or one that
   * doesn't open as the next, closes it. Anything wrong closes this socket, and only it.
   */
  function serve(socket: WebSocket, from = "?") {
    const serverRandom = randomBytes(32);
    // This connection's ephemeral ECDH key: its secret is forgotten with this closure.
    const eph = ephemeral();
    let session: Session | undefined;
    let guest: HostedGuest | undefined;
    /** Waiting for the window to say who this browser is: its ask's id. */
    let asking: string | undefined;
    /** A browser open on a share link rather than a guest's chat. */
    let viewer: Viewer | undefined;
    let viewerExpiry: ReturnType<typeof setTimeout> | undefined;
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
          if (hello.s !== undefined) {
            let got: ReturnType<typeof admitViewer>;
            try {
              got = admitViewer(hello, serverRandom, eph);
            } catch (err) {
              if (err instanceof Denied) socket.send(JSON.stringify({ t: "denied", why: err.message }));
              else ctx.log.warn(err, "a share hello failed");
              return end();
            }
            session = { socket, guestId: "", inbound: got.inbound, outbound: new FrameCipher(got.h2g), ticket: b64u(randomBytes(32)), fileKey: randomBytes(32) };
            return view(session, got.share, got.inner);
          }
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
        if (viewer) return viewerSaid(viewer, frame);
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

    /**
     * A browser opened a share link (its box already opened with the share's key): shown it, refused, or asked about
     * (guest contract, "Share links"). Who it is to the share: its guest pass, when the site sealed one to this computer
     * for this share and address, else this connection alone.
     */
    function view(s: Session, share: Share, inner: Record<string, unknown>) {
      const pass = passFor(inner.pass, share.id);
      const ua = (str(inner, "ua") ?? "").slice(0, 400);
      const name = guestName((str(inner, "name") ?? "").slice(0, 1000)).slice(0, MAX_DEVICE_NAME_LENGTH);
      const v: Viewer = {
        s,
        shareId: share.id,
        who: pass ?? `c:${b64u(randomBytes(12))}`,
        name,
        ua,
        shown: false,
        arm: (until) => {
          clearTimeout(viewerExpiry);
          if (until !== null) viewerExpiry = setTimeout(() => v.end(), Math.max(0, Math.min(MAX_TIMER_MS, until - Date.now())));
        },
        refuse: (why) => {
          send(s, { t: "refused", why });
          end();
        },
        end: () => {
          send(s, { t: "stopped" });
          end();
        },
      };
      viewer = v;
      journal(`guest "${viewerTitle(name, ua)}" joined (link viewer, share ${share.id.slice(0, 8)}) from ${from}`);
      viewers.add(v);
      // Stopped by the owner or not, it ends at its `until` while open.
      v.arm(share.until);
      const shares = ctx.shares!;
      const asked = shares.request(share.id, v.who);
      switch (shareDecision(share.private, asked, !!name, shares.pending(share.id))) {
        case "shared":
          return show(v, share);
        case "rejected":
          return v.refuse(`${ctx.selfName()} didn't let you in.`);
        case "noName":
          return v.refuse("Type your name to ask for this link.");
        case "full":
          return v.refuse("Too many people are waiting. Try again later.");
        case "waiting": {
          // Already asking and back without a name (its old public link): still asking under the name it had.
          const request: ShareRequest = { who: v.who, name: name || asked!.name, ua, state: "pending", at: asked?.at ?? Date.now() };
          shares.setRequest(share.id, request);
          send(s, { t: "waiting", host: { name: ctx.selfName() } });
          requestChanged(share.id, request);
          shareChanged(share.id);
          // Asked once per browser: one already waiting that comes back isn't news.
          if (!asked) ctx.onShareRequest?.({ shareId: share.id, name: request.name });
          return;
        }
      }
    }

    /** What a viewer says once its connection is sealed: only once it's been shown the share, and only these. */
    function viewerSaid(v: Viewer, frame: ReturnType<FrameCipher["open"]>) {
      if (!v.shown || frame.kind !== "json" || !frame.value || typeof frame.value !== "object") return;
      const o = frame.value as Record<string, unknown>;
      if (o.t === "join") {
        // "Join as guest": a fresh guest invite, as the Invite pane makes, its site link said back.
        const invite = ctx.address() ? api.invite() : undefined;
        if (invite) send(v.s, { t: "invite", url: invite.url });
        return;
      }
      if (o.t === "plain") {
        // As a guest's: a one-use link to a big file of this share, served UNENCRYPTED, asked only over this sealed socket.
        const id = str(o, "id") ?? "";
        const f = openShare(v.shareId)?.files.find((x) => x.id === id);
        if (!f || f.size < GUEST_PLAIN_MIN_BYTES) return send(v.s, { t: "plain", id, why: "This file can't be saved that way." });
        const now = Date.now();
        for (const [k, p] of plains) if (p.until < now) plains.delete(k);
        const token = b64u(randomBytes(32));
        plains.set(token, { ticket: v.s.ticket, guestId: "", id, until: now + GUEST_PLAIN_MS, share: v.shareId });
        return send(v.s, { t: "plain", id, token });
      }
    }

    /** Let in as `who`: this connection is theirs, and their page is welcomed with their history. */
    function letIn(who: HostedGuest, isNew: boolean) {
      const s = session!;
      guest = who;
      journal(`guest "${who.name}" joined${isNew ? " (new)" : ""} from ${from}`);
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
      clearTimeout(viewerExpiry);
      if (viewer && session) {
        journal(`guest "${viewerTitle(viewer.name, viewer.ua)}" left · connection closed`);
        viewers.delete(viewer);
        viewerTickets.delete(session.ticket);
        for (const [k, p] of plains) if (p.ticket === session.ticket) plains.delete(k);
        return;
      }
      if (!session || !guest) return;
      tickets.delete(session.ticket);
      for (const [k, p] of plains) if (p.ticket === session.ticket) plains.delete(k);
      if (sockets.get(guest.id) !== session) return;
      journal(`guest "${guest.name}" left · connection closed`);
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

  app.get("/g/ws", { websocket: true }, (socket, request) => serve(socket, request.ip));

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
    // A share link's viewer: only files of their connection's share, while it's open and the file is still as picked.
    const v = viewerTickets.get(String(request.headers[TICKET_HEADER] ?? ""));
    if (v) return viewerFile(request, reply, v);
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
    if (p?.share !== undefined) {
      // A share link's file: only while the viewer's connection that asked lasts and the share is open.
      const v = viewerTickets.get(p.ticket);
      const f = v?.shown && v.shareId === p.share && p.until >= Date.now() ? openShare(p.share)?.files.find((x) => x.id === p.id) : undefined;
      const path = f && f.size >= GUEST_PLAIN_MIN_BYTES ? await stillThere(f) : undefined;
      if (!f || !path) return reply.code(404).send();
      return plainDownload(reply, path, f.name, f.size, f.mime, stillReads(v!, f.id));
    }
    const s = p && tickets.get(p.ticket);
    const guest = p && s && s.guestId === p.guestId ? all().find((g) => g.id === p.guestId && !g.removed && g.key) : undefined;
    const a = p && guest && p.until >= Date.now() ? hostFile(guest.id, p.id) : undefined;
    if (!p || !a || a.size < GUEST_PLAIN_MIN_BYTES) return reply.code(404).send();
    const path = await ctx.chats.localPath(p.id).catch(() => undefined);
    if (!path) return reply.code(404).send();
    return plainDownload(reply, path, a.name, a.size, a.mimeType);
  });

  /** A file UNENCRYPTED, as a download (a plain link's): its name and type said, as the contract's /g/plain says. */
  async function plainDownload(reply: FastifyReply, path: string, name: string, size: number, mime: string, alive?: () => boolean) {
    const file = await open(path, "r").catch(() => undefined);
    if (!file) return reply.code(404).send();
    const stream = file.createReadStream();
    // A share link's: ends the moment it may no longer go on.
    const body = alive
      ? Readable.from(
          (async function* () {
            try {
              for await (const chunk of stream) {
                if (!alive()) throw new Error("No longer shared");
                yield chunk as Buffer;
              }
            } finally {
              stream.destroy();
            }
          })(),
        )
      : stream;
    const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return reply
      .header("cache-control", "no-store")
      .header("content-disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header("content-length", size)
      .type(mime || "application/octet-stream")
      .send(body);
  }

  /**
   * One of a share's files to a viewer of it, sealed with their connection's file key exactly as a guest's host files
   * are (`file:<fileId>`, or `thumb:<fileId>:<px>` for `?size=`), by range. 404 once the share is stopped, expired or
   * deleted, for a file not in it, or one moved, deleted or changed since it was picked.
   */
  async function viewerFile(request: FastifyRequest<{ Params: { id: string }; Querystring: { size?: string } }>, reply: FastifyReply, v: Viewer) {
    const f = v.shown ? openShare(v.shareId)?.files.find((x) => x.id === request.params.id) : undefined;
    const path = f && (await stillThere(f));
    if (!f || !path) return reply.code(404).send();
    reply.header("cache-control", "no-store");
    if (request.query.size !== undefined) {
      const px = Number(request.query.size);
      if (!THUMB_SIZES.has(px) || !isMedia(f.mime)) return reply.code(404).send();
      const jpeg = await ctx.shareThumbnail?.(f.id, path, px, f.name).catch(() => undefined);
      if (!jpeg) return reply.code(404).send();
      return reply.type("application/octet-stream").send(sealWhole(v.s.fileKey, `thumb:${f.id}:${px}`, jpeg));
    }
    return sealedRanged(request, reply, path, f.size, v.s.fileKey, `file:${f.id}`, stillReads(v, f.id));
  }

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
  async function sealedRanged(request: FastifyRequest, reply: FastifyReply, path: string, size: number, key: Uint8Array, what: string, alive?: () => boolean) {
    const asked = size > 0 ? /^bytes=(\d+)-(\d*)$/.exec(String(request.headers.range ?? "").trim()) : null;
    const span = asked ? chunkSpan(size, Number(asked[1]), asked[2] ? Number(asked[2]) : size - 1) : { first: 0, last: chunkCount(size) - 1, from: 0, to: size - 1 };
    if (!span) return reply.code(416).header("content-range", `bytes */${size}`).send();
    const file = await open(path, "r").catch(() => undefined);
    if (!file) return reply.code(404).send();
    const read = async (into: Buffer, at: number) => (await file.read(into, 0, into.length, at)).bytesRead;
    const body = Readable.from(
      (async function* () {
        try {
          // A share link's read ends the moment it may no longer go on: the body is destroyed mid-way.
          for await (const chunk of sealedChunks(read, key, what, size, span.first, span.last)) {
            if (alive && !alive()) throw new Error("No longer shared");
            yield chunk;
          }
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

  const api = {
    /**
     * A fresh invite, joinable for GUEST_INVITE_MS and as often as needed meanwhile, then by known guests alone until
     * GUEST_RETURN_MS; undefined without a Wi-Fi address. `url` goes through GUEST_SITE for the guest's pass; `direct`,
     * the same invite straight here, works without internet.
     */
    invite(): { url: string; direct: string; until: number } | undefined {
      const at = ctx.address();
      if (!at) return undefined;
      const now = Date.now();
      const id = b64u(randomBytes(16));
      const key = b64u(randomBytes(32));
      const until = now + GUEST_INVITE_MS;
      const kept = keptInvites([...joins.values(), { id, key, at: now, until }], now);
      joins.clear();
      for (const j of kept) joins.set(j.id, j);
      contacts.setSetting(INVITES, JSON.stringify(kept));
      const direct = `${at}/g#i=${id}&k=${key}`;
      return { url: siteLink(direct, contacts.identity().publicKey, ctx.selfName()) ?? direct, direct, until };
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

    // ---------- Share links, for this computer's own window ----------

    /** Every share link, newest first. */
    shares(): ShareSummary[] {
      return ctx.shares?.list(Date.now()) ?? [];
    },

    /** One share link with its files, requests and links (undefined while this computer has no Wi-Fi address). */
    share(id: string): ShareDetail {
      const share = ctx.shares?.get(id);
      if (!share) throw new HttpError(404, "No such link");
      const at = ctx.address();
      return {
        ...ctx.shares!.summary(share, Date.now()),
        fileList: share.files.map(shownFile),
        requests: ctx.shares!.requests(id).map(requestShown),
        lasts: share.lasts,
        viewers: ctx.shares!.viewers(id),
        ...(at && shareLinks(at, share, contacts.identity().publicKey)),
      };
    },

    /**
     * A new share link of `files` (where they are on this computer: read from there, never copied; each must be a file)
     * and `text`. Its key is made here and only ever leaves in its links, after `#`.
     */
    async createShare(input: { files: PickedShareFile[]; text: string; private: boolean; expiry: number | null }): Promise<ShareDetail> {
      if (!ctx.shares) throw new HttpError(404, "Share links aren't hosted here");
      const files = await keptFiles(input.files);
      const share = freshShare(input.text, files, input.private, input.expiry, Date.now());
      ctx.shares.add(share);
      shareChanged(share.id);
      watchExpiry();
      return api.share(share.id);
    },

    /** The owner stops a link: its open pages are told (sealed `stopped`) and closed, and its files read 404 from now. */
    stopShare(id: string) {
      if (!ctx.shares?.get(id)) throw new HttpError(404, "No such link");
      ctx.shares.stop(id, Date.now());
      for (const v of [...viewers]) if (v.shareId === id) v.end();
      shareChanged(id);
    },

    /** A stopped or expired link goes, with its requests and views. */
    deleteShare(id: string) {
      const share = ctx.shares?.get(id);
      if (!share) throw new HttpError(404, "No such link");
      if (shareState(share, Date.now()) === "open") throw new HttpError(409, "Stop the link before deleting it");
      ctx.shares!.delete(id);
      for (const f of share.files) dropOwnFile(f.path);
      ctx.tellWindow({ type: "share:deleted", id });
    },

    // ---------- Changing a live link (contract, "Share link editing") ----------

    /**
     * Who can open a live link changed. Public → private: every viewer shown it who isn't already allowed must ask
     * (mustAsk): a pending request kept (named as in their hello, else by their browser), sealed `waiting`, their
     * ticket's reads refused from now (a read going on is cut off), and the owner told as for any request. Private →
     * public: everyone waiting is let in and each of their open pages gets `shared`.
     */
    setShareAccess(id: string, priv: boolean): ShareDetail {
      const share = ctx.shares?.get(id);
      if (!share) throw new HttpError(404, "No such link");
      if (shareState(share, Date.now()) !== "open") throw new HttpError(409, "This link has ended");
      if (share.private === priv || !ctx.shares!.setPrivate(id, priv)) return api.share(id);
      const shares = ctx.shares!;
      const now = Date.now();
      const open = [...viewers].filter((v) => v.shareId === id);
      if (priv) {
        const shown = open.filter((v) => v.shown);
        for (const who of mustAsk(shown.map((v) => v.who), (w) => shares.request(id, w)?.state === "allowed")) {
          const theirs = shown.filter((v) => v.who === who);
          const first = theirs[0]!;
          const request: ShareRequest = { who, name: first.name || deviceOf(first.ua), ua: first.ua, state: "pending", at: now };
          shares.setRequest(id, request);
          for (const v of theirs) {
            // Its ticket stays its own, so its reads are answered 404 (not shown it) rather than as no one's.
            v.shown = false;
            for (const [k, p] of plains) if (p.ticket === v.s.ticket) plains.delete(k);
            send(v.s, { t: "waiting", host: { name: ctx.selfName() } });
          }
          requestChanged(id, request);
          ctx.onShareRequest?.({ shareId: id, name: request.name });
        }
      } else {
        const allowed = new Set(shares.allowPending(id));
        for (const who of allowed) {
          const r = shares.request(id, who);
          if (r) requestChanged(id, r);
        }
        const opened = { ...share, private: false };
        for (const v of open) if (!v.shown && allowed.has(v.who)) show(v, opened);
      }
      shareChanged(id);
      return api.share(id);
    },

    /** How long a live link lasts changed: its new end counts from now (relast); open pages get a fresh `shared`. */
    setShareLasts(id: string, lasts: number | null): ShareDetail {
      const share = ctx.shares?.get(id);
      if (!share) throw new HttpError(404, "No such link");
      if (!SHARE_EXPIRY_MS.includes(lasts)) throw new HttpError(400, "Pick how long the link lasts");
      if (shareState(share, Date.now()) !== "open") throw new HttpError(409, "This link has ended");
      const changed = relast(share, lasts, Date.now());
      if (!ctx.shares!.setUntil(id, changed.until, changed.lasts)) return api.share(id);
      for (const v of viewers) if (v.shareId === id) v.arm(changed.until);
      reshow(id);
      shareChanged(id);
      watchExpiry();
      return api.share(id);
    },

    /**
     * A file taken out of a link: reads of it 404 at once and one going on is cut off; open pages get a fresh `shared`
     * without it. Refused for the last file of a link without text (canRemove). A file the app made for it goes too.
     */
    removeShareFile(id: string, fileId: string): ShareDetail {
      const share = ctx.shares?.get(id);
      const f = share?.files.find((x) => x.id === fileId);
      if (!share || !f) throw new HttpError(404, "No such file");
      if (!canRemove(share)) throw new HttpError(409, "A link keeps its last file without a note");
      removed.add(`${id}/${fileId}`);
      ctx.shares!.setFiles(id, share.files.filter((x) => x.id !== fileId));
      for (const [k, p] of plains) if (p.share === id && p.id === fileId) plains.delete(k);
      reshow(id);
      shareChanged(id);
      dropOwnFile(f.path);
      return api.share(id);
    },

    /**
     * More files put in a live link by its owner, after the ones it has: read where they are on this computer, never
     * copied (as at creation; a Clipboard picture comes already written by files:keep). Open pages get a fresh `shared`
     * with them. Refused for an ended link (409) and past SHARE_MAX_FILES in all (409).
     */
    async addShareFiles(id: string, picked: PickedShareFile[]): Promise<ShareDetail> {
      const before = ctx.shares?.get(id);
      if (!before) throw new HttpError(404, "No such link");
      if (shareState(before, Date.now()) !== "open") throw new HttpError(409, "This link has ended");
      if (before.files.length + picked.length > SHARE_MAX_FILES) throw new HttpError(409, `A link can hold at most ${SHARE_MAX_FILES.toLocaleString()} files`);
      const files = await keptFiles(picked);
      // Read again after the files were looked at: a removal, a stop or another add meanwhile isn't undone.
      const share = ctx.shares!.get(id);
      if (!share || shareState(share, Date.now()) !== "open") throw new HttpError(409, "This link has ended");
      if (share.files.length + files.length > SHARE_MAX_FILES) throw new HttpError(409, `A link can hold at most ${SHARE_MAX_FILES.toLocaleString()} files`);
      ctx.shares!.setFiles(id, [...share.files, ...files]);
      reshow(id);
      shareChanged(id);
      return api.share(id);
    },

    /**
     * Use again, for a stopped or expired link: a NEW link (new id, key and address) with the same text, the files of it
     * that can still be read as picked, the same privacy and the same length counted from now. The old one stays ended.
     */
    async shareAgain(id: string): Promise<ShareDetail> {
      const old = ctx.shares?.get(id);
      if (!old) throw new HttpError(404, "No such link");
      const files: KeptShareFile[] = [];
      for (let at = 0; at < old.files.length; at += 32) {
        const slice = old.files.slice(at, at + 32);
        const there = await Promise.all(slice.map(stillThere));
        slice.forEach((f, i) => there[i] && files.push({ ...f, id: b64u(randomBytes(12)) }));
      }
      if (!old.text.trim() && !files.length) throw new HttpError(409, "Its files can't be read any more.");
      const share = freshShare(old.text, files, old.private, old.lasts, Date.now());
      ctx.shares!.add(share);
      shareChanged(share.id);
      watchExpiry();
      return api.share(share.id);
    },

    /** Where one of a share's files is, still as picked, for this computer's own window's viewers. */
    async shareFilePath(id: string, fileId: string): Promise<KeptShareFile & { at: string } | undefined> {
      const f = ctx.shares?.get(id)?.files.find((x) => x.id === fileId);
      const at = f && (await stillThere(f));
      return at ? { ...f!, at } : undefined;
    },

    /**
     * Allow or Reject one browser for this share only: every open page of theirs on it is shown it (sealed `shared`) or
     * refused and closed. Allowed, a browser that came with a guest pass gets straight in next time.
     */
    answerShare(id: string, who: string, allow: boolean) {
      const share = ctx.shares?.get(id);
      const asked = share && ctx.shares!.request(id, who);
      if (!share || !asked) throw new HttpError(404, "No such request");
      const request: ShareRequest = { ...asked, state: allow ? "allowed" : "rejected" };
      ctx.shares!.setRequest(id, request);
      const open = shareState(share, Date.now()) === "open";
      for (const v of [...viewers]) {
        if (v.shareId !== id || v.who !== who) continue;
        if (!allow) v.refuse(`${ctx.selfName()} didn't let you in.`);
        else if (open) show(v, share);
      }
      requestChanged(id, request);
      shareChanged(id);
    },

    /** A share file's picture for this computer's window. */
    async shareThumb(id: string, fileId: string, px: number): Promise<Buffer | undefined> {
      const f = ctx.shares?.get(id)?.files.find((x) => x.id === fileId);
      const path = f && isMedia(f.mime) ? await stillThere(f) : undefined;
      return path ? ctx.shareThumbnail?.(f!.id, path, px, f!.name) : undefined;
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
      clearTimeout(expiryTimer);
      for (const v of viewers) v.s.socket.close();
      viewers.clear();
      viewerTickets.clear();
    },
  };
  return api;
}
export type Guests = ReturnType<typeof registerGuests>;
