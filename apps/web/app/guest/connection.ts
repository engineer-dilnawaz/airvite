// The guest page's link to the phone hosting it: the guest wire contract
// (docs/superpowers/specs/2026-12-27-guest-v0-contract.md), ported from the hand-written
// android/app/src/main/assets/guest/guest.html without any drawing. guest-app.tsx draws state().
//
// Encrypted end to end (@landrop/protocol/guest-crypto, ChaCha20-Poly1305): the QR's invite key and this browser's
// guest key never leave it; every frame after the handshake (both ways), the pass, and every file body read from the
// phone are sealed and authenticated. Plain (unauthenticated, nothing is signed): this page itself, the handshake's
// random values, ephemeral public keys and routing ids (invite id or guest id), `denied`/`removed` answers to a hello,
// the ticket header on file reads, sizes and timing. Each connection's keys take a fresh ECDH secret (wire v2), and
// file bodies are sealed with a file key the host makes per connection and sends only in its sealed welcome (wire v3),
// held here only in memory with that connection's ticket.
//
// A plain `denied`/`removed` is believed only until the connection's first sealed frame opens, and since anyone on the
// Wi-Fi could send one, it never deletes the saved login: it only shows the end state and stops reconnecting until
// the page is reloaded (a forged one costs a reload, never the chat). A login is only ever replaced by a fresh invite
// in the address that gets a sealed welcome.
//
// Viewer mode (contract "Share links"): an address with `#s=<shareId>&k=<shareKey>` opens a share link instead of a
// chat, on the same channel: the hello carries `s` and a box sealed with keys from the share key (exactly as a new
// guest's with an invite key), and the host's `waiting`, `shared`, `refused`, `stopped` and `invite` come sealed
// (encrypted + authenticated with this connection's keys; nothing is signed). The share key and the sealed pass stay in
// this page's memory only, for reconnects: never stored, never sent. File bodies are sealed with the `fileKey` from the
// sealed `shared`, as a guest's are with the welcome's. Unlike an invite, the link stays in the address bar so a reload
// still opens it: it's meant to be passed on, so it's no more secret than what the viewer was given. Only the sealed pass
// (`p`) leaves it, kept in this tab's sessionStorage instead (see passKey).

import { DELETE_FOR_EVERYONE_MS, MAX_DEVICE_NAME_LENGTH, SHARE_MAX_FILES } from "@landrop/protocol";
import { BodyOpener, FrameCipher, GUEST_CHUNK, GUEST_VERSION, agree, b64u, concat as concatBytes, ephemeral, sessionKeys, unb64u } from "@landrop/protocol/guest-crypto";
import type { GuestConnection, GuestFile, GuestIssue, GuestMsg, GuestQuote, GuestReaction, GuestState, ShareFile, ShareView } from "./types";

const KEY = "airvite.guest";
/** Messages this browser deleted for itself alone (ids): still on the phone, never shown here again. */
const HIDDEN_KEY = "airvite.guest.hidden";
/** Edits and deletes for everyone not yet answered by the phone (made offline, or on their way): `{guestId, changes}`. */
const CHANGES_KEY = "airvite.guest.changes";
/** The name this browser last typed for itself (a guest's rename, a private share link's "Your name"): only to prefill. */
const NAME_KEY = "airvite.guest.name";
const MAX_HIDDEN = 5000;
const CHUNK = 256 * 1024;
const MAX_TEXT_BYTES = 65536;
const PREVIEW_MS = 4000;
/** How long a video's preview waits for its seek before it takes the first frame instead. */
const SEEK_MS = 1500;
const THUMB_CHARS = 120000;
const HANDLE_DAYS = 7;
const MAX_SHOTS = 5;
const SHOT_SIDE = 1600;
const SHOT_BYTES = 600 * 1024;
const BULLET = "• ";
/** A file counts as moving this long after the phone last pulled from it. */
const MOVING_MS = 5000;
/** Opened bytes gathered into one Blob part at a time while a file is read. */
const BLOB_PART = 8 * 1024 * 1024;
/** Longest the page goes opening chunks before it gives the browser a turn. */
const SLICE_MS = 12;
/** Times a file read cut off part way is tried again, from where it stopped. */
const READ_TRIES = 3;

/** Thrown by sendText / share / pick / report when nothing can be sent; `message` is the sentence to toast. */
/**
 * A chat page added to an iPhone's Home Screen from Safari: the icon gets its own empty storage and the address
 * without its invite (taken out once used), so it has nothing to join with. airvite.vercel.app keeps the chats.
 */
export const HOME_SCREEN_ALONE = "This Home Screen icon can't open the chat on its own.";

