import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, statSync } from "node:fs";
import { readdir, rename, rm, stat, truncate } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { isAbsolute, join } from "node:path";
import { ensureRoom } from "./space.js";
import { Readable, Transform, pipeline as linkStreams } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { BATCHED_PEER_EVENTS, ONLY_IN_BATCH_PEER_EVENTS, type Reaction, BUBBLE_THUMB_STEPS, CHAT_FIRST, GRID_THUMB_PX, type ChatPage, type SharedPage, type SharedTab, DELETE_FOR_EVERYONE_MS, MAX_UNREAD_COUNTED, MAX_ATTACHMENT_BYTES, MAX_GROUP_MEMBERS, HISTORY_PAGE, HISTORY_PAGE_BYTES, MAX_GROUP_NAME_LENGTH, MAX_HISTORY_HAVE, MAX_PEER_BATCH, MAX_PEER_BATCH_BYTES, MAX_STREAMS_ASKED, MAX_STREAM_BYTES, MAX_THUMB_LENGTH, TRASH_KEEP_MS, type TrashedMessage, isGuestChat, isMedia, isPairChat, isPhoneGroupChat, MINE_CHAT_ID, pairChatId, PeerEventSchema, phoneGroupChatId, SinglePeerEventSchema, type SharedClip, routes, SealedPeerEventSchema, StreamsAnswerSchema, StreamsAskSchema, WhereAnswerSchema, WhereAskSchema, type Attachment, type ChatRead, type Group, HistoryPageSchema, type HistoryMessage, type HistoryPage, type Message, type MessageInfo, type PeerEvent, type ServerEvent } from "@landrop/protocol";
import { HttpError } from "./chat.js";
import type { ContactsStore, PairedDevice } from "./contacts.js";
import { reactable } from "./reactions.js";
import { journal, peerRef, TransferTally } from "./journal.js";
import { leaveGroup, mergeGroup, newSignedGroupId, removeMember, removeSigned, toWire, type PhoneGroup } from "./phone-groups.js";
import { deliveryReceipt, signGroupRemoval, open, openPieces, openStream, ownMessageKey, pieceCount, receiptValid, seal, sealedPiecesSize, sealPieces, STREAM_PIECE, timeTold, toldTime, sealedSize, sealStream, sharedKey, signedHeaders, validPieces, verify, vouch } from "./pair-crypto.js";

/** Requests between paired laptops carry their exact bytes, so the signature can be checked over them. */
export const PEER_CONTENT_TYPE = "application/landrop-peer+json";
/** A signed request older (or newer) than this is refused: its nonce may have been forgotten by then. */
const MAX_CLOCK_SKEW_MS = 2 * 60 * 1000;
/** How often news waiting for a paired device is tried again, and how long one try may take. */
const RETRY_MS = 15_000;
/** The paired devices being sent to now, per contacts store, so only one app sends to each at a time. */
const sendingTo = new WeakMap<ContactsStore, Set<string>>();
/** Which laptop news is for, so one now at the old address of another refuses it rather than losing it. */
const TO_HEADER = "x-landrop-to";
/** The receiving device's signature that it got a request: see deliveryReceipt. */
const RECEIPT_HEADER = "x-landrop-receipt";
/** A device's own time, when it refused a request as signed too far from it: see toldTime. */
const TIME_HEADER = "x-landrop-time";

/** A file read through a sealing or opening step, as one stream (stream.pipeline): when either end closes or fails,
 *  so does the other, and the file is let go. */
const through = (source: Readable, step: Transform) => linkStreams(source, step, () => {});

const SEND_TIMEOUT_MS = 10_000;
/** A full batch, sealed: base64 adds a third. */
const PEER_EVENTS_BODY_BYTES = 2 * MAX_PEER_BATCH_BYTES;
/** Typing that can't reach the other laptop in this long is dropped: stale news of typing is wrong news. */
const TYPING_TIMEOUT_MS = 3_000;
/** A history goes in parts of at most this many messages and about this many bytes, well under a request's limit. */
const HISTORY_BATCH = 200;
/** How long an allowed history stays readable page by page after its last page was read. */
const HISTORY_GRANT_MS = 60 * 60_000;
const zip = promisify(gzip);
const unzip = promisify(gunzip);
/** How long a page of a history is waited for. */
const HISTORY_PAGE_MS = 60_000;
const HISTORY_BATCH_BYTES = 512 * 1024;
/** Each paired device is asked where the others are at most this often; asks in between wait for the next turn. */
export const WHERE_EVERY_MS = 15_000;
const WHERE_TIMEOUT_MS = 5_000;
/** One that keeps coming and going is asked which streams it shares at most this often. */
const STREAMS_EVERY_MS = 30_000;
const STREAMS_TIMEOUT_MS = 30_000;
/** A held-open link gets a line this often, well within the phone's 30-second wait for anything. */
const LINK_BEAT_MS = 10_000;
/** How many pieces of a streamed file are asked for at once, as the phones do: 2 MB. */
const STREAM_BATCH = 32;
/** How long a streamed file's sender may take to start answering for a run of its pieces. */
const STREAM_ANSWER_MS = 10_000;
/** What a streamed file's pieces are sealed under: its own, so none can pass for another file's. */
const streamLabel = (id: string) => `landrop-stream:${id}`;
const thumbLabel = (id: string) => `landrop-thumb:${id}`;

/** This laptop's own window, as the chat sees it on this Wi-Fi. */
export interface WindowSession {
  device: { id: string; name: string };
  liveTyping: boolean;
}

export interface PairedContext {
  contacts: ContactsStore;
  /** A file's picture at most `px` on its longer side, made by this computer (see AppOptions.thumbnail); none where it can't. */
  thumbnail?: (id: string, path: string, px: number, name: string) => Promise<Buffer | undefined>;
  /** The Wi-Fi this laptop is on, which tags each message as it reaches this laptop's copy. */
  networkId: string;
  /** Sends to each tab of this laptop's own window what `event` makes for it; undefined sends nothing. */
  tellWindow(event: (window: WindowSession) => ServerEvent | undefined): void;
  /** A paired device's message arrived, for the host app's notification; in a group made on phones, with its name. */
  onMessage(message: Message, groupName?: string): void;
  /**
   * Someone reacted to one of this laptop's user's own messages (never a reaction taken back), for the host app's
   * notification: who by name, and in a group made on phones, its name.
   */
  onReaction?(message: Message, name: string, emoji: string, groupName?: string): void;
  /**
   * A paired device stopped sharing streams in a chat (off), or shared them again (on): one notice for a batch, for the
   * host app's notification, `message` the first of them.
   */
  onStreamNews?(message: Message, streams: { off: number; on: number }, groupName?: string): void;
  /** Where a paired device is reached now: its best route in the peer directory. */
  urlOf(id: string): string | undefined;
  /** A request to it at `url` worked. */
  /** `delivered`: how many waiting events that send took. */
  onReached(id: string, url: string, delivered?: number): void;
  /** News waits for a paired device that couldn't be reached at its best route, for `reason`: worth looking for it. */
  onUnreachable(id: string, reason: string): void;
  /** A signed request came from it, from `address`: it's there now, perhaps at a new address. */
  onHeardFrom(id: string, address: string): void;
  /** Its held-open link (routes.peerLink) closed: check whether it's still here now, not after the quiet spell. */
  onLinkLost?(id: string): void;
  /** A paired device's pairing ended, from either side: its entry in the window changes. */
  /** [byThem]: the other device unpaired, rather than this laptop's user. */
  onUnpaired(id: string, byThem: boolean): void;
  /** A step of a history request, for the window's Alerts; the alert opens the request's record. */
  onHistoryNews(kind: "history-request" | "history-allowed" | "history-declined" | "history-restored" | "history-sent", device: PairedDevice, requestId: string): void;
  /** A paired device copied a clip, for the window's Notifications when it's one this laptop's user shared. */
  onClipCopied(id: string, device: PairedDevice): void;
  /** A paired device put this laptop in a group made on phones, for the window's Notifications. */
  onAddedToGroup?(group: PhoneGroup, device: PairedDevice): void;
  /** This laptop's clock: only ever something else in tests of a wrong one. */
  now?: () => number;
  /** Whether a paired device is here now. */
  isHere(id: string): boolean;
  /** Another paired device says `id` is reached at `url`: only a hint, tried before it's used. */
  onHint(id: string, url: string): void;
  /** A picture this laptop's user shared through the clipboard, which every paired device may fetch: its file and size. */
  ownClipPicture?(id: string): { path: string; size: number } | undefined;
  /** Whether a file from a paired device may be kept within the storage limit; false tells the window why not. */
  mayKeep?(attachment: Attachment): boolean;
  /** A file from a paired device is stored now: the storage limit makes room for it. */
  onFileStored?(id: string): void;
  /**
   * Browser guests this laptop hosts (guests.ts): their chats (`guest:<id>`) are kept here with the paired ones, and
   * what this laptop's user says in one goes to the guest's page rather than to a paired device.
   */
  guests?: {
    /** Every guest chat to list, removed guests' too until cleared. */
    chats(): string[];
    /** One of this laptop's own messages in a guest chat, ready: to the guest now, or with their history. */
    sent(message: Message): void;
    /** A guest chat was cleared here: the guest's page empties too. */
    cleared(chatId: string): void;
    /** Bytes [start, end] of a file a guest offered, pulled from their browser as they're wanted. */
    bytes(message: Message, start: number, end: number): AsyncGenerator<Buffer>;
  };
}

/**
 * Chatting with paired laptops. Each side keeps its own copy in its contacts store, with this laptop's own
 * messages stored as sent by "self" and shown to the window as its device on this Wi-Fi. What the other laptop
 * must hear waits in the outbox and goes in order, once, whenever it's reachable.
 */
/** How long after the last of a batch of streams stopped or shared again the host app hears of them all, as one. */
const STREAM_NEWS_MS = 1500;