function homeScreenAlone(): boolean {
  try {
    return (navigator as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
  } catch {
    return false;
  }
}

export class GuestSendError extends Error {}
/** A file the phone says isn't there (404) or can't give that range of: trying again won't help. */
export class GuestReadError extends Error {
  constructor(readonly status: number) {
    super(`Read failed (${status})`);
  }
}
type ReadOpts = { px?: number; onProgress?: (bytes: number) => void; signal?: AbortSignal };
/** How long the page waits for the host's answer to a plain link ask. */
const PLAIN_WAIT_MS = 10_000;

// ---------- pure parts (tested in connection.test.ts) ----------

const ID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/** A 16-character [A-Za-z0-9] id, as the contract asks for message and album ids. */
export function rid(random: Uint8Array = randomBytes(16)): string {
  let s = "";
  for (let i = 0; i < 16; i++) s += ID_CHARS[random[i % random.length] % 62];
  return s;
}
function randomBytes(n: number): Uint8Array {
  const r = new Uint8Array(n);
  try {
    crypto.getRandomValues(r);
  } catch {
    for (let i = 0; i < n; i++) r[i] = Math.floor(Math.random() * 256);
  }
  return r;
}

/**
 * Every frame answering one pull, sealed in order with this connection's guest-to-host cipher: the bytes in ≤ `chunk`
 * pieces, then the empty end frame. Each must be sent as soon as it's sealed, before anything else is sealed.
 */
export function* pullFrames(cipher: FrameCipher, req: number, bytes: ArrayBuffer, chunk = CHUNK): Generator<Uint8Array> {
  const all = new Uint8Array(bytes);
  for (let o = 0; o < all.byteLength; o += chunk) yield cipher.sealPull(req, all.subarray(o, Math.min(o + chunk, all.byteLength)));
  yield cipher.sealPull(req, null);
}

/**
 * The invite and guest pass read from the address after `#`: `i` = the invite's public id, `k` = its 32-byte key, `p` =
 * this browser's pass for this host from our site (only when the QR went through it), already sealed by the site to the
 * host's identity key with this address and invite (this page can't open it), passed on only inside the sealed box.
 */
export function inviteOf(hash: string): { id: string; key: Uint8Array; pass?: string } | null {
  try {
    const id = /(?:^#|&)i=([A-Za-z0-9_-]+)/.exec(hash)?.[1];
    const k = /(?:^#|&)k=([A-Za-z0-9_-]+)/.exec(hash)?.[1];
    const pass = /(?:^#|&)p=([A-Za-z0-9_-]{100,2000})(?:&|$)/.exec(hash)?.[1];
    const key = k ? unb64u(k) : null;
    return id && key && key.length === 32 ? { id, key, ...(pass && { pass }) } : null;
  } catch {
    return null;
  }
}

/**
 * A share link read from the address after `#` (viewer mode): `s` = the share's public id (22 b64u chars), `k` = its
 * 32-byte key (never sent to the host in any form: only the keys made from it are used), `m=p` = a private link (the
 * page asks the viewer's name first; the host decides), `p` = this browser's pass sealed by our site to the host's
 * identity key (this page can't open it; passed on only inside the sealed box).
 */
export function shareOf(hash: string): { id: string; key: Uint8Array; private: boolean; pass?: string } | null {
  try {
    const id = /(?:^#|&)s=([A-Za-z0-9_-]{22})(?:&|$)/.exec(hash)?.[1];
    const k = /(?:^#|&)k=([A-Za-z0-9_-]+)/.exec(hash)?.[1];
    const pass = /(?:^#|&)p=([A-Za-z0-9_-]{100,2000})(?:&|$)/.exec(hash)?.[1];
    const key = k ? unb64u(k) : null;
    if (!id || !key || key.length !== 32) return null;
    return { id, key, private: /(?:^#|&)m=p(?:&|$)/.test(hash), ...(pass && { pass }) };
  } catch {
    return null;
  }
}

/** A sealed range's answer: the plaintext bytes its whole chunks hold, from its Content-Range. Null when it isn't one. */
export function contentRange(header: string | null): { from: number; to: number; size: number } | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header?.trim() ?? "");
  if (!m) return null;
  const [from, to, size] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return from % GUEST_CHUNK === 0 && from <= to && to < size ? { from, to, size } : null;
}

/** The byte range a pull may read from a file of `size`: clamped to the file; end < start means just the end frame. */
export function pullRange(size: number, start: unknown, end: unknown): { start: number; end: number } {
  const s = Math.max(0, Math.floor(Number(start) || 0));
  let e = Math.min(size - 1, Math.floor(Number(end)));
  if (!(e >= s)) e = s - 1;
  return { start: s, end: e };
}

export function isVisual(mime: string): boolean {
  return /^(image|video)\//.test(mime || "");
}

/** Photos and videos first, as one album when there are two or more; other files after them, each on its own. */
export function planShare<T extends { type: string }>(files: T[], newId: () => string = () => rid()): Array<{ file: T; album?: { id: string; count: number; index: number } }> {
  const pics = files.filter((f) => isVisual(f.type));
  const rest = files.filter((f) => !isVisual(f.type));
  const albumId = pics.length >= 2 ? newId() : null;
  return [
    ...pics.map((file, index) => (albumId ? { file, album: { id: albumId, count: pics.length, index } } : { file })),
    ...rest.map((file) => ({ file })),
  ];
}

export function textBytes(text: string): number {
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length * 3;
  }
}

// ---------- browser-only types the DOM lib doesn't carry ----------

type Perm = "granted" | "denied" | "prompt";
type Handle = FileSystemFileHandle & {
  queryPermission?: (d: { mode: "read" }) => Promise<Perm>;
  requestPermission?: (d: { mode: "read" }) => Promise<Perm>;
};
type OpenPicker = (opts: { multiple?: boolean; types?: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<Handle[]>;
interface Preview { thumb?: string; ratio?: number; seconds?: number }
interface KeptRec {
  id: string;
  guestId: string;
  handle: Handle | null;
  size: number;
  lastModified: number;
  at: number;
  preview: Preview | null;
  changed?: boolean;
  user?: boolean;
}
interface RawMsg {
  id: string;
  from: "guest" | "host";
  text?: string;
  file?: GuestFile;
  album?: { id: string; count: number; index: number };
  replyTo?: GuestQuote;
  at: number;
  edited?: number;
  deleted?: boolean;
  reactions?: GuestReaction[];
}
type Frame = Record<string, unknown> & { t: string };
/** An own edit or delete for everyone, as sent: queued until the phone answers. */
type Change = { t: "edit"; id: string; text: string } | { t: "delete"; id: string };

/** Files picked or dropped with a handle: the handle can be kept so the file streams again after a reload. */
const handleOf = new WeakMap<File, Handle>();

/** Where the browser can, each dropped file's handle — asked for now, while the drop event lasts — else the plain files. */
export function dropped(dt: DataTransfer | null): Promise<Array<File | FileSystemFileHandle>> {
  try {
    const plain = Array.from(dt?.files ?? []);
    const items = dt ? Array.from(dt.items).filter((it) => it.kind === "file") : [];
    type WithHandle = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };
    if (!items.length || typeof (items[0] as WithHandle).getAsFileSystemHandle !== "function") return Promise.resolve(plain);
    const asks = items.map((it) => {
      try {
        return (it as WithHandle).getAsFileSystemHandle!().catch(() => null);
      } catch {
        return Promise.resolve(null);
      }
    });
    return Promise.all(asks).then(
      (hs) => (hs.length !== plain.length || hs.some((h) => !h || h.kind !== "file") ? plain : (hs as FileSystemFileHandle[])),
      () => plain,
    );
  } catch {
    return Promise.resolve([]);
  }
}

// ---------- the connection ----------

let only: GuestConnection | null = null;

/** The page's one connection; a second call (React strict mode, a remount) gets the same one. */
export function connect(): GuestConnection {
  if (!only) only = create();
  return only;
}

function create(): GuestConnection {
  const browser = typeof window !== "undefined";
  const listeners = new Set<() => void>();

  // Credentials (with the guest key this browser alone keeps) and the invite.
  let creds: { guestId: string; token: string; key: string } | null = null;
  let join: { id: string; key: Uint8Array; pass?: string } | null = null;
  if (browser) {
    try {
      const c = JSON.parse(localStorage.getItem(KEY) || "null");
      if (c && typeof c.guestId === "string" && typeof c.token === "string" && typeof c.key === "string" && unb64u(c.key).length === 32) creds = { guestId: c.guestId, token: c.token, key: c.key };
    } catch {}
    join = inviteOf(location.hash || "");
  }

  // Viewer mode: the share link, in memory only (a reconnect says hello with it again), and the name a private one is
  // asked with. Nothing here is stored except the typed name, to prefill it next time.
  const link = browser ? shareOf(location.hash || "") : null;
  /**
   * The sealed pass, kept for this tab only (sessionStorage) so a reload or reconnect sends it again and a private
   * viewer let in once isn't asked about again. Trade-off: it's a bearer secret for this share at this host (whoever
   * holds it, with the link, is "this browser" to that share), so it lives only as long as the tab, never in
   * localStorage, and goes on `refused`/`stopped`.
   */
  const passKey = link ? `airvite.share.pass.${link.id}` : "";
  if (link) {
    try {
      if (link.pass) sessionStorage.setItem(passKey, link.pass);
      else {
        const kept = sessionStorage.getItem(passKey);
        if (kept && /^[A-Za-z0-9_-]{100,2000}$/.test(kept)) link.pass = kept;
      }
    } catch {}
  }
  const forgetPass = () => {
    try {
      if (passKey) sessionStorage.removeItem(passKey);
    } catch {}
  };
  let viewerName: string | undefined;
  let view: ShareView | undefined;
  if (link) {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(NAME_KEY);
    } catch {}
    view = { private: link.private, asked: !link.private, ...(saved && { name: saved }) };
  }
  const keepName = (name: string) => {
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {}
  };

  // Socket, and its sealed session from the hello; `opened` once a sealed frame from the phone has opened on it.
  let ws: WebSocket | null = null;
  let session: { sock: WebSocket; out: FrameCipher; in: FrameCipher; opened: boolean } | null = null;
  /** What file reads show the phone, from this connection's sealed welcome. */
  let ticket: string | null = null;
  /** This connection's file key, from its welcome: what its file bodies are sealed with. Never stored. */
  let fileKey: Uint8Array | null = null;
  let online = false;
  let welcomed = false;
  let denied = false;
  let triedCreds = false;
  let backoff = 1000;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const usedCreds = new WeakSet<WebSocket>();

  // Chat, in display order.
  let order: string[] = [];
  let raw = new Map<string, RawMsg>();
  let pending = new Set<string>();
  const outbox = new Map<string, Frame>(); // send/offer not echoed yet: resent after a reconnect
  let reports: Frame[] = []; // reports that couldn't go yet: sent on the next welcome
  let derived = new Map<string, GuestMsg>();
  let dirty = new Set<string>();
  let listDirty = true;
  let messages: GuestMsg[] = [];
  let issues: GuestIssue[] = [];
  /**
   * Own edits and deletes for everyone the phone hasn't answered yet, by message id (the newest change wins), kept
   * across reloads for the guest they were made as: shown here at once, sent now if connected and again on every
   * welcome until the phone answers. `inFlight`: how many of each are on their way on this connection.
   */
  let changes = new Map<string, Change>();
  let changesFor: string | undefined;
  const inFlight = new Map<string, number>();
  if (browser) {
    try {
      const c = JSON.parse(localStorage.getItem(CHANGES_KEY) || "null");
      if (c && typeof c.guestId === "string" && Array.isArray(c.changes)) {
        changesFor = c.guestId;
        for (const x of c.changes) {
          if (x && typeof x.id === "string" && (x.t === "delete" || (x.t === "edit" && typeof x.text === "string"))) changes.set(x.id, x.t === "edit" ? { t: "edit", id: x.id, text: x.text } : { t: "delete", id: x.id });
        }
      }
    } catch {}
  }
  /** Something to say once, in the pill toast: a queued change the phone refused. */
  let notice: GuestState["notice"];
  /** Deleted for this browser alone: left out of the chat here, kept across reloads. */
  let hidden = new Set<string>();
  if (browser) {
    try {
      const h = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]");
      if (Array.isArray(h)) hidden = new Set(h.filter((x): x is string => typeof x === "string"));
    } catch {}
  }

  // Own files.
  const files = new Map<string, File>(); // own offered msg id -> File this page can read
  const previews = new Map<string, Preview>();
  const kept = new Map<string, KeptRec>(); // with the file's handle, from the pick
  const resumable = new Map<string, KeptRec>(); // can stream again on one tap
  const changed = new Set<string>(); // its kept file is gone or changed
  const stoppedByMe = new Set<string>();
  let restoring: Promise<void> | null = null;
  let sendQueue: Promise<unknown> = Promise.resolve();
  let pullQueue: Promise<unknown> = Promise.resolve();
  let lastPull = 0;

  let status: GuestState["status"] = "joining";
  let why: string | undefined;
  let host: GuestState["host"];
  let me: GuestState["me"];
  /** Its owner is being asked who this browser is (it came with only an invite): their name, until the welcome. */
  let waiting: string | undefined;
  let snapshot: GuestState | null = null;

  function emit() {
    snapshot = null;
    listeners.forEach((l) => {
      try {
        l();
      } catch {}
    });
  }
  /** One of the phone's files it no longer serves: marked stopped here until the phone says otherwise (its next msg). */
  function unshared(id: string) {
    const files = view?.share?.files;
    if (files) {
      // A share link's file the host no longer serves (stopped, or gone from where it was picked): shown stopped.
      if (!files.some((f) => f.id === id && !f.stopped)) return;
      view = { ...view!, share: { ...view!.share!, files: files.map((f) => (f.id === id ? { ...f, stopped: true } : f)) } };
      emit();
      return;
    }
    const r = raw.get(id);
    if (r?.from !== "host" || !r.file || r.file.stopped || r.deleted) return;
    raw.set(id, { ...r, file: { ...r.file, stopped: true } });
    touch([id]);
  }
  function touch(ids: Iterable<string>) {
    for (const id of ids) if (raw.has(id)) dirty.add(id);
    emit();
  }

  function derive(r: RawMsg): GuestMsg {
    const own = r.from === "guest";
    const pv = own && r.file ? previews.get(r.id) : undefined;
    const m: GuestMsg = { id: r.id, from: r.from, at: r.at };
    if (r.text != null) m.text = r.text;
    if (r.file) m.file = pv ? { ...r.file, ...pv } : r.file;
    if (r.album) m.album = r.album;
    if (r.replyTo) m.replyTo = r.replyTo;
    if (r.edited) m.edited = r.edited;
    if (r.deleted) m.deleted = true;
    if (r.reactions) m.reactions = r.reactions;
    if (pending.has(r.id)) m.pending = true;
    if (own && r.file && !r.deleted) {
      m.stream = { live: files.has(r.id) };
      if (stoppedByMe.has(r.id)) m.stream.stoppedByMe = true;
      if (changed.has(r.id)) m.stream.changed = true;
      if (resumable.has(r.id)) m.stream.resumable = true;
    }
    return m;
  }

  function state(): GuestState {
    if (snapshot) return snapshot;
    let changedAny = listDirty;
    dirty.forEach((id) => {
      const r = raw.get(id);
      if (r) {
        derived.set(id, derive(r));
        changedAny = true;
      }
    });
    dirty.clear();
    if (changedAny) {
      messages = order.filter((id) => !hidden.has(id)).map((id) => {
        let m = derived.get(id);
        if (!m) derived.set(id, (m = derive(raw.get(id)!)));
        return m;
      });
      listDirty = false;
    }
    snapshot = { status, why, host, me, messages, issues, ...(waiting !== undefined && { waiting }), ...(notice && { notice }), ...(view && { view }) };
    return snapshot;
  }

  /** Sealed and sent at once, so frames go out in the order their counters were used. */
  function send(obj: Frame): boolean {
    try {
      if (ws && ws.readyState === 1 && session && session.sock === ws) {
        ws.send(session.out.sealJson(obj));
        return true;
      }
    } catch {}
    return false;
  }

  // ---------- messages ----------

  function cleanMsg(m: unknown): RawMsg | null {
    if (!m || typeof m !== "object") return null;
    const o = m as Record<string, unknown>;
    if (typeof o.id !== "string") return null;
    const r: RawMsg = { id: o.id, from: o.from === "guest" ? "guest" : "host", at: Number(o.at) || Date.now() };
    // Deleted for everyone: only who and when are left.
    if (o.deleted === true) return { ...r, deleted: true };
    const f = o.file && typeof o.file === "object" ? (o.file as Record<string, unknown>) : null;
    if (o.text == null && !f) return null;
    if (typeof o.edited === "number" && o.edited > 0) r.edited = o.edited;
    if (o.text != null) r.text = String(o.text);
    if (f) {
      const file: GuestFile = { name: String(f.name ?? "file"), size: Number(f.size) || 0, mime: String(f.mime || "application/octet-stream") };
      if (typeof f.thumb === "string" && f.thumb.startsWith("data:image/")) file.thumb = f.thumb;
      if (typeof f.ratio === "number" && isFinite(f.ratio) && f.ratio > 0) file.ratio = f.ratio;
      if (typeof f.seconds === "number" && isFinite(f.seconds) && f.seconds >= 0) file.seconds = f.seconds;
      if (f.stopped === true && o.from !== "guest") file.stopped = true;
      r.file = file;
    }
    const a = o.album && typeof o.album === "object" ? (o.album as Record<string, unknown>) : null;
    if (a && typeof a.id === "string" && Number.isInteger(a.count) && Number.isInteger(a.index) && (a.index as number) >= 0 && (a.index as number) < (a.count as number)) {
      r.album = { id: a.id, count: a.count as number, index: a.index as number };
    }
    const q = o.replyTo && typeof o.replyTo === "object" ? (o.replyTo as Record<string, unknown>) : null;
    if (q && typeof q.id === "string") r.replyTo = { id: q.id, from: q.from === "guest" ? "guest" : "host", preview: typeof q.preview === "string" ? q.preview : "" };
    // Who of the two reacted with what: the whole of it each time (missing means none).
    if (Array.isArray(o.reactions)) {
      const reactions = o.reactions
        .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && (x.by === "guest" || x.by === "host") && typeof x.emoji === "string")
        .map((x) => ({ by: x.by as GuestReaction["by"], emoji: x.emoji as string }));
      if (reactions.length) r.reactions = reactions;
    }
    return r;
  }

  /** New or echoed: replaced where it already is, else added at the end. */
  function addMsg(r: RawMsg, isPending: boolean) {
    if (isPending) pending.add(r.id);
    else pending.delete(r.id);
    if (!raw.has(r.id)) {
      order.push(r.id);
      listDirty = true;
    }
    raw.set(r.id, r);
    dirty.add(r.id);
  }

  function onWelcomeHistory(hist: unknown) {
    // Your unsent messages stay after the history.
    const pend: RawMsg[] = [];
    pending.forEach((id) => {
      const r = raw.get(id);
      if (r) pend.push(r);
    });
    order = [];
    raw = new Map();
    pending = new Set();
    derived = new Map();
    dirty = new Set();
    listDirty = true;
    (Array.isArray(hist) ? hist : []).forEach((h) => {
      const r = cleanMsg(h);
      if (r) addMsg(r, false);
    });
    pend.forEach((r) => {
      if (!raw.has(r.id)) addMsg(r, true);
    });
  }

  function checkText(text: string) {
    if (!welcomed) throw new GuestSendError("Not connected yet. Reconnecting…");
    checkLength(text);
  }
  function checkLength(text: string) {
    if (textBytes(text) > MAX_TEXT_BYTES) throw new GuestSendError("Too long for one message (64 KB at most). Send it as a file instead.");
  }

  /** The quote a reply shows until the phone echoes it, made from the message here; none when it isn't. */
  function quoteOf(replyTo: string | undefined): GuestQuote | undefined {
    const o = replyTo ? raw.get(replyTo) : undefined;
    return o && { id: o.id, from: o.from, preview: (o.text ?? "📄 Attachment").slice(0, 120) };
  }

  function queueText(text: string, replyTo?: string) {
    const id = rid();
    const quote = quoteOf(replyTo);
    addMsg({ id, from: "guest", text, at: Date.now(), ...(quote && { replyTo: quote }) }, true);
    // After any files' offers, so it reaches the phone as their caption.
    sendQueue = sendQueue
      .then(() => {
        const f: Frame = { t: "send", id, text, ...(quote && { replyTo: quote.id }) };
        outbox.set(id, f);
        send(f);
      })
      .catch(() => {});
  }

  function sendText(text: string, replyTo?: string) {
    const t = String(text ?? "").trim();
    if (!t) return;
    checkText(t);
    queueText(t, replyTo);
    emit();
  }

  /** One of this page's own messages, through to the phone and not deleted: its words can be edited any time. */
  function ownSent(r: RawMsg | undefined): r is RawMsg {
    return !!r && r.from === "guest" && !pending.has(r.id) && !r.deleted;
  }
  /** Deleted for everyone only within DELETE_FOR_EVERYONE_MS, as in the app. */
  function deletable(r: RawMsg | undefined): r is RawMsg {
    return ownSent(r) && Date.now() - r.at <= DELETE_FOR_EVERYONE_MS;
  }

  function keepChanges() {
    try {
      if (changes.size && me) localStorage.setItem(CHANGES_KEY, JSON.stringify({ guestId: changesFor ?? me.guestId, changes: [...changes.values()] }));
      else localStorage.removeItem(CHANGES_KEY);
    } catch {}
  }
  /** The change as this page shows it until the phone answers. */
  function showChange(c: Change, r: RawMsg) {
    raw.set(c.id, c.t === "edit" ? { ...r, text: c.text, edited: Date.now() } : { id: r.id, from: r.from, at: r.at, deleted: true });
    dirty.add(c.id);
  }
  /** Sent now if it can be; otherwise on the next welcome. */
  function sendChange(c: Change) {
    if (welcomed && online && send(c)) inFlight.set(c.id, (inFlight.get(c.id) ?? 0) + 1);
  }
  /** Queued (kept across reloads), shown at once, and sent when connected: the phone's answer settles it. */
  function change(c: Change, r: RawMsg) {
    changesFor ??= me?.guestId;
    changes.set(c.id, c);
    keepChanges();
    showChange(c, r);
    sendChange(c);
  }
  function refused(c: Change) {
    notice = { text: c.t === "edit" ? "Couldn't edit that message. It's back as it was." : "Couldn't delete that message for everyone.", n: Date.now() };
  }

  function edit(id: string, text: string) {
    const t = String(text ?? "").trim();
    const r = raw.get(id);
    if (!t || !ownSent(r) || r.file || r.text == null) return;
    checkLength(t);
    if (t === r.text) return;
    change({ t: "edit", id, text: t }, r);
    emit();
  }

  function deleteForEveryone(ids: string[]) {
    const mine = ids.map((id) => raw.get(id)).filter(deletable);
    if (!mine.length) return;
    for (const r of mine) {
      if (r.file) forgetOwnFile(r.id);
      change({ t: "delete", id: r.id }, r);
    }
    emit();
  }

  /**
   * This guest's reaction to a message (null takes it back): shown at once, sealed to the phone, whose updated `msg`
   * settles it (a refused one comes back as it was). Throws GuestSendError offline.
   */
  function react(id: string, emoji: string | null) {
    const r = raw.get(id);
    if (!r || r.deleted || pending.has(id)) return;
    if (!welcomed || !online || !send({ t: "react", id, emoji })) throw new GuestSendError("You're offline. Try again when you're back.");
    const reactions = [...(r.reactions ?? []).filter((x) => x.by !== "guest"), ...(emoji ? [{ by: "guest" as const, emoji }] : [])];
    raw.set(id, { ...r, reactions: reactions.length ? reactions : undefined });
    dirty.add(id);
    emit();
  }

  /** The phone's answer to a queued change: settled once the last one sent has come back, refused unless it took. */
  function answered(r: RawMsg) {
    const c = changes.get(r.id);
    if (!c) return;
    const left = (inFlight.get(r.id) ?? 0) - 1;
    if (left > 0) {
      // Another change of it is still on its way: shown as it will be.
      inFlight.set(r.id, left);
      showChange(c, raw.get(r.id) ?? r);
      return;
    }
    inFlight.delete(r.id);
    changes.delete(r.id);
    keepChanges();
    if (c.t === "delete" ? !r.deleted : !r.deleted && r.text !== c.text) refused(c);
  }

  /**
   * On a welcome: changes queued for another guest are dropped; the rest are shown on top of the history and sent
   * again, except for a message no longer there (the chat was cleared), which is dropped as refused.
   */
  function resendChanges(guestId: string) {
    inFlight.clear();
    if (changesFor !== undefined && changesFor !== guestId) changes = new Map();
    changesFor = guestId;
    for (const c of [...changes.values()]) {
      const r = raw.get(c.id);
      if (!r || r.from !== "guest") {
        changes.delete(c.id);
        refused(c);
        continue;
      }
      showChange(c, r);
      sendChange(c);
    }
    keepChanges();
  }

  function hide(ids: string[]) {
    ids.forEach((id) => {
      hidden.add(id);
      // Own file still shared from here: it stops, as nothing here shows it any more.
      if (raw.get(id)?.from === "guest") files.delete(id);
    });
    const list = [...hidden].slice(-MAX_HIDDEN);
    hidden = new Set(list);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(list));
    } catch {}
    listDirty = true;
    emit();
  }

  function shareFiles(list: File[], caption: string, replyTo?: string) {
    // As the phone does: a reply quotes on the first file; with no file, on the words.
    const quote = list.length ? quoteOf(replyTo) : undefined;
    if (list.length) {
      const now = Date.now();
      planShare(list).forEach(({ file: f, album }, i) => {
        const id = rid();
        const fm: GuestFile = { name: f.name || "file", size: f.size, mime: f.type || "application/octet-stream" };
        const offer: Frame = { t: "offer", id, file: fm };
        const msg: RawMsg = { id, from: "guest", file: fm, at: now + i };
        if (i === 0 && quote) {
          offer.replyTo = quote.id;
          msg.replyTo = quote;
        }
        if (album) offer.album = msg.album = album;
        files.set(id, f);
        addMsg(msg, true);
        // The phone draws a photo or video from its preview: made first, one at a time, never holding up the page.
        sendQueue = sendQueue
          .then(() => makePreview(f))
          .then((pv) => {
            if (pv) {
              previews.set(id, pv);
              Object.assign(fm, pv);
              touch([id]);
            }
            keepHandle(id, f);
            if (files.has(id)) {
              outbox.set(id, offer);
              send(offer);
            }
          })
          .catch(() => {
            if (files.has(id)) {
              outbox.set(id, offer);
              send(offer);
            }
          });
      });
    }
    if (caption) queueText(caption, list.length ? undefined : replyTo);
    emit();
  }

  function share(items: Array<File | FileSystemFileHandle>, caption?: string, replyTo?: string) {
    const text = String(caption ?? "").trim();
    const list = Array.isArray(items) ? items.filter(Boolean) : [];
    if (!list.length && !text) return;
    checkText(text);
    if (list.every((x) => x instanceof File)) {
      shareFiles(list as File[], text, replyTo);
      return;
    }
    Promise.all(
      list.map((x) =>
        x instanceof File
          ? Promise.resolve<File | null>(x)
          : (x as Handle).getFile().then(
              (f) => {
                handleOf.set(f, x as Handle);
                return f;
              },
              () => null,
            ),
      ),
    )
      .then((fs) => shareFiles(fs.filter((f): f is File => !!f), text, replyTo))
      .catch(() => {});
  }

  // ---------- previews ----------

  function encodePreview(src: CanvasImageSource, w: number, h: number, duration: number | null): Preview | null {
    if (!w || !h) return null;
    const pv: Preview = { ratio: Math.min(10, Math.max(0.1, Math.round((w / h) * 10000) / 10000)) };
    if (duration != null && isFinite(duration) && duration > 0) pv.seconds = Math.round(duration);
    for (const side of [480, 320]) {
      const k = Math.min(1, side / Math.max(w, h));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext("2d");
      if (!g) return pv;
      g.drawImage(src, 0, 0, c.width, c.height);
      for (const q of [0.8, 0.65, 0.5, 0.35]) {
        const u = c.toDataURL("image/jpeg", q);
        if (/^data:image\/jpeg;base64,/.test(u) && u.length <= THUMB_CHARS) {
          pv.thumb = u;
          return pv;
        }
      }
    }
    return pv;
  }

  /** Photo/video: thumb + ratio (+ seconds); audio: seconds. Gives up after 4 s with null. */
  function makePreview(f: File): Promise<Preview | null> {
    const t = f.type || "";
    const kind = /^image\//.test(t) ? "image" : /^video\//.test(t) ? "video" : /^audio\//.test(t) ? "audio" : null;
    if (!kind) return Promise.resolve(null);
    return new Promise((resolve) => {
      let done = false;
      let url: string | null = null;
      let media: HTMLMediaElement | null = null;
      const finish = (pv: Preview | null) => {
        if (done) return;
        done = true;
        try {
          if (media) {
            media.removeAttribute("src");
            media.load();
          }
          if (url) URL.revokeObjectURL(url);
        } catch {}
        resolve(pv);
      };
      setTimeout(() => finish(null), PREVIEW_MS);
      try {
        url = URL.createObjectURL(f);
        if (kind === "image") {
          const im = new Image();
          im.onload = () => {
            try {
              finish(encodePreview(im, im.naturalWidth, im.naturalHeight, null));
            } catch {
              finish(null);
            }
          };
          im.onerror = () => finish(null);
          im.src = url;
        } else if (kind === "audio") {
          const a = new Audio();
          media = a;
          a.preload = "metadata";
          const secs = (d: number) => finish(d && isFinite(d) && d > 0 ? { seconds: Math.round(d) } : null);
          a.onloadedmetadata = () => {
            if (isFinite(a.duration)) secs(a.duration);
            else
              try {
                a.currentTime = Number.MAX_SAFE_INTEGER;
              } catch {
                finish(null);
              }
          };
          a.ondurationchange = () => {
            if (isFinite(a.duration) && a.duration > 0) secs(a.duration);
          };
          a.onerror = () => finish(null);
          a.src = url;
        } else {
          const v = document.createElement("video");
          media = v;
          v.muted = true;
          // iPhone Safari loads only the metadata with "metadata", and then has no frame to draw (or never seeks):
          // "auto" with a frame in hand (loadeddata) first, then the frame a little in.
          v.preload = "auto";
          v.playsInline = true;
          v.setAttribute("playsinline", "");
          const grab = () => {
            try {
              finish(encodePreview(v, v.videoWidth, v.videoHeight, v.duration));
            } catch {
              finish(null);
            }
          };
          v.onloadeddata = () => {
            const d = v.duration;
            const at = isFinite(d) && d > 0 ? Math.min(1, d * 0.1) : 0;
            if (at > 0) {
              v.onseeked = grab;
              // A seek that never lands still leaves the first frame, which is drawable now.
              setTimeout(grab, SEEK_MS);
              v.currentTime = at;
            } else grab();
          };
          v.onerror = () => finish(null);
          v.src = url;
        }
      } catch {
        finish(null);
      }
    });
  }

  // ---------- pickers ----------

  function inputPick(kind: "media" | "files" | "camera"): Promise<File[]> {
    return new Promise((resolve) => {
      try {
        const input = document.createElement("input");
        input.type = "file";
        input.hidden = true;
        if (kind !== "camera") input.multiple = true;
        if (kind !== "files") input.accept = "image/*,video/*";
        if (kind === "camera") input.setAttribute("capture", "environment");
        const done = (l: File[]) => {
          try {
            input.remove();
          } catch {}
          resolve(l);
        };
        input.addEventListener("change", () => done(Array.from(input.files ?? [])));
        input.addEventListener("cancel", () => done([]));
        document.body.appendChild(input);
        input.click();
      } catch {
        resolve([]);
      }
    });
  }

  /** The File System Access picker where there is one (its handles can be kept), else the plain file input. */
  async function pick(kind: "media" | "files" | "camera", caption?: string) {
    const text = String(caption ?? "").trim();
    checkText(text);
    const open = (window as unknown as { showOpenFilePicker?: OpenPicker }).showOpenFilePicker;
    let items: Array<File | FileSystemFileHandle> = [];
    if (kind === "camera" || typeof open !== "function") items = await inputPick(kind);
    else {
      try {
        items = await open.call(window, kind === "media" ? { multiple: true, types: [{ description: "Photos & videos", accept: { "image/*": [], "video/*": [] } }] } : { multiple: true });
      } catch (e) {
        if (e && (e as { name?: string }).name === "AbortError") return;
        items = await inputPick(kind);
      }
    }
    if (items.length) share(items, text);
  }

  // ---------- kept handles: survive a reload, Share again / Resume ----------

  function db(): Promise<IDBDatabase> {
    return new Promise((res, rej) => {
      try {
        const q = indexedDB.open("airvite.guest", 1);
        q.onupgradeneeded = () => {
          q.result.createObjectStore("handles", { keyPath: "id" });
        };
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      } catch (e) {
        rej(e);
      }
    });
  }
  function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    return db().then(
      (d) =>
        new Promise<T | undefined>((res, rej) => {
          try {
            const tx = d.transaction("handles", mode);
            const out = run(tx.objectStore("handles"));
            tx.oncomplete = () => {
              d.close();
              res(out ? out.result : undefined);
            };
            tx.onerror = tx.onabort = () => {
              d.close();
              rej(tx.error);
            };
          } catch (e) {
            d.close();
            rej(e);
          }
        }),
    );
  }
  function keepHandle(id: string, f: File) {
    try {
      // The pick's handle where there is one, its size and time, and the preview (drawn blurred once it's stopped).
      const pv = previews.get(id) || null;
      const handle = handleOf.get(f) || null;
      if (!creds || (!handle && !pv) || typeof indexedDB === "undefined") return;
      const rec: KeptRec = { id, guestId: creds.guestId, handle, size: f.size, lastModified: f.lastModified, at: Date.now(), preview: pv };
      if (handle) kept.set(id, rec);
      store("readwrite", (s) => {
        s.put(rec);
      }).catch(() => {});
    } catch {}
  }
  /** Its file is gone or changed: it stays stopped, its preview kept, and only it needs picking again. */
  function markChanged(rec: KeptRec) {
    try {
      kept.delete(rec.id);
      resumable.delete(rec.id);
      changed.add(rec.id);
      const gone: KeptRec = { ...rec, handle: null, changed: true };
      delete gone.user;
      store("readwrite", (s) => {
        s.put(gone);
      }).catch(() => {});
    } catch {}
  }
  function dropHandle(id: string) {
    try {
      store("readwrite", (s) => {
        s.delete(id);
      }).catch(() => {});
    } catch {}
  }
  const sameFile = (rec: KeptRec, f: File) => !!f && f.size === rec.size && f.lastModified === rec.lastModified;

  /** After a welcome: each kept handle of this guest, under a week old, streams again if the browser still lets it read it. */
  function restoreHandles() {
    if (restoring || typeof indexedDB === "undefined") {
      if (!restoring) reoffer(Array.from(files.keys()));
      return;
    }
    const touched: string[] = [];
    restoring = store<KeptRec[]>("readonly", (s) => s.getAll() as IDBRequest<KeptRec[]>)
      .then((recs) =>
        Promise.all(
          (recs || []).map((rec): Promise<void> | null => {
            try {
              if (!creds || rec.guestId !== creds.guestId || Date.now() - rec.at > HANDLE_DAYS * 86400000) {
                dropHandle(rec.id);
                return null;
              }
              if (rec.preview && typeof rec.preview === "object") previews.set(rec.id, rec.preview);
              touched.push(rec.id);
              if (rec.changed) {
                changed.add(rec.id);
                return null;
              }
              const h = rec.handle;
              // Stopped by this guest: it stays stopped, Share again streams it again.
              if (rec.user) {
                stoppedByMe.add(rec.id);
                if (h && typeof h.queryPermission === "function") {
                  kept.set(rec.id, rec);
                  resumable.set(rec.id, rec);
                }
                return null;
              }
              if (!h || typeof h.queryPermission !== "function" || files.has(rec.id)) return null;
              kept.set(rec.id, rec);
              return h
                .queryPermission({ mode: "read" })
                .then((st): Promise<void> | void => {
                  if (st === "granted")
                    return h.getFile().then(
                      (f) => {
                        if (!sameFile(rec, f)) markChanged(rec);
                        else {
                          handleOf.set(f, h);
                          files.set(rec.id, f);
                        }
                      },
                      () => markChanged(rec),
                    );
                  if (st === "prompt") {
                    resumable.set(rec.id, rec);
                    return;
                  }
                  kept.delete(rec.id);
                  dropHandle(rec.id);
                })
                .catch(() => {
                  kept.delete(rec.id);
                  dropHandle(rec.id);
                });
            } catch {
              dropHandle(rec.id);
              return null;
            }
          }),
        ),
      )
      .catch(() => {})
      .then(() => {
        restoring = null;
        touch(touched);
        reoffer(Array.from(files.keys()));
      });
  }

  /** Tells the phone again about own files this page can still read, by their first ids: it shows them live again. */
  function reoffer(ids: string[]) {
    ids.forEach((id) => {
      const m = raw.get(id);
      if (!m || m.from !== "guest" || !m.file || !files.has(id) || outbox.has(id)) return;
      const file: GuestFile = { name: m.file.name, size: m.file.size, mime: m.file.mime, ...(previews.get(id) || {}) };
      const o: Frame = { t: "offer", id, file };
      if (m.album) o.album = m.album;
      send(o);
    });
  }

  function stopSharing(ids: string[]) {
    (Array.isArray(ids) ? ids : []).forEach((id) => {
      files.delete(id);
      stoppedByMe.add(id);
      // Its handle stays: Share again streams the same file again at once if it hasn't changed.
      const k = kept.get(id);
      if (k) resumable.set(id, { ...k, user: true });
      // Kept stopped across a reload (not streamed again on its own), and the phone shows it stopped now.
      try {
        store("readwrite", (s) => {
          const q = s.get(id);
          q.onsuccess = () => q.result && s.put({ ...q.result, user: true });
        }).catch(() => {});
      } catch {}
      send({ t: "stop", id });
    });
    touch(ids);
  }

  async function shareAgain(ids: string[]) {
    const recs = (Array.isArray(ids) ? ids : []).filter((id) => resumable.has(id)).map((id) => ({ id, rec: resumable.get(id)! }));
    if (!recs.length) return pick("files");
    // Every ask is made right here, inside the tap: one ask's prompt uses the tap up, so asking one after another
    // (after an await) fails for all but the first.
    const asks = recs.map((x) => {
      try {
        return Promise.resolve(x.rec.handle!.requestPermission!({ mode: "read" })).catch(() => "failed" as const);
      } catch {
        return Promise.resolve("failed" as const);
      }
    });
    try {
      const states = await Promise.all(asks);
      await Promise.all(
        recs.map(async (x, i) => {
          const h = x.rec.handle!;
          // Not granted by its own ask: granted anyway if another one's grant covered it.
          const st = states[i] === "granted" ? "granted" : await Promise.resolve(h.queryPermission!({ mode: "read" })).catch(() => "failed");
          if (st !== "granted") return;
          try {
            const f = await h.getFile();
            resumable.delete(x.id);
            if (!sameFile(x.rec, f)) {
              markChanged(x.rec);
              return;
            }
            handleOf.set(f, h);
            files.set(x.id, f);
            stoppedByMe.delete(x.id);
            store("readwrite", (s) => {
              s.put({ ...x.rec, user: false });
            }).catch(() => {});
          } catch {
            markChanged(x.rec);
          }
        }),
      );
    } catch {}
    touch(ids);
    reoffer(ids);
  }

  // ---------- pulls: answered from the File, never uploaded ----------

  function onPull(p: Record<string, unknown>) {
    // Just reloaded: kept files come back first, so a pull for one isn't answered "gone" too soon.
    const id = p.id as string;
    if (restoring && !files.has(id)) {
      restoring.then(() => onPull(p)).catch(() => {});
      return;
    }
    const req = Number(p.req) >>> 0;
    const f = files.get(id);
    if (!f) {
      send({ t: "gone", req });
      return;
    }
    const { start, end } = pullRange(f.size, p.start, p.end);
    lastPull = Date.now();
    const sess = session;
    pullQueue = pullQueue
      .then(async () => {
        const bytes = end < start ? new ArrayBuffer(0) : await f.slice(start, end + 1).arrayBuffer();
        for (const frame of pullFrames(sess!.out, req, bytes)) {
          if (!sess || session !== sess || sess.sock.readyState !== 1) throw new Error("socket closed during pull");
          sess.sock.send(frame);
        }
      })
      .catch(() => {
        send({ t: "gone", req });
      });
  }

  // ---------- the phone's files: read sealed, opened here ----------

  /**
   * One sealed body from the phone (/g/file or /g/shot), opened chunk by chunk as it arrives, in turns short enough
   * that the page never stalls, and gathered into a Blob a few MB at a time (so a big file's bytes sit in the browser's
   * blob store rather than as one huge buffer). A read cut off part way carries on from the chunk it stopped at; a
   * ticket the phone no longer knows (it reconnected) is read again with the new one.
   */
  async function readBody(path: string, what: string, type: string, opts: ReadOpts): Promise<Blob> {
    const parts: Blob[] = [];
    let held: Uint8Array[] = [];
    let heldBytes = 0;
    let got = 0;
    let next = 0;
    const keep = (chunk: Uint8Array) => {
      held.push(chunk);
      heldBytes += chunk.length;
      got += chunk.length;
      if (heldBytes >= BLOB_PART) {
        parts.push(new Blob(held as BlobPart[]));
        held = [];
        heldBytes = 0;
      }
    };
    for (let tries = 0; ; tries++) {
      try {
        const key = fileKey;
        if (!key || !ticket) throw new Error("Not connected");
        const headers: Record<string, string> = { "X-AirVite-Ticket": ticket };
        if (next > 0) headers.Range = `bytes=${next * GUEST_CHUNK}-`;
        const res = await fetch(path, { headers, cache: "no-store", signal: opts.signal });
        if (res.status === 404 || res.status === 410 || res.status === 416) throw new GuestReadError(res.status);
        if (!res.ok || (next > 0 && res.status !== 206)) throw new Error(`Read failed (${res.status})`);
        const opener = new BodyOpener(key, what, next);
        let turn = Date.now();
        const take = (bytes: Uint8Array) => {
          for (const chunk of opener.push(bytes)) keep(chunk);
          next = opener.next;
        };
        if (res.body) {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            take(value);
            opts.onProgress?.(got);
            if (Date.now() - turn > SLICE_MS) {
              await new Promise((r) => setTimeout(r, 0));
              turn = Date.now();
            }
          }
        } else take(new Uint8Array(await res.arrayBuffer()));
        keep(opener.end(true));
        opts.onProgress?.(got);
        if (held.length) parts.push(new Blob(held as BlobPart[]));
        return new Blob(parts, { type });
      } catch (e) {
        if (opts.signal?.aborted || e instanceof GuestReadError || tries >= READ_TRIES) throw e;
        await new Promise((r) => setTimeout(r, 1000 * (tries + 1)));
      }
    }
  }

  /**
   * Plaintext bytes [start, end] of one of the phone's files: the host answers with the whole sealed chunks covering
   * them (fresh salt, each chunk at its own index, the file's last one marked), opened here and cut to what was asked.
   * What media streaming reads, a window at a time.
   */
  async function readRange(id: string, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    for (let tries = 0; ; tries++) {
      try {
        const key = fileKey;
        if (!key || !ticket) throw new Error("Not connected");
        const res = await fetch("/g/file/" + encodeURIComponent(id), { headers: { "X-AirVite-Ticket": ticket, Range: `bytes=${start}-${end}` }, cache: "no-store", signal });
        if (res.status === 404 || res.status === 410 || res.status === 416) throw new GuestReadError(res.status);
        const span = res.status === 206 ? contentRange(res.headers.get("content-range")) : null;
        if (!span || span.from > start) throw new Error(`Read failed (${res.status})`);
        const opener = new BodyOpener(key, `file:${id}`, span.from / GUEST_CHUNK);
        const parts: Uint8Array[] = [];
        let turn = Date.now();
        if (res.body) {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            parts.push(...opener.push(value));
            if (Date.now() - turn > SLICE_MS) {
              await new Promise((r) => setTimeout(r, 0));
              turn = Date.now();
            }
          }
        } else parts.push(...opener.push(new Uint8Array(await res.arrayBuffer())));
        parts.push(opener.end(span.to === span.size - 1));
        const plain = parts.length === 1 ? parts[0]! : concatBytes(...parts);
        if (plain.length !== span.to - span.from + 1) throw new Error("Cut short");
        return plain.subarray(start - span.from, Math.min(end, span.to) - span.from + 1);
      } catch (e) {
        if (signal?.aborted || e instanceof GuestReadError || tries >= READ_TRIES) {
          if (e instanceof GuestReadError && e.status !== 416) unshared(id);
          throw e;
        }
        await new Promise((r) => setTimeout(r, 1000 * (tries + 1)));
      }
    }
  }

  /** Plain link asks waiting for the host's answer, by file id. */
  const plainAsks = new Map<string, { resolve(path: string): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  function plainLink(id: string): Promise<string> {
    return new Promise((resolve, reject) => {
      plainAsks.get(id)?.reject(new GuestSendError("Couldn't save it. Try again."));
      if (!send({ t: "plain", id })) return reject(new GuestSendError("You're offline. Try again when you're back."));
      const timer = setTimeout(() => {
        plainAsks.delete(id);
        reject(new GuestSendError("Couldn't save it. Try again."));
      }, PLAIN_WAIT_MS);
      plainAsks.set(id, { resolve, reject, timer });
    });
  }

  // ---------- reports ----------

  function toJpeg(source: CanvasImageSource, w: number, h: number): string | null {
    let scale = Math.min(1, SHOT_SIDE / Math.max(w, h, 1));
    let q = 0.85;
    let bg = "#fff";
    try {
      bg = getComputedStyle(document.body).backgroundColor || bg;
    } catch {}
    for (let tries = 0; tries < 12; tries++) {
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      const g = c.getContext("2d");
      if (!g) return null;
      g.fillStyle = bg;
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(source, 0, 0, c.width, c.height);
      const b64 = c.toDataURL("image/jpeg", q).split(",")[1] || "";
      if ((b64.length * 3) / 4 <= SHOT_BYTES) return b64;
      if (q > 0.45) q -= 0.15;
      else scale *= 0.75;
    }
    return null;
  }
  function blobToShot(b: Blob): Promise<string | null> {
    return new Promise((resolve) => {
      try {
        const url = URL.createObjectURL(b);
        const img = new Image();
        img.onload = () => {
          try {
            resolve(toJpeg(img, img.naturalWidth, img.naturalHeight));
          } catch {
            resolve(null);
          }
          URL.revokeObjectURL(url);
        };
        img.onerror = () => {
          resolve(null);
          URL.revokeObjectURL(url);
        };
        img.src = url;
      } catch {
        resolve(null);
      }
    });
  }

  function report(issue: { title: string; points: string[]; shots: Blob[] }) {
    if (!online) throw new GuestSendError("Couldn't send it. You're offline — try again when connected.");
    const title = String(issue?.title ?? "").trim();
    const points = (Array.isArray(issue?.points) ? issue.points : []).map((p) => String(p).replace(/^•\s?/, "").trim()).filter(Boolean);
    let ua = "";
    try {
      ua = navigator.userAgent;
    } catch {}
    const text = title + (points.length ? "\n" + points.map((p) => BULLET + p).join("\n") : "") + "\n\nUA: " + ua + "\nPage: guest";
    const blobs = (Array.isArray(issue?.shots) ? issue.shots : []).slice(0, MAX_SHOTS);
    // One at a time: each is a full-size canvas.
    blobs
      .reduce<Promise<string[]>>((p, b) => p.then((out) => blobToShot(b).then((s) => (s ? [...out, s] : out))), Promise.resolve([]))
      .then((shots) => {
        const f: Frame = { t: "report", text, shots };
        if (!send(f)) reports = [...reports, f];
      })
      .catch(() => {});
  }

  /** Asks the phone to call this guest `name`: shown here at once; the phone's answer (`name`) settles it. */
  function rename(name: string) {
    const n = String(name ?? "").trim();
    if (!n || !me) return;
    if (!welcomed || !online || !send({ t: "rename", name: n })) throw new GuestSendError("Couldn't change your name. You're offline — try again when connected.");
    me = { ...me, name: n };
    keepName(n);
    emit();
  }

  function askIssues() {
    send({ t: "issues" });
  }

  function cleanIssue(i: unknown): GuestIssue | null {
    if (!i || typeof i !== "object") return null;
    const o = i as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.title !== "string" || typeof o.at !== "number") return null;
    const out: GuestIssue = {
      id: o.id,
      title: o.title,
      points: Array.isArray(o.points) ? o.points.filter((p): p is string => typeof p === "string") : [],
      shots: typeof o.shots === "number" && Number.isInteger(o.shots) && o.shots > 0 ? Math.min(o.shots, MAX_SHOTS) : 0,
      at: o.at,
      uploaded: o.uploaded === true,
    };
    if (typeof o.status === "string") out.status = o.status;
    if (typeof o.fixedIn === "string") out.fixedIn = o.fixedIn;
    if (typeof o.link === "string") out.link = o.link;
    return out;
  }

  // ---------- socket ----------

  function setDenied(text: string) {
    denied = true;
    clearTimeout(retryTimer);
    status = "denied";
    why = text;
    emit();
  }
  /** The phone ended this chat: nothing more is shared or retried; the saved credentials stay, so a reopen says so again. */
  function setRemoved(name: unknown) {
    denied = true;
    clearTimeout(retryTimer);
    if (typeof name === "string" && name) host = { name };
    files.clear();
    outbox.clear();
    pending = new Set();
    status = "removed";
    online = false;
    emit();
  }
  /** The phone cleared this chat: everything it had goes from here too; own messages not sent yet stay. */
  /** One of this page's own files no longer in the chat: never read from here again, its kept handle let go. */
  function forgetOwnFile(id: string) {
    files.delete(id);
    previews.delete(id);
    kept.delete(id);
    resumable.delete(id);
    changed.delete(id);
    stoppedByMe.delete(id);
    dropHandle(id);
  }
  function onCleared() {
    raw.forEach((r, id) => {
      if (r.from !== "guest" || !r.file || pending.has(id)) return;
      forgetOwnFile(id);
    });
    onWelcomeHistory([]);
    emit();
  }
  function setOnline(on: boolean) {
    online = on;
    status = on ? "online" : welcomed ? "offline" : "joining";
    emit();
  }

  function open() {
    clearTimeout(retryTimer);
    // A private share link connects only once its viewer typed a name and asked.
    if (denied || !browser || (view && !view.asked)) return;
    let sock: WebSocket;
    try {
      sock = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/g/ws");
    } catch {
      schedule();
      return;
    }
    ws = sock;
    session = null;
    sock.binaryType = "arraybuffer";
    sock.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        // Plain: only the handshake's `hi` (before the hello), and `denied`/`removed` answering the hello, until the
        // first sealed frame opens. After that, a plain frame is never trusted.
        try {
          const mine = session?.sock === sock ? session : null;
          if (mine?.opened) return;
          const m = JSON.parse(ev.data);
          if (!m || typeof m !== "object" || Array.isArray(m)) return;
          if (m.t === "hi" && !mine) hello(sock, m);
          else if (m.t === "denied" || m.t === "removed") handle(m, sock);
        } catch {}
        return;
      }
      if (session?.sock !== sock) return;
      let opened: ReturnType<FrameCipher["open"]>;
      try {
        opened = session.in.open(new Uint8Array(ev.data as ArrayBuffer));
        session.opened = true;
      } catch {
        // Doesn't open as the next frame: someone else's, replayed or changed. This connection ends; a new one starts.
        try {
          sock.close();
        } catch {}
        return;
      }
      try {
        const m = opened.kind === "json" ? opened.value : null;
        if (m && typeof m === "object" && !Array.isArray(m)) handle(m as Record<string, unknown>, sock);
      } catch {}
    };
    sock.onclose = () => {
      try {
        if (ws !== sock) return;
        waiting = undefined;
        if (denied) online = false;
        else setOnline(false);
        schedule();
      } catch {}
    };
    sock.onerror = () => {};
  }
  function schedule() {
    if (denied) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, backoff);
    backoff = Math.min(backoff * 2, 10000);
  }

  /**
   * The phone's `hi`: its random value. Answered with this browser's and a box sealed with this connection's keys
   * (from the guest key, or for a new guest the invite's key): the token and name only ever travel inside it.
   */
  function hello(sock: WebSocket, hi: Record<string, unknown>) {
    if (hi.v !== GUEST_VERSION) {
      setDenied("This page is out of date. Reload it to keep chatting.");
      sock.close();
      return;
    }
    let ua = "";
    try {
      ua = navigator.userAgent;
    } catch {}
    const box: Frame = { t: "box", ua };
    const hello: Frame = { t: "hello", v: GUEST_VERSION };
    let base: Uint8Array;
    if (link) {
      // Viewer mode: a new guest's handshake with the share key as base; the name (private link) and the sealed pass
      // travel only inside the sealed box.
      hello.s = link.id;
      base = link.key;
      if (viewerName) box.name = viewerName;
      if (link.pass) box.pass = link.pass;
    } else if (creds && (!triedCreds || !join)) {
      hello.g = creds.guestId;
      box.token = creds.token;
      base = unb64u(creds.key);
      triedCreds = true;
      usedCreds.add(sock);
    } else if (join) {
      hello.i = join.id;
      base = join.key;
      // This browser's pass for this host: a host that knows it lets it back into its chat without asking the owner.
      if (join.pass) box.pass = join.pass;
    } else {
      setDenied(homeScreenAlone() ? HOME_SCREEN_ALONE : "This link is missing its invite. Scan the QR code again.");
      sock.close();
      return;
    }
    const clientRandom = randomBytes(32);
    let keys: { g2h: Uint8Array; h2g: Uint8Array };
    let eph: { secret: Uint8Array; pub: Uint8Array };
    try {
      // This connection's ephemeral ECDH key, forgotten with it: a recording can't be opened with the invite or guest
      // key learnt later. A `hi` without a point on the curve ends the connection.
      eph = ephemeral();
      const hostPub = unb64u(String(hi.e ?? ""));
      keys = sessionKeys(base, unb64u(String(hi.r ?? "")), clientRandom, hostPub, eph.pub, agree(eph.secret, hostPub));
    } catch {
      sock.close();
      return;
    }
    const out = new FrameCipher(keys.g2h);
    hello.r = b64u(clientRandom);
    hello.e = b64u(eph.pub);
    hello.box = b64u(out.sealJson(box));
    session = { sock, out, in: new FrameCipher(keys.h2g), opened: false };
    sock.send(JSON.stringify(hello));
  }

  /** The host as a welcome or `shared` describes it. */
  function hostOf(v: unknown): GuestState["host"] {
    const h = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
    return {
      name: h && h.name ? String(h.name) : "AirVite",
      ...(h && typeof h.apkSize === "number" && h.apkSize > 0 && { apkSize: h.apkSize }),
      ...(h && typeof h.face === "string" && h.face.length <= 128 && { face: h.face }),
    };
  }
  function cleanShareFile(v: unknown): ShareFile | null {
    if (!v || typeof v !== "object") return null;
    const o = v as Record<string, unknown>;
    if (typeof o.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(o.id)) return null;
    const f: ShareFile = { id: o.id, name: String(o.name ?? "file"), size: Number(o.size) || 0, mime: String(o.mime || "application/octet-stream") };
    if (typeof o.ratio === "number" && isFinite(o.ratio) && o.ratio > 0) f.ratio = o.ratio;
    if (typeof o.seconds === "number" && isFinite(o.seconds) && o.seconds >= 0) f.seconds = o.seconds;
    return f;
  }

  function handle(m: Record<string, unknown>, sock: WebSocket) {
    switch (m.t) {
      case "welcome": {
        if (link || typeof m.guestId !== "string" || typeof m.token !== "string") return;
        // A new guest's key comes once, here; a returning one already has it.
        const key = typeof m.key === "string" ? m.key : creds?.guestId === m.guestId ? creds.key : null;
        if (!key) return;
        creds = { guestId: m.guestId, token: m.token, key };
        ticket = typeof m.ticket === "string" ? m.ticket : null;
        try {
          fileKey = typeof m.fileKey === "string" ? unb64u(m.fileKey) : null;
        } catch {
          fileKey = null;
        }
        if (fileKey?.length !== 32) fileKey = null;
        triedCreds = false;
        try {
          localStorage.setItem(KEY, JSON.stringify(creds));
        } catch {}
        if (join || location.hash) {
          join = null;
          try {
            history.replaceState(null, "", location.pathname + location.search);
          } catch {}
        }
        welcomed = true;
        waiting = undefined;
        backoff = 1000;
        host = hostOf(m.host);
        me = { guestId: m.guestId, name: typeof m.name === "string" && m.name ? m.name : "Guest" };
        onWelcomeHistory(m.history);
        // Sent before setOnline below says so: queued edits and deletes go out on this connection.
        online = true;
        resendChanges(m.guestId);
        restoreHandles();
        (Array.isArray(m.history) ? m.history : []).forEach((x: unknown) => {
          const id = x && typeof x === "object" ? (x as { id?: unknown }).id : null;
          if (typeof id === "string") outbox.delete(id);
        });
        outbox.forEach((f) => send(f));
        const left = reports;
        reports = [];
        left.forEach((f) => {
          if (!send(f)) reports = [...reports, f];
        });
        setOnline(true);
        if (document.visibilityState === "visible") send({ t: "seen" });
        break;
      }
      case "denied": {
        // Plain, so possibly not the phone's: the saved login is never deleted here (a welcome from a fresh invite
        // replaces it). With an invite in the address, that's tried next (hello() moves on to it once the login was tried).
        if (usedCreds.has(sock) && join) {
          try {
            sock.close();
          } catch {}
          ws = null;
          backoff = 1000;
          open();
          return;
        }
        setDenied(typeof m.why === "string" && m.why ? m.why : link ? "This link isn't valid. Ask for a new one." : "This invite can't be used. Ask for a new QR code.");
        try {
          sock.close();
        } catch {}
        break;
      }
      case "msg": {
        const r = cleanMsg(m.msg);
        if (!r) return;
        outbox.delete(r.id);
        const was = raw.get(r.id);
        // Its place in an album stays when a change comes without it.
        if (!r.deleted && !r.album && was?.album) r.album = was.album;
        // One of this page's own files, deleted for everyone: no longer read from here.
        if (r.deleted && r.from === "guest" && was?.file) forgetOwnFile(r.id);
        addMsg(r, false);
        answered(r);
        emit();
        break;
      }
      case "removed": {
        if (usedCreds.has(sock) && join) {
          // Removed before, but this page came with a new invite: join afresh with it. The saved login stays until
          // that join's welcome replaces it (this answer may be plain, so possibly not the phone's).
          try {
            sock.close();
          } catch {}
          ws = null;
          backoff = 1000;
          open();
          return;
        }
        const h = m.host && typeof m.host === "object" ? (m.host as Record<string, unknown>).name : undefined;
        setRemoved(h);
        try {
          sock.close();
        } catch {}
        break;
      }
      // Viewer mode (sealed, so the host's): shown the share, still asked about, refused, or the link ended.
      case "shared": {
        const sh = m.share && typeof m.share === "object" ? (m.share as Record<string, unknown>) : null;
        if (!link || !view || !sh || typeof m.ticket !== "string") return;
        ticket = m.ticket;
        try {
          fileKey = typeof m.fileKey === "string" ? unb64u(m.fileKey) : null;
        } catch {
          fileKey = null;
        }
        if (fileKey?.length !== 32) fileKey = null;
        const list = (Array.isArray(sh.files) ? sh.files : []).slice(0, SHARE_MAX_FILES).map(cleanShareFile).filter((f): f is ShareFile => !!f);
        view = { ...view, share: { id: link.id, text: typeof sh.text === "string" ? sh.text : "", files: list, until: typeof sh.until === "number" ? sh.until : null } };
        host = hostOf(m.host);
        welcomed = true;
        waiting = undefined;
        backoff = 1000;
        // The link stays in the address bar (a reload opens it again); only the sealed pass leaves it (kept for this tab).
        if (/(?:^#|&)p=/.test(location.hash)) {
          try {
            const rest = location.hash.slice(1).split("&").filter((part) => !part.startsWith("p=")).join("&");
            history.replaceState(null, "", location.pathname + location.search + (rest ? "#" + rest : ""));
          } catch {}
        }
        setOnline(true);
        break;
      }
      case "refused": {
        if (!link || !view) return;
        forgetPass();
        if (!viewerName) {
          // Asked without a name (the link didn't say it's private): asked for one, then tried again.
          view = { ...view, private: true, asked: false };
          status = "joining";
          emit();
        } else setDenied(typeof m.why === "string" && m.why ? m.why : "You can't open this link.");
        try {
          sock.close();
        } catch {}
        break;
      }
      case "stopped": {
        if (!link || !view) return;
        forgetPass();
        const until = view.share?.until;
        // Its files go with it: nothing more is read.
        view = { ...view, share: undefined };
        ticket = null;
        fileKey = null;
        setDenied(typeof until === "number" && Date.now() >= until - 5000 ? "This link has expired." : "This link was stopped.");
        try {
          sock.close();
        } catch {}
        break;
      }
      case "invite":
        // The answer to "Join as guest": the host's own guest invite link, opened here.
        if (link && typeof m.url === "string" && /^https?:\/\//.test(m.url)) {
          try {
            location.assign(m.url);
          } catch {}
        }
        break;
      case "waiting":
      case "wait": {
        if ((m.t === "waiting") !== !!link) return;
        // The owner is asked whether this browser is someone from before; the welcome follows.
        const h = m.host && typeof m.host === "object" ? (m.host as Record<string, unknown>).name : undefined;
        waiting = typeof h === "string" && h ? h : "AirVite";
        // A share link made private while shown: its files go until the owner lets this viewer in again (a later `shared`).
        if (link && view?.share) view = { ...view, share: undefined };
        emit();
        break;
      }
      case "cleared":
        onCleared();
        break;
      case "pull":
        if (typeof m.id === "string") onPull(m);
        break;
      case "ping":
        send({ t: "pong" });
        break;
      case "issues":
        if (Array.isArray(m.list)) {
          issues = m.list
            .map(cleanIssue)
            .filter((i): i is GuestIssue => !!i)
            .slice(0, 200);
          emit();
        }
        break;
      case "reported":
        send({ t: "issues" });
        break;
      case "plain": {
        // The host's answer to a plain link ask: the one-use path, or why not.
        const ask = typeof m.id === "string" ? plainAsks.get(m.id) : undefined;
        if (!ask) break;
        plainAsks.delete(m.id as string);
        clearTimeout(ask.timer);
        if (typeof m.token === "string" && /^[A-Za-z0-9_-]+$/.test(m.token)) ask.resolve("/g/plain/" + m.token);
        else ask.reject(new GuestSendError(typeof m.why === "string" && m.why ? m.why : "Couldn't save it. Try again."));
        break;
      }
      case "name":
        // The name the phone keeps for this guest now; `why` when it refused the one asked for.
        if (me && typeof m.name === "string" && m.name) me = { ...me, name: m.name };
        if (typeof m.why === "string" && m.why) notice = { text: m.why, n: Date.now() };
        emit();
        break;

      default:
        break; // anything unknown: ignored
    }
  }

  if (browser) {
    try {
      document.addEventListener("visibilitychange", () => {
        try {
          if (document.visibilityState !== "visible") return;
          if (welcomed && online) {
            // A share link's viewer has no chat to have seen.
            if (!link) send({ t: "seen" });
          }
          else if (!denied && (!ws || ws.readyState > 1)) {
            backoff = 1000;
            open();
          }
        } catch {}
      });
      // Your own file still streams from this page: closing or reloading it asks first.
      window.addEventListener("beforeunload", (e) => {
        try {
          if (files.size) {
            e.preventDefault();
            e.returnValue = "";
          }
        } catch {}
      });
    } catch {}
    open();
  }

  return {
    state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sendText,
    edit,
    deleteForEveryone,
    react,
    hide,
    share,
    pick,
    stopSharing,
    shareAgain,
    readFile(id, opts = {}) {
      const r = raw.get(id);
      const px = opts.px;
      const path = "/g/file/" + encodeURIComponent(id) + (px ? "?size=" + px : "");
      const read = readBody(path, px ? `thumb:${id}:${px}` : `file:${id}`, px ? "image/jpeg" : r?.file?.mime || view?.share?.files.find((f) => f.id === id)?.mime || "application/octet-stream", opts);
      // The phone's file it says isn't there any more (stopped, or unreadable there): shown as stopped, not read again.
      // Only a whole read says so: a small picture can be missing while the file is still shared.
      if (!px) read.catch((e) => e instanceof GuestReadError && e.status !== 416 && unshared(id));
      return read;
    },
    readRange,
    plainLink,
    readShot(issueId, n, full) {
      return readBody("/g/shot/" + encodeURIComponent(issueId) + "/" + n + (full ? "?full=1" : ""), `shot:${issueId}:${n}`, "image/jpeg", {});
    },
    localFile(id) {
      return files.get(id);
    },
    report,
    askIssues,
    rename,
    moving() {
      return Date.now() - lastPull < MOVING_MS;
    },
    ask(name) {
      const n = String(name ?? "").trim();
      if (!link || !view) return;
      if (!n) throw new GuestSendError("Type your name first.");
      if ([...n].length > MAX_DEVICE_NAME_LENGTH) throw new GuestSendError(`Your name can be at most ${MAX_DEVICE_NAME_LENGTH} characters.`);
      viewerName = n;
      keepName(n);
      view = { ...view, asked: true, name: n };
      denied = false;
      status = "joining";
      why = undefined;
      backoff = 1000;
      emit();
      open();
    },
    join() {
      if (!link || !welcomed || !online || !send({ t: "join" })) throw new GuestSendError("You're offline. Try again when you're back.");
    },
    retry() {
      try {
        if (denied || !browser || ws?.readyState === 1) return;
        // Still trying a connection that may never answer (the Wi-Fi changed under it): dropped, and a fresh one now.
        if (ws?.readyState === 0) {
          const stale = ws;
          ws = null;
          try {
            stale.close();
          } catch {}
        }
        backoff = 1000;
        open();
      } catch {}
    },
  };
}