export function registerPaired(app: FastifyInstance, ctx: PairedContext) {
  const { contacts } = ctx;
  const self = contacts.identity();
  const ownKey = ownMessageKey(self);
  const filePath = (id: string) => join(contacts.filesDir, id);
  const now = ctx.now ?? Date.now;
  /**
   * When a message this laptop writes was sent: never the same moment as the one before, so files picked together keep
   * the order they were picked in on every device, each of which sorts by it (as the phones do with now + i).
   */
  // Files whose message is gone, deleted at start: those of chats deleted before deleting a chat took its files too.
  // Not if the store closes first (the network changed): those wait for the next start.
  void readdir(contacts.filesDir)
    .then(async (names) => {
      const owners = contacts.fileOwners();
      for (const name of names) if (!owners.has(name.replace(/\.part$/, ""))) await rm(join(contacts.filesDir, name), { force: true });
    })
    .catch(() => {});
  let lastStamp = 0;
  const stamp = () => (lastStamp = Math.max(now(), lastStamp + 1));
  /**
   * How far each paired device's clock is from this laptop's, once one has refused a request as signed at the wrong
   * time: requests to it are signed at its time, so a clock set wrong on either side doesn't stop the chat.
   */
  const offsets = new Map<string, number>();
  const signFor = (device: PairedDevice, method: string, path: string, body: string) =>
    signedHeaders(self, method, path, body, now() + (offsets.get(device.id) ?? 0));
  /** Learns its time from a refusal, if that's what it was. True when the request is worth sending again. */
  /**
   * When a message from the other device is kept here: the time it says it was sent, unless that's still to come
   * here, as when its clock is ahead. Then it's now, so it shows when it came, not later than the messages after it.
   */
  const arrived = (sentAt: number) => Math.min(sentAt, now());
  /** The time a message says it was sent, if it's kept here at another one. */
  const moved = (sentAt: number, kept: Message) => (kept.createdAt !== sentAt ? sentAt : undefined);
  const learnTime = (device: PairedDevice, res: Response, nonce: string, sentAt: number) => {
    const time = res.status === 401 ? timeTold(keyFor(device), res.headers.get(TIME_HEADER), nonce) : undefined;
    if (time === undefined) return false;
    offsets.set(device.id, time - sentAt);
    return true;
  };
  /** Checksums of uploads received from the window, until it confirms them. */
  const uploaded = new Map<string, string>();

  // Everything between paired laptops travels sealed under the key only the two of them can work out.
  const keys = new Map<string, Buffer>();
  const keyFor = (device: PairedDevice) => {
    let key = keys.get(device.publicKey);
    if (!key) keys.set(device.publicKey, (key = sharedKey(self, device.publicKey)));
    return key;
  };
  /** A request body carrying `event` sealed; labelled with its sender, so it can't be passed back as the other's. */
  const sealedBody = (device: PairedDevice, event: PeerEvent) =>
    JSON.stringify({ sealed: seal(keyFor(device), JSON.stringify(event), `landrop-event:${self.id}`) });
  const fileLabel = (id: string) => `landrop-file:${id}`;
  const updated = (message: Message) => {
    contacts.updateMessage(message);
    ctx.tellWindow((w) => ({ type: "message:updated", message: shown(message, w.device) }));
  };

  /**
   * Writes `body` to the file for message `id`, at most `size` bytes, returning its SHA-256 once it's all there. With
   * `resume`, `body` carries on after the first `resume.from` bytes already in its part file, and a try cut short leaves
   * what came for the next one (the SHA-256 is then only of what came this time).
   */
  async function store(id: string, body: Readable | AsyncIterable<Uint8Array>, size: number, through: Transform[] = [], resume?: { from: number }): Promise<string> {
    const hash = createHash("sha256");
    let received = resume?.from ?? 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > size) return callback(new HttpError(400, "Body exceeds declared size"));
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    const partial = `${filePath(id)}.part`;
    // Refused before a byte is written when it would leave the disk too full to save the chats.
    await ensureRoom(contacts.filesDir, size - (resume?.from ?? 0));
    try {
      await pipeline([body instanceof Readable ? body : Readable.from(body), ...through, meter, createWriteStream(partial, { flags: resume ? "a" : "w" })]);
      if (received !== size) throw new HttpError(400, "Upload incomplete");
      await rename(partial, filePath(id));
    } catch (err) {
      // Too much is never the file it said: none of it stays, resumed or not.
      if (!resume || (err instanceof HttpError && err.message === "Body exceeds declared size")) await rm(partial, { force: true });
      throw err instanceof HttpError ? err : new HttpError(400, "Upload interrupted");
    }
    return hash.digest("hex");
  }

  /**
   * Where one of this laptop's own files is read: where it is on this computer when it streams from there, else its copy
   * here. One changed or moved since it was sent is no longer shared, and everyone it went to hears so, rather than it
   * being read as it is now.
   */
  async function readPath(message: Message): Promise<string> {
    const source = contacts.sourceOf(message.id);
    if (!source) return filePath(message.id);
    const now = await stat(source.path).catch(() => undefined);
    if (now?.isFile() && now.size === message.attachment?.size && now.mtimeMs === source.changedAt) return source.path;
    if (contacts.message(message.id)) setShared(message, false);
    throw new HttpError(410, "No longer shared: the file was moved or changed");
  }

  /** One of this laptop's own streamed files stops being shared, or is shared again: everyone it went to hears so at once. */
  function setShared(message: Message, shared: boolean, quiet = false): void {
    const a = message.attachment!;
    if (!a.stopped === shared) return;
    const { stopped: _was, ...rest } = a;
    const changed: Message = { ...message, attachment: shared ? rest : { ...rest, stopped: true } };
    updated(changed);
    // A guest's page hears it at once too: blurred there as here, or shown again.
    if (isGuestChat(message.chatId)) ctx.guests?.sent(changed);
    if (!quiet) for (const device of hearers(message.chatId)) tell(device.id, { type: shared ? "stream:shared" : "stream:stopped", messageId: message.id });
  }

  /**
   * Where a file picked in this computer's own window is on it, to stream from there: only an existing file of the size
   * the window said, with when it was last changed.
   */
  function sourceAt(path: string | undefined, size: number): { path: string; changedAt: number } | undefined {
    if (!path || !isAbsolute(path)) return undefined;
    try {
      const now = statSync(path);
      return now.isFile() && now.size === size ? { path, changedAt: now.mtimeMs } : undefined;
    } catch {
      return undefined;
    }
  }

  /** Fetches a file a paired device sent, keeping it only if it matches the checksum it gave. */
  const fetching = new Set<string>();
  /** Files (and albums) coming from and going to paired devices, one journal line each when done or stopped. */
  const transfers = new TransferTally();
  /** What a file belongs to as a transfer: its album, or itself. */
  const transferOf = (dir: "to" | "from", device: PairedDevice, message: Message) => {
    const id = message.albumId ?? message.id;
    return { key: `${dir}|${device.id}|${id}`, short: id.slice(0, 4), label: () => `${dir} ${peerRef(device.name, device.id)}`, total: message.albumCount ?? 1 };
  };
  async function fetchFile(device: PairedDevice, message: Message): Promise<void> {
    const attachment = message.attachment;
    const url = ctx.urlOf(device.id);
    if (!url || !attachment?.sha256 || attachment.status !== "uploading" || fetching.has(message.id)) return;
    // Bigger than the whole storage limit: never fetched, so it isn't tried again each time the device is back.
    if (message.senderId !== "self" && ctx.mayKeep?.(attachment) === false) return void removeFile(message);
    fetching.add(message.id);
    const transfer = transferOf("from", device, message);
    transfers.start(transfer.key);
    let error: string | undefined = "stopped";
    try {
      const path = routes.peerFile(message.id);
      const res = await fetch(url + path, { redirect: "error", headers: signFor(device, "GET", path, "") });
      if (!res.ok || !res.body) return void (error = `answered ${res.status}`);
      const sha256 = await store(message.id, Readable.fromWeb(res.body as never), attachment.size, [openStream(keyFor(device), fileLabel(message.id), attachment.size)]);
      if (sha256 !== attachment.sha256) {
        error = "checksum didn't match";
        await rm(filePath(message.id), { force: true });
        return;
      }
      error = undefined;
      updated({ ...message, attachment: { ...attachment, status: "ready" } });
      if (message.senderId !== "self") ctx.onFileStored?.(message.id);
    } catch (err) {
      error = err instanceof Error ? err.message : "couldn't fetch";
      app.log.debug(err, "couldn't fetch a file from a paired device");
    } finally {
      fetching.delete(message.id);
      transfers.end(transfer.key, transfer.short, transfer.label, transfer.total, attachment.size, error);
    }
  }
  /**
   * Takes a paired chat's file away to stay within the storage limit: the message stays as "Removed to save space".
   * Nothing re-fetches one file once its message is here, so it isn't offered again. False if it wasn't stored.
   */
  async function removeFile(message: Message): Promise<boolean> {
    const a = message.attachment;
    if (!a) return false;
    const { attachment: _gone, ...rest } = message;
    updated({ ...rest, removed: { by: "self", name: a.name, mimeType: a.mimeType, auto: true } });
    await rm(filePath(message.id), { force: true }).catch(() => {});
    return a.status === "ready";
  }

  /** Files from a paired device that haven't arrived yet: tried again whenever it's reachable. */
  const fetchWaiting = (device: PairedDevice) => {
    for (const m of contacts.messages(pairChatId(device.id))) {
      // A checksum means it's stored on the other side: sent by it, or restored from its copy.
      if (m.attachment?.sha256 && m.attachment.status === "uploading") void fetchFile(device, m);
    }
    // What it sent in the phone groups the two of you share, fetched from it as in your own chat.
    for (const g of contacts.phoneGroups()) {
      if (!g.members.includes(device.id)) continue;
      for (const m of contacts.messages(phoneGroupChatId(g.id))) {
        if (m.senderId === device.id && m.attachment?.sha256 && m.attachment.status === "uploading") void fetchFile(device, m);
      }
    }
  };

  /**
   * Pictures paired devices shared through the clipboard whose bytes haven't come yet, by clip id. Listed only once
   * they're here, and fetched again whenever their sharer is reachable, after a restart too (kept in the contacts);
   * taken back before then, they're dropped.
   */
  const clipLabel = (id: string) => `landrop-clip:${id}`;
  async function fetchPicture(device: PairedDevice, clip: SharedClip & { image: NonNullable<SharedClip["image"]> }): Promise<void> {
    const url = ctx.urlOf(device.id);
    if (!url) return;
    // One already coming, perhaps from where its sharer was before it restarted: this one is tried once that ends.
    if (fetching.has(clip.id)) return void pictureAgain.add(clip.id);
    fetching.add(clip.id);
    const path = contacts.clipPath(clip.id);
    const partial = `${path}.part`;
    try {
      // Kept waiting, to fetch once there's room.
      await ensureRoom(contacts.filesDir, clip.image.size);
      const route = routes.peerClip(clip.id);
      const res = await fetch(url + route, { redirect: "error", headers: signFor(device, "GET", route, "") });
      if (!res.ok || !res.body) return;
      const hash = createHash("sha256");
      let received = 0;
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          received += chunk.length;
          if (received > clip.image.size) return callback(new Error("More than it said"));
          hash.update(chunk);
          callback(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body as never), openStream(keyFor(device), clipLabel(clip.id), clip.image.size), meter, createWriteStream(partial));
      if (received !== clip.image.size || hash.digest("hex") !== clip.image.sha256) throw new Error("Not the picture it said");
      // Taken back while it was coming: not kept.
      if (!contacts.isPendingClip(clip.id)) throw new Error("No longer shared");
      await rename(partial, path);
      contacts.removePendingClip(clip.id);
      if (contacts.addClip(clip)) ctx.tellWindow(() => ({ type: "clip:shared", clip: { ...clip, copies: [] } }));
    } catch (err) {
      app.log.debug(err, "couldn't fetch a clipboard picture from a paired device");
    } finally {
      await rm(partial, { force: true }).catch(() => undefined);
      fetching.delete(clip.id);
      if (pictureAgain.delete(clip.id) && contacts.isPendingClip(clip.id)) void fetchPicture(device, clip);
    }
  }
  /** Pictures asked for again while one was coming. */
  const pictureAgain = new Set<string>();
  const fetchPictures = (device: PairedDevice) => {
    for (const clip of contacts.pendingClips()) if (clip.deviceId === device.id && clip.image) void fetchPicture(device, { ...clip, image: clip.image });
  };

  const otherOf = (chatId: string): PairedDevice => {
    const device = contacts.byId(chatId.slice("pair:".length));
    if (!device) throw new HttpError(404, "Unknown chat");
    return device;
  };
  /** A group made on paired phones, by this window's chat id for it, while this laptop is in it. */
  const groupOf = (chatId: string): PhoneGroup | undefined => {
    const group = isPhoneGroupChat(chatId) ? contacts.phoneGroup(chatId.slice("p".length)) : undefined;
    return group?.members.includes(self.id) ? group : undefined;
  };
  /**
   * Who hears what's said in a chat now: the paired device while still paired; in a group made on phones, every
   * other member this laptop is paired with (one it isn't paired with can't be reached from here at all); no one in
   * the chat with yourself.
   */
  const hearers = (chatId: string): PairedDevice[] => {
    // A guest hears through their page (ctx.guests), never as a paired device.
    if (chatId === MINE_CHAT_ID || isGuestChat(chatId)) return [];
    if (isPhoneGroupChat(chatId)) {
      return (groupOf(chatId)?.members ?? []).flatMap((id) => {
        const device = id !== self.id ? contacts.byId(id) : undefined;
        return device && !device.unpaired ? [device] : [];
      });
    }
    const device = otherOf(chatId);
    return device.unpaired ? [] : [device];
  };
  /** Who hears what this laptop's user says in a chat, which they must still be able to say things in. */
  const audience = (chatId: string): PairedDevice[] => {
    // A group keeps what's said even while none of the others can be reached, as long as this laptop is in it.
    if (isPhoneGroupChat(chatId) && !groupOf(chatId)) throw new HttpError(403, "You're no longer in this group");
    if (isPairChat(chatId) && otherOf(chatId).unpaired) throw new HttpError(403, "You're no longer paired with that device. Pair again to send.");
    if (isGuestChat(chatId) && !ctx.guests?.chats().includes(chatId)) throw new HttpError(404, "Unknown chat");
    return hearers(chatId);
  };
  /**
   * Whether files here can be streamed, as on the phones: the chat with a paired device, or a group made on phones,
   * everyone in it able to play a stream (they said so). Anything else is copied.
   */
  const canStream = (chatId: string): boolean => {
    // A guest's page reads files from here as they're wanted: nothing is copied to them, as on the phone.
    if (isGuestChat(chatId)) return true;
    if (!isPairChat(chatId) && !groupOf(chatId)) return false;
    const devices = hearers(chatId);
    return devices.length > 0 && devices.every((d) => contacts.playsStreams(d.id));
  };
  /** A message of this laptop's user as the devices that hear it get it: in a group, as a group's. */
  const outgoing = (chatId: string, message: Omit<Extract<PeerEvent, { type: "message" }>["message"], "chatId">): PeerEvent => {
    if (!isPhoneGroupChat(chatId)) return { type: "message", message: { ...message, chatId: pairChatId(self.id) } };
    // Groups carry no vouch: their messages are never given back with a history.
    const { vouch: _unused, ...rest } = message;
    return { type: "group:message", message: { ...rest, chatId: chatId.slice("p".length) } };
  };
  /** A member of a group made on phones by name: "You" for this laptop. */
  const memberName = (g: PhoneGroup, id: string) => (id === self.id ? "You" : (contacts.byId(id)?.name ?? g.names[id] ?? "Someone"));
  /** A group made on phones as one window tab sees it: "self" is that window's device. */
  const shownGroup = (g: PhoneGroup, window: { id: string; name: string }): Group => {
    const mine = (id: string) => (id === self.id ? window.id : id);
    const names = Object.fromEntries(Object.entries(g.names).filter(([id]) => id !== self.id && g.members.includes(id)));
    return {
      id: phoneGroupChatId(g.id),
      name: g.name,
      ...(g.icon && { icon: g.icon }),
      members: g.members.map(mine),
      createdBy: mine(g.createdBy),
      createdAt: g.createdAt,
      ...(Object.keys(names).length && { names }),
      ...(!g.members.includes(self.id) && { left: true }),
      ...(g.removedBy && !g.members.includes(self.id) && { removedBy: contacts.byId(g.removedBy)?.name ?? g.names[g.removedBy] ?? "Someone" }),
      ...(g.removals?.some((r) => r.member !== self.id) && {
        // This laptop's own removal says so where you'd write instead (removedBy).
        events: g.removals.filter((r) => r.member !== self.id).map((r) => ({ kind: "group-removed" as const, at: r.at, by: memberName(g, r.by), member: memberName(g, r.member) })),
      }),
    };
  };
  /** A file a paired device streams, as kept here: it stays with its sender and is read from there whenever it's opened. */
  const streamedHere = (a: NonNullable<HistoryMessage["attachment"]>): Attachment | undefined =>
    a.live && !a.folder && a.size <= MAX_STREAM_BYTES
      ? {
          name: a.name,
          size: a.size,
          mimeType: a.mimeType,
          status: "live" as const,
          streamed: true as const,
          ...(a.thumb && isMedia(a.mimeType) && { thumb: a.thumb }),
          ...(a.ratio && isMedia(a.mimeType) && { ratio: a.ratio }),
          ...(a.seconds && a.mimeType.startsWith("video/") && { seconds: a.seconds }),
        }
      : undefined;

  /** A message from a paired device as kept here, in chat `chatId`. */
  const received = (device: PairedDevice, m: Extract<PeerEvent, { type: "message" }>["message"], chatId: string): Message => {
    const a = m.attachment;
    // Streamed: its words are only for older apps.
    const streamed = a && streamedHere(a);
    return {
      id: m.id,
      chatId,
      senderId: device.id,
      senderName: device.name,
      createdAt: arrived(m.createdAt),
      ...(m.text && !streamed && { text: m.text }),
      // A stored file is fetched next and kept if its checksum matches.
      ...(a?.sha256 && {
        attachment: {
          name: a.name,
          size: a.size,
          mimeType: a.mimeType,
          sha256: a.sha256,
          status: "uploading" as const,
          ...(a.thumb && a.thumb.length <= MAX_THUMB_LENGTH && isMedia(a.mimeType) && { thumb: a.thumb }),
        },
      }),
      ...(streamed && { attachment: streamed }),
      ...(m.replyTo && { replyTo: { ...m.replyTo, senderId: m.replyTo.senderId === self.id ? "self" : m.replyTo.senderId } }),
      ...(m.albumId && { albumId: m.albumId }),
      ...(m.albumId && m.albumCount !== undefined && m.albumIndex !== undefined && m.albumIndex < m.albumCount && { albumCount: m.albumCount, albumIndex: m.albumIndex }),
    };
  };

  /** A stored message as one window tab sees it: "self" is that window's device. */
  /** This laptop's paired chats: each paired device's, each phone group it's still in, and the chat with itself. */
  const pairedChats = () => [
    ...contacts.paired().map((d) => pairChatId(d.id)),
    ...contacts.phoneGroups().flatMap((g) => (g.deleted ? [] : [phoneGroupChatId(g.id)])),
    MINE_CHAT_ID,
    ...(ctx.guests?.chats() ?? []),
  ];
  /** Reactions as kept ("self", or "host" and "guest" in a guest's chat) as one window tab names them: by device id. */
  const shownReactions = (chatId: string, reactions: Reaction[], window: { id: string }): Reaction[] =>
    reactions.map((r) => ({ ...r, by: r.by === "self" || r.by === "host" ? window.id : r.by === "guest" ? chatId.slice("guest:".length) : r.by }));
  /** Who in a chat this laptop's user reacts as: "host" in a guest's chat (as the guest page calls it), else "self". */
  const ownReactor = (chatId: string) => (isGuestChat(chatId) ? "host" : "self");
  /** A message's reactions changed: each window tab hears all of them now. */
  const reactionsChanged = (message: Message) => {
    const reactions = contacts.reactionsOf(message.id);
    ctx.tellWindow((w) => ({ type: "message:reactions", chatId: message.chatId, messageId: message.id, reactions: shownReactions(message.chatId, reactions, w.device) }));
  };
  const shown = (m: Message, window: { id: string; name: string } | undefined): Message => {
    if (!window) return m;
    const mine = (id: string | undefined) => (id === "self" ? window.id : id);
    return {
      ...m,
      ...(m.reactions && { reactions: shownReactions(m.chatId, m.reactions, window) }),
      senderId: mine(m.senderId)!,
      ...(m.senderId === "self" && { senderName: window.name }),
      ...(m.replyTo && { replyTo: { ...m.replyTo, senderId: mine(m.replyTo.senderId) } }),
    };
  };

  // ---------- Sending ----------

  // Shared by every app on these contacts: while the Wi-Fi changes, the old app may still be sending as the new one starts.
  let flushing = sendingTo.get(contacts);
  if (!flushing) sendingTo.set(contacts, (flushing = new Set()));
  const sending = flushing;
  let closed = false;
  /** Sends a paired device what's waiting for it, in order, until it's all heard or it can't be reached. */
  async function flush(id: string): Promise<void> {
    if (sending.has(id)) return;
    sending.add(id);
    try {
      for (;;) {
        // A closed app stops between messages; the new one carries on from the outbox.
        if (closed) return;
        const device = contacts.byId(id);
        const waiting = contacts.waiting(id, MAX_PEER_BATCH);
        const next = waiting[0];
        // Once unpaired, only the news of it still goes.
        if (!device || !next || (device.unpaired && next.event.type !== "unpair")) return;
        const url = ctx.urlOf(id);
        if (!url) return ctx.onUnreachable(id, "no address known");
        // A chat's news goes together, as much of what's waiting in a row as fits a batch: an album of hundreds, or
        // a stop for all of it, is a few requests, not one each.
        const going = batchOf(waiting);
        // A reaction goes in a batch even alone: an older app skips it there, where it would refuse it alone.
        const onlyInBatch = going.some((w) => (ONLY_IN_BATCH_PEER_EVENTS as readonly string[]).includes(w.event.type));
        const body = sealedBody(device, going.length > 1 || onlyInBatch ? { type: "batch", events: going.map((w) => w.event) } : next.event);
        const send = () => {
          const sentAt = now();
          const headers = signFor(device, "POST", routes.peerEvents, body);
          const sending = fetch(url + routes.peerEvents, {
            method: "POST",
            redirect: "error",
            headers: { ...headers, "content-type": PEER_CONTENT_TYPE, [TO_HEADER]: device.id },
            body,
            signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          });
          return { headers, sentAt, sending };
        };
        let { headers, sentAt, sending: answer } = send();
        let res = await answer;
        // Closed while it was on its way (a Wi-Fi change): its database is gone, and the new app sends it again.
        if (closed) return;
        // Refused as signed at the wrong time, and told its time: once more, at its time.
        if (learnTime(device, res, headers["x-landrop-nonce"]!, sentAt)) {
          ({ headers, sending: answer } = send());
          res = await answer;
          if (closed) return;
        }
        // Only the device itself can sign for what it got. Without that, whoever answered isn't it (once it has
        // signed before; one that never has is on an older LANDrop), and the news waits for the real one.
        const received = res.ok || res.status === 400;
        const signed = receiptValid(keyFor(device), headers["x-landrop-nonce"]!, res.headers.get(RECEIPT_HEADER));
        if (received && !signed && (device.proves || res.headers.has(RECEIPT_HEADER))) return ctx.onUnreachable(id, "didn't prove it got it");
        if (signed && !device.proves) contacts.markProves(id);
        // Refused for what it says (not who sent it): dropping it lets the rest through rather than blocking forever.
        // Another laptop at that address answers 421 instead, so it waits for the right one.
        if (received) {
          for (const w of going) contacts.done(w.seq);
          // An older AirVite refuses a group's news: noted, so the group picker can say it can't join.
          if (["group", "group:message", "group:read", "group:leave"].includes(next.event.type)) contacts.setCanDoGroups(id, res.status !== 400);
        } else return ctx.onUnreachable(id, res.status === 421 ? "another AirVite answers there" : `answered ${res.status}`);
        // Each one it signs for: when it was last seen is what says a message was delivered.
        ctx.onReached(id, url, going.length);
        // The last part of a history reached the laptop that asked for it.
        if (res.ok && next.event.type === "history:batch" && next.event.done) {
          contacts.logHistory(next.event.requestId, { doneAt: Date.now() });
          ctx.onHistoryNews("history-sent", device, next.event.requestId);
        }
      }
    } catch (err) {
      if (closed) return;
      app.log.debug(err, "a paired device couldn't be reached");
      ctx.onUnreachable(id, err instanceof Error && err.name === "TimeoutError" ? "no answer" : "couldn't connect");
    } finally {
      sending.delete(id);
    }
  }
  /** The first of what's waiting, and the batchable news after it while it fits one batch. */
  const batchOf = <W extends { event: PeerEvent; length: number }>(waiting: W[]) => {
    const batched = (event: PeerEvent) => (BATCHED_PEER_EVENTS as readonly string[]).includes(event.type);
    let bytes = waiting[0]!.length;
    let n = 1;
    if (batched(waiting[0]!.event)) {
      while (n < waiting.length && batched(waiting[n]!.event) && bytes + waiting[n]!.length <= MAX_PEER_BATCH_BYTES) bytes += waiting[n++]!.length;
    }
    return waiting.slice(0, n);
  };
  const tell = (id: string, event: PeerEvent) => {
    contacts.enqueue(id, event);
    // After what's being done now, so a whole pick or a stop for a whole album goes as one batch.
    setImmediate(() => void flush(id));
  };
  const retry = setInterval(() => {
    for (const device of contacts.withNews()) void flush(device.id);
  }, RETRY_MS);
  retry.unref();

  /** News that goes now or never, as typing does; true once it was heard. */
  const sendNow = async (device: PairedDevice, event: PeerEvent, timeoutMs: number): Promise<boolean> => {
    const url = ctx.urlOf(device.id);
    if (!url || device.unpaired) return false;
    const body = sealedBody(device, event);
    return fetch(url + routes.peerEvents, {
      method: "POST",
      redirect: "error",
      headers: { ...signFor(device, "POST", routes.peerEvents, body), "content-type": PEER_CONTENT_TYPE, [TO_HEADER]: device.id },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    }).then(
      (res) => res.ok,
      () => false,
    );
  };
  /** Typing goes as it happens, never queued. */
  const typingTo = (device: PairedDevice, event: PeerEvent) => void sendNow(device, event, TYPING_TIMEOUT_MS);

  // ---------- History ----------

  /** Requests for this laptop's copy of a chat, waiting for its user to allow them, by who asked. */
  const asks = new Map<string, { requestId: string; wantFiles: boolean; have?: ReadonlySet<string>; pages?: true }>();
  /** What each allowed history's asker has already, by request, kept apart from the saved grant so it's read once. */
  const grantHaves = new Map<string, ReadonlySet<string>>();

  /** What a history gives: the chat's messages as the other side will store them; files only if asked for. */
  /** One message of a history as it's given: none if it has nothing to give, or they have it already. */
  const given = (device: PairedDevice, wantFiles: boolean, m: Message, network: string, have?: ReadonlySet<string>): HistoryMessage | undefined => {
    // Already theirs: not given again.
    if (have?.has(m.id)) return undefined;
    // Streamed from this laptop and still shared: given as the stream it is, read from here as before, nothing copied.
    const own = m.senderId === "self" ? m.attachment : undefined;
    const stream = own?.streamed && !own.stopped && !own.folder && own.size <= MAX_STREAM_BYTES ? own : undefined;
    const file = !stream && wantFiles && m.attachment?.status === "ready" && m.attachment.sha256 ? m.attachment : undefined;
    if (!m.text && !file && !stream) return undefined;
    const theirId = (id: string | undefined) => (id === "self" ? self.id : id);
    // Their own messages go back with their word that they sent them; it covers a file even when it's left out.
    const theirVouch = m.senderId === device.id ? contacts.vouchOf(m.id) : undefined;
    const leftOut = !file && m.attachment?.sha256;
    return {
      id: m.id,
      senderId: theirId(m.senderId)!,
      // Their own go back at the time they said, which their word covers, not the time they got here.
      createdAt: theirVouch?.sentAt ?? m.createdAt,
      network,
      ...(theirVouch && { vouch: theirVouch.vouch }),
      ...(theirVouch && leftOut && { fileSha256: leftOut }),
      ...(m.text && { text: m.text }),
      ...(file && { attachment: { name: file.name, size: file.size, mimeType: file.mimeType, sha256: file.sha256, ...(file.thumb && { thumb: file.thumb }) } }),
      // No small picture: thousands of them made a history slow, and the other side asks for each as it's shown.
      ...(stream && {
        attachment: {
          name: stream.name,
          size: stream.size,
          mimeType: stream.mimeType,
          live: true as const,
          ...(stream.ratio && { ratio: stream.ratio }),
          ...(stream.seconds && { seconds: stream.seconds }),
        },
      }),
      ...(m.albumId && m.albumCount !== undefined && m.albumIndex !== undefined && { albumCount: m.albumCount, albumIndex: m.albumIndex }),
      ...(m.replyTo && { replyTo: { ...m.replyTo, senderId: theirId(m.replyTo.senderId) } }),
      ...(m.albumId && { albumId: m.albumId }),
    };
  };
  const givable = (device: PairedDevice, wantFiles: boolean, have?: ReadonlySet<string>): HistoryMessage[] =>
    contacts.tagged(pairChatId(device.id)).flatMap(({ message, network }) => given(device, wantFiles, message, network, have) ?? []);

  /**
   * A page of an allowed history from `cursor`, read from the database a page at a time so even a chat of a million
   * never sits whole in memory: up to HISTORY_PAGE messages, and about HISTORY_PAGE_BYTES of them.
   */
  const historyPage = (device: PairedDevice, wantFiles: boolean, cursor: string, have?: ReadonlySet<string>): HistoryPage => {
    const [at, row] = cursor === "start" ? [] : cursor.split(".").map(Number);
    const rows = contacts.taggedPage(pairChatId(device.id), at === undefined ? undefined : { at, row: row! }, HISTORY_PAGE);
    const messages: HistoryMessage[] = [];
    let bytes = 0;
    let read = 0;
    // Those they didn't have: what the progress counts, as its total does.
    let scanned = 0;
    for (const r of rows) {
      const m = given(device, wantFiles, r.message, r.network, have);
      const size = m ? Buffer.byteLength(JSON.stringify(m)) : 0;
      // Full: this one starts the next page.
      if (messages.length && bytes + size > HISTORY_PAGE_BYTES) break;
      read++;
      if (!have?.has(r.message.id)) scanned++;
      bytes += size;
      if (m) messages.push(m);
    }
    const last = rows[read - 1];
    const more = read < rows.length || rows.length === HISTORY_PAGE;
    return { messages, scanned, ...(more && last && { next: `${last.at}.${last.row}` }) };
  };

  const progress = (device: PairedDevice, got: number, total: number, declined?: true) =>
    ctx.tellWindow(() => ({ type: "history:progress", chatId: pairChatId(device.id), got, total, ...(declined && { declined }) }));

  /** Merges part of a history by id: what's already here stays as it is, so asking twice doubles nothing. */
  const merge = (device: PairedDevice, messages: HistoryMessage[], wantFiles: boolean) => {
    const chatId = pairChatId(device.id);
    let restored = 0;
    let restoredFiles = 0;
    const added: Message[] = [];
    const ours = (id: string | undefined) => (id === self.id ? "self" : id);
    for (const m of messages) {
      const senderId = ours(m.senderId);
      // Only the two of them talk in this chat.
      if (senderId !== "self" && senderId !== device.id) continue;
      // Given back as this laptop's own: only if this laptop's word that it sent it checks.
      const sha256 = m.attachment?.sha256 ?? m.fileSha256;
      if (senderId === "self" && m.vouch !== vouch(ownKey, { id: m.id, createdAt: m.createdAt, text: m.text, sha256 })) continue;
      // Streamed by the one giving it: read from them again, as when it first came. Only theirs: none can stream for another.
      const stream = senderId === device.id && m.attachment ? streamedHere(m.attachment) : undefined;
      const message: Message = {
        id: m.id,
        chatId,
        senderId,
        senderName: senderId === "self" ? "" : device.name,
        createdAt: senderId === "self" ? m.createdAt : arrived(m.createdAt),
        ...(m.text && { text: m.text }),
        ...(wantFiles &&
          m.attachment?.sha256 && {
            attachment: {
        name: m.attachment.name,
        size: m.attachment.size,
        mimeType: m.attachment.mimeType,
        sha256: m.attachment.sha256,
        status: "uploading" as const,
        ...(m.attachment.thumb && isMedia(m.attachment.mimeType) && { thumb: m.attachment.thumb }),
      },
          }),
        ...(stream && { attachment: stream }),
        ...(m.replyTo && { replyTo: { ...m.replyTo, senderId: ours(m.replyTo.senderId) } }),
        ...(m.albumId && { albumId: m.albumId }),
        ...(stream && m.albumId && m.albumCount !== undefined && m.albumIndex !== undefined && m.albumIndex < m.albumCount && { albumCount: m.albumCount, albumIndex: m.albumIndex }),
      };
      if (!message.text && !message.attachment) continue;
      if (senderId !== "self" && m.vouch) contacts.keepVouch(m.id, m.vouch, moved(m.createdAt, message));
      if (contacts.addMessage(message, m.network ?? ctx.networkId)) {
        restored++;
        if (message.attachment) restoredFiles++;
        added.push(message);
        void fetchFile(device, message);
      }
    }
    // The part shown at once, not a window update for each of thousands.
    if (added.length) ctx.tellWindow((w) => ({ type: "messages:created", messages: added.map((m) => shown(m, w.device)) }));
    return { restored, restoredFiles };
  };
  const filesIn = (messages: HistoryMessage[]) => messages.filter((m) => m.attachment).length;

  // ---------- Receiving ----------

  /** The paired device a request comes from, proven by its signature over this exact request, heard only once. */
  function fromPaired(request: FastifyRequest, reply?: FastifyReply): PairedDevice {
    const header = request.headers.authorization;
    const id = header?.startsWith("Peer ") ? header.slice("Peer ".length) : undefined;
    const device = id ? contacts.byId(id) : undefined;
    const at = Number(request.headers["x-landrop-at"]);
    const nonce = String(request.headers["x-landrop-nonce"] ?? "");
    const signature = String(request.headers["x-landrop-sig"] ?? "");
    const body = typeof request.body === "string" ? request.body : "";
    const path = request.url.split("?")[0]!;
    if (!device || device.unpaired || !Number.isFinite(at) || !nonce || !verify(device.publicKey, { method: request.method, path, body, at, nonce }, signature)) {
      throw new HttpError(401, "Not a paired device");
    }
    // Really from it, but signed too far from this laptop's time to be told from a replay: it's told this laptop's
    // time, which only it can trust, and signs again at that.
    const time = now();
    if (Math.abs(time - at) > MAX_CLOCK_SKEW_MS) {
      reply?.header(TIME_HEADER, toldTime(keyFor(device), time, nonce));
      throw new HttpError(401, "Signed at the wrong time");
    }
    if (!contacts.rememberNonce(nonce, at)) throw new HttpError(401, "Not a paired device");
    // It's there now, at the address it wrote from.
    const address = request.socket.remoteAddress?.replace(/^::ffff:/, "");
    if (address) ctx.onHeardFrom(device.id, address);
    return device;
  }

  // ---------- Gossip: where the others are ----------

  // A paired device asks where some of the devices it can't reach are. Only those both are paired with are answered,
  // so it learns nothing about anyone else, and only where this laptop reaches them now.
  // A paired phone's link, held open while its app runs: when it closes, the phone is checked at once. Only the latest
  // of a device's links counts, so one replaced by a new one changes nothing.
  const links = new Map<string, object>();
  app.get(routes.peerLink, async (request, reply) => {
    const device = fromPaired(request, reply);
    const link = {};
    links.set(device.id, link);
    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" });
    const beat = setInterval(() => reply.raw.write("\n"), LINK_BEAT_MS);
    request.raw.socket.once("close", () => {
      clearInterval(beat);
      if (links.get(device.id) !== link) return;
      links.delete(device.id);
      ctx.onLinkLost?.(device.id);
    });
  });

  app.post(routes.peerWhere, async (request, reply) => {
    const device = fromPaired(request, reply);
    let ids: string[];
    try {
      const { sealed } = SealedPeerEventSchema.parse(JSON.parse(request.body as string));
      ids = WhereAskSchema.parse(JSON.parse(open(keyFor(device), sealed, `landrop-where:${device.id}`).toString())).ids;
    } catch {
      throw new HttpError(400, "Not sealed for this laptop");
    }
    const found = [...new Set(ids)].flatMap((id) => {
      const other = id !== device.id && contacts.byId(id);
      const url = other && !other.unpaired && ctx.isHere(id) ? ctx.urlOf(id) : undefined;
      return url ? [{ id, url }] : [];
    });
    // Sealed under this request's nonce, so an old answer can't be passed off as this one.
    const nonce = String(request.headers["x-landrop-nonce"]);
    return { sealed: seal(keyFor(device), JSON.stringify({ found }), `landrop-where-answer:${nonce}`) };
  });

  // Which of the files this laptop streamed to the device asking it still shares: its own, streamed, in a chat with them.
  // A page of a history this laptop allowed, read by the device it was allowed to: gzipped, sealed for the two of them
  // and for this page alone, so no page can be read by another or passed off as a different one.
  const end = (requestId: string) => {
    contacts.setHistoryGrant(requestId, undefined);
    grantHaves.delete(requestId);
  };
  app.get<{ Params: { requestId: string; cursor: string } }>(routes.peerHistoryPage(":requestId", ":cursor"), async (request, reply) => {
    const device = fromPaired(request, reply);
    const { requestId, cursor } = request.params;
    const grant = contacts.historyGrant(requestId);
    if (!grant || grant.deviceId !== device.id || Date.now() - grant.at > HISTORY_GRANT_MS) {
      if (grant) end(requestId);
      throw new HttpError(404, "That history isn't allowed any more");
    }
    if (!/^(start|\d+\.\d+)$/.test(cursor)) throw new HttpError(400, "Not a place in the history");
    let have = grantHaves.get(requestId);
    if (!have && grant.have) grantHaves.set(requestId, (have = new Set(grant.have)));
    const page = historyPage(device, grant.wantFiles, cursor, have);
    if (page.next) contacts.setHistoryGrant(requestId, { ...grant, at: Date.now() });
    else {
      end(requestId);
      contacts.logHistory(requestId, { doneAt: Date.now() });
      ctx.onHistoryNews("history-sent", device, requestId);
    }
    const packed = await zip(JSON.stringify(page));
    return reply.header("cache-control", "no-store").send({ sealed: seal(keyFor(device), packed, `landrop-history:${requestId}:${cursor}`) });
  });

  app.post(routes.peerStreamsState, { bodyLimit: PEER_EVENTS_BODY_BYTES }, async (request, reply) => {
    const device = fromPaired(request, reply);
    let ids: string[];
    try {
      const { sealed } = SealedPeerEventSchema.parse(JSON.parse(request.body as string));
      ids = StreamsAskSchema.parse(JSON.parse(open(keyFor(device), sealed, `landrop-streams:${device.id}`).toString())).ids;
    } catch {
      throw new HttpError(400, "Not sealed for this laptop");
    }
    const shared = ids.filter((id) => {
      const message = contacts.message(id);
      const a = message?.attachment;
      if (!message || message.senderId !== "self" || message.deleted || !a?.streamed || a.stopped) return false;
      return message.chatId === pairChatId(device.id) || !!groupOf(message.chatId)?.members.includes(device.id);
    });
    // Sealed under this request's nonce, so an old answer can't be passed off as this one.
    const nonce = String(request.headers["x-landrop-nonce"]);
    return { sealed: seal(keyFor(device), JSON.stringify({ shared }), `landrop-streams-answer:${nonce}`) };
  });

  /** Devices whose allowed history this laptop is reading now. */
  const pulling = new Set<string>();
  /**
   * Reads an allowed history page by page from where it got to, each page saved in one go. Stops when they can't be
   * reached and goes on when they're back, or after a restart, from the same place: nothing is read twice.
   */
  async function pullHistory(device: PairedDevice): Promise<void> {
    if (pulling.has(device.id)) return;
    pulling.add(device.id);
    try {
      let retimed = false;
      for (;;) {
        const asked = contacts.historyAsked(device.id);
        const url = ctx.urlOf(device.id);
        if (!asked?.cursor || !url || closed) return;
        const path = routes.peerHistoryPage(asked.requestId, asked.cursor);
        const headers = signFor(device, "GET", path, "");
        const res = await fetch(url + path, { redirect: "error", headers, signal: AbortSignal.timeout(HISTORY_PAGE_MS) }).catch(() => undefined);
        // Its clock is off from this laptop's: told the time it keeps, asked again once.
        if (res?.status === 401 && !retimed && learnTime(device, res, headers["x-landrop-nonce"]!, Number(headers["x-landrop-at"]))) {
          retimed = true;
          continue;
        }
        if (!res) return;
        if (res.status === 404) {
          // It no longer has this request (it restarted, or it's too old): it ends here, with what came; asking again fills the rest.
          contacts.setHistoryAsked(device.id, undefined);
          contacts.logHistory(asked.requestId, { doneAt: Date.now() });
          ctx.onHistoryNews("history-restored", device, asked.requestId);
          progress(device, asked.got, asked.got);
          return;
        }
        if (!res.ok) return;
        let page: HistoryPage;
        try {
          const { sealed } = (await res.json()) as { sealed: string };
          page = HistoryPageSchema.parse(JSON.parse((await unzip(open(keyFor(device), sealed, `landrop-history:${asked.requestId}:${asked.cursor}`))).toString()));
        } catch {
          return;
        }
        if (contacts.historyAsked(device.id)?.requestId !== asked.requestId) return;
        const added = contacts.transaction(() => merge(device, page.messages, asked.wantFiles));
        const log = contacts.historyLog(asked.requestId);
        const done = !page.next;
        contacts.logHistory(asked.requestId, {
          restored: (log?.restored ?? 0) + added.restored,
          restoredFiles: (log?.restoredFiles ?? 0) + added.restoredFiles,
          ...(done && { doneAt: Date.now() }),
        });
        const got = asked.got + page.scanned;
        const total = Math.max(asked.total ?? got, got);
        contacts.setHistoryAsked(device.id, done ? undefined : { ...asked, got, cursor: page.next });
        if (done) ctx.onHistoryNews("history-restored", device, asked.requestId);
        progress(device, done ? total : got, total);
        if (done) return;
      }
    } finally {
      pulling.delete(device.id);
    }
  }

  const streamsAskedAt = new Map<string, number>();
  /**
   * Asks paired device `id`, found again, which of the files it streamed here it still shares, and puts right any whose
   * stop or share again this laptop missed (it was closed, or they reinstalled): both sides then say the same.
   */
  function askStreams(id: string): void {
    const device = contacts.byId(id);
    const url = ctx.urlOf(id);
    if (closed || !device || device.unpaired || !url || Date.now() - (streamsAskedAt.get(id) ?? 0) < STREAMS_EVERY_MS) return;
    const ids = contacts.streamedFrom(id).slice(0, MAX_STREAMS_ASKED);
    if (!ids.length) return;
    streamsAskedAt.set(id, Date.now());
    const body = JSON.stringify({ sealed: seal(keyFor(device), JSON.stringify({ ids }), `landrop-streams:${self.id}`) });
    const headers = signFor(device, "POST", routes.peerStreamsState, body);
    void (async () => {
      try {
        const res = await fetch(url + routes.peerStreamsState, {
          method: "POST",
          redirect: "error",
          headers: { ...headers, "content-type": PEER_CONTENT_TYPE },
          body,
          signal: AbortSignal.timeout(STREAMS_TIMEOUT_MS),
        });
        // An older LANDrop that can't say answers 404: everything stays as it is.
        if (!res.ok) return;
        const { sealed } = SealedPeerEventSchema.parse(await res.json());
        const answer = StreamsAnswerSchema.parse(JSON.parse(open(keyFor(device), sealed, `landrop-streams-answer:${headers["x-landrop-nonce"]}`).toString()));
        const shared = new Set(answer.shared);
        for (const mid of ids) {
          const message = contacts.message(mid);
          if (message?.senderId === id) revoke(message, !shared.has(mid));
        }
      } catch (err) {
        streamsAskedAt.delete(id);
        app.log.debug(err, "couldn't ask a paired device which streams it still shares");
      }
    })();
  }

  const whereAskedAt = new Map<string, number>();
  const whereWaiting = new Map<string, NodeJS.Timeout>();
  /** Asks paired device `id`, reached now, where the paired devices this laptop can't reach are. */
  function askWhere(id: string): void {
    if (closed || whereWaiting.has(id)) return;
    const wait = (whereAskedAt.get(id) ?? 0) + WHERE_EVERY_MS - Date.now();
    if (wait > 0) {
      const timer = setTimeout(() => {
        whereWaiting.delete(id);
        askWhere(id);
      }, wait);
      timer.unref();
      whereWaiting.set(id, timer);
      return;
    }
    const device = contacts.byId(id);
    const url = ctx.urlOf(id);
    const away = contacts.paired().filter((d) => !d.unpaired && d.id !== id && !ctx.isHere(d.id)).map((d) => d.id).slice(0, 20);
    if (!device || device.unpaired || !url || !ctx.isHere(id) || !away.length) return;
    whereAskedAt.set(id, Date.now());
    const body = JSON.stringify({ sealed: seal(keyFor(device), JSON.stringify({ ids: away }), `landrop-where:${self.id}`) });
    const headers = signFor(device, "POST", routes.peerWhere, body);
    void (async () => {
      try {
        const res = await fetch(url + routes.peerWhere, {
          method: "POST",
          redirect: "error",
          headers: { ...headers, "content-type": PEER_CONTENT_TYPE },
          body,
          signal: AbortSignal.timeout(WHERE_TIMEOUT_MS),
        });
        // An older LANDrop that doesn't gossip yet answers 404: nothing to learn from it.
        if (!res.ok) return;
        const { sealed } = SealedPeerEventSchema.parse(await res.json());
        const answer = WhereAnswerSchema.parse(JSON.parse(open(keyFor(device), sealed, `landrop-where-answer:${headers["x-landrop-nonce"]}`).toString()));
        for (const { id: other, url: at } of answer.found) if (away.includes(other)) ctx.onHint(other, at);
      } catch (err) {
        app.log.debug(err, "couldn't ask a paired device where the others are");
      }
    })();
  }

  app.post(routes.peerEvents, { bodyLimit: PEER_EVENTS_BODY_BYTES }, async (request, reply) => {
    // Meant for another laptop that used to be at this address: say so, and the sender keeps it for that one.
    if (request.headers[TO_HEADER] !== self.id) throw new HttpError(421, "Not this laptop");
    const device = fromPaired(request, reply);
    // Signed for, whether it's heard or refused for what it says: either way it reached this laptop.
    reply.header(RECEIPT_HEADER, deliveryReceipt(keyFor(device), String(request.headers["x-landrop-nonce"])));
    // Only sealed news is heard: anything in the clear, or changed on the way, is refused.
    let parsed: unknown;
    try {
      const { sealed } = SealedPeerEventSchema.parse(JSON.parse(request.body as string));
      parsed = JSON.parse(open(keyFor(device), sealed, `landrop-event:${device.id}`).toString());
    } catch {
      throw new HttpError(400, "Not sealed for this laptop");
    }
    const result = PeerEventSchema.safeParse(parsed);
    if (!result.success) throw new HttpError(400, "Unknown news");
    const chatId = pairChatId(device.id);
    const events = result.data.type === "batch" ? result.data.events.map((e) => SinglePeerEventSchema.safeParse(e).data) : [result.data];
    // A batch is heard piece by piece, in order; one that can't be read, or is refused, is skipped, not the rest.
    for (const event of events) {
      if (!event) continue;
      try {
        switch (event.type) {
          case "message": {
            const m = event.message;
            const message = received(device, m, chatId);
            if (!message.text && !message.attachment) break;
            if (m.vouch) contacts.keepVouch(m.id, m.vouch, moved(m.createdAt, message));
            if (contacts.addMessage(message, ctx.networkId)) {
              ctx.tellWindow((w) => ({ type: "message:created", message: shown(message, w.device) }));
              ctx.onMessage(message);
              void fetchFile(device, message);
            }
            break;
          }
          case "delete": {
            // Its own message in your chat, or in a group made on phones you share.
            // One deleted here for me is deleted for both all the same: it can't be put back.
            const message = contacts.message(event.messageId) ?? contacts.trashedMessage(event.messageId);
            if ((message?.chatId === chatId || (message && isPhoneGroupChat(message.chatId))) && message.senderId === device.id) {
              contacts.deleteMessage(message.id);
              await rm(filePath(message.id), { force: true });
              ctx.tellWindow(() => ({ type: "message:deleted", messageId: message.id, chatId: message.chatId }));
            }
            break;
          }
          case "react": {
            // A message in the chat with them, or in a group made on phones both are in, that can still be reacted to.
            const message = contacts.message(event.messageId);
            const group = message && isPhoneGroupChat(message.chatId) ? groupOf(message.chatId) : undefined;
            if (!reactable(message) || (message.chatId !== chatId && !group?.members.includes(device.id))) break;
            // A missing emoji reads as taken back, as null does.
            const emoji = event.emoji ?? null;
            if (!contacts.react(message.id, device.id, emoji, event.at)) break;
            reactionsChanged(message);
            if (emoji && message.senderId === "self") ctx.onReaction?.(message, device.name, emoji, group?.name);
            break;
          }
          case "copied": {
            // Only one of this laptop's own messages in the chat with them counts.
            const message = contacts.message(event.messageId);
            if (message?.chatId === chatId && message.senderId === "self") {
              contacts.addCopy(message.id, device.id, Date.now());
              ctx.tellWindow(() => ({ type: "message:copied", chatId, messageId: message.id }));
            }
            break;
          }
          case "read": {
            contacts.markRead(chatId, device.id, event.upTo);
            ctx.tellWindow(() => ({ type: "chat:read", read: { chatId, deviceId: device.id, upTo: event.upTo } }));
            break;
          }
          case "typing": {
            const { typing, draft, attachments, recording } = event;
            ctx.tellWindow((w) => ({
              type: "typing",
              chatId,
              deviceId: device.id,
              typing,
              ...(recording && { recording }),
              ...(draft !== undefined && w.liveTyping && { draft }),
              ...(attachments && w.liveTyping && { attachments }),
            }));
            break;
          }
          case "clip:share": {
            const clip = { ...event.clip, deviceId: device.id };
            if (contacts.addClip(clip)) ctx.tellWindow(() => ({ type: "clip:shared", clip: { ...clip, copies: [] } }));
            break;
          }
          case "clip:picture": {
            const clip = { ...event.clip, text: "", deviceId: device.id };
            if (!contacts.addPendingClip(clip)) break;
            void fetchPicture(device, clip);
            break;
          }
          case "clip:unshare": {
            contacts.removePendingClip(event.id, device.id);
            if (contacts.removeClip(event.id, device.id)) ctx.tellWindow(() => ({ type: "clip:unshared", id: event.id }));
            break;
          }
          case "clip:copied": {
            // Not kept with the clip: who copied it shows while the window is open, and Notifications keeps a note.
            ctx.tellWindow(() => ({ type: "clip:copied", id: event.id, copy: { deviceId: device.id, at: event.at } }));
            ctx.onClipCopied(event.id, device);
            break;
          }
          case "edit": {
            // Only its sender changes what a message says, and only while it still says something.
            const message = contacts.message(event.messageId);
            if (!message || (message.chatId !== chatId && !isPhoneGroupChat(message.chatId))) break;
            if (message.senderId !== device.id || message.deleted || message.text === undefined || message.attachment) break;
            // Their word that the new words are theirs, so a history given back still proves it.
            contacts.replaceVouch(message.id, event.vouch);
            updated({ ...message, text: event.text, editedAt: now() });
            break;
          }
          case "unpair": {
            contacts.unpair(device.id);
            ctx.onUnpaired(device.id, true);
            break;
          }
          case "history:request": {
            const have = event.have && new Set(event.have);
            asks.set(device.id, { requestId: event.requestId, wantFiles: event.wantFiles, ...(have && { have }), ...(event.pages && { pages: true as const }) });
            contacts.logHistory(event.requestId, { deviceId: device.id, role: "gave", wantFiles: event.wantFiles, askedAt: Date.now() });
            ctx.onHistoryNews("history-request", device, event.requestId);
            // Read page by page, it's counted, not gathered: a chat of a million never sits whole in memory.
            const chatId = pairChatId(device.id);
            const messages = event.pages ? undefined : givable(device, event.wantFiles, have);
            const total = messages?.length ?? contacts.missingCount(chatId, have);
            const bytes = messages ? messages.reduce((sum, m) => sum + (m.attachment?.size ?? 0), 0) : event.wantFiles ? contacts.storedFiles(chatId).bytes : 0;
            ctx.tellWindow(() => ({ type: "history:asked", requestId: event.requestId, deviceId: device.id, total, bytes }));
            break;
          }
          case "history:answer": {
            const asked = contacts.historyAsked(device.id);
            if (asked?.requestId !== event.requestId) break;
            const now = Date.now();
            if (!event.allowed || !event.total) {
              contacts.setHistoryAsked(device.id, undefined);
              contacts.logHistory(event.requestId, { answeredAt: now, allowed: event.allowed, total: event.total ?? 0, files: 0, doneAt: now, restored: 0, restoredFiles: 0 });
              ctx.onHistoryNews(event.allowed ? "history-restored" : "history-declined", device, event.requestId);
              progress(device, 0, 0, event.allowed ? undefined : true);
              break;
            }
            contacts.logHistory(event.requestId, { answeredAt: now, allowed: true, total: event.total, ...(event.files !== undefined && { files: event.files }), restored: 0, restoredFiles: 0 });
            ctx.onHistoryNews("history-allowed", device, event.requestId);
            contacts.setHistoryAsked(device.id, { ...asked, total: event.total, ...(event.pages && { cursor: "start" }) });
            progress(device, asked.got, event.total);
            if (event.pages) void pullHistory(device);
            break;
          }
          case "history:batch": {
            const asked = contacts.historyAsked(device.id);
            if (asked?.requestId !== event.requestId) break;
            const added = merge(device, event.messages, asked.wantFiles);
            const log = contacts.historyLog(event.requestId);
            contacts.logHistory(event.requestId, {
              restored: (log?.restored ?? 0) + added.restored,
              restoredFiles: (log?.restoredFiles ?? 0) + added.restoredFiles,
              ...(event.done && { doneAt: Date.now() }),
            });
            if (event.done) ctx.onHistoryNews("history-restored", device, event.requestId);
            const got = asked.got + event.messages.length;
            const total = Math.max(asked.total ?? got, got);
            contacts.setHistoryAsked(device.id, event.done ? undefined : { ...asked, got });
            progress(device, got, total);
            break;
          }
          // A group made on phones, or changed by one of its members; or this laptop was put in one.
          case "group": {
            contacts.setCanDoGroups(device.id, true);
            const here = contacts.phoneGroup(event.group.id);
            const merged = mergeGroup(here, event.group, event.added ?? [], device.id, self.id);
            if (!merged || JSON.stringify(merged) === JSON.stringify(here)) break;
            contacts.savePhoneGroup(merged);
            ctx.tellWindow((w) => ({ type: "group:updated", group: shownGroup(merged, w.device) }));
            // mergeGroup only keeps a group this laptop is in, so not being in it before means it was just added.
            if (!here?.members.includes(self.id)) ctx.onAddedToGroup?.(merged, device);
            break;
          }
          // Heard only from a member, in a group this laptop is in; anything else is dropped, never filed elsewhere.
          case "group:message": {
            contacts.setCanDoGroups(device.id, true);
            const m = event.message;
            const group = contacts.phoneGroup(m.chatId);
            if (!group?.members.includes(self.id) || !group.members.includes(device.id)) break;
            const message = received(device, m, phoneGroupChatId(group.id));
            if (!message.text && !message.attachment) break;
            if (contacts.addMessage(message, ctx.networkId)) {
              ctx.tellWindow((w) => ({ type: "message:created", message: shown(message, w.device) }));
              ctx.onMessage(message, group.name);
              void fetchFile(device, message);
            }
            break;
          }
          // Shown as it's heard, only from a member, in a group this laptop is in; never with a draft.
          case "group:typing": {
            const group = contacts.phoneGroup(event.chatId);
            if (!group?.members.includes(self.id) || !group.members.includes(device.id)) break;
            ctx.tellWindow(() => ({ type: "typing", chatId: phoneGroupChatId(group.id), deviceId: device.id, typing: event.typing, ...(event.recording && { recording: true }) }));
            break;
          }
          case "group:read": {
            const group = contacts.phoneGroup(event.chatId);
            if (!group?.members.includes(device.id)) break;
            const read = { chatId: phoneGroupChatId(group.id), deviceId: device.id, upTo: event.upTo };
            contacts.markRead(read.chatId, device.id, event.upTo);
            ctx.tellWindow(() => ({ type: "chat:read", read }));
            break;
          }
          // Only a device itself leaves; from then on it hears nothing more of the group.
          case "group:leave": {
            const group = contacts.phoneGroup(event.groupId);
            const left = group && leaveGroup(group, device.id, Math.min(event.at, now()));
            if (!left) break;
            contacts.savePhoneGroup(left);
            if (left.members.includes(self.id)) ctx.tellWindow((w) => ({ type: "group:updated", group: shownGroup(left, w.device) }));
            break;
          }
          // Only signed by the group's proven creator, about another member, from any member passing it on: that member
          // is out, as if they'd left. It goes on to every other member this laptop reaches, so it gets to those not
          // paired with the creator; heard again, the member is already out and it stops. When it's this laptop, the
          // chat goes read only and nothing more of the group is taken (mergeGroup and the rest need it in).
          case "group:remove": {
            const group = contacts.phoneGroup(event.groupId);
            if (!group?.members.includes(device.id)) break;
            const out = removeSigned(group, event, now());
            if (!out) break;
            const passOn = hearers(phoneGroupChatId(group.id)).filter((d) => d.id !== device.id);
            const kept = event.member === self.id ? { ...out, removedBy: out.createdBy } : out;
            contacts.savePhoneGroup(kept);
            for (const d of passOn) tell(d.id, event);
            ctx.tellWindow((w) => ({ type: "group:updated", group: shownGroup(kept, w.device) }));
            break;
          }
          // Only one of this laptop's own streamed files, in the chat with them: it's theirs now, no longer read from here.
          case "stream:kept": {
            const message = contacts.message(event.messageId);
            const a = message?.attachment;
            if (message?.chatId === chatId && message.senderId === "self" && a?.streamed && !a.kept) updated({ ...message, attachment: { ...a, kept: true } });
            break;
          }
          // Only its own streamed file, in your chat or a group you share.
          case "stream:stopped":
          case "stream:shared": {
            const message = contacts.message(event.messageId);
            if (message && (message.chatId === chatId || isPhoneGroupChat(message.chatId)) && message.senderId === device.id) {
              // Said for its whole album: all of it changes at once.
              const all = event.album && message.albumId ? contacts.albumMessages(message.chatId, message.albumId, device.id) : [message];
              for (const m of all) revoke(m, event.type === "stream:stopped");
            }
            break;
          }
          default:
            break;
        }
      } catch (err) {
        if (result.data.type !== "batch" || !(err instanceof HttpError)) throw err;
      }
    }
    return reply.code(204).send();
  });

  // Pieces [from, to] of one of this laptop's own streamed files, sealed for the paired device in its chat asking.
  app.get<{ Params: { id: string; from: string; to: string } }>(routes.peerStream(":id", ":from", ":to"), async (request, reply) => {
    const device = fromPaired(request, reply);
    const { id } = request.params;
    const message = contacts.message(id);
    const a = message?.attachment;
    if (!message || message.senderId !== "self" || message.deleted || !a?.streamed || a.status !== "ready") throw new HttpError(404, "No such file");
    // Stopped by this laptop's user: refused at once, whether or not they heard so yet.
    if (a.stopped) throw new HttpError(410, "No longer shared");
    const inGroup = !!groupOf(message.chatId)?.members.includes(device.id);
    if (message.chatId !== pairChatId(device.id) && !inGroup) throw new HttpError(404, "No such file");
    const [from, to] = [Number(request.params.from), Number(request.params.to)];
    if (!/^\d+$/.test(request.params.from) || !/^\d+$/.test(request.params.to) || !validPieces(a.size, from, to)) throw new HttpError(416, "No such pieces");
    const end = Math.min(a.size, (to + 1) * STREAM_PIECE) - 1;
    return reply
      .header("content-type", "application/octet-stream")
      .header("content-length", sealedPiecesSize(a.size, from, to))
      // An empty file's one piece has nothing to read.
      .send(through(end < 0 ? Readable.from([]) : createReadStream(await readPath(message), { start: from * STREAM_PIECE, end }), sealPieces(keyFor(device), streamLabel(id), a.size, from, to)));
  });

  // The picture of one of this laptop's own streamed files, made here and sealed for the paired device asking: a grid of
  // thousands reads a few KB for each tile instead of each whole file.
  app.get<{ Params: { id: string; size: string } }>(routes.peerThumb(":id", ":size"), async (request, reply) => {
    const device = fromPaired(request, reply);
    const { id } = request.params;
    const message = contacts.message(id);
    const a = message?.attachment;
    if (!message || message.senderId !== "self" || message.deleted || !a?.streamed || a.status !== "ready") throw new HttpError(404, "No such file");
    if (a.stopped) throw new HttpError(410, "No longer shared");
    const inGroup = !!groupOf(message.chatId)?.members.includes(device.id);
    if (message.chatId !== pairChatId(device.id) && !inGroup) throw new HttpError(404, "No such file");
    const size = Number(request.params.size);
    if (!/^\d+$/.test(request.params.size) || size < 32 || size > BUBBLE_THUMB_STEPS.at(-1)!) throw new HttpError(404, "No thumbnail");
    // Made, and kept, only at the sizes asked for anyway: any other size is the next one up, so a file has a few, not hundreds.
    const step = [GRID_THUMB_PX, ...BUBBLE_THUMB_STEPS].find((px) => px >= size)!;
    const jpeg = ctx.thumbnail && (await ctx.thumbnail(id, await readPath(message), step, a.name));
    if (!jpeg) throw new HttpError(404, "No thumbnail");
    return reply.header("content-type", "text/plain").send(seal(keyFor(device), jpeg, thumbLabel(id)));
  });

  /** The quote for a message replying to `replyToId`, which must be in the same chat. */
  function quote(chatId: string, replyToId: string | undefined): Pick<Message, "replyTo"> {
    if (!replyToId) return {};
    const original = contacts.message(replyToId);
    if (original?.chatId !== chatId) throw new HttpError(400, "The message you replied to no longer exists");
    return {
      replyTo: {
        id: original.id,
        senderId: original.senderId,
        senderName: original.senderName,
        preview: (original.text ?? `📄 ${original.attachment?.name ?? "Attachment"}`).slice(0, 120),
      },
    };
  }

  /**
   * One of this laptop's own files streamed: it's here (ready, kept in its paired chats' files), and everyone in the
   * chat is told its name, size, preview and shape, nothing copied, and reads it from here (routes.peerStream). Its
   * words are for older apps, which can't play it, as the phones send them.
   */
  function streamOut(message: Message): Message {
    const { sha256: _local, ...a } = message.attachment!;
    const ready: Message = { ...message, attachment: { ...a, status: "ready" } };
    updated(ready);
    const wireReply = message.replyTo && { ...message.replyTo, senderId: message.replyTo.senderId === "self" ? self.id : message.replyTo.senderId };
    const event = outgoing(message.chatId, {
      id: message.id,
      createdAt: message.createdAt,
      text: `📎 ${a.name} · streamed · update AirVite to open`,
      attachment: {
        name: a.name,
        size: a.size,
        mimeType: a.mimeType,
        live: true,
        ...(a.thumb && { thumb: a.thumb }),
        ...(a.ratio && { ratio: a.ratio }),
        ...(a.seconds && { seconds: a.seconds }),
      },
      ...(wireReply && { replyTo: wireReply }),
      ...(message.albumId && { albumId: message.albumId }),
      ...(message.albumId && message.albumCount !== undefined && { albumCount: message.albumCount, albumIndex: message.albumIndex }),
      vouch: vouch(ownKey, { id: message.id, createdAt: message.createdAt }),
    });
    for (const device of audience(message.chatId)) tell(device.id, event);
    if (isGuestChat(message.chatId)) ctx.guests?.sent(ready);
    return ready;
  }

  /**
   * A file streamed to this laptop, stopped or shared again by its sender: marked when, for the chat's strip, and told
   * to the host app once for a batch (an album stopped is one notice).
   */
  function revoke(message: Message, stopped: boolean, quiet = false): void {
    const a = message.attachment;
    if (!a?.streamed || a.status !== "live" || !!a.stopped === stopped) return;
    // A copy being saved of it, part-way: it won't be shared again to finish (one being saved now drops it as it stops).
    if (stopped && message.senderId !== "self" && !keeping.has(message.id)) void rm(`${filePath(message.id)}.part`, { force: true });
    const { stopped: _was, ...rest } = a;
    // Found out by failing to read it, not told by its sender: no news, as on the phones.
    if (quiet) return void updated({ ...message, attachment: { ...rest, ...(stopped && { stopped: true as const }) } });
    updated({ ...message, attachment: { ...rest, ...(stopped && { stopped: true as const }), streamChangedAt: now() } });
    const news = streamNews.get(message.chatId) ?? { first: message, off: new Set<string>(), on: new Set<string>() };
    (stopped ? news.on : news.off).delete(message.id);
    (stopped ? news.off : news.on).add(message.id);
    clearTimeout(news.timer);
    news.timer = setTimeout(() => {
      streamNews.delete(message.chatId);
      ctx.onStreamNews?.(news.first, { off: news.off.size, on: news.on.size }, groupOf(message.chatId)?.name);
    }, STREAM_NEWS_MS);
    news.timer.unref?.();
    streamNews.set(message.chatId, news);
  }
  /** Streams stopped or shared again in each chat, gathered until they've stopped coming, for one notice. */
  const streamNews = new Map<string, { first: Message; off: Set<string>; on: Set<string>; timer?: ReturnType<typeof setTimeout> }>();

  /**
   * Bytes [start, end] of a file streamed to this laptop, read from its sender a run of pieces at a time as they're
   * wanted, each piece checked before any of it is passed on; nothing is kept. Stops being read when the reader stops.
   */
  async function* streamBytes(message: Message, start: number, end: number): AsyncGenerator<Buffer> {
    // A guest's file stays in their browser and is pulled from it over their page's socket.
    if (isGuestChat(message.chatId)) {
      if (!ctx.guests) throw new HttpError(503, "Its sender isn't here");
      return yield* ctx.guests.bytes(message, start, end);
    }
    const a = message.attachment!;
    const device = contacts.byId(message.senderId);
    if (!device || device.unpaired) throw new HttpError(410, "No longer shared");
    const last = Math.min(Math.floor(end / STREAM_PIECE), pieceCount(a.size) - 1);
    for (let from = Math.floor(start / STREAM_PIECE); from <= last; from += STREAM_BATCH) {
      const to = Math.min(last, from + STREAM_BATCH - 1);
      const url = ctx.urlOf(device.id);
      if (!url || !ctx.isHere(device.id)) throw new HttpError(503, "Its sender isn't here");
      const path = routes.peerStream(message.id, String(from), String(to));
      const controller = new AbortController();
      const slow = setTimeout(() => controller.abort(), STREAM_ANSWER_MS);
      let res: Response;
      try {
        res = await fetch(url + path, { redirect: "error", headers: signFor(device, "GET", path, ""), signal: controller.signal });
      } catch {
        throw new HttpError(503, "Its sender isn't here");
      } finally {
        clearTimeout(slow);
      }
      // Its sender no longer shares it, whether or not their notice came: it's stopped here too.
      if (res.status === 410) {
        journal(`stream ${message.id.slice(0, 8)} stopped here: ${peerRef(device.name, device.id)} at ${url} answered 410`);
        const now = contacts.message(message.id);
        if (now) revoke(now, true, true);
        throw new HttpError(410, "No longer shared");
      }
      if (!res.ok || !res.body) throw new HttpError(502, "Its sender couldn't send it");
      let at = from * STREAM_PIECE;
      const opened = openPieces(keyFor(device), streamLabel(message.id), a.size, from, to);
      // Cut off by its sender mid-way: what's read here ends short rather than waiting.
      through(Readable.fromWeb(res.body as never), opened);
      try {
        for await (const chunk of opened) {
          const piece = chunk as Buffer;
          const cut = piece.subarray(Math.max(0, start - at), Math.max(0, end - at + 1));
          at += piece.length;
          if (cut.length) yield cut;
        }
      } finally {
        // No longer wanted (the video was closed, say): the rest isn't asked of its sender.
        controller.abort();
      }
    }
  }

  /** Files being saved from their senders now: one at a time each. */
  const keeping = new Set<string>();

  // The bytes of a file this laptop sent to that device, once it's all here.
  app.get<{ Params: { id: string } }>(routes.peerFile(":id"), async (request, reply) => {
    const device = fromPaired(request, reply);
    const message = contacts.message(request.params.id);
    // Any file of the chat between the two of them: its own, or one this laptop gives back with a history. In a group
    // made on phones, only to a device that's in it now.
    const inGroup = !!message && !!groupOf(message.chatId)?.members.includes(device.id);
    if (!message || (message.chatId !== pairChatId(device.id) && !inGroup) || message.attachment?.status !== "ready") {
      throw new HttpError(404, "No such file");
    }
    // One journal line for the whole file or album once it's all gone (or stopped), never one per chunk.
    const transfer = transferOf("to", device, message);
    const size = message.attachment.size;
    let ended = false;
    const finish = (error?: string) => {
      if (ended) return;
      ended = true;
      transfers.end(transfer.key, transfer.short, transfer.label, transfer.total, size, error);
    };
    transfers.start(transfer.key);
    reply.raw.once("finish", () => finish());
    reply.raw.once("close", () => finish("connection closed"));
    return reply
      .header("content-type", "application/octet-stream")
      .header("content-length", sealedSize(message.attachment.size))
      .send(through(createReadStream(filePath(message.id)), sealStream(keyFor(device), fileLabel(message.id))));
  });

  // A picture this laptop's user shared through the clipboard, sealed for the paired device asking.
  app.get<{ Params: { id: string } }>(routes.peerClip(":id"), async (request, reply) => {
    const device = fromPaired(request, reply);
    const { id } = request.params;
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(404, "No such picture");
    // Kept apart from each Wi-Fi's history, so it's here whichever Wi-Fi the laptop is on now; one shared before
    // that copy was kept comes from this Wi-Fi's history.
    const picture = (await contacts.ownClipPicture(id)) ?? ctx.ownClipPicture?.(id);
    if (!picture) throw new HttpError(404, "No such picture");
    return reply
      .header("content-type", "application/octet-stream")
      .header("content-length", sealedSize(picture.size))
      .send(through(createReadStream(picture.path), sealStream(keyFor(device), clipLabel(request.params.id))));
  });

  // ---------- From this laptop's window ----------

  return {
    /** Removes a stored file of a paired chat to stay within the storage limit; false if it wasn't stored here. */
    async evictFile(id: string): Promise<boolean> {
      const message = contacts.message(id);
      return message?.attachment?.status === "ready" ? removeFile(message) : false;
    },

    /** A paired device was heard on the Wi-Fi, or was just paired: send it what's waiting. */
    reachable(id: string) {
      void flush(id);
      askStreams(id);
      const back = contacts.byId(id);
      if (back) void pullHistory(back);
      const device = contacts.byId(id);
      if (device) fetchWaiting(device);
      if (device) fetchPictures(device);
    },

    /**
     * A file for a paired chat: uploaded here first, then sent once its checksum matches. `live` (Stream) where
     * everyone in the chat plays streams: it stays here, this laptop being its sender, and the others read it from
     * here; elsewhere it's copied as usual, if it isn't too big for that. Streamed with `path`, where the window's file is
     * on this computer, it's read from there and nothing is uploaded: the others hear of it at once.
     */
    createAttachment(
      window: { id: string; name: string },
      chatId: string,
      attachment: { name: string; size: number; mimeType: string; live: boolean; folder?: unknown; thumb?: string; ratio?: number; seconds?: number; path?: string },
      replyToId?: string,
      albumId?: string,
      place?: { albumCount: number; albumIndex: number },
    ): Message {
      audience(chatId);
      if (attachment.folder) throw new HttpError(400, "Paired devices get files themselves: folders can't be sent to them yet");
      // An empty file streams too, when asked: so stopping a pick stops all of it.
      const streamed = attachment.live && canStream(chatId) && attachment.size <= MAX_STREAM_BYTES;
      if (!streamed && attachment.size > MAX_ATTACHMENT_BYTES) throw new HttpError(400, "Too big to copy: over 500 MB. Stream it instead, to devices that play streams");
      const message: Message = {
        id: randomUUID(),
        chatId,
        senderId: "self",
        senderName: window.name,
        createdAt: stamp(),
        ...quote(chatId, replyToId),
        attachment: {
          name: attachment.name,
          size: attachment.size,
          mimeType: attachment.mimeType,
          status: "uploading",
          ...(attachment.thumb && isMedia(attachment.mimeType) && { thumb: attachment.thumb }),
          ...(streamed && { streamed: true as const }),
          ...(streamed && attachment.ratio && isMedia(attachment.mimeType) && { ratio: attachment.ratio }),
          ...(streamed && attachment.seconds && attachment.mimeType.startsWith("video/") && { seconds: attachment.seconds }),
        },
        ...(albumId && { albumId, ...place }),
      };
      contacts.addMessage(message, ctx.networkId);
      const source = streamed ? sourceAt(attachment.path, attachment.size) : undefined;
      if (source) contacts.keepSource(message.id, source.path, source.changedAt);
      ctx.tellWindow((w) => ({ type: "message:created", message: shown(message, w.device) }));
      return shown(source ? streamOut(message) : message, window);
    },

    /** A whole pick, saved as one: all of it is sent, or, if any of it can't be, none, never half an album. */
    createAttachments(
      window: { id: string; name: string },
      chatId: string,
      attachments: Parameters<typeof this.createAttachment>[2][],
      replyToId?: string,
      albumId?: string,
      albumCount?: number,
      albumFrom = 0,
    ): Message[] {
      // Each file's place in the whole album, as its sender laid it out: the others draw it whole from its first files.
      const placeOf = (i: number) => (albumCount !== undefined && albumFrom + i < albumCount ? { albumCount, albumIndex: albumFrom + i } : undefined);
      return contacts.transaction(() => attachments.map((a, i) => this.createAttachment(window, chatId, a, i === 0 ? replyToId : undefined, albumId, placeOf(i))));
    },

    /** Send again: this laptop's own file that didn't finish sending waits for its bytes once more. */
    retryUpload(id: string): void {
      const message = contacts.message(id);
      if (message?.senderId !== "self" || message.attachment?.status !== "failed") throw new HttpError(409, "That file can't be sent again");
      updated({ ...message, attachment: { ...message.attachment, status: "uploading" } });
    },

    async receiveUpload(id: string, body: Readable, contentLength: number | undefined): Promise<{ sha256: string }> {
      const message = contacts.message(id);
      if (message?.senderId !== "self" || message.attachment?.status !== "uploading") throw new HttpError(409, "That file isn't waiting for its bytes");
      if (contentLength !== message.attachment.size) throw new HttpError(400, "Content-Length doesn't match the file's size");
      const sha256 = await store(id, body, message.attachment.size);
      uploaded.set(id, sha256);
      return { sha256 };
    },

    /** The window's checksum matched what arrived: the file is ready here and goes to the other laptop. */
    async verifyUpload(window: { id: string; name: string }, id: string, sha256: string): Promise<Message> {
      const message = contacts.message(id);
      if (message?.senderId !== "self" || !message.attachment) throw new HttpError(404, "No such file");
      if (uploaded.get(id) !== sha256) {
        uploaded.delete(id);
        updated({ ...message, attachment: { ...message.attachment, status: "failed" } });
        throw new HttpError(422, "Checksum mismatch");
      }
      uploaded.delete(id);
      if (message.attachment.streamed) return shown(streamOut(message), window);
      const ready: Message = { ...message, attachment: { ...message.attachment, status: "ready", sha256 } };
      updated(ready);
      const { name, size, mimeType, thumb } = ready.attachment!;
      const wireReply = ready.replyTo && { ...ready.replyTo, senderId: ready.replyTo.senderId === "self" ? self.id : ready.replyTo.senderId };
      const event = outgoing(ready.chatId, {
        id,
        createdAt: ready.createdAt,
        attachment: { name, size, mimeType, sha256, ...(thumb && { thumb }) },
        ...(wireReply && { replyTo: wireReply }),
        ...(ready.albumId && { albumId: ready.albumId }),
        ...(ready.albumId && ready.albumCount !== undefined && { albumCount: ready.albumCount, albumIndex: ready.albumIndex }),
        vouch: vouch(ownKey, { id, createdAt: ready.createdAt, sha256 }),
      });
      for (const device of audience(ready.chatId)) tell(device.id, event);
      if (isGuestChat(ready.chatId)) ctx.guests?.sent(ready);
      return shown(ready, window);
    },

    /** A paired chat's thumbnails, kept with its messages (thumbs.ts). */
    thumbnail: (messageId: string, px: number) => contacts.thumbnail(messageId, px),
    keepThumbnail: (messageId: string, px: number, jpeg: Buffer) => contacts.keepThumbnail(messageId, px, jpeg),
    thumbnailBytes: () => contacts.thumbnailBytes(),
    trimThumbnails: (bytes: number) => contacts.trimThumbnails(bytes),

    /** Whether a message is in a paired chat's Deleted for me, where its file can still be looked at. */
    ownsTrashed(messageId: string): boolean {
      return !!contacts.trashedMessage(messageId);
    },

    /**
     * A paired chat's file the window may read now (one in Deleted for me too): stored here, or streamed to this laptop
     * from a sender that's here and still shares it (read with readStream).
     */
    availableAttachment(id: string): Attachment {
      const attachment = (contacts.message(id) ?? contacts.trashedMessage(id))?.attachment;
      if (!attachment) throw new HttpError(404, "Attachment not found");
      if (attachment.streamed && attachment.status === "live") {
        if (attachment.stopped) throw new HttpError(410, "No longer shared");
        const sender = contacts.message(id)?.senderId;
        if (!sender || !ctx.isHere(sender)) throw new HttpError(503, "Its sender isn't here");
        return attachment;
      }
      if (attachment.status !== "ready") throw new HttpError(409, `Attachment is ${attachment.status}`);
      return attachment;
    },

    /** Bytes [start, end] of a file streamed to this laptop, read from its sender as they're wanted; kept nowhere here. */
    readStream(id: string, start: number, end: number): Readable {
      const message = contacts.message(id);
      if (!message?.attachment?.streamed || message.attachment.status !== "live") throw new HttpError(404, "Attachment not found");
      return Readable.from(streamBytes(message, start, end));
    },

    /** Whether files sent in this chat may be streamed: everyone in it plays streams. */
    canStream,

    /**
     * Save a copy: a file streamed to this laptop read whole from its sender and kept here, as a copied one is, so it
     * stays when they go. Its sender, in your chat with them, hears it's saved: it's no longer read from them.
     */
    async keepStreamed(id: string): Promise<void> {
      const message = contacts.message(id);
      const a = message?.attachment;
      if (!message || message.senderId === "self" || !a?.streamed || a.status !== "live") throw new HttpError(409, "Not a file streamed to you");
      if (a.stopped) throw new HttpError(410, "No longer shared");
      if (ctx.mayKeep?.(a) === false) throw new HttpError(507, "Bigger than Keep at most allows");
      if (!ctx.isHere(message.senderId)) throw new HttpError(503, "Its sender isn't here");
      if (keeping.has(id)) throw new HttpError(409, "Already being saved");
      keeping.add(id);
      const partial = `${filePath(id)}.part`;
      try {
        // Carries on after the whole pieces an earlier try saved (each was checked as it was opened), as on the phones.
        const had = (await stat(partial).catch(() => undefined))?.size ?? 0;
        const from = had <= a.size ? Math.floor(had / STREAM_PIECE) * STREAM_PIECE : 0;
        if (had) await truncate(partial, from);
        // How far it's got, to this laptop's window as an upload's is, a few times a second.
        let done = from;
        let lastAt = 0;
        const counted = async function* () {
          for await (const chunk of streamBytes(message, from, a.size - 1)) {
            done += chunk.length;
            const at = performance.now();
            if (at - lastAt >= 250 || done === a.size) {
              lastAt = at;
              ctx.tellWindow(() => ({ type: "attachment:progress", messageId: id, bytesReceived: done, bytesPerSecond: 0 }));
            }
            yield chunk;
          }
        };
        await store(id, Readable.from(counted()), a.size, [], { from });
      } catch (err) {
        // Stopped by its sender meanwhile: it won't be shared again to finish, so nothing read of it stays.
        if (contacts.message(id)?.attachment?.stopped) await rm(partial, { force: true });
        throw err;
      } finally {
        keeping.delete(id);
      }
      // Deleted meanwhile: not kept.
      const now = contacts.message(id);
      if (!now?.attachment || now.deleted) return void (await rm(filePath(id), { force: true }));
      updated({ ...now, attachment: { ...now.attachment, status: "ready" } });
      ctx.onFileStored?.(id);
      const device = isPairChat(now.chatId) ? contacts.byId(now.senderId) : undefined;
      if (device && !device.unpaired) tell(device.id, { type: "stream:kept", messageId: id });
    },

    /**
     * A whole album of this laptop's own streamed files stopped or shared again: the others hear it once, for all of it,
     * so it changes at once there rather than a file at a time.
     */
    shareAlbum(ids: string[], shared: boolean): void {
      const told = new Map<string, Message>();
      for (const id of ids) {
        this.shareStreamed(id, shared, true);
        const message = contacts.message(id);
        if (message?.albumId && !told.has(message.chatId)) told.set(message.chatId, message);
      }
      for (const message of told.values()) {
        for (const device of hearers(message.chatId)) tell(device.id, { type: shared ? "stream:shared" : "stream:stopped", messageId: message.id, album: true });
      }
    },

    /** Stop sharing one of this laptop's own streamed files, or share it again: everyone it was streamed to hears so at once. */
    shareStreamed(id: string, shared: boolean, quiet = false): void {
      const message = contacts.message(id);
      const a = message?.attachment;
      if (!message || message.senderId !== "self" || message.deleted || !a?.streamed || a.status !== "ready") throw new HttpError(404, "Not one of your streamed files");
      // Shared again from where it is on this computer: only while it's still there as it was sent.
      const source = contacts.sourceOf(id);
      if (shared && source && sourceAt(source.path, a.size)?.changedAt !== source.changedAt) {
        throw new HttpError(410, "The file was moved or changed since it was sent");
      }
      setShared(message, shared, quiet);
    },

    async openFile(id: string, range: { start: number; end: number }) {
      const message = contacts.message(id) ?? contacts.trashedMessage(id);
      return createReadStream(message ? await readPath(message) : filePath(id), range);
    },

    sendText(window: { id: string; name: string }, chatId: string, text: string, replyToId?: string): Message {
      const devices = audience(chatId);
      const message: Message = {
        id: randomUUID(),
        chatId,
        senderId: "self",
        senderName: window.name,
        createdAt: stamp(),
        text,
        ...quote(chatId, replyToId),
      };
      contacts.addMessage(message, ctx.networkId);
      ctx.tellWindow((w) => ({ type: "message:created", message: shown(message, w.device) }));
      // On the wire, "self" is this laptop's long-term id, which is who the other laptop knows.
      const wireReply = message.replyTo && { ...message.replyTo, senderId: message.replyTo.senderId === "self" ? self.id : message.replyTo.senderId };
      const event = outgoing(chatId, {
        id: message.id,
        createdAt: message.createdAt,
        text,
        ...(wireReply && { replyTo: wireReply }),
        vouch: vouch(ownKey, { id: message.id, createdAt: message.createdAt, text }),
      });
      for (const device of devices) tell(device.id, event);
      if (isGuestChat(chatId)) ctx.guests?.sent(message);
      return shown(message, window);
    },

    /** This laptop's user changes what one of their messages says: here, and on the other side. */
    edit(window: { id: string; name: string }, id: string, text: string): Message {
      const message = contacts.message(id);
      if (!message) throw new HttpError(404, "Message not found");
      if (message.senderId !== "self") throw new HttpError(403, "You can only edit your own messages");
      if (message.deleted || message.text === undefined || message.attachment) throw new HttpError(409, "Only text messages can be edited");
      const edited: Message = { ...message, text, editedAt: now() };
      updated(edited);
      const word = vouch(ownKey, { id, createdAt: message.createdAt, text });
      for (const device of hearers(message.chatId)) tell(device.id, { type: "edit", messageId: id, text, vouch: word });
      if (isGuestChat(message.chatId)) ctx.guests?.sent(edited);
      return shown(edited, window);
    },

    /** Where a paired chat's file is on this computer, to make its thumbnail; none when it isn't here (or shared any more). */
    async localPath(messageId: string): Promise<string | undefined> {
      const message = contacts.message(messageId) ?? contacts.trashedMessage(messageId);
      return message ? readPath(message).catch(() => undefined) : undefined;
    },

    /**
     * The picture of a file streamed to this laptop, at most `px` on its longer side, made by its sender and sealed for
     * this laptop: a few KB instead of the whole file. None where its sender can't make one (an older app) or isn't here.
     */
    async senderThumbnail(messageId: string, px: number): Promise<Buffer | undefined> {
      const message = contacts.message(messageId);
      const a = message?.attachment;
      if (!message || message.senderId === "self" || !a?.streamed || a.status !== "live" || a.stopped) return undefined;
      const device = contacts.byId(message.senderId);
      const url = device && !device.unpaired && ctx.isHere(device.id) ? ctx.urlOf(device.id) : undefined;
      if (!device || !url) return undefined;
      const path = routes.peerThumb(messageId, String(px));
      const res = await fetch(url + path, { redirect: "error", headers: signFor(device, "GET", path, ""), signal: AbortSignal.timeout(STREAM_ANSWER_MS) }).catch(() => undefined);
      // Its sender no longer shares it, whether or not their notice came: it's stopped here too.
      if (res?.status === 410) {
        const now = contacts.message(messageId);
        if (now) revoke(now, true, true);
      }
      if (!res?.ok) return undefined;
      try {
        return open(keyFor(device), await res.text(), thumbLabel(messageId));
      } catch {
        return undefined;
      }
    },

    /**
     * A guest's message (guests.ts), kept with the paired chats and shown to the window like a paired device's, with a
     * notification. False when it was here already.
     */
    addGuestMessage(message: Message): boolean {
      if (!contacts.addMessage(message, ctx.networkId)) return false;
      ctx.tellWindow((w) => ({ type: "message:created", message: shown(message, w.device) }));
      ctx.onMessage(message);
      return true;
    },

    /** A guest's new words for one of their messages (guests.ts checked it's theirs and recent): shown edited, as a paired device's. */
    guestEdit(id: string, text: string): Message | undefined {
      const message = contacts.message(id);
      if (!message || !isGuestChat(message.chatId) || message.deleted) return undefined;
      const edited: Message = { ...message, text, editedAt: now() };
      updated(edited);
      return edited;
    },

    /** A guest deleted one of their messages for everyone (guests.ts checked it): "This message was deleted" here too. */
    guestDelete(id: string): Message | undefined {
      const message = contacts.message(id);
      if (!message || !isGuestChat(message.chatId)) return undefined;
      contacts.deleteMessage(id);
      void rm(filePath(id), { force: true });
      ctx.tellWindow(() => ({ type: "message:deleted", messageId: id, chatId: message.chatId }));
      return contacts.message(id);
    },

    /** A guest's file can be read again (offered once more), or can't any more (their page lost it): its bubble follows. */
    guestStream(id: string, stopped: boolean): void {
      const message = contacts.message(id);
      if (message && isGuestChat(message.chatId)) revoke(message, stopped, true);
    },

    /** Whether a message is in a paired chat, so its routes go here. */
    owns(messageId: string): boolean {
      return !!contacts.message(messageId);
    },

    deleteMessage(messageId: string) {
      const message = contacts.message(messageId)!;
      if (message.senderId !== "self") throw new HttpError(403, "Only messages you sent can be deleted for both");
      if (message.chatId !== MINE_CHAT_ID && Date.now() - message.createdAt > DELETE_FOR_EVERYONE_MS) {
        throw new HttpError(403, "Messages older than 2 days can only be deleted for you");
      }
      contacts.deleteMessage(messageId);
      void rm(filePath(messageId), { force: true });
      ctx.tellWindow(() => ({ type: "message:deleted", messageId, chatId: message.chatId }));
      for (const device of hearers(message.chatId)) tell(device.id, { type: "delete", messageId });
      const gone = isGuestChat(message.chatId) && contacts.message(messageId);
      if (gone) ctx.guests?.sent(gone);
    },

    /** "Delete for me": gone from this laptop's chat into its Deleted for me, file kept; the other side isn't told. */
    forgetMessage(messageId: string) {
      const message = contacts.message(messageId)!;
      contacts.forgetMessage(messageId, now());
      ctx.tellWindow(() => ({ type: "message:hidden", messageId, chatId: message.chatId }));
    },

    /** A chat's Deleted for me; what's been there TRASH_KEEP_MS goes for good first, files and all. */
    async trashed(window: { id: string; name: string }, chatId: string): Promise<TrashedMessage[]> {
      for (const id of contacts.emptyTrash(now() - TRASH_KEEP_MS)) await rm(filePath(id), { force: true });
      return contacts.trashed(chatId, now() - TRASH_KEEP_MS).map((t) => ({ ...t, message: shown(t.message, window) }));
    },

    /** Puts a message back from Deleted for me. */
    restore(messageId: string) {
      const message = contacts.restoreMessage(messageId);
      if (!message) throw new HttpError(404, "Message not found");
      ctx.tellWindow((w) => ({ type: "message:restored", message: shown(message, w.device) }));
    },

    /**
     * This laptop's user reacts to a message (null takes it back), replacing any reaction they had: every window tab, the
     * other side or the group's members, or the guest's page, hears it.
     */
    react(id: string, emoji: string | null): void {
      const message = contacts.message(id);
      if (!message) throw new HttpError(404, "Message not found");
      if (!reactable(message)) throw new HttpError(409, "This message can't be reacted to");
      const by = ownReactor(message.chatId);
      // Always later than their last here, so it wins on every side even if this laptop's clock went back.
      const at = Math.max(now(), contacts.reactedAt(id, by) + 1);
      if (!contacts.react(id, by, emoji, at)) return;
      reactionsChanged(message);
      for (const device of hearers(message.chatId)) tell(device.id, { type: "react", messageId: id, emoji, at });
      if (isGuestChat(message.chatId)) ctx.guests?.sent(message);
    },

    /** A guest reacted to a message in their chat (guests.ts checked it): kept as "guest", shown, and noted for the host app. */
    guestReact(id: string, emoji: string | null, name: string): Message | undefined {
      const message = contacts.message(id);
      if (!message || !isGuestChat(message.chatId) || !reactable(message)) return undefined;
      const at = Math.max(now(), contacts.reactedAt(id, "guest") + 1);
      if (contacts.react(id, "guest", emoji, at)) {
        reactionsChanged(message);
        if (emoji && message.senderId === "self") ctx.onReaction?.(message, name, emoji);
      }
      return message;
    },

    /** This laptop's user copied the other side's message: they hear so, sealed like everything between you. */
    copied(messageId: string) {
      const message = contacts.message(messageId)!;
      // Not in groups, as on the phones.
      if (!isPairChat(message.chatId) || message.senderId === "self" || message.deleted) return;
      const device = otherOf(message.chatId);
      if (!device.unpaired) tell(device.id, { type: "copied", messageId });
    },

    /** Who has read one of this laptop's messages (the other side, if it's read that far) and who copied it. */
    info(messageId: string): MessageInfo {
      const message = contacts.message(messageId)!;
      if (message.chatId === MINE_CHAT_ID || message.senderId !== "self") return { reads: [] };
      // A guest: read once their page said it saw the chat after it.
      if (isGuestChat(message.chatId)) {
        const guestId = message.chatId.slice("guest:".length);
        return { reads: contacts.reads().some((r) => r.chatId === message.chatId && r.deviceId === guestId && r.upTo >= message.createdAt) ? [{ deviceId: guestId }] : [] };
      }
      if (isPhoneGroupChat(message.chatId)) {
        const reads = contacts.reads().filter((r) => r.chatId === message.chatId && r.deviceId !== "self" && r.upTo >= message.createdAt);
        return { reads: reads.map((r) => ({ deviceId: r.deviceId })) };
      }
      const other = otherOf(message.chatId);
      const read = contacts.reads().some((r) => r.chatId === message.chatId && r.deviceId === other.id && r.upTo >= message.createdAt);
      return { reads: read ? [{ deviceId: other.id }] : [], copies: contacts.copiesOf(messageId) };
    },

    read(window: { id: string }, chatId: string, upTo: number) {
      contacts.markRead(chatId, "self", upTo);
      ctx.tellWindow(() => ({ type: "chat:read", read: { chatId, deviceId: window.id, upTo } }));
      // Nobody else reads the chat with yourself; a guest's page isn't told how far this laptop read, as on the phone.
      if (chatId === MINE_CHAT_ID || isGuestChat(chatId)) return;
      // In a group made on phones, every member this laptop reaches hears how far it read.
      if (isPhoneGroupChat(chatId)) {
        for (const device of hearers(chatId)) tell(device.id, { type: "group:read", chatId: chatId.slice("p".length), upTo });
        return;
      }
      const device = otherOf(chatId);
      if (!device.unpaired) tell(device.id, { type: "read", chatId: pairChatId(self.id), upTo: contacts.readUpToTheirs(chatId, upTo) });
    },

    clear(chatId: string) {
      if (isPairChat(chatId)) otherOf(chatId);
      // A group this laptop left, deleted: its messages and files go, and it's off the chat list, as on the phones.
      const left = isPhoneGroupChat(chatId) ? contacts.phoneGroup(chatId.slice("p".length)) : undefined;
      // Its files go with it, and any half come: nothing of a deleted chat is kept here unseen.
      for (const m of contacts.messages(chatId)) {
        if (m.attachment) for (const path of [filePath(m.id), `${filePath(m.id)}.part`]) void rm(path, { force: true });
      }
      if (left && !left.members.includes(self.id)) {
        contacts.clearChat(chatId);
        contacts.savePhoneGroup({ ...left, deleted: true });
        ctx.tellWindow(() => ({ type: "group:left", groupId: chatId }));
        return;
      }
      contacts.clearChat(chatId);
      const before = Date.now();
      ctx.tellWindow(() => ({ type: "chat:cleared", chatId, before }));
      if (isGuestChat(chatId)) ctx.guests?.cleared(chatId);
    },

    typing(chatId: string, typing: boolean, draft: string | undefined, attachments: string | undefined) {
      // In a group, each member this laptop reaches hears it at once; the draft stays here, as on the phones.
      if (isPhoneGroupChat(chatId)) {
        for (const device of hearers(chatId)) typingTo(device, { type: "group:typing", chatId: chatId.slice("p".length), typing });
        return;
      }
      if (!isPairChat(chatId)) return;
      const device = contacts.byId(chatId.slice("pair:".length));
      if (device) typingTo(device, { type: "typing", typing, ...(draft !== undefined && { draft }), ...(attachments && { attachments }) });
    },

    /** This laptop's user stops waiting for the history it asked of a paired device, as the phones' ✕ does: what came stays. */
    stopHistory(id: string) {
      const device = contacts.byId(id);
      if (!device) throw new HttpError(404, "Not a paired device");
      if (!contacts.historyAsked(id)) return;
      contacts.setHistoryAsked(id, undefined);
      ctx.tellWindow(() => ({ type: "history:progress", chatId: pairChatId(id), got: 0, total: 0, stopped: true }));
    },

    /** This laptop's user asks a paired device for its copy of the chat; one request at a time. */
    askHistory(id: string, wantFiles: boolean) {
      const device = contacts.byId(id);
      if (!device) throw new HttpError(404, "Not a paired device");
      if (device.unpaired) throw new HttpError(403, "You're no longer paired with that device. Pair again to ask.");
      const requestId = randomUUID();
      contacts.setHistoryAsked(id, { requestId, wantFiles, got: 0 });
      contacts.logHistory(requestId, { deviceId: id, role: "asked", wantFiles, askedAt: Date.now() });
      // What this laptop has already, so only the rest comes; past the limit it asks for everything.
      const ids = contacts.messages(pairChatId(id)).map((m) => m.id);
      tell(id, { type: "history:request", requestId, wantFiles, pages: true, ...(ids.length <= MAX_HISTORY_HAVE && { have: ids }) });
    },

    /** This laptop's user allowed or declined a paired device's request; allowed, the chat goes in parts, oldest first. */
    answerHistory(id: string, requestId: string, allowed: boolean) {
      const device = contacts.byId(id);
      const ask = asks.get(id);
      if (!device || ask?.requestId !== requestId) throw new HttpError(404, "That request isn't waiting any more");
      asks.delete(id);
      if (!allowed || device.unpaired) {
        contacts.logHistory(requestId, { answeredAt: Date.now(), allowed: false });
        return tell(id, { type: "history:answer", requestId, allowed: false });
      }
      // Read by them page by page, from the database a page at a time.
      if (ask.pages) {
        const total = contacts.missingCount(pairChatId(id), ask.have);
        const { files, bytes } = ask.wantFiles && total ? contacts.storedFiles(pairChatId(id)) : { files: 0, bytes: 0 };
        // Nothing they're missing: done here, with nothing kept for pages they won't ask for.
        if (total) contacts.setHistoryGrant(requestId, { deviceId: id, wantFiles: ask.wantFiles, ...(ask.have && { have: [...ask.have] }), at: Date.now() });
        if (total && ask.have) grantHaves.set(requestId, ask.have);
        contacts.logHistory(requestId, { answeredAt: Date.now(), allowed: true, total, files, ...(!total && { doneAt: Date.now() }) });
        return tell(id, { type: "history:answer", requestId, allowed: true, total, bytes, files, pages: true });
      }
      const messages = givable(device, ask.wantFiles, ask.have);
      const bytes = messages.reduce((sum, m) => sum + (m.attachment?.size ?? 0), 0);
      const files = filesIn(messages);
      contacts.logHistory(requestId, { answeredAt: Date.now(), allowed: true, total: messages.length, files, ...(!messages.length && { doneAt: Date.now() }) });
      tell(id, { type: "history:answer", requestId, allowed: true, total: messages.length, bytes, files });
      // Each part waits in the outbox, so a restart on either side carries on where it stopped.
      // Measured in bytes, the way the other laptop limits what it takes in: letters beyond English take up to 3 each.
      let batch: HistoryMessage[] = [];
      let size = 0;
      messages.forEach((m, i) => {
        const bytes = Buffer.byteLength(JSON.stringify(m));
        if (batch.length && size + bytes > HISTORY_BATCH_BYTES) {
          tell(id, { type: "history:batch", requestId, messages: batch, done: false });
          batch = [];
          size = 0;
        }
        batch.push(m);
        size += bytes;
        const last = i === messages.length - 1;
        if (last || batch.length === HISTORY_BATCH) {
          tell(id, { type: "history:batch", requestId, messages: batch, done: last });
          batch = [];
          size = 0;
        }
      });
    },

    /** This laptop's user unpaired: nothing waiting goes, except the news of it, which the other side hears when it can. */
    unpair(id: string) {
      contacts.unpair(id);
      tell(id, { type: "unpair" });
      ctx.onUnpaired(id, false);
    },

    /** This laptop's user shared a clip: every paired device gets it, now or when it's back. A picture's they fetch. */
    shareClip(clip: SharedClip) {
      const event: PeerEvent = clip.image
        ? { type: "clip:picture", clip: { id: clip.id, at: clip.at, image: clip.image } }
        : { type: "clip:share", clip: { id: clip.id, text: clip.text, at: clip.at } };
      for (const d of contacts.paired()) if (!d.unpaired) tell(d.id, event);
    },

    /** This laptop's user took their own clip back: it goes from every paired device. */
    unshareClip(id: string) {
      for (const d of contacts.paired()) if (!d.unpaired) tell(d.id, { type: "clip:unshare", id });
      void contacts.dropOwnClipPicture(id).catch(() => undefined);
    },

    /** Keeps this laptop's user's shared picture where paired devices can fetch it whatever Wi-Fi the laptop is on. */
    keepOwnClipPicture: (id: string, from: string) => contacts.keepOwnClipPicture(id, from),

    /** This laptop's user copied a clip; if a paired device shared it, that device hears so. True when it was theirs. */
    copiedClip(id: string): boolean {
      const clip = contacts.clip(id);
      if (!clip) return false;
      const device = contacts.byId(clip.deviceId);
      if (device && !device.unpaired) tell(device.id, { type: "clip:copied", id, at: Date.now() });
      return true;
    },

    clips: () => contacts.clips().map((c) => ({ ...c, copies: [] })),

    /** A paired device's shared picture, once it's here: its file, kind and size. */
    clipPicture(id: string) {
      const clip = contacts.clip(id);
      return clip?.image && { path: contacts.clipPath(id), mimeType: clip.image.mimeType, size: clip.image.size };
    },

    /** This laptop's paired chats as one window tab opens them: each one's newest messages, whichever Wi-Fi they were sent on. */
    history(window: { id: string; name: string }): Message[] {
      return pairedChats().flatMap((chatId) => contacts.page(chatId, {}, CHAT_FIRST)!.messages.map((m) => shown(m, window)));
    },


    /** A page of one paired chat as a window tab sees it (see ChatStore.page). */
    page(window: { id: string; name: string }, chatId: string, at: { before?: string; after?: string; around?: string; album?: string }, limit: number): ChatPage {
      if (!pairedChats().includes(chatId)) throw new HttpError(404, "Chat not found");
      const got = contacts.page(chatId, at, limit);
      if (!got) throw new HttpError(404, "That message isn't in this chat");
      return { ...got, messages: got.messages.map((m) => shown(m, window)) };
    },

    /** A paired chat's info as a window tab sees it (see ChatStore.shared). */
    shared(window: { id: string; name: string }, chatId: string, query: { tab: SharedTab; before?: string; limit: number }): SharedPage {
      if (!pairedChats().includes(chatId)) throw new HttpError(404, "Chat not found");
      const got = contacts.shared(chatId, query);
      if (!got) throw new HttpError(404, "That message isn't in this chat");
      return { ...got, messages: got.messages.map((m) => shown(m, window)) };
    },

    /** How many of a paired chat's messages match `q`, up to SEARCH_CAP (see ChatStore.searchCount). */
    searchCount(chatId: string, q: string, stopped?: () => boolean): Promise<number> {
      if (!pairedChats().includes(chatId)) throw new HttpError(404, "Chat not found");
      return contacts.searchCount(chatId, q, stopped);
    },

    /** The next match in a paired chat from a hit, or its newest (see ChatStore.searchStep). */
    searchStep(chatId: string, q: string, from: { at: number; row: number } | undefined, older: boolean, dense: boolean, stopped?: () => boolean) {
      if (!pairedChats().includes(chatId)) throw new HttpError(404, "Chat not found");
      return contacts.searchStep(chatId, q, from, older, dense, stopped);
    },

    /** Each paired chat's unread count for a window tab (see ChatStore.unread). */
    unread(reads: Record<string, number>, fallback: number | undefined): Record<string, number> {
      const unread: Record<string, number> = {};
      for (const chatId of pairedChats()) {
        const read = reads[chatId] ?? fallback;
        if (read === undefined) continue;
        const n = contacts.unreadCount(chatId, read, MAX_UNREAD_COUNTED);
        if (n) unread[chatId] = n;
      }
      return unread;
    },

    /** The groups made on phones that this laptop is in, as one window tab sees them. */
    groups(window: { id: string; name: string }): Group[] {
      // Those it left too, read only until deleted.
      return contacts.phoneGroups().flatMap((g) => (g.deleted ? [] : [shownGroup(g, window)]));
    },

    /**
     * A new group of this laptop and its paired `members`, kept by its members as the phones keep theirs: each hears
     * of it over its own paired channel, sealed for it alone. Unpaired devices are left out.
     */
    createGroup(window: { id: string; name: string }, request: { name: string; icon?: string; members: string[] }): Group {
      const others = [...new Set(request.members)].flatMap((id) => {
        const device = id !== self.id ? contacts.byId(id) : undefined;
        return device && !device.unpaired ? [device] : [];
      });
      if (others.length === 0) throw new HttpError(400, "Pick paired devices to make a group with");
      const at = now();
      const members = [self.id, ...others.map((d) => d.id)].slice(0, MAX_GROUP_MEMBERS);
      // Its id is made from this laptop's key, so every member can check who made it and take its removals.
      const { id, creatorKey, creatorSalt } = newSignedGroupId(self.publicKey);
      const group: PhoneGroup = {
        id,
        creatorKey,
        creatorSalt,
        name: request.name.trim().slice(0, MAX_GROUP_NAME_LENGTH) || "New group",
        ...(request.icon && { icon: request.icon }),
        createdBy: self.id,
        createdAt: at,
        updatedAt: at,
        members,
        names: Object.fromEntries([...others.map((d) => [d.id, d.name]), [self.id, window.name]].filter(([id]) => members.includes(id!))),
        left: {},
      };
      contacts.savePhoneGroup(group);
      // As the phones send it: everyone in it counts as just added, so one that left a group by this id comes back.
      for (const device of hearers(phoneGroupChatId(group.id))) tell(device.id, { type: "group", group: toWire(group), added: members });
      ctx.tellWindow((w) => ({ type: "group:updated", group: shownGroup(group, w.device) }));
      return shownGroup(group, window);
    },

    /**
     * This laptop's user renames a group of paired devices, gives it a new icon or adds paired devices to it; every
     * member it reaches hears. Those added see what's said from now on, not what was said before.
     */
    updateGroup(window: { id: string; name: string }, chatId: string, change: { name?: string; icon?: string; addMembers?: string[] }): Group {
      const group = groupOf(chatId);
      if (!group) throw new HttpError(404, "Group not found");
      const added = [...new Set(change.addMembers ?? [])]
        .filter((id) => !group.members.includes(id) && contacts.byId(id) && !contacts.byId(id)!.unpaired)
        .slice(0, MAX_GROUP_MEMBERS - group.members.length);
      if (change.addMembers && added.length === 0) throw new HttpError(400, "Those devices can't be added: pair with them first");
      const left = Object.fromEntries(Object.entries(group.left).filter(([id]) => !added.includes(id)));
      const changed: PhoneGroup = {
        ...group,
        name: change.name ?? group.name,
        ...(change.icon && { icon: change.icon }),
        members: [...group.members, ...added],
        names: { ...group.names, ...Object.fromEntries(added.map((id) => [id, contacts.byId(id)!.name])), [self.id]: window.name },
        left,
        // Later than any change heard so far, even with this laptop's clock behind, so it wins everywhere.
        updatedAt: Math.max(now(), group.updatedAt + 1),
      };
      // When those added joined: a removal of theirs signed before then is an old one replayed.
      if (added.length) changed.addedAt = { ...group.addedAt, ...Object.fromEntries(added.map((id) => [id, changed.updatedAt])) };
      contacts.savePhoneGroup(changed);
      for (const device of hearers(chatId)) tell(device.id, { type: "group", group: toWire(changed), ...(added.length && { added }) });
      ctx.tellWindow((w) => ({ type: "group:updated", group: shownGroup(changed, w.device) }));
      return shownGroup(changed, window);
    },

    /**
     * This laptop leaves a group of paired devices: the others hear, and nothing more goes either way. What was said
     * stays here, read only, until it's deleted (clear). It's remembered as left, so it only comes back if someone
     * adds it again.
     */
    leaveGroup(chatId: string): void {
      const group = groupOf(chatId);
      if (!group) throw new HttpError(404, "Group not found");
      const at = now();
      for (const device of hearers(chatId)) tell(device.id, { type: "group:leave", groupId: group.id, at });
      const left = leaveGroup(group, self.id, at)!;
      contacts.savePhoneGroup(left);
      ctx.tellWindow((w) => ({ type: "group:updated", group: shownGroup(left, w.device) }));
    },

    /**
     * This laptop's user, the group's creator, removes a member: every member it reaches hears, the removed one too,
     * before it's taken out here, and from then on nothing more goes to it. Only the creator can.
     */
    removeFromGroup(chatId: string, member: string): void {
      const group = groupOf(chatId);
      if (!group) throw new HttpError(404, "Group not found");
      if (group.createdBy !== self.id) throw new HttpError(403, "Only whoever made the group can remove someone from it");
      // A group made before ids came from the creator's key: nobody could check a removal, so none is made.
      if (group.creatorKey !== self.publicKey || !group.creatorSalt) {
        throw new HttpError(400, "This group was made before removals were signed, so no one can be removed from it. Make a new group without them");
      }
      // Later than when they last joined and any change heard, even with this laptop's clock behind, or it's refused.
      const at = Math.max(now(), (group.addedAt?.[member] ?? 0) + 1, group.updatedAt + 1);
      const removed = removeMember(group, self.id, member, at);
      if (!removed) throw new HttpError(400, "That device isn't in the group");
      const out: PhoneGroup = { ...removed, removals: [...(group.removals ?? []), { by: self.id, member, at }].slice(-200) };
      const sig = signGroupRemoval(self, group.id, member, at);
      for (const device of hearers(chatId)) tell(device.id, { type: "group:remove", groupId: group.id, member, at, sig, creatorKey: group.creatorKey, creatorSalt: group.creatorSalt });
      contacts.savePhoneGroup(out);
      ctx.tellWindow((w) => ({ type: "group:updated", group: shownGroup(out, w.device) }));
    },

    /** How far each side read each paired chat, with "self" as this window tab's device. */
    reads(window: { id: string }): ChatRead[] {
      return contacts.reads().map((r) => (r.deviceId === "self" ? { ...r, deviceId: window.id } : r));
    },

    askWhere,

    /** News for a paired device of a chat this laptop passes on: waits in the outbox, in order, like the rest. */
    tell(id: string, event: PeerEvent) {
      const device = contacts.byId(id);
      if (device && !device.unpaired) tell(id, event);
    },

    /** News for a paired device that goes now or never; true once it was heard. */
    sendNow(id: string, event: PeerEvent): Promise<boolean> {
      const device = contacts.byId(id);
      return device ? sendNow(device, event, SEND_TIMEOUT_MS) : Promise.resolve(false);
    },

    /** A file a paired device keeps for a chat this laptop passes on: its bytes as they arrive, opened. */
    async fetchFile(device: PairedDevice, id: string, size: number): Promise<Readable> {
      const url = ctx.urlOf(device.id);
      if (!url) throw new Error("Not reachable now");
      const path = routes.peerFile(id);
      const res = await fetch(url + path, { redirect: "error", headers: signFor(device, "GET", path, "") });
      if (!res.ok || !res.body) throw new Error(`Answered ${res.status}`);
      const opened = openStream(keyFor(device), fileLabel(id), size);
      pipeline(Readable.fromWeb(res.body as never), opened).catch((err) => opened.destroy(err));
      return opened;
    },

    close() {
      closed = true;
      clearInterval(retry);
      for (const timer of whereWaiting.values()) clearTimeout(timer);
    },
  };
}
