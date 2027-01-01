import { z } from "zod";

/**
 * LANDrop wire protocol. Shared by every client and the LAN server.
 * Bump PROTOCOL_VERSION on any incompatible change; the server refuses
 * clients that speak a different version instead of misinterpreting them.
 */
export const PROTOCOL_VERSION = 12;
export const DEFAULT_LAN_PORT = 4545;

export const API_PREFIX = "/api/v1";

export const MAX_TEXT_LENGTH = 64 * 1024;
/** Files up to this size are uploaded to the host and stay available; larger ones are streamed live from the sender. */
export const MAX_ATTACHMENT_BYTES = 500 * 1024 * 1024;
/** Folders up to this size are uploaded to the host; bigger ones are shared live from the sender. */
export const MAX_FOLDER_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
/** The most a file streamed between paired devices may be: it's never copied, so far more than any upload. */
export const MAX_STREAM_BYTES = 2 ** 40;
/** The most files one zip of chosen messages may hold: their ids must fit in one download link. */
export const MAX_ZIP_ITEMS = 300;
/**
 * Folders can hold any number of files. This only bounds the size of their list of files (about
 * 130 bytes a file, so millions of files) so one request can't exhaust the host's memory.
 */
export const MAX_FOLDER_LIST_BYTES = 256 * 1024 * 1024;
/**
 * The biggest picture shared through the clipboard. Bigger ones are made smaller first (a picture this size is
 * already some 4000 pixels across); one that still doesn't fit isn't shared, and its sharer is told why.
 */
export const MAX_CLIP_PICTURE_BYTES = 10 * 1024 * 1024;
/** What a shared clipboard picture may be: what every clipboard takes. */
export const CLIP_PICTURE_TYPES = ["image/png", "image/jpeg"] as const;
export type ClipPictureType = (typeof CLIP_PICTURE_TYPES)[number];
/** Longest "/"-separated path of a file inside a shared folder. */
export const MAX_FOLDER_PATH_LENGTH = 1024;
export const MAX_FILE_NAME_LENGTH = 255;
export const MAX_DEVICE_NAME_LENGTH = 64;
/** How many recent messages per chat a device receives when it joins. */
export const HISTORY_LIMIT = 500;
/**
 * A chat read a page at a time, as the Android app reads it (ChatPages.kt): its newest CHAT_FIRST when it's opened
 * (and on joining), CHAT_PAGE more each time the view nears an end, at most CHAT_HELD kept at once.
 */
export const CHAT_FIRST = 150;
export const CHAT_PAGE = 50;
export const CHAT_HELD = 300;
/** Unread counts stop at this ("999+"): counting never reads more of a chat than that. */
export const MAX_UNREAD_COUNTED = 1000;
/** How many messages a history request can say it has (about 5.6 MB of ids); a chat with more asks for everything. */
export const MAX_HISTORY_HAVE = 150_000;
/** At most this many messages, and about HISTORY_PAGE_BYTES of them, in a page of a history. */
export const HISTORY_PAGE = 10_000;
export const HISTORY_PAGE_BYTES = 4 * 1024 * 1024;

// ---------- Devices ----------

/** A device is a chat participant. Its id and secret are created by the client and kept across reloads. */
export interface Device {
  id: string;
  name: string;
  /**
   * The same for every browser on one phone or computer, so lists can show it once. Opaque; set
   * once the host has worked it out, and missing for devices it couldn't (e.g. behind a VPN).
   */
  machine?: string;
}

/** How a route to another LANDrop was learned. Only some are used yet; the rest are kept for later ways of finding each other. */
export type PeerRouteSource = "bonjour" | "remembered" | "gossip" | "qr" | "manual" | "scan" | "inbound" | "bluetooth" | "broadcast" | "direct";

/**
 * Asking the Wi-Fi who runs LANDrop, where Bonjour isn't heard: one UDP broadcast to this port, and every LANDrop
 * that hears it answers the asker with only the port it listens on, nothing about who it is. The asker then checks
 * each address like any other, so a wrong answer leaves nothing behind. Laptops and the Android app both.
 */
export const BROADCAST_PORT = 45454;
export const BROADCAST_ASK = "landrop?1";
/** An answer: this, then the port, like "landrop!1:4545". */
export const BROADCAST_ANSWER = "landrop!1:";
/** What test builds (AirVite Test, the dev app) append to BROADCAST_ASK and BROADCAST_ANSWER, so they never hear real ones. */
export const BROADCAST_TEST_SUFFIX = "-test";
/** This laptop's Bluetooth, for the diagnostics: "unavailable" when there's no helper for it, or it stopped. */
export type BluetoothState = "on" | "off" | "unsupported" | "denied" | "unavailable";
/** Whether another LANDrop can be reached now: "reaching" while trying, after being away or quiet a while. */
export type PeerState = "here" | "reaching" | "away";
/**
 * Why a paired device is away, as far as this one can tell: last reached on another Wi-Fi (or never on this one);
 * heard over Bluetooth just now, so it's nearby, yet this Wi-Fi doesn't connect them; or it was here on this Wi-Fi
 * and stopped answering, as when LANDrop is closed on it or it's asleep.
 */
export type AwayReason = "elsewhere" | "nearby" | "quiet";

/** One address another LANDrop was found at, as this laptop's peer directory keeps it. */
export interface PeerRoute {
  url: string;
  /** The Wi-Fi this laptop was on when it found the route. */
  network: string;
  source: PeerRouteSource;
  /** When it was last heard of at this address. */
  seenAt: number;
  /** When a request to it last actually worked: not the same as being heard of. */
  workedAt?: number;
}

/** Another LANDrop as the Settings diagnostics show it: the one place its addresses are shown. */
export interface PeerDiagnostics {
  id: string;
  name: string;
  paired: boolean;
  /** As the window shows it: "reaching" only once trying has lasted a moment. */
  state: PeerState;
  /** Best first: the last to work, then the last heard of. */
  routes: PeerRoute[];
  lastSeenAt?: number;
  lastReachedAt?: number;
  /** Why the last attempt to reach it failed. */
  lastError?: string;
}

/** POST routes.bluetoothOn: nothing when it was turned on here, or the settings page to open. */
export interface BluetoothOnResponse {
  openSettings?: string;
}

/**
 * A device's connection mode as one short line (Wi-Fi and its name, VPN, hotspot, mobile data, its address), sent as
 * `mode` on routes.health so a paired device can note it in its connection journal. Optional: older apps don't send it.
 */
export const MAX_MODE_CHARS = 160;

/** Something about how this computer (or the chat's device) is connected that likely stops them reaching each other. */
export interface ConnectionBlocker {
  kind: "vpn" | "offline" | "no-address" | "different-network";
  /** Said to the person: what's wrong and what to do. */
  text: string;
  /** A system settings page that fixes it, where there is one. */
  openSettings?: string;
}

/** GET routes.connectionCheck[?deviceId] (host only): what to fix first, before Restore connection is worth running. */
export interface ConnectionCheckResponse {
  /** This computer's mode, as the journal has it. */
  mode: string;
  blockers: ConnectionBlocker[];
}

/** POST routes.restoreConnection { deviceId? } (host only): who came back, and who still can't be reached and why. */
export interface RestoreConnectionResponse {
  back: string[];
  still: { name: string; why: string }[];
}

/** GET routes.peers: what this laptop knows of the other LANDrops and how it reaches them. */
export interface PeersReport {
  network: string;
  /** How long a peer may be silent before a failed check makes it away. */
  graceMs: number;
  /** Bluetooth, which finds paired devices nearby where the Wi-Fi hides them; missing where it isn't built in. */
  bluetooth?: BluetoothState;
  peers: PeerDiagnostics[];
}

/** Another LANDrop (a laptop or the Android app) heard on this Wi-Fi now: it's in the Wi-Fi Lounge too. */
export interface LoungePeer {
  id: string;
  name: string;
  /** When its profile photo was last set, if it has one. */
  avatarAt?: number;
  /** The id its default face is drawn from, when that isn't its own. */
  face?: string;
}

/**
 * routes.guestInvite: the link a guest's QR code holds (`url`, through GUEST_SITE for the guest's pass), the same
 * invite straight to this host for a guest without internet (`direct`), and until when a new guest can join with it.
 */
export interface GuestInvite {
  url: string;
  direct: string;
  until: number;
}
/** Where a guest's QR goes first, for the guest's pass for that host (apps/site /g), before the host's own page. */
export const GUEST_SITE = "https://airvite.vercel.app";
/** How long an invite to the guest page lets a new guest join. */
export const GUEST_INVITE_MS = 10 * 60_000;
/**
 * How long a host keeps an invite's key: past GUEST_INVITE_MS only a guest it already knows (by the pass sealed to it
 * for that invite) may come back with it; anyone new needs a fresh QR.
 */
export const GUEST_RETURN_MS = 30 * 24 * 60 * 60_000;
/**
 * A host's file at least this big may be saved on an iPhone through a plain link (/g/plain/<token>): Safari can't keep
 * a file this size in memory to open it, so it travels UNENCRYPTED on the Wi-Fi, only after the guest says yes. Smaller
 * files, and every other browser, save sealed. Both hosts refuse plain links below it.
 */
export const GUEST_PLAIN_MIN_BYTES = 500 * 1024 * 1024;
/** How long a plain link lasts: it's used once, at once, by the Save that asked for it. */
export const GUEST_PLAIN_MS = 60_000;

/**
 * Share links (guest contract, "Share links"): a read-only bundle of text and files anyone on the Wi-Fi opens from a
 * link or QR, served from the sender's device. How long one can last (null = until stopped), the first being the
 * default; how many files one holds; how many private-link requests may wait at once.
 */
export const SHARE_EXPIRY_MS: readonly (number | null)[] = [24 * 3600_000, 3600_000, 7 * 24 * 3600_000, null];
export const SHARE_MAX_FILES = 500;
export const SHARE_MAX_PENDING = 20;

/** A file in a share link, as the owner's window and the viewer's page see it (never where it is on this computer). */
export interface ShareFile {
  id: string;
  name: string;
  size: number;
  mime: string;
  ratio?: number;
  seconds?: number;
}
/** Where a share link is now: open, stopped by its owner, or past its `until`. */
export type ShareState = "open" | "stopped" | "expired";
/** One browser asking to open a private share link (`who`: its guest pass hash, or a per-connection id without one). */
export interface ShareRequest {
  who: string;
  name: string;
  /** What the browser runs on, as the owner's list shows it ("iPhone", "Mac"…), from its user agent. */
  ua: string;
  state: "pending" | "allowed" | "rejected";
  at: number;
}
/** A share link as the owner's list shows it (routes.shares). */
export interface ShareSummary {
  id: string;
  text: string;
  /** The first file, for the row's small picture and title; `files` = how many there are. */
  first?: ShareFile;
  /** Its first four files, for the list's mosaic (newer hosts; older ones send only `first`). */
  shown?: ShareFile[];
  files: number;
  private: boolean;
  until: number | null;
  createdAt: number;
  stoppedAt?: number;
  state: ShareState;
  /** Distinct browsers that opened it. */
  views: number;
  /** Requests waiting for an answer (private links). */
  pending: number;
}
/**
 * One share link as its own screen shows it (routes.share): everything in it, its requests newest first, and its links
 * (`url` through GUEST_SITE for the guest pass, `direct` straight here for a browser without internet), both undefined
 * while this computer has no Wi-Fi address. The share key is in both, after `#`: only this computer's own window gets them.
 */
export interface ShareDetail extends ShareSummary {
  fileList: ShareFile[];
  requests: ShareRequest[];
  /** How long it was given when made or last changed (one of SHARE_EXPIRY_MS); null = until stopped. */
  lasts: number | null;
  /** Who was shown it ("Opened by"), newest first. */
  viewers: ShareViewer[];
  url?: string;
  direct?: string;
}
/**
 * Someone shown a share link: their name (newer hosts: always, else their browser, "Chrome on Android"; none for views kept
 * before names were on older ones), their browser ("Chrome on Android"; older hosts: what it runs on, "iPhone"…) and when.
 */
export interface ShareViewer {
  who: string;
  name?: string;
  ua: string;
  at?: number;
}
/** routes.shareAccess's body: who can open a live link (guest contract, "Share link editing"). */
export const ShareAccessSchema = z.object({ private: z.boolean() });
/** routes.shareLasts's body: how long a live link lasts, counted from now. */
export const ShareLastsSchema = z.object({ expiry: z.number().nullable().refine((v) => SHARE_EXPIRY_MS.includes(v), "Pick how long the link lasts") });
/** A file for a share link by where it is on this computer (never copied), with what's known of it. */
const SharePickedFileSchema = z.object({
  path: z.string().min(1).max(4096),
  mime: z.string().max(255).optional(),
  ratio: z.number().min(0.1).max(10).optional(),
  seconds: z.number().int().min(0).max(1_000_000).optional(),
});
/** routes.shareAddFiles's body: more files for a live link, put in after the ones it has (guest contract, "Share link editing"). */
export const ShareAddFilesSchema = z.object({ files: z.array(SharePickedFileSchema).min(1, "Pick something to add").max(SHARE_MAX_FILES) });
/** routes.shares POST: files by where they are on this computer (never copied), words, who can open it, how long it lasts. */
export const ShareCreateSchema = z
  .object({
    files: z.array(SharePickedFileSchema).max(SHARE_MAX_FILES),
    text: z.string().max(MAX_TEXT_LENGTH),
    private: z.boolean(),
    expiry: z.number().nullable().refine((v) => SHARE_EXPIRY_MS.includes(v), "Pick how long the link lasts"),
  })
  .refine((s) => s.files.length > 0 || s.text.trim().length > 0, "Add a file or a message");
/** routes.shareAnswer's body: let that browser in, or not. */
export const ShareAnswerSchema = z.object({ who: z.string().regex(/^[A-Za-z0-9_:-]{1,64}$/), allow: z.boolean() });

/**
 * A browser joining as a guest with only a fresh invite (its saved login lost: storage cleared, Safari's 7-day wipe,
 * another browser) while this computer has past guests: is it one of them? `name`: what it'd be called as someone new;
 * `past`: guests not removed and not here now, newest first. It waits until the owner answers.
 */
export interface GuestAsk {
  id: string;
  name: string;
  past: { id: string; name: string; lastSeen: number }[];
}
/** routes.guestAnswer's body: the past guest this browser is (their chat carries on in it), or none for someone new. */
export const GuestAnswerSchema = z.object({ guestId: z.string().regex(/^[0-9a-f]{32}$/).optional() });

/** A device as listed in the directory: every device that has ever joined. */
export interface KnownDevice extends Device {
  /** When the device was last connected (ms since epoch). */
  lastSeen: number;
  /** A paired laptop's: the id its own window draws its default face from, so this one draws the same. */
  face?: string;
  /** When its profile photo was last set, if it has one: fetch it from routes.deviceAvatar. */
  avatarAt?: number;
  /**
   * A device this computer's user paired with: only this computer's own window chats with it, in `pair:<id>`,
   * and only that window is told about it.
   */
  paired?: true;
  /** A paired device that's on this Wi-Fi with LANDrop running now. */
  here?: boolean;
  /** A paired device: here, being tried for more than a moment, or away. */
  state?: PeerState;
  /** A paired device that's away: why, as far as this laptop can tell. */
  awayWhy?: AwayReason;
  /** A paired device one side unpaired: its history stays readable, nothing can be sent. */
  unpaired?: true;
  /** When it was last paired again after an unpairing, so the chat can show where it picked up. */
  repairedAt?: number;
  /** A paired device: when this laptop paired and unpaired with it, oldest first, shown in the chat's history. */
  pairEvents?: PairEvent[];
  /**
   * A paired device: twelve digits from both laptops' keys, the same on both screens unless someone came between them
   * when they paired. This computer's own window only.
   */
  securityCode?: string;
  /** A paired device that's a phone (the Android app), drawn as one; a laptop has none. */
  kind?: "phone";
  /** A paired device that plays streamed files, as it said when last checked: files to it may stay on this computer (Stream). */
  streams?: true;
  /** A paired device that refused a group's news (an older AirVite): it can't be put in groups yet. */
  noGroups?: true;
  /**
   * A paired phone: the browsers on that same phone that joined this computer (found at the phone's address), so
   * Devices lists the phone once, as its app. This computer's own window only.
   */
  browsers?: string[];
  /**
   * A paired device this computer asked for its copy of the chat: how much has come, and no total while it's still
   * waiting for an answer. This computer's own window only.
   */
  historyAsked?: { got: number; total?: number };
  /**
   * A browser guest this computer hosts (its chat is `guest:<id>`): `here` while their page is open. This computer's
   * own window only.
   */
  guest?: true;
  /** A guest this computer's user removed: their chat stays until it's cleared, nothing reaches them. */
  removed?: true;
}

/**
 * A pairing starting or ending, or a request for chat history, as the chat shows it among the messages.
 * A history request is one event at the time it was asked, whose kind follows it as it's answered:
 * asked (this laptop asked), then allowed, restored, empty or declined; asked-by (the other one asked), then sent or refused.
 */
export interface PairEvent {
  kind:
    | "paired"
    | "unpaired"
    | "history-asked"
    | "history-allowed"
    | "history-restored"
    | "history-empty"
    | "history-declined"
    | "history-asked-by"
    | "history-sent"
    | "history-refused"
    | "group-removed";
  at: number;
  /** History only: messages restored (asked) or sent (gave). */
  count?: number;
  /** "group-removed" only: who removed whom, by name ("You" for this computer). */
  by?: string;
  member?: string;
}

/** Profile photos are small squares made in the browser; anything bigger is refused. */
export const MAX_AVATAR_BYTES = 512 * 1024;

/**
 * A Wi-Fi this computer has kept a history for, as its own window lists them: its name (the Wi-Fi's name when the
 * computer could read it, else its router's address), the router's address to tell two of the same name apart, and
 * when this computer was last on it.
 */
export interface WifiNetwork {
  id: string;
  name: string;
  address?: string;
  lastUsed: number;
}

/** Something else on the host's network (a phone, TV, the router) that isn't using LANDrop. */
export interface NetworkDevice {
  address: string;
  /** Only when the device or the router gives one out; many phones don't. */
  name?: string;
  /** A best guess from its name and hardware address; absent when there's nothing to go on. */
  kind?: NetworkDeviceKind;
  /** Set when this device is itself running LANDrop: one to pair with. `id` comes from its announcement. */
  landrop?: { name: string; url: string; id?: string; avatarAt?: number; face?: string };
}

export type NetworkDeviceKind = "router" | "phone" | "computer";

const DeviceNameSchema = z.string().trim().min(1).max(MAX_DEVICE_NAME_LENGTH);

// ---------- Chats ----------

/** The chat every device is in ("LANDrop group"). Groups of chosen devices are `Group`s. */
export const GROUP_CHAT_ID = "group";

/** A private chat between two devices has one id, whichever of them asks for it. */
export function privateChatId(a: string, b: string): string {
  const [first, second] = [a, b].sort();
  return `dm:${first}:${second}`;
}

/** The chat with a paired device: one per device, named after it, on every Wi-Fi. */
export function pairChatId(deviceId: string): string {
  return `pair:${deviceId}`;
}

export function isPairChat(chatId: string): boolean {
  return /^pair:[0-9a-f]{32}$/.test(chatId);
}

/**
 * The chat with yourself: notes, links and files you keep for yourself. It stays on this device; nothing in it is
 * sent anywhere.
 */
export const MINE_CHAT_ID = "mine";

/**
 * A group made on a paired phone that this computer is in, as its own window names it. Phones call it `grp:<hex>`
 * between themselves, the same form as this computer's own groups, so here it's kept apart as `pgrp:<hex>`: news
 * from a phone can never land in one of this computer's own groups, whatever id it names.
 */
export const phoneGroupChatId = (groupId: string) => `p${groupId}`;
export const isPhoneGroupChat = (chatId: string) => /^pgrp:[0-9a-f]{32}$/.test(chatId);

/**
 * The chat with a browser guest this computer hosts (its page at /g, packages/protocol/src/guest-crypto.ts): one per
 * guest, as the Android app names it.
 */
export const guestChatId = (guestId: string) => `guest:${guestId}`;
export const isGuestChat = (chatId: string) => /^guest:[0-9a-f]{32}$/.test(chatId);

/**
 * A chat only this computer's own window has: with one paired device, a group made on paired phones, with yourself, or
 * with a browser guest it hosts.
 */
export const isPairedChat = (chatId: string) => isPairChat(chatId) || isPhoneGroupChat(chatId) || chatId === MINE_CHAT_ID || isGuestChat(chatId);

/** "everyone" for the group, the two device ids for a private chat, undefined for anything malformed. */
export function chatMembers(chatId: string): "everyone" | [string, string] | undefined {
  if (chatId === GROUP_CHAT_ID) return "everyone";
  const match = /^dm:([0-9a-f]{32}):([0-9a-f]{32})$/.exec(chatId);
  return match && match[1] < match[2] ? [match[1], match[2]] : undefined;
}

/** A group's id is also its chat id. Its members aren't in the id: only the host knows them. */
export const isGroupId = (id: string) => /^grp:[0-9a-f]{32}$/.test(id);

const ChatIdSchema = z.string().refine((id) => chatMembers(id) !== undefined || isGroupId(id) || isPairedChat(id), "Unknown chat");

// ---------- Groups ----------

export const MAX_GROUP_NAME_LENGTH = 64;
export const MAX_GROUP_MEMBERS = 32;

/** A chat between chosen devices. Only its members see it, its messages and its files. */
export interface Group {
  id: string;
  name: string;
  /** Its picture: one of the drawn group icons, by id. Unset, or one this version doesn't know, shows the default. */
  icon?: string;
  /** Device ids, including whoever created it. */
  members: string[];
  createdBy: string;
  createdAt: number;
  /** A group made on paired phones: names its members passed on, for those this computer isn't paired with. */
  names?: Record<string, string>;
  /** A group of paired devices this computer left: its chat stays, read only, until it's deleted. */
  left?: boolean;
  /** Left because its creator removed this computer: their name, for "<name> removed you". */
  removedBy?: string;
  /** A group of paired devices: who its creator removed and when, oldest first, shown among the messages. */
  events?: PairEvent[];
}

const DeviceIdSchema = z.string().regex(/^[0-9a-f]{32}$/);
const GroupNameSchema = z.string().trim().min(1).max(MAX_GROUP_NAME_LENGTH);
const GroupIconSchema = z.string().regex(/^[a-z-]{1,32}$/);

/**
 * The creator joins automatically; `members` are the others. `paired`: a group of this computer's paired devices,
 * kept by its members with no host, as phones make them, rather than one this computer hosts for its browsers.
 */
export const CreateGroupRequestSchema = z.object({
  name: GroupNameSchema,
  icon: GroupIconSchema.optional(),
  members: z.array(DeviceIdSchema).min(1).max(MAX_GROUP_MEMBERS - 1),
  paired: z.literal(true).optional(),
});
export type CreateGroupRequest = z.input<typeof CreateGroupRequestSchema>;

/** Any member can rename a group, change its icon or add devices to it. */
export const UpdateGroupRequestSchema = z
  .object({ name: GroupNameSchema.optional(), icon: GroupIconSchema.optional(), addMembers: z.array(DeviceIdSchema).min(1).max(MAX_GROUP_MEMBERS).optional() })
  .refine((r) => r.name !== undefined || r.icon !== undefined || r.addMembers !== undefined, "Nothing to change");
export type UpdateGroupRequest = z.input<typeof UpdateGroupRequestSchema>;
/** A group of paired devices' creator removes one of its members. */
export const RemoveGroupMemberRequestSchema = z.object({ member: DeviceIdSchema });

// ---------- Chat details everyone in a chat shares ----------

/** The host says these devices are one phone or computer (its browsers), when LANDrop can't tell on its own. */
export const MergeDevicesRequestSchema = z.object({ deviceIds: z.array(z.string().min(1).max(64)).min(2).max(MAX_GROUP_MEMBERS) });
export type MergeDevicesRequest = z.input<typeof MergeDevicesRequestSchema>;

export const NotificationsReadRequestSchema = z.object({ upTo: z.number().int().nonnegative() });

/** The host's own name for something on the Wi-Fi that isn't on LANDrop; an empty name clears it. */
export const RenameNetworkDeviceRequestSchema = z.object({ address: z.string().max(45), name: z.string().trim().max(MAX_DEVICE_NAME_LENGTH) });
export type RenameNetworkDeviceRequest = z.input<typeof RenameNetworkDeviceRequestSchema>;

// ---------- Pairing ----------

/** A device's public key: an uncompressed P-256 point, base64url. Its id is derived from it. */
const PublicKeySchema = z.string().regex(/^[A-Za-z0-9_-]{87}$/);
const PairNameSchema = z.string().trim().min(1).max(60);
/**
 * How Pair confirms, on this laptop. "ask" (the default) is AirDrop's way: the other person accepts and that's it, and
 * either can check the security code later. Between laptops it travels as "compare" with `ask` set, so a LANDrop that
 * doesn't know it still pairs.
 */
export type PairMode = "ask" | "compare" | "type";

/**
 * The first step of pairing, from the device whose user tapped Pair. `v` is its protocol version: the other side
 * refuses an older one with a message saying to update. `port` is where it listens; the address is where the
 * request comes from.
 */
export const PairStartSchema = z.object({
  requestId: z.string().uuid(),
  fromId: DeviceIdSchema,
  name: PairNameSchema,
  publicKey: PublicKeySchema,
  v: z.number().int(),
  mode: z.enum(["compare", "type"]),
  /** No code to check: the asked person only accepts. Older LANDrops ignore it and show the digits. */
  ask: z.literal(true).optional(),
  port: z.number().int().min(1).max(65535),
  /** Sent by the Android app, so the chat shows a phone; a laptop sends nothing. */
  kind: z.literal("phone").optional(),
});
export type PairStart = z.infer<typeof PairStartSchema>;

/**
 * The asked device's answer once its user taps Allow: its key and a commitment to its random value, sent before it
 * sees the asker's, so neither side can steer the 6 digits.
 */
export const PairCommitSchema = z.object({
  requestId: z.string().uuid(),
  fromId: DeviceIdSchema,
  name: PairNameSchema,
  publicKey: PublicKeySchema,
  commitment: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  /** Sent by the Android app, so the chat shows a phone; a laptop sends nothing. */
  kind: z.literal("phone").optional(),
});
export type PairCommit = z.infer<typeof PairCommitSchema>;

/** A side's random value, revealed in turn: the asker's first, then the asked device's, checked against its commitment. */
export const PairRevealSchema = z.object({ requestId: z.string().uuid(), nonce: z.string().regex(/^[A-Za-z0-9_-]{22}$/) });
export type PairReveal = z.infer<typeof PairRevealSchema>;

/** Rounds in proving a typed code: one per bit of a 6-digit code (999999 fits in 20 bits). */
export const PASSKEY_ROUNDS = 20;

/** The typing side's commitment to one bit of the code it was given, sent before it sees the other side's. */
export const PairPasskeyCommitSchema = z.object({
  requestId: z.string().uuid(),
  round: z.number().int().min(0).max(PASSKEY_ROUNDS - 1),
  commitment: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export type PairPasskeyCommit = z.infer<typeof PairPasskeyCommitSchema>;

/** The typing side's random value for one round, revealed once it has the other side's commitment. */
export const PairPasskeyRevealSchema = z.object({
  requestId: z.string().uuid(),
  round: z.number().int().min(0).max(PASSKEY_ROUNDS - 1),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
});
export type PairPasskeyReveal = z.infer<typeof PairPasskeyRevealSchema>;

/** The showing side's answer to a commitment: its own, for the same round, before it sees the typing side's value. */
export const PairPasskeyCommittedSchema = z.object({ commitment: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

/** The showing side's answer to a reveal: its own value if the bit matched, or that the code was wrong. */
export const PairPasskeyAnswerSchema = z.union([
  z.object({ nonce: z.string().regex(/^[A-Za-z0-9_-]{22}$/) }),
  z.object({ wrong: z.literal(true), triesLeft: z.number().int().min(0) }),
]);

/** Whether this side's person confirmed the digits. Both must say ok before either keeps the other. */
export const PairConfirmSchema = z.object({ requestId: z.string().uuid(), ok: z.boolean() });
export type PairConfirm = z.infer<typeof PairConfirmSchema>;

/** Stops a pairing: from this computer's window (cancelled), or from the other LANDrop, saying why it stopped there. */
export const PairCancelSchema = z.object({
  requestId: z.string().uuid(),
  reason: z.enum(["declined", "mismatch", "tries", "expired", "cancelled"]).optional(),
});

/** From this computer's own window: pair with the LANDrop device that announced `deviceId`. */
/** Without a mode, the one chosen in Settings (pairMode). */
export const PairStartRequestSchema = z.object({ deviceId: DeviceIdSchema, mode: z.enum(["ask", "compare", "type"]).optional() });
/** From this computer's own window, about a pairing in progress: Allow or Decline, then the digits matched or typed. */
export const PairAnswerRequestSchema = z.object({
  requestId: z.string().uuid(),
  allow: z.boolean().optional(),
  match: z.boolean().optional(),
  digits: z.string().regex(/^[0-9]{6}$/).optional(),
});
const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
/**
 * Settings → Storage → Keep at most: how much of the files received from others this device keeps, in bytes (500 MiB,
 * 1 GiB, 5 GiB), smallest first; 0 is no limit. Only photos, videos and zip files count (countsTowardStorageCap). When
 * a new one would go over, the oldest are removed first; one bigger than the whole limit isn't kept.
 */
export const STORAGE_CAP_CHOICES = [524_288_000, 1_073_741_824, 5_368_709_120, 0] as const;
export type StorageCap = (typeof STORAGE_CAP_CHOICES)[number];
/** 1 GB. */
export const DEFAULT_STORAGE_CAP_BYTES: StorageCap = 1_073_741_824;
/** A storage limit in words: "500 MB", "1 GB", "No limit". */
export const storageCapLabel = (cap: number) => (cap === 0 ? "No limit" : cap >= GiB ? `${cap / GiB} GB` : `${Math.round(cap / MiB)} MB`);
/** Whether a file counts toward the storage limit: photos, videos and zip files. Voice notes and other files don't. */
export const countsTowardStorageCap = (file: { mimeType: string; name: string }) =>
  /^(image|video)\//i.test(file.mimeType) || /^application\/(x-)?zip$/i.test(file.mimeType) || /\.zip$/i.test(file.name);

/** The host's own settings, changed from its window. */
export const PairedSettingsSchema = z.object({
  /** No longer a setting: paired chats always show every message, whichever Wi-Fi it was sent on. Accepted and ignored for older windows. */
  pairedHistory: z.enum(["everywhere", "perWifi"]).optional(),
  /** How Pair confirms: the other person accepts (the default), typing the code shown on the other laptop, or comparing codes on both. */
  pairMode: z.enum(["ask", "compare", "type"]),
  /** Auto-clean: the Wi-Fi Lounge's messages and files go after this many days (LOUNGE_CLEAN_DAYS); 0 keeps them. */
  loungeClean: z.union([z.literal(0), z.literal(1), z.literal(7), z.literal(30)]),
  /**
   * Remove old files: files others sent more than this many days ago go from this computer only (FILES_CLEAN_DAYS),
   * their messages staying as "Removed to save space"; 0 keeps them. As the phone's own setting.
   */
  filesClean: z.union([z.literal(0), z.literal(30), z.literal(90), z.literal(180)]),
  /** Settings → Storage → Keep at most: one of STORAGE_CAP_CHOICES, in bytes; 0 is no limit. Unset means the default. */
  storageCap: z.union([z.literal(STORAGE_CAP_CHOICES[0]), z.literal(STORAGE_CAP_CHOICES[1]), z.literal(STORAGE_CAP_CHOICES[2]), z.literal(STORAGE_CAP_CHOICES[3])]).optional(),
  /**
   * Settings → Storage → Thumbnails: "keep" them on this computer (at most THUMB_CACHE_BYTES, the least recently seen
   * let go first), or "fresh", made from each file every time it's shown. Unset until chosen: a chat's info asks once.
   */
  thumbCache: z.enum(["keep", "fresh"]).optional(),
  /**
   * Settings → Wi-Fi Lounge: whether this computer has the Lounge at all, for everyone joined to it (its window,
   * browsers, guests) and for the other LANDrops here. Off until its owner turns it on. Unset from an older host, which always has it.
   */
  lounge: z.boolean().optional(),
});
/** At most this much of thumbnails is kept on the host (Settings → Storage → Thumbnails). */
export const THUMB_CACHE_BYTES = 250 * 1024 * 1024;
export type PairedSettings = z.infer<typeof PairedSettingsSchema>;
export const HistoryAskRequestSchema = z.object({ wantFiles: z.boolean() });
export const HistoryAnswerRequestSchema = z.object({ requestId: z.string().uuid(), allowed: z.boolean() });

/** The quick reactions offered first, in order, on every platform; ➕ opens the full picker. */
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢"] as const;
/** At most this many UTF-16 units in a reaction's emoji (one grapheme: the longest family or flag sequences fit). */
export const MAX_REACTION_LENGTH = 32;
const graphemes = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined;
/**
 * Whether `s` is one emoji a reaction may be: a single grapheme of at most MAX_REACTION_LENGTH UTF-16 units that holds
 * an Extended_Pictographic code point, or is a flag (two regional indicators) or a keycap (0–9, # or * then U+20E3).
 */
export function isReactionEmoji(s: string): boolean {
  // A joiner at either end joins nothing: not an emoji, though it can stay one grapheme.
  if (!s || s.length > MAX_REACTION_LENGTH || s.startsWith("\u200D") || s.endsWith("\u200D")) return false;
  if (graphemes) {
    let n = 0;
    for (const _ of graphemes.segment(s)) if (++n > 1) return false;
  }
  return /\p{Extended_Pictographic}/u.test(s) || /^[\u{1F1E6}-\u{1F1FF}]{2}$/u.test(s) || /^[0-9#*]\uFE0F?\u20E3$/u.test(s);
}
export const ReactionEmojiSchema = z.string().max(MAX_REACTION_LENGTH).refine(isReactionEmoji, "Not one emoji");
/** POST routes.messageReact: this device's reaction to a message, replacing any it had; null takes it back. */
export const ReactRequestSchema = z.object({ emoji: ReactionEmojiSchema.nullable() });
export type ReactRequest = z.infer<typeof ReactRequestSchema>;

export const MAX_LOUNGE_NAME_LENGTH = 40;

/**
 * A file shared in the Wi-Fi Lounge, as its card travels. Only the card: the bytes stay on the LANDrop that holds them
 * (`holder`, its id) and each LANDrop fetches them from routes.loungeFile when someone there asks, so nothing lands on
 * anyone's disk unasked. Where to reach the holder is never taken from the card, only from the LANDrops found here.
 */
/**
 * A photo's or video's small preview, made by its sender: a JPEG of 160 to 360 pixels a side, as a data URL. It comes
 * from other devices, so it's only ever drawn as a picture, and only this shape is taken.
 */
export const MAX_THUMB_LENGTH = 16_000;
/** A photo or video: what gets a small preview, drawn until the file itself is here. */
export function isMedia(mimeType: string): boolean {
  return mimeType.startsWith("image/") || mimeType.startsWith("video/");
}
export const ThumbSchema = z.string().max(MAX_THUMB_LENGTH).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/);
/** A streamed file's preview, as the phones make it: larger and sharper (about 480 pixels), as it stands in for the file until it's played. */
export const MAX_STREAM_THUMB_LENGTH = 120_000;
export const StreamThumbSchema = z.string().max(MAX_STREAM_THUMB_LENGTH).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/);

export const LoungeFileSchema = z.object({
  name: z.string().min(1).max(MAX_FILE_NAME_LENGTH),
  size: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  mimeType: z.string().max(255),
  holder: z.string().min(1).max(64),
  /** Its bytes' checksum, when the holder knows it: a fetched copy is only kept if it matches. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** When its sender stops offering it: set by AirVite before 0.2.27, and by older LANDrops; none now, until they stop. */
  expiresAt: z.number().int().positive().optional(),
  /** A photo's or video's small preview, so it shows before it's fetched. */
  thumb: ThumbSchema.optional(),
});
export type LoungeFile = z.infer<typeof LoungeFileSchema>;

/**
 * A Wi-Fi Lounge message as LANDrops pass it to one another. The Lounge belongs to no one: each LANDrop keeps its own
 * copy and sends what's said on it to the others it finds, which keep theirs. Words, or a file's card. Never sealed:
 * anyone on the Wi-Fi can read the Lounge. Signed (`key`, `sig`) by LANDrops from 0.2.23 on: a phone signs its own, a
 * laptop its own windows' and its guests'. The signature binds what the card says (see loungeSignedBytes in
 * pair-crypto.ts, not its senderName or reply's quote) to the signer's key, and only that signer may change or delete
 * it afterwards. A sender's name is still only what it says it is; an unsigned card is an older LANDrop's.
 */
export const LoungeMessageSchema = z.object({
  id: z.string().uuid(),
  senderId: z.string().min(1).max(64),
  senderName: z.string().trim().min(1).max(MAX_DEVICE_NAME_LENGTH),
  createdAt: z.number().int().positive(),
  text: z.string().min(1).max(MAX_TEXT_LENGTH).optional(),
  file: LoungeFileSchema.optional(),
  /** Its sender stopped sharing the file: a LANDrop that hasn't fetched it yet won't. */
  stopped: z.literal(true).optional(),
  replyTo: z
    .object({ id: z.string().max(64), senderId: z.string().max(64).optional(), senderName: z.string().max(MAX_DEVICE_NAME_LENGTH), preview: z.string().max(200) })
    .optional(),
  /** Its sender changed the text, last at this time: a LANDrop that has it takes the newer words. */
  editedAt: z.number().int().positive().optional(),
  /**
   * Its sender deleted it for everyone, at `editedAt`. Only kept when signed by whoever signed the message. It also
   * carries `text` LOUNGE_DELETED_TEXT, so a LANDrop from before this shows it as an edit rather than refusing the card.
   */
  deleted: z.literal(true).optional(),
  /** The signer's public key (uncompressed P-256, base64url); its id is deviceIdOf(key). */
  key: PublicKeySchema.optional(),
  /** ECDSA P-256 SHA-256 over loungeSignedBytes, r‖s, base64url. */
  sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/).optional(),
}).refine((m) => !!m.text !== !!m.file, "Words or a file");
export type LoungeMessage = z.infer<typeof LoungeMessageSchema>;
/**
 * A reaction to a Wi-Fi Lounge message, carried with the Lounge's messages (LoungeMessagesSchema `reactions`): `by` is
 * the reacting LANDrop's id (its senderId in the Lounge; a browser's device id for one joined on a laptop), `emoji` one
 * emoji, or null (or missing) when they took theirs back, `at` their time: the newest per (messageId, by) wins. Like who
 * saw what, not signed: anyone on the Wi-Fi can read the Lounge, so a name is only what the receiver knows of `by`, and
 * one claiming to be the receiver itself is refused. `name` is said by laptops only and may be ignored.
 */
export const LoungeReactionSchema = z.object({
  messageId: z.string().uuid(),
  by: z.string().min(1).max(64),
  emoji: ReactionEmojiSchema.nullable().optional(),
  at: z.number().int().nonnegative(),
  name: z.string().trim().min(1).max(MAX_DEVICE_NAME_LENGTH).optional().catch(undefined),
});
export type LoungeReaction = z.infer<typeof LoungeReactionSchema>;
/**
 * Lounge messages said on the LANDrop sending them, or kept there (a catch-up answer), and reactions to Lounge messages
 * (LoungeReactionSchema), which go the same way: POSTed to routes.lounge to every LANDrop found here (a body of
 * reactions alone has `messages: []`), given with a catch-up (GET with &reactions=1) for the messages it gives, and to a
 * follower of routes.loungeLive that asked with ?reactions=1 as `event: reactions` (data: this object's `reactions`).
 * Older LANDrops drop the unknown `reactions` key, so a body of reactions alone is nothing to them. Each reaction is read
 * alone: one that can't be is skipped, not the rest.
 */
export const LoungeMessagesSchema = z.object({ messages: z.array(LoungeMessageSchema).max(200), reactions: z.array(z.unknown()).max(200).optional() });
/**
 * Who has seen a Wi-Fi Lounge message: a LANDrop whose person had it on screen tells the others, and the sender's
 * LANDrop keeps who and when for its Message info. Only ever for the Lounge, which anyone on the Wi-Fi can read; never
 * for a private chat. Not signed, like the Lounge itself: a viewer's name is only what it says it is. A LANDrop from
 * before this doesn't have routes.loungeSeen, and nothing else changes for it.
 */
export const LoungeSeenSchema = z.object({
  seen: z
    .array(
      z.object({
        messageId: z.string().uuid(),
        viewerId: z.string().min(1).max(64),
        viewerName: z.string().trim().min(1).max(MAX_DEVICE_NAME_LENGTH),
        at: z.number().int().positive(),
      }),
    )
    .max(200),
});
export type LoungeSeen = z.infer<typeof LoungeSeenSchema>;

/** How far back a LANDrop catches up on the Lounge when it finds another. */
export const LOUNGE_CATCH_UP_MS = 7 * 86_400_000;
/** How long after saying it a sender may still delete a Lounge message for everyone (checked where it's offered). */
export const DELETE_FOR_EVERYONE_MS = 2 * 24 * 60 * 60 * 1000;
/** How long a message deleted for me waits in its chat's Deleted for me, to be put back, before it goes for good. */
export const TRASH_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** What a Lounge message deleted for everyone says on the wire, for LANDrops from before deleting for everyone. */
export const LOUNGE_DELETED_TEXT = "This message was deleted";
/** How long a file shared in the Lounge stayed offered before files were shared until their sender stops (0.2.27). */
export const LOUNGE_FILE_DEFAULT_MS = 86_400_000;
/**
 * A voice note in the Lounge is fetched as soon as its card arrives, like a message, rather than on a tap: small audio,
 * up to this size. Everything else still waits to be asked for.
 */
export const LOUNGE_AUDIO_AT_ONCE_BYTES = 10 * 1024 * 1024;
export const fetchedAtOnce = (file: { mimeType: string; size: number }) => file.mimeType.startsWith("audio/") && file.size <= LOUNGE_AUDIO_AT_ONCE_BYTES;
/** What the Lounge's auto-clean can be set to, in days; 0 keeps everything. */
export const LOUNGE_CLEAN_DAYS = [0, 1, 7, 30] as const;
/** What Remove old files can be set to, in days; 0 keeps everything. */
export const FILES_CLEAN_DAYS = [0, 30, 90, 180] as const;

/** What the members of a chat share: its one pinned message and, for the LANDrop group, its name. */
export interface ChatMeta {
  chatId: string;
  pinnedMessageId?: string;
  /** Only the LANDrop group has one; other groups are renamed through their own route. */
  name?: string;
}

/** Pin a message (or `null` to unpin), or name the LANDrop group (or `null` for its default name). */
export const UpdateChatMetaRequestSchema = z
  .object({
    pinnedMessageId: z.string().min(1).max(64).nullable().optional(),
    name: z.string().trim().max(MAX_LOUNGE_NAME_LENGTH).nullable().optional(),
  })
  .refine((r) => r.pinnedMessageId !== undefined || r.name !== undefined, "Nothing to change");
export type UpdateChatMetaRequest = z.input<typeof UpdateChatMetaRequestSchema>;

// ---------- Feedback ----------

export const FEEDBACK_KINDS = ["problem", "idea", "other"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
/** Which part of LANDrop it is about, picked from a list so people type less. */
export const FEEDBACK_AREAS = ["joining", "sending", "chat", "folders", "install", "other"] as const;
export type FeedbackArea = (typeof FEEDBACK_AREAS)[number];
export const FEEDBACK_FREQUENCIES = ["always", "sometimes", "once"] as const;
export type FeedbackFrequency = (typeof FEEDBACK_FREQUENCIES)[number];
/** What went wrong, ticked from a list (problems only). */
export const FEEDBACK_TAGS = ["wont-connect", "slow", "froze", "failed", "confusing", "looks-wrong"] as const;
export type FeedbackTag = (typeof FEEDBACK_TAGS)[number];
export const MAX_FEEDBACK_LENGTH = 2000;

/**
 * The device details shown to the person before they send, and sent with the feedback: the kind of device, its system, the
 * browser, screen size and language. Never a name, an address or anything about the network.
 */
export const FeedbackDeviceSchema = z.object({
  device: z.string().trim().max(40).optional(),
  os: z.string().trim().max(40).optional(),
  browser: z.string().trim().max(40).optional(),
  screen: z.string().trim().max(16).optional(),
  language: z.string().trim().max(16).optional(),
});
export type FeedbackDevice = z.infer<typeof FeedbackDeviceSchema>;

/**
 * What someone fills in at Settings → Send feedback: mostly choices, and a few words only if they want. The host passes it
 * on to the developer; nothing else leaves with it. Either some ticks or a few words are needed, so it is never empty.
 */
export const FeedbackRequestSchema = z
  .object({
    kind: z.enum(FEEDBACK_KINDS),
    area: z.enum(FEEDBACK_AREAS).optional(),
    frequency: z.enum(FEEDBACK_FREQUENCIES).optional(),
    tags: z.array(z.enum(FEEDBACK_TAGS)).max(FEEDBACK_TAGS.length).optional(),
    message: z.string().trim().max(MAX_FEEDBACK_LENGTH).optional(),
    device: FeedbackDeviceSchema.optional(),
    email: z.string().trim().email("That email does not look right").max(120).optional().or(z.literal("").transform(() => undefined)),
  })
  .refine((f) => (f.message?.length ?? 0) >= 3 || (f.tags?.length ?? 0) > 0, "Tick what happened or write a few words");
export type FeedbackRequest = z.input<typeof FeedbackRequestSchema>;
export type Feedback = z.output<typeof FeedbackRequestSchema>;

// ---------- Read receipts ----------

/** A device has read a chat up to `upTo`: every message created at or before it. */
export interface ChatRead {
  chatId: string;
  deviceId: string;
  upTo: number;
}

export const MarkReadRequestSchema = z.object({ upTo: z.number().int().nonnegative() });
export type MarkReadRequest = z.input<typeof MarkReadRequestSchema>;

/**
 * A page of one chat, oldest first: the messages just before `before`, just after `after`, or around `around` (that
 * message in the middle), each a message id; with none, its newest. `older`/`newer`: whether there's more that way.
 */
export interface ChatPage {
  messages: Message[];
  older: boolean;
  newer: boolean;
}
export const ChatPageQuerySchema = z.object({
  before: z.string().min(1).max(200).optional(),
  after: z.string().min(1).max(200).optional(),
  around: z.string().min(1).max(200).optional(),
  /** Only this album's messages, oldest first (after `after`): a big album read whole on its own when it's opened. */
  album: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(CHAT_HELD).default(CHAT_PAGE),
});
export type ChatPageQuery = z.input<typeof ChatPageQuerySchema>;

/** Search in a chat counts its matches up to this, shown as "999+" past it, as the Android app's SEARCH_CAP. */
export const SEARCH_CAP = 1000;
/** A message found by search in a chat, and where it sits there (its time, then its row), to step on from. */
export interface SearchHit {
  id: string;
  at: number;
  row: number;
}
/** How many of a chat's messages match `q`, counted up to SEARCH_CAP. */
export interface ChatSearchCount {
  count: number;
}
export const ChatSearchQuerySchema = z.object({ q: z.string().trim().min(1).max(500) });
export type ChatSearchQuery = z.input<typeof ChatSearchQuerySchema>;
/** The next match older (or newer) than `at`/`row`, or the newest with neither; `dense`: SEARCH_CAP or more match. */
export interface ChatSearchStep {
  hit: SearchHit | null;
}
export const ChatSearchStepQuerySchema = ChatSearchQuerySchema.extend({
  at: z.coerce.number().int().optional(),
  row: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  older: z.stringbool().default(true),
  dense: z.stringbool().default(false),
});
export type ChatSearchStepQuery = z.input<typeof ChatSearchStepQuerySchema>;

/**
 * How many messages from others are unread in each of this device's chats, counted up to MAX_UNREAD_COUNTED. `reads`
 * is how far this device has read each chat, `fallback` for those it hasn't (none: not unread at all).
 */
export const ChatUnreadRequestSchema = z.object({
  reads: z.record(z.string().max(200), z.number().nonnegative()),
  fallback: z.number().nonnegative().optional(),
});
export type ChatUnreadRequest = z.input<typeof ChatUnreadRequestSchema>;
export interface ChatUnread {
  unread: Record<string, number>;
}

/** What a chat holds, as its info shows it: messages (deleted ones left out), photos, videos, other files and links. */
export interface ChatCounts {
  messages: number;
  photos: number;
  videos: number;
  files: number;
  links: number;
}

/** A chat info's lists, as the phones': Media (photos and videos), Files (every other file) and Links. */
export const SHARED_TABS = ["media", "files", "links"] as const;
export type SharedTab = (typeof SHARED_TABS)[number];
/** How many of a chat info's list come at a time, as the Android app's first screenful. */
export const SHARED_PAGE = 60;

/**
 * A page of a chat info's list, newest first: those just before `before` (a message id), or its newest. Its counts come
 * kept by the host, never counted when asked, so the info opens as quickly for 2 million messages as for 2.
 */
export interface SharedPage {
  counts: ChatCounts;
  messages: Message[];
  older: boolean;
}
export const SharedQuerySchema = z.object({
  tab: z.enum(SHARED_TABS).default("media"),
  before: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(CHAT_HELD).default(SHARED_PAGE),
});
export type SharedQuery = z.input<typeof SharedQuerySchema>;

/** A link in a message, as the Android app finds them: http(s) or a bare "www.", without trailing punctuation. */
export const LINK_PATTERN = /(https?:\/\/|www\.)[^\s<>"]+[^\s<>".,;:!?)\]]/g;
/** How many links a message's words hold (see LINK_PATTERN): what the host keeps for a chat's Links. */
export const linkCount = (text: string | null | undefined) => (text ? (text.match(LINK_PATTERN)?.length ?? 0) : 0);

/** Who has read one message, and when they first did. */
export interface MessageInfo {
  /** `at` is left out where only that it was read is known (a paired device says how far, not when). */
  reads: { deviceId: string; at?: number }[];
  /**
   * Who copied it, how many times, and when last: only for its sender, and never in the Wi-Fi Lounge, which anyone can
   * read, or the chat with yourself.
   */
  copies?: { deviceId: string; count: number; last: number }[];
  /**
   * The Wi-Fi Lounge: who on other LANDrops had it on screen, and when first. Only for its sender; anyone on this
   * LANDrop who read it is in `reads`.
   */
  seen?: { id: string; name: string; at: number }[];
}

// ---------- Messages ----------

/**
 * "live": never uploaded; the host fetches each requested byte range from the sender's open tab,
 * so it is only available while that tab is connected.
 * "offline": a live file whose sender left. It stays in the chat, unreadable, until they share it again.
 * "remote": a Wi-Fi Lounge file kept on its sender's LANDrop: fetched here when someone asks (then "uploading" while it
 * comes, and "ready"). Asked for while its sender is away, it's `wanted` and comes by itself once they're back.
 */
export type AttachmentStatus = "uploading" | "ready" | "failed" | "live" | "offline" | "remote";

/**
 * Readable now: stored on the host, or live from a sender who is still connected. A folder is
 * readable while it uploads too: its sender serves it meanwhile, so it opens the moment it's sent.
 */
export const isAvailable = (attachment: Pick<Attachment, "status" | "folder">) =>
  attachment.status === "ready" || attachment.status === "live" || (!!attachment.folder && attachment.status === "uploading");

export interface Attachment {
  name: string;
  size: number;
  mimeType: string;
  status: AttachmentStatus;
  /** Set once the sender's checksum matched what the host received. */
  sha256?: string;
  /**
   * A shared folder: the attachment's bytes are its files back to back, in the order the sender
   * listed them, so it's ready to send the moment it's picked. The host lists and serves it file by
   * file and downloads it whole as a zip (its name ends in ".zip"). `files` is how many files it holds.
   */
  folder?: { files: number };
  /** A Wi-Fi Lounge file: when its sender stops offering it. */
  expiresAt?: number;
  /** A Lounge file someone here asked for: it's fetched the moment its sender is back. */
  wanted?: true;
  /** A Lounge file, or a file streamed between paired devices, its sender stopped sharing: nobody can read it from them any more. */
  stopped?: true;
  /** A file streamed to this computer: when its sender last stopped sharing it or shared it again, for the chat's "stream off/on" strip. */
  streamChangedAt?: number;
  /**
   * Streamed between paired devices (Copy or Stream, in a chat with a paired phone or a phone group): it stays on its
   * sender, and the others read it from there, a run of sealed pieces at a time, whenever it's opened. "live" while it
   * may be read from its sender; "ready" when it's on this computer (this computer's own, or a copy saved here).
   */
  streamed?: true;
  /** A streamed photo's or video's shape (width / height) and a streamed video's length, as nothing of it is here to measure. */
  ratio?: number;
  seconds?: number;
  /** One of this computer's own streamed files the other side saved a copy of: it's no longer read from here. */
  kept?: true;
  /** A photo's or video's small preview from its sender (ThumbSchema), shown until the file is here. */
  thumb?: string;
  /** A Lounge file removed here to stay within the storage limit: "remote" again, so it can be fetched once more. */
  evicted?: true;
  /** A Wi-Fi Lounge file from another LANDrop: that LANDrop's id, so a window can tell whether it's on the Wi-Fi now. */
  holder?: string;
  /** Never sent: set by a window on someone's Lounge file whose LANDrop (`holder`) isn't on the Wi-Fi now. */
  away?: true;
}

/** One file inside a shared folder. */
export interface FolderFile {
  /** "/"-separated path inside the folder. */
  path: string;
  size: number;
}

/** What's directly inside one subfolder of a shared folder: its subfolders (with what they hold in total) and files. */
export interface FolderListing {
  folders: { name: string; files: number; size: number }[];
  files: FolderFile[];
}

/** A snapshot of the message being replied to, kept even if the original is later removed. */
export interface ReplyPreview {
  id: string;
  /** Absent on quotes saved before sender ids were recorded. */
  senderId?: string;
  senderName: string;
  preview: string;
}

export interface Message {
  id: string;
  chatId: string;
  senderId: string;
  /** The sender's name when the message was sent. Clients show the current name from the directory instead. */
  senderName: string;
  createdAt: number;
  text?: string;
  attachment?: Attachment;
  replyTo?: ReplyPreview;
  /** Sent in one pick with others: they share this id and show as one album. Older messages have none and are grouped by time. */
  albumId?: string;
  /**
   * From another device: how many its album holds, and this one's place in it as it's drawn (pictures first). The album
   * draws whole from the first of it to arrive, its first four fixed, while the rest come. Older senders send neither.
   */
  albumCount?: number;
  albumIndex?: number;
  /** Removed for everyone: what it said and carried is gone, and it shows as "This message was deleted". */
  deleted?: true;
  /** Its sender changed what it says, last at this time: it shows "Edited". */
  editedAt?: number;
  /**
   * Its file was removed by the host to free up space: the message stays, without the file, and shows as "Photo removed by
   * Mac to free up space". `by` is the device that removed it; `name` and `mimeType` are what the file was. `auto`: removed
   * by itself to stay within the storage limit (Settings → Storage → Keep at most): it shows "Removed to save space".
   */
  removed?: { by: string; name: string; mimeType: string; auto?: true };
  /**
   * This computer's own Wi-Fi Lounge message said while away from that Wi-Fi: kept here with a clock, and handed to the
   * other LANDrops by itself once this computer is back on it.
   */
  waiting?: true;
  /**
   * Who reacted with what, oldest first, one per person: read with its page, never stored in the message itself, and
   * kept up to date by message:reactions. Missing on a message:updated means "as it was", not none.
   */
  reactions?: Reaction[];
}

/**
 * One person's reaction to a message, as a window or page reads it. `by` is a device id the window can name (its own
 * for this computer's user); `name` is said where the window may not know them (another LANDrop in the Wi-Fi Lounge).
 */
export interface Reaction {
  by: string;
  emoji: string;
  name?: string;
}

/** A message's id: a UUID, or a browser guest's own (guests.ts makes them 8–64 letters, digits, - and _). */
const ReplyToIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional();
/** The pick a file was sent in, made by the window that picked it: the same for every file of it, in however many requests. */
const AlbumIdSchema = z.string().uuid().optional();

/** A relative path that can't climb out of the folder when it's unzipped. */
const FolderFileSchema = z.object({
  path: z
    .string()
    .min(1)
    .max(MAX_FOLDER_PATH_LENGTH)
    .refine((p) => !/[\\\u0000-\u001f\u007f]/.test(p) && p.split("/").every((part) => part && part !== "." && part !== ".."), "Invalid path"),
  size: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

/** A file a window sends: its message, made here before any of its bytes come. */
const NewAttachmentSchema = z
  .object({
    name: z.string().min(1).max(MAX_FILE_NAME_LENGTH),
    size: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    mimeType: z.string().max(255).default("application/octet-stream"),
    /**
     * Streamed from the sender instead of uploaded; the only way to share a file over the upload cap. In a chat with a
     * paired phone or a phone group, Stream: kept on this computer, the sender, and read from it by the others.
     */
    live: z.boolean().default(false),
    /** A streamed photo's or video's shape and a video's length, measured by the window that picked it. */
    ratio: z.number().positive().max(100).optional(),
    seconds: z.number().int().nonnegative().max(1_000_000).optional(),
    /** A photo's or video's small preview, which goes with its message so others see it before the file. */
    thumb: ThumbSchema.optional(),
    /** What's in a folder, in the order its bytes are sent. */
    folder: z.object({ files: z.array(FolderFileSchema).min(1) }).optional(),
    /**
     * Streamed to a paired chat from this computer's own window: where the file is on this computer, so it's read from
     * there instead of uploaded. Ignored anywhere else, or where no such file is.
     */
    path: z.string().min(1).max(4096).optional(),
  })
  .refine((a) => !a.folder || a.folder.files.reduce((sum, f) => sum + f.size, 0) === a.size, "The folder's files don't add up to its size")
  .refine((a) => !a.folder || new Set(a.folder.files.map((f) => f.path)).size === a.folder.files.length, "The folder lists a file twice");

/** At most this many files are sent, or stopped and shared again, in one request; a bigger pick goes in several. */
export const MAX_PICK = 1000;
/** The most files one album says it holds (PeerMessage.albumCount). */
export const MAX_ALBUM = 100_000;
export const CreateMessageRequestSchema = z.union([
  z.object({ chatId: ChatIdSchema, text: z.string().trim().min(1).max(MAX_TEXT_LENGTH), replyToId: ReplyToIdSchema }),
  z.object({
    chatId: ChatIdSchema,
    replyToId: ReplyToIdSchema,
    attachment: NewAttachmentSchema,
    albumId: AlbumIdSchema,
    /** Its album's size and its place in it, sent one file at a time (Message.albumCount, albumIndex): the album draws whole at once. */
    albumCount: z.number().int().min(2).max(MAX_ALBUM).optional(),
    albumIndex: z.number().int().nonnegative().max(MAX_ALBUM).optional(),
  }),
]).refine(
  // Past the cap only live, except a file (not a folder) in the Wi-Fi Lounge: there it stays on the sender's own LANDrop until someone
  // pulls it, until they stop sharing it or the Lounge's clean-up removes it.
  (m) => !("attachment" in m) || m.attachment.live || (m.chatId === GROUP_CHAT_ID && !m.attachment.folder) || m.attachment.size <= (m.attachment.folder ? MAX_FOLDER_UPLOAD_BYTES : MAX_ATTACHMENT_BYTES),
  "Over the upload cap: share it live from the sender instead",
);
export type CreateMessageRequest = z.input<typeof CreateMessageRequestSchema>;
export const StreamShareRequestSchema = z.object({ shared: z.boolean() });

/**
 * POST routes.messagesMany: a whole pick to a paired chat, made in one go, so the others hear it as one album at once
 * instead of one file at a time. Each file as CreateMessageRequest's; the answer is their messages, in order.
 */
export const CreateMessagesRequestSchema = z.object({
  chatId: ChatIdSchema,
  replyToId: ReplyToIdSchema,
  albumId: AlbumIdSchema,
  /** The whole album's size, over every request of the pick, and where this request's first file goes in it. */
  albumCount: z.number().int().min(2).max(MAX_ALBUM).optional(),
  albumFrom: z.number().int().nonnegative().max(MAX_ALBUM).optional(),
  attachments: z.array(NewAttachmentSchema).min(1).max(MAX_PICK),
});
export type CreateMessagesRequest = z.input<typeof CreateMessagesRequestSchema>;
/** POST routes.streamShareMany: stop sharing, or share again, many of your own streamed files at once (an album). */
export const StreamShareManyRequestSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(MAX_PICK),
  shared: z.boolean(),
  /** They're a whole album: the others hear it once, for all of it. */
  album: z.boolean().optional(),
});

/** Live drafts are cut to their last this many characters. */
export const MAX_LIVE_DRAFT = 300;

/**
 * What one joined computer's LANDrop sends the other about the chat between their users, in the order it
 * happened. The sender is whoever's key the request carries, never a field in it. A stored file's bytes
 * are fetched afterwards from routes.peerFile and only kept if they match `sha256`; a streamed one is
 * fetched from there, a range at a time, each time someone opens it.
 */
const PeerMessageSchema = z.object({
      id: z.string().uuid(),
      chatId: z.string().max(200),
      createdAt: z.number().int().nonnegative(),
      text: z.string().min(1).max(MAX_TEXT_LENGTH).optional(),
      attachment: z
        .object({
          name: z.string().min(1).max(MAX_FILE_NAME_LENGTH),
          size: z.number().int().nonnegative().max(MAX_STREAM_BYTES),
          mimeType: z.string().max(255),
          /** Stored on the sender's computer: fetch it once and keep it if it matches. */
          sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
          /**
           * Streamed: it stays on its sender, who hands out its pieces (routes.peerStream) while it's here; never stored
           * here unless this side's user saves a copy. Only to devices that said they play streams (health `streams`).
           */
          live: z.literal(true).optional(),
          /** A photo's or video's small preview, shown until the file is here. Older apps drop it, and so does this one when it's
           *  not a JPEG of the right size (a streamed file's may be larger): the message still arrives, just without it. */
          thumb: StreamThumbSchema.optional().catch(undefined),
          /** A streamed video's length and a streamed photo's or video's shape. Wrong ones are dropped, not refused. */
          seconds: z.number().int().nonnegative().max(1_000_000).optional().catch(undefined),
          ratio: z.number().positive().max(100).optional().catch(undefined),
          folder: z.object({ files: z.array(FolderFileSchema).min(1) }).optional(),
        })
        .refine((a) => !!a.sha256 !== !!a.live, "A file is either stored or streamed")
        .refine((a) => a.live || a.size <= MAX_FOLDER_UPLOAD_BYTES, "Too big to be stored")
        .optional(),
      replyTo: z
        .object({ id: z.string().uuid(), senderId: z.string().max(64).optional(), senderName: z.string().max(200), preview: z.string().max(200) })
        .optional(),
      /** The pick it was sent in (Message.albumId). Older apps send none; a wrong one is dropped, not refused. */
      albumId: z.string().uuid().optional().catch(undefined),
      /** Its album's size and its place in it (Message.albumCount, albumIndex). Wrong ones are dropped, not refused. */
      albumCount: z.number().int().min(2).max(MAX_ALBUM).optional().catch(undefined),
      albumIndex: z.number().int().nonnegative().max(MAX_ALBUM).optional().catch(undefined),
      /** The sender's word that it sent this, which only it can check: kept, and given back with a history. */
      vouch: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
    });

/** A message of a restored history: either side may have sent it, so it says who, by long-term device id. */
const HistoryMessageSchema = PeerMessageSchema.omit({ chatId: true }).extend({
  senderId: DeviceIdSchema,
  /** The Wi-Fi it was on in the giver's copy, kept so "Separate per Wi-Fi" still sorts it. */
  network: z.string().max(200).optional(),
  /** The checksum of a file left out because only messages were asked for: part of what the vouch covers. */
  fileSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});
export type HistoryMessage = z.infer<typeof HistoryMessageSchema>;

/**
 * How every PeerEvent travels: its JSON sealed with AES-256-GCM (12-byte IV, ciphertext, 16-byte tag, base64url) under
 * the key both paired devices derive by ECDH from their P-256 keys and HKDF-SHA256 (salt "landrop-pair-v1", info both
 * public keys sorted and joined by "."), with the label "landrop-event:<sender id>" as associated data. Files from
 * routes.peerFile come in 64 KB pieces sealed the same way: an 8-byte random start, then each piece with the IV
 * start‖piece number and the label "landrop-file:<message id>:<piece number>:<1 if last, else 0>".
 */
export const SealedPeerEventSchema = z.object({ sealed: z.string().min(1) });

/** Gossip: at most this many devices asked about at once. */
export const MAX_WHERE_ASKED = 20;
/** Which paired devices the asker can't reach: their ids. */
export const WhereAskSchema = z.object({ ids: z.array(z.string().min(1).max(100)).max(MAX_WHERE_ASKED) });
export type WhereAsk = z.infer<typeof WhereAskSchema>;
/** Of those, the ones the answering device reaches now, and where. Only a hint: each is tried before it's used. */
export const WhereAnswerSchema = z.object({ found: z.array(z.object({ id: z.string().min(1), url: z.string().url() })).max(MAX_WHERE_ASKED) });
export type WhereAnswer = z.infer<typeof WhereAnswerSchema>;

/** At most this many streamed files are asked about at once (StreamsAsk). */
export const MAX_STREAMS_ASKED = 100_000;
/** The files streamed to the asker by the device it asks, still marked live there: their message ids. */
/**
 * One page of an allowed history, oldest first, as routes.peerHistoryPage gives it (gzipped JSON, sealed for the pair):
 * `next` to ask for the page after it, none on the last; `scanned`, how many of the giver's messages it went through.
 */
export const HistoryPageSchema = z.object({
  messages: z.array(HistoryMessageSchema).max(HISTORY_PAGE),
  next: z.string().regex(/^\d+\.\d+$/).optional(),
  scanned: z.number().int().nonnegative(),
});
export type HistoryPage = z.infer<typeof HistoryPageSchema>;

export const StreamsAskSchema = z.object({ ids: z.array(z.string().uuid()).max(MAX_STREAMS_ASKED) });
export type StreamsAsk = z.infer<typeof StreamsAskSchema>;
/** Of those, the ones its sender still shares; any other it stopped, or no longer has. */
export const StreamsAnswerSchema = z.object({ shared: z.array(z.string().uuid()).max(MAX_STREAMS_ASKED) });
export type StreamsAnswer = z.infer<typeof StreamsAnswerSchema>;

/** A group of paired devices as its members tell each other of it: a Group, when it last changed, and members' names. */
const WireGroupSchema = z.object({
  id: z.string().max(200),
  name: z.string().min(1).max(200),
  icon: z.string().max(64).optional(),
  members: z.array(z.string().max(64)).max(MAX_GROUP_MEMBERS),
  createdBy: z.string().max(64),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  names: z.record(z.string().max(64), z.string().max(200)).optional(),
  /**
   * What proves who made it: the creator's public key and the random salt its id was made from (the id is
   * "grp:" + the first 16 bytes of hash("landrop-group", creatorKey, creatorSalt), pair-crypto groupIdOf). Not secret.
   * Anyone can check it, nobody else can make another key fit the id, and removals are signed with that key. Missing
   * from groups made before it, and from groups passed on by an older app.
   */
  creatorKey: z.string().max(200).optional(),
  creatorSalt: z.string().max(64).optional(),
});
export type WireGroup = z.infer<typeof WireGroupSchema>;

/** One piece of news between paired devices. */
export const SinglePeerEventSchema = z.union([
  z.object({ type: z.literal("message"), message: PeerMessageSchema }),
  z.object({ type: z.literal("delete"), messageId: z.string().uuid() }),
  /** A file streamed from the sender's device left with it, or came back when they shared it again. */
  z.object({ type: z.literal("offline"), messageId: z.string().uuid() }),
  z.object({ type: z.literal("rehosted"), messageId: z.string().uuid() }),
  z.object({ type: z.literal("read"), chatId: z.string().max(200), upTo: z.number().int().nonnegative() }),
  /** Its user copied one of your messages: you see who and how often in Message info. */
  z.object({ type: z.literal("copied"), messageId: z.string().uuid() }),
  /**
   * Its user is typing in the chat with this computer, or stopped. Sent as it happens, never queued. `draft` only
   * when they have live typing on; this computer passes it on only to its own devices that have it on too. `recording`:
   * a voice note, not words ("recording audio…"); older receivers drop the field and say "typing…".
   */
  z.object({ type: z.literal("typing"), typing: z.boolean(), draft: z.string().max(MAX_LIVE_DRAFT).optional(), attachments: z.string().max(200).optional(), recording: z.boolean().optional() }),
  /** Its user shared a clipboard entry, kept here under the same id so copies and take-backs match. */
  z.object({ type: z.literal("clip:share"), clip: z.object({ id: z.string().uuid(), text: z.string().min(1).max(MAX_TEXT_LENGTH), at: z.number().int().nonnegative() }) }),
  /**
   * Its user shared a copied picture. A type of its own, so an older LANDrop refuses it (400) rather than showing an
   * empty entry. Its bytes are fetched next from routes.peerClip, sealed like a chat's file, and kept only if they
   * match `sha256`; un-sharing and copies go as a text clip's do, by id.
   */
  z.object({
    type: z.literal("clip:picture"),
    clip: z.object({
      id: z.string().uuid(),
      at: z.number().int().nonnegative(),
      image: z.object({
        mimeType: z.enum(CLIP_PICTURE_TYPES),
        size: z.number().int().positive().max(MAX_CLIP_PICTURE_BYTES),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    }),
  }),
  /** Its user took back an entry they shared. */
  z.object({ type: z.literal("clip:unshare"), id: z.string().uuid() }),
  /** Its user copied an entry this computer's user shared. */
  z.object({ type: z.literal("clip:copied"), id: z.string().uuid(), at: z.number().int().nonnegative() }),
  /** Its user unpaired: keep the history, send nothing more. */
  z.object({ type: z.literal("unpair") }),
  /** Its user changed what one of their messages says, with their word that the new words are theirs. */
  z.object({ type: z.literal("edit"), messageId: z.string().uuid(), text: z.string().min(1).max(MAX_TEXT_LENGTH), vouch: z.string().max(200) }),
  /** Its user asks for this side's copy of the chat. Nothing is sent until this computer's user allows it. */
  z.object({
    type: z.literal("history:request"),
    requestId: z.string().uuid(),
    wantFiles: z.boolean(),
    /** The messages the asker has already: only the rest is given. Older apps send none, and are given everything. */
    have: z.array(z.string().uuid()).max(MAX_HISTORY_HAVE).optional().catch(undefined),
    /** The asker reads an allowed history page by page (routes.peerHistoryPage). Older apps say nothing and get batches. */
    pages: z.literal(true).optional().catch(undefined),
  }),
  /** The answer to a history request, with how much is coming. */
  z.object({
    type: z.literal("history:answer"),
    requestId: z.string().uuid(),
    allowed: z.boolean(),
    total: z.number().int().nonnegative().optional(),
    bytes: z.number().int().nonnegative().optional(),
    /** How many of the messages carry a file. */
    files: z.number().int().nonnegative().optional(),
    /** Allowed, to be read page by page (routes.peerHistoryPage) rather than sent in batches. */
    pages: z.literal(true).optional().catch(undefined),
  }),
  /** Part of an allowed history, oldest first; `done` on the last. */
  z.object({ type: z.literal("history:batch"), requestId: z.string().uuid(), messages: z.array(HistoryMessageSchema).max(200), done: z.boolean() }),
  /**
   * Groups of paired devices, made on phones, which every member keeps its own copy of (the Android app's Groups.kt).
   * Each goes to each member separately, sealed for that member like everything else here. A group's state, sent
   * when it's made or changed, with the devices just `added`; a message in it, whose chatId is the group's id; how
   * far the sender read it; and that the sender left it. Deletes and edits of a group's messages go as "delete" and
   * "edit", which only ever touch the sender's own message. Lenient on purpose: a refusal (400) tells the phone this
   * computer can't join groups.
   */
  z.object({ type: z.literal("group"), group: WireGroupSchema, added: z.array(z.string().max(64)).max(MAX_GROUP_MEMBERS).optional() }),
  z.object({ type: z.literal("group:message"), message: PeerMessageSchema }),
  z.object({ type: z.literal("group:read"), chatId: z.string().max(200), upTo: z.number().int().nonnegative() }),
  z.object({ type: z.literal("group:leave"), groupId: z.string().max(200), at: z.number().int().nonnegative() }),
  /**
   * The group's creator removed `member` (only the creator can): sent to every member, the removed one too. Each takes
   * it as that member leaving at `at`, so the removed one's chat goes read only and it refuses the group's news from
   * then on. Older apps refuse it (400) and keep sending to the removed member until they're updated.
   * `sig` is the creator's signature over it (pair-crypto signGroupRemoval) and `creatorKey`/`creatorSalt` prove the key
   * made the group, so it's taken from any member that passes it on, not only from the creator; one without them is
   * ignored. Signed, not encrypted beyond the paired channel it travels on.
   */
  z.object({
    type: z.literal("group:remove"),
    groupId: z.string().max(200),
    member: z.string().max(64),
    at: z.number().int().nonnegative(),
    sig: z.string().max(200).optional(),
    creatorKey: z.string().max(200).optional(),
    creatorSalt: z.string().max(64).optional(),
  }),
  /** The sender is typing in a group, or stopped. Sent as it happens, never queued; no draft, which isn't for everyone. `recording`: a voice note. */
  z.object({ type: z.literal("group:typing"), chatId: z.string().max(200), typing: z.boolean(), recording: z.boolean().optional() }),
  /**
   * A file streamed between the two (its "message" had `live`): `kept`, the receiver saved a copy, so it's no longer
   * read from its sender; `stopped`, its sender stopped sharing it, so nothing more can be read of it; `shared`, its
   * sender shares it again. Only ever about a message of the side it's sent to (kept) or of its sender (the others).
   * Older apps refuse them (400), and never get streams anyway. `album`: every file of its album its sender streamed,
   * said once, so the others stop or share it whole at once instead of a file at a time.
   */
  z.object({ type: z.literal("stream:kept"), messageId: z.string().uuid() }),
  z.object({ type: z.literal("stream:stopped"), messageId: z.string().uuid(), album: z.literal(true).optional() }),
  z.object({ type: z.literal("stream:shared"), messageId: z.string().uuid(), album: z.literal(true).optional() }),
  /**
   * Its user reacted to a message in the chat with this device, or in a group both are in (found by its id, as "delete"
   * finds it): `emoji` replaces their earlier reaction to it; null (always written; a missing one reads the same) takes
   * it back. The newest `at` (the sender's clock)
   * wins, so news arriving late or twice changes nothing. Always sent inside a "batch", even alone: an older app
   * refuses a lone unknown event (400) but skips an unknown piece of a batch, so it ignores reactions quietly. Sealed
   * (encrypted and authenticated to the pair) like every peer event; not signed beyond that.
   */
  z.object({ type: z.literal("react"), messageId: z.string().uuid(), emoji: ReactionEmojiSchema.nullable().optional(), at: z.number().int().nonnegative() }),
]);
export type SinglePeerEvent = z.infer<typeof SinglePeerEventSchema>;

/** At most this many pieces of news go in one batch, and at most this much of their JSON. */
export const MAX_PEER_BATCH = 1000;
export const MAX_PEER_BATCH_BYTES = 8 * 1024 * 1024;
/**
 * The news that may go in a batch: a chat's own, heard the same alone or together. A group's goes alone, as its
 * refusal (400) means something.
 */
export const BATCHED_PEER_EVENTS = ["message", "delete", "edit", "read", "copied", "stream:kept", "stream:stopped", "stream:shared", "react"] as const;
/** News that only ever goes inside a batch, even alone, so an older app skips it rather than refusing it (400). */
export const ONLY_IN_BATCH_PEER_EVENTS = ["react"] as const;

/**
 * News between paired devices: one piece, or a batch of them in order (an album of hundreds, a stop for all of it),
 * sealed and signed once. Each piece of a batch is read alone, so one that can't be is skipped, not the rest.
 */
export const PeerEventSchema = z.union([
  SinglePeerEventSchema,
  z.object({ type: z.literal("batch"), events: z.array(z.unknown()).min(1).max(MAX_PEER_BATCH) }),
]);
export type PeerEvent = z.infer<typeof PeerEventSchema>;

/** Changes what one of your own messages says. */
export const EditMessageRequestSchema = z.object({ text: z.string().trim().min(1).max(MAX_TEXT_LENGTH) });

/** Sends a copy of a message you can see to another chat. */
/** `messageId`: a UUID, or a browser guest's own id (8–64 letters, digits, - and _), as replies take. */
export const ForwardMessageRequestSchema = z.object({ messageId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), chatId: ChatIdSchema });

export const SubmitChecksumRequestSchema = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

// ---------- Previews ----------

/**
 * Only formats a browser displays or plays without running code are previewed; everything else stays a download. A
 * drawing (SVG) can carry scripts, but shown as a picture it runs none, and the server sandboxes every one it sends.
 */
export const PREVIEWABLE_IMAGES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "image/heic", "image/heif", "image/svg+xml"]);
export const PREVIEWABLE_VIDEOS: ReadonlySet<string> = new Set(["video/mp4", "video/quicktime", "video/webm"]);
/** Voice messages and audio files play in the chat. Browsers record voice as WebM (Chrome, Firefox) or MP4 (Safari). */
const PLAYABLE_AUDIO = new Set(["audio/webm", "audio/mp4", "audio/x-m4a", "audio/mpeg", "audio/mp3", "audio/ogg", "audio/wav", "audio/x-wav", "audio/wave", "audio/aac", "audio/flac", "audio/x-flac"]);
/** A grid tile's thumbnail, on its longer side: sharp at the grid's widest tiles on a Retina screen. The host makes it ahead and keeps it for every photo and video. */
export const GRID_THUMB_PX = 480;
/** The sizes of a photo's thumbnail in its chat bubble, on its longer side: few, so each photo has few kept. */
export const BUBBLE_THUMB_STEPS = [720, 1080, 1440];
/** The sizes a Lounge photo's or video's picture is asked for from the LANDrop holding it (routes.loungeThumb): a grid tile's and a bubble's. */
export const LOUNGE_THUMB_SIZES: readonly number[] = [GRID_THUMB_PX, ...BUBBLE_THUMB_STEPS];
/**
 * A photo's thumbnail size in its chat bubble: wide enough to fill the bubble (330 points, 660 pixels on a Retina screen)
 * however tall the photo is (`ratio`, width over height), so it's as sharp as the whole file would be. Of a photo whose
 * shape wasn't sent, the middle size: sharp for an upright phone photo (3:4) and anything wider.
 */
export function bubbleThumbPx(ratio?: number): number {
  if (!ratio) return BUBBLE_THUMB_STEPS[1]!;
  const longer = ratio < 1 ? 660 / ratio : 660;
  return BUBBLE_THUMB_STEPS.find((px) => px >= longer) ?? BUBBLE_THUMB_STEPS.at(-1)!;
}
/** Larger photos stay downloads so a phone isn't asked to decode a huge image inline. */
export const MAX_IMAGE_PREVIEW_BYTES = 30 * 1024 * 1024;

export function previewKind(attachment: Pick<Attachment, "mimeType" | "size">): "image" | "video" | "audio" | undefined {
  const type = attachment.mimeType.toLowerCase();
  if (PREVIEWABLE_IMAGES.has(type)) return attachment.size <= MAX_IMAGE_PREVIEW_BYTES ? "image" : undefined;
  if (PREVIEWABLE_VIDEOS.has(type)) return "video";
  if (PLAYABLE_AUDIO.has(type)) return "audio";
  return undefined;
}

// ---------- WebSocket: client -> server ----------


export const ClientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    protocolVersion: z.number().int(),
    deviceId: z.string().regex(/^[0-9a-f]{32}$/),
    deviceSecret: z.string().regex(/^[0-9a-f]{64}$/),
    /** New on every page load. Live files belong to the tab that holds them, not to the device. */
    tabId: z.string().regex(/^[0-9a-f]{32}$/),
    name: DeviceNameSchema,
    /** Set when this browser has just made up its identity, so the host may recognise the phone and give its old one back. */
    fresh: z.literal(true).optional(),
    /** This device shows and shares live drafts (Settings → Chats → Live typing). */
    liveTyping: z.boolean().optional(),
    /**
     * The Android app's background connection, there only to show notifications: it doesn't make the device look
     * online and gets no history.
     */
    background: z.literal(true).optional(),
  }),
  /**
   * Typing in a chat: sent every few seconds while typing, and with `typing: false` on sending, clearing the box or
   * leaving. The draft only reaches devices that also have live typing on; the host enforces it.
   */
  z.object({
    type: z.literal("typing"),
    chatId: z.string().max(200),
    typing: z.boolean(),
    draft: z.string().max(MAX_LIVE_DRAFT).optional(),
    /** What's picked to send, like "3 photos picked": only with live typing on, as the draft. */
    attachments: z.string().max(80).optional(),
  }),
  z.object({ type: z.literal("liveTyping"), on: z.boolean() }),
  z.object({ type: z.literal("profile:update"), name: DeviceNameSchema }),
  /** Are you still there? Phones check after waking, since a connection can die silently while they sleep. */
  z.object({ type: z.literal("ping") }),
  /** Shares one clipboard entry with every device. Nothing reaches other devices unless its owner shares it like this. */
  z.object({ type: z.literal("clip:share"), text: z.string().trim().min(1).max(MAX_TEXT_LENGTH) }),
  /** Takes a shared clipboard entry back. Its sharer, or the host, can. */
  z.object({ type: z.literal("clip:unshare"), id: z.string().uuid() }),
  /** This device copied someone's shared clipboard entry; only its sharer hears who. */
  z.object({ type: z.literal("clip:copied"), id: z.string().uuid() }),
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

/** A clipboard entry its owner chose to share with every device on the Wi-Fi. */
export interface SharedClip {
  id: string;
  /** Empty for a picture. */
  text: string;
  /** A copied picture, fetched from routes.clipPicture; its checksum tells it apart from others. */
  image?: { mimeType: ClipPictureType; size: number; sha256: string };
  /** The device that shared it. */
  deviceId: string;
  at: number;
  /** Who copied it, each device once with its latest copy, newest first. Only its sharer is told; empty for everyone else. */
  copies?: ClipCopy[];
}

/** A device copied a shared clipboard entry. */
export interface ClipCopy {
  deviceId: string;
  at: number;
}

/**
 * Something for one device's Notifications tab, kept by the host so a device that was away sees it later. Stored as
 * what happened and who did it, so it shows their name as it is now; describeNotification words it.
 */
export interface AppNotification {
  id: string;
  at: number;
  kind:
    | "joined"
    | "clip-copied"
    | "clip-unshared"
    | "pair-request"
    | "pair-asked"
    | "pair-done"
    | "pair-declined"
    | "pair-refused"
    | "pair-failed"
    | "pair-unpaired"
    | "history-request"
    | "history-allowed"
    | "history-declined"
    | "history-restored"
    | "history-sent"
    | "files-removed"
    | "group-added";
  /** Who joined, copied, stopped sharing, asks to pair, added you to a group, or the paired laptop a history request is with. */
  deviceId: string;
  /** The start of the clipboard entry it's about; for pairing and history, the other laptop's name (it isn't a device here); for a group, its name. */
  excerpt?: string;
  /** Where tapping it goes: an address in the app, like "#/clipboard" or "#/chat/<id>". */
  link: string;
  read: boolean;
  /** files-removed: how many files went. */
  count?: number;
}

/**
 * One request for a paired chat's history, as this laptop keeps it: "asked" when this laptop asked for its copy,
 * "gave" when the other laptop asked this one.
 */
export interface HistoryLog {
  requestId: string;
  /** The paired laptop on the other side. */
  deviceId: string;
  role: "asked" | "gave";
  wantFiles: boolean;
  askedAt: number;
  answeredAt?: number;
  allowed?: boolean;
  /** What the giver had: messages, and the files among them. */
  total?: number;
  files?: number;
  /** The last part arrived (asked) or reached the other laptop (gave). */
  doneAt?: number;
  /** Asked only: messages new to this laptop, and the files among them (each is then fetched). */
  restored?: number;
  restoredFiles?: number;
}

/** A notification in words, with each device's current name. */
export function describeNotification(n: Pick<AppNotification, "kind" | "deviceId" | "excerpt" | "count">, nameOf: (deviceId: string) => string): string {
  const who = nameOf(n.deviceId);
  const quoted = n.excerpt ? ` “${n.excerpt}”` : " your shared entry";
  switch (n.kind) {
    case "joined":
      return `${who} joined AirVite`;
    case "clip-copied":
      return `${who} copied${quoted}`;
    case "clip-unshared":
      return `${who} stopped sharing${n.excerpt ? ` “${n.excerpt}”` : " a clipboard entry"}`;
    // A pairing keeps one notification, updated as it goes: waiting, then how it ended.
    case "pair-request":
      return `${n.excerpt ?? who} wants to pair. Waiting for your answer`;
    case "pair-asked":
      return `You asked ${n.excerpt ?? who} to pair. Waiting for them to accept`;
    case "pair-done":
      return `Paired with ${n.excerpt ?? who}`;
    case "pair-declined":
      return `${n.excerpt ?? who} asked to pair. You declined`;
    case "pair-refused":
      return `${n.excerpt ?? who} declined to pair`;
    case "pair-failed":
      return `Pairing with ${n.excerpt ?? who} didn't finish. It was cancelled or ran out of time`;
    case "pair-unpaired":
      return `${n.excerpt ?? who} unpaired. Your chat stays to read`;
    case "history-request":
      return `${n.excerpt ?? who} asks for your chat history`;
    case "history-allowed":
      return `${n.excerpt ?? who} is sending your chat history`;
    case "history-declined":
      return `${n.excerpt ?? who} declined to send your chat history`;
    case "history-restored":
      return `Your chat history from ${n.excerpt ?? who} is back`;
    case "history-sent":
      return `Your chat history reached ${n.excerpt ?? who}`;
    // The excerpt is the chat's name, or how many chats, like "3 chats".
    case "files-removed":
      return `${who} removed ${n.count === 1 ? "a file" : `${n.count ?? "some"} files`} from ${n.excerpt ?? "your chats"} to free up space`;
    case "group-added":
      return `${who} added you to ${n.excerpt ?? "a group"}`;
  }
}

/** Notifications kept per device; older ones drop off. */
export const MAX_NOTIFICATIONS = 100;

/** Shared clipboard entries kept by the host; older ones drop off. */
export const MAX_SHARED_CLIPS = 100;

// ---------- Storage (Settings → Storage, on the host) ----------

/** What LANDrop keeps on the host computer, in bytes. The host's own app adds its clipboard history and cache. */
export interface StorageReport {
  /** This Wi-Fi's shared files, split by kind, and its chats' database and profile photos. */
  photosVideos: number;
  documents: number;
  chats: number;
  profilePhotos: number;
  /** Chats with files stored on the host, biggest first. Only chats the host's own device is in. */
  byChat: { chatId: string; bytes: number; files: number }[];
  /**
   * What "Delete files older than" would free, for each choice: all of them, and what one press removes (the oldest
   * MAX_STORAGE_REMOVE), which is less when there are more than that.
   */
  olderThan: { days: StorageAge; files: number; bytes: number; removable: { files: number; bytes: number } }[];
  /** The other Wi-Fi networks' kept data: chats and files from networks this computer isn't on now. */
  otherNetworks: { count: number; bytes: number };
  /**
   * Keep at most: the files received from others that count toward the limit (photos, videos, zips), the limit now
   * (0 for none), and for each choice what setting it would remove now. Unset from an older host.
   */
  kept?: { files: number; bytes: number; cap: StorageCap; removes: { cap: StorageCap; files: number; bytes: number }[] };
  /** Thumbnails kept on this computer (see PairedSettings.thumbCache): the choice, and their bytes. Unset from an older host. */
  thumbs?: { cache: "keep" | "fresh" | undefined; bytes: number };
}

export const STORAGE_AGES = [30, 90, 180] as const;
export type StorageAge = (typeof STORAGE_AGES)[number];

/** One stored file of a chat, as Manage storage lists it. */
export interface StorageFile {
  messageId: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
  senderId: string;
}

/** Most files one removal may name, or remove by age: the rest wait for the next press. */
export const MAX_STORAGE_REMOVE = 1000;

/** Removes the chosen files, or every file older than `olderThanDays`, for everyone. */
export const StorageRemoveRequestSchema = z.union([
  z.object({ messageIds: z.array(z.string().uuid()).min(1).max(MAX_STORAGE_REMOVE) }),
  z.object({ olderThanDays: z.union([z.literal(30), z.literal(90), z.literal(180)]) }),
]);
export type StorageRemoveRequest = z.input<typeof StorageRemoveRequestSchema>;

/** What a removal freed. */
export interface StorageRemoved {
  files: number;
  bytes: number;
}

// ---------- WebSocket: server -> client ----------

export type ServerEvent =
  | {
      type: "session:welcome";
      self: Device;
      token: string;
      online: Device[];
      /** Every device that has joined, with its current name, so renames show on earlier messages too. */
      directory: KnownDevice[];
      messages: Message[];
      /** The groups this device is in. */
      groups: Group[];
      /** How far each member has read each of this device's chats. */
      reads: ChatRead[];
      /** The pinned message and shared name of each of this device's chats that has either. */
      chatMeta: ChatMeta[];
      /** True only for the machine running the LAN server. */
      isHost: boolean;
      /** The host machine is on a VPN, which takes LANDrop's announcements down the tunnel with everything else. */
      vpn: boolean;
      /** Clipboard entries shared with every device, newest first. */
      clips: SharedClip[];
      /** This device's notifications, newest first. */
      notifications: AppNotification[];
      /** Set once, for this laptop's own window, after a start that cleared an older LANDrop's data. */
      reset?: true;
      /** Only to this laptop's own window: the computer's own name, offered when the window is first named. */
      suggestedName?: string;
      /** Only to this laptop's own window, where it has Bluetooth: whether it can find paired devices nearby. */
      bluetooth?: BluetoothState;
      /** The other LANDrops this laptop hears on the Wi-Fi now, who share the Lounge. Missing from older hosts. */
      lounge?: LoungePeer[];
      /** This computer's Wi-Fi Lounge is off (PairedSettings.lounge): no page shows it. Missing from older hosts, which always have it. */
      loungeOff?: true;
    }
  /**
   * Answers a fresh browser's hello: it's on a phone the host already knows, so it should be that device. The page
   * keeps this identity and connects again with it; the socket is closed.
   */
  | { type: "session:restore"; deviceId: string; deviceSecret: string; name: string }
  /** Also sent to every page when this computer's Wi-Fi Lounge is turned on or off (`loungeOff` as in session:welcome). */
  | { type: "presence:update"; online: Device[]; lounge?: LoungePeer[]; loungeOff?: true }
  /** The answer to a ping: this connection is alive. */
  | { type: "pong" }
  /** To a chat's other members: someone is typing there, or stopped. `draft` only when both sides have live typing on. `recording`: a voice note. */
  | { type: "typing"; chatId: string; deviceId: string; typing: boolean; draft?: string; attachments?: string; recording?: boolean }
  /** To every tab of one device: something new for its Notifications tab. */
  | { type: "notification:created"; notification: AppNotification }
  /** To every tab of one device: it has seen its notifications up to then. */
  | { type: "notifications:read"; upTo: number }
  /** To everyone: a device shared a clipboard entry. */
  | { type: "clip:shared"; clip: SharedClip }
  /** To everyone: a shared clipboard entry was taken back. */
  | { type: "clip:unshared"; id: string }
  /** To its sharer only: another device copied their shared clipboard entry. */
  | { type: "clip:copied"; id: string; copy: ClipCopy }
  /** To the host device measuring storage: how many files it has looked at so far. */
  | { type: "storage:progress"; files: number }
  /** To this computer's own window: a file from someone else wasn't kept, being bigger than the whole storage limit. */
  | { type: "storage:refused"; name: string; cap: number }
  /**
   * To this computer's own window, while no storage limit has been chosen: keeping new files from others would mean
   * removing `files` older ones (`bytes`) to stay within `cap`. Nothing is removed until a limit is chosen.
   */
  | { type: "storage:ask"; files: number; bytes: number; cap: StorageCap }
  /** The host went on or off a VPN. */
  | { type: "vpn"; on: boolean }
  /** To everyone: a device changed its profile photo. */
  | { type: "device:updated"; device: KnownDevice }
  /** To this laptop's own window: Bluetooth came on, went off, or was allowed or refused. */
  | { type: "bluetooth"; state: BluetoothState }
  /** This laptop's window only: the LANDrops heard on the Wi-Fi changed, so the Devices list may have. */
  | { type: "network:changed" }
  /** This laptop's window only: a browser joining as a guest may be a past one; the window asks (routes.guestAnswer). */
  | { type: "guest:asking"; ask: GuestAsk }
  /** This laptop's window only: that ask is settled (answered, timed out, or the browser left): its sheet closes. */
  | { type: "guest:asked"; askId: string }
  /** This laptop's window only: a share link is new or changed (views, waiting requests, stopped, expired). */
  | { type: "share:updated"; share: ShareSummary }
  /** This laptop's window only: a request to open a private share link is new or answered. */
  | { type: "share:request"; shareId: string; request: ShareRequest }
  /** This laptop's window only: a stopped share link was deleted. */
  | { type: "share:deleted"; id: string }
  /** This laptop's window only: someone was shown a share link for the first time ("Opened by"). */
  | { type: "share:viewer"; shareId: string; viewer: ShareViewer }
  /** To a chat's members: its pinned message or name changed. */
  | { type: "chat:meta"; meta: ChatMeta }
  /** To a chat's members: one of them has read further. */
  | { type: "chat:read"; read: ChatRead }
  /** Someone copied one of this device's messages: an open Message info fetches it again. */
  | { type: "message:copied"; chatId: string; messageId: string }
  /** To a chat's members: who reacted to one of its messages changed; `reactions` is all of them now. */
  | { type: "message:reactions"; chatId: string; messageId: string; reactions: Reaction[] }
  /** To a group's members whenever it is created, renamed or gains or loses members. */
  | { type: "group:updated"; group: Group }
  /** To every tab of a device that left a group: forget it. */
  | { type: "group:left"; groupId: string }
  /** To every tab of the device that deleted the chat: drop its messages up to `before`. */
  | { type: "chat:cleared"; chatId: string; before: number }
  | { type: "message:created"; message: Message }
  /** Many at once, each where its time puts it: a restored history's part. */
  | { type: "messages:created"; messages: Message[] }
  | { type: "message:updated"; message: Message }
  /** To a chat's members: several of its messages changed at once (files the host removed to free up space). */
  | { type: "messages:updated"; chatId: string; messages: Message[] }
  | { type: "message:deleted"; messageId: string; chatId: string }
  /** Deleted for this device only (the Wi-Fi Lounge): it leaves its chat here, and nobody else's. */
  | { type: "message:hidden"; messageId: string; chatId: string }
  /** Put back from Deleted for me: it returns to its chat, where its time puts it. */
  | { type: "message:restored"; message: Message }
  /** To the tab holding a live file: PUT bytes [start, end] (inclusive) of it to routes.streamData(requestId). */
  | { type: "stream:request"; requestId: string; messageId: string; start: number; end: number }
  | { type: "attachment:progress"; messageId: string; bytesReceived: number; bytesPerSecond: number }
  /** To this computer's own window: another device asks to pair. Kept until answered, cancelled or expired. */
  | { type: "pair:incoming"; requestId: string; name: string; mode: PairMode }
  /** To this computer's own window: the 6 digits for a pairing in progress, once both random values are known. */
  /** The code to check or type is ready. In type mode only the showing side gets digits; the typing side gets none. */
  | { type: "pair:code"; requestId: string; digits?: string; mode: PairMode; asker: boolean }
  /** To this computer's own window: waiting for the other side. */
  | { type: "pair:waiting"; requestId: string; name: string; mode: PairMode }
  /** To this computer's own window: paired; the chat is there now. */
  | { type: "pair:done"; requestId: string; device: KnownDevice }
  /** To this computer's own window: the pairing stopped. */
  | { type: "pair:failed"; requestId: string; reason: "declined" | "mismatch" | "tries" | "expired" | "cancelled" | "outdated" | "unreachable"; triesLeft?: number }
  /** To this computer's own window: wrong digits typed; this many tries are left. */
  | { type: "pair:retry"; requestId: string; triesLeft: number }
  /** To this computer's own window: a paired device asks for its copy of the chat. */
  | { type: "history:asked"; requestId: string; deviceId: string; total: number; bytes: number }
  /** To this computer's own window: how a history restore is going, or its answer. */
  | { type: "history:progress"; chatId: string; got: number; total: number; declined?: true; stopped?: true }
  | { type: "error"; message: string };

// ---------- HTTP routes ----------

/** A message in its chat's Deleted for me, with when it was deleted. */
export interface TrashedMessage {
  message: Message;
  deletedAt: number;
}

export const routes = {
  /** GET → { ok, protocolVersion, host, version? }: `version` is the LANDrop app's, when the host app runs it. */
  health: `${API_PREFIX}/health`,
  /** The Wi-Fi Lounge between LANDrops: POST hands over messages, GET (?since=) gives the ones kept here. */
  lounge: `${API_PREFIX}/lounge`,
  /**
   * The Lounge as it happens, server-sent events: for a LANDrop that can't be reached back (a phone whose
   * address is its own, behind the network it dials out of), which follows this one instead of being handed to.
   */
  loungeLive: `${API_PREFIX}/lounge/live`,
  /** A Lounge file's bytes, from the LANDrop holding it, to any LANDrop that asks while it's offered. Ranges resume. */
  loungeFile: (id: string) => `${API_PREFIX}/lounge/files/${id}`,
  /**
   * A Lounge photo's or video's picture, JPEG, `size` (one of LOUNGE_THUMB_SIZES) on its longer side, from the LANDrop
   * holding it, as loungeFile is offered: a bubble or grid tile reads a few KB instead of the whole file. 404 for none.
   */
  loungeThumb: (id: string, size: number | string) => `${API_PREFIX}/lounge/files/${id}/thumbs/${size}`,
  /** A window asks its own LANDrop to fetch a Lounge file: now, or the moment its sender is back. */
  loungeWant: (id: string) => `${API_PREFIX}/lounge/files/${id}/want`,
  /** The sender stops sharing their Lounge file: no LANDrop can fetch it from now on. */
  loungeStop: (id: string) => `${API_PREFIX}/lounge/files/${id}/stop`,
  /** Its sender shares a Lounge file again, after stopping or once it ended: { expiresAt? }, a day by default. */
  loungeShare: (id: string) => `${API_PREFIX}/lounge/files/${id}/share`,
  /**
   * Its sender deletes their Lounge message for everyone: this LANDrop signs the deletion and hands it to the others.
   * Only for the device that said it here.
   */
  loungeDelete: (id: string) => `${API_PREFIX}/lounge/messages/${id}/delete`,
  /**
   * Who has seen which Lounge messages (LoungeSeenSchema), from the LANDrop they saw them on. Following routes.loungeLive
   * with ?seen=1 also brings these, as `event: seen`.
   */
  loungeSeen: `${API_PREFIX}/lounge/seen`,
  /**
   * A page, not the API: "Get LANDrop", where anyone on the Wi-Fi installs LANDrop from this laptop, no internet
   * needed. /get/<installer> serves the installers the laptop keeps.
   */
  getLanDrop: "/get",
  /** GET → { urls: string[] }: addresses other devices on the network can open to join. */
  join: `${API_PREFIX}/join`,
  /**
   * POST (this computer's own window) → GuestInvite: a fresh link to the guest page, joinable for GUEST_INVITE_MS. Its
   * key is after `#`, so it never reaches a server.
   */
  guestInvite: `${API_PREFIX}/guests/invite`,
  /** POST (this computer's own window) → 204: removes a browser guest; their page ends and their saved link stops working. */
  guestRemove: (id: string) => `${API_PREFIX}/guests/${id}/remove`,
  /** POST GuestAnswer (this computer's own window) → 204: who a joining browser is (a GuestAsk); 404 once it's settled. */
  guestAnswer: (askId: string) => `${API_PREFIX}/guests/asks/${askId}`,
  /** GET (this computer's own window) → { shares: ShareSummary[] }, newest first. POST ShareCreateSchema → ShareDetail. */
  shares: `${API_PREFIX}/shares`,
  /** GET (this computer's own window) → ShareDetail. */
  share: (id: string) => `${API_PREFIX}/shares/${id}`,
  /** POST (this computer's own window) → 204: stops a share link; open pages are told and closed, files read 404. */
  shareStop: (id: string) => `${API_PREFIX}/shares/${id}/stop`,
  /** POST (this computer's own window) → 204: deletes a stopped or expired share link; 409 while it's open. */
  shareDelete: (id: string) => `${API_PREFIX}/shares/${id}/delete`,
  /** POST ShareAnswerSchema (this computer's own window) → 204: Allow or Reject one request to open a private link. */
  shareAnswer: (id: string) => `${API_PREFIX}/shares/${id}/answer`,
  /** POST ShareAccessSchema (this computer's own window) → ShareDetail: who can open a live link changed. */
  shareAccess: (id: string) => `${API_PREFIX}/shares/${id}/access`,
  /** POST ShareLastsSchema (this computer's own window) → ShareDetail: how long a live link lasts, from now. */
  shareLasts: (id: string) => `${API_PREFIX}/shares/${id}/lasts`,
  /** POST ShareAddFilesSchema (this computer's own window) → ShareDetail: more files put in a live link; 409 once it's ended or past SHARE_MAX_FILES. */
  shareAddFiles: (id: string) => `${API_PREFIX}/shares/${id}/files`,
  /** POST (this computer's own window) → ShareDetail: a file taken out of a link; 409 for the last one of a link without text. */
  shareRemoveFile: (id: string, fileId: string) => `${API_PREFIX}/shares/${id}/files/${fileId}/remove`,
  /** POST (this computer's own window) → ShareDetail of a NEW link: an ended one used again (new id and key). */
  shareAgain: (id: string) => `${API_PREFIX}/shares/${id}/again`,
  /** GET (this computer's own window, ?token=) → the file itself by range, for the window's own viewers. */
  shareFile: (id: string, fileId: string) => `${API_PREFIX}/shares/${id}/files/${fileId}`,
  /** GET (this computer's own window, ?token=) → image/jpeg: a share file's picture, `size` px on its long side. */
  shareThumb: (id: string, fileId: string, size: number | string) => `${API_PREFIX}/shares/${id}/files/${fileId}/thumbs/${size}`,
  /** GET (host machine only) → { devices, messages, files }: totals for the last 24 hours, for the anonymous usage ping. Never content. */
  usage: `${API_PREFIX}/usage`,
  /** POST FeedbackRequest → 204: the host sends it to the developer. 503 when this build cannot. */
  feedback: `${API_PREFIX}/feedback`,
  /** GET → { devices: NetworkDevice[] }: what else is on the host's network, minus devices using LANDrop. Takes a few seconds. */
  network: `${API_PREFIX}/network`,
  /**
   * GET (this computer's own window only) → { current: WifiNetwork, past: WifiNetwork[] }: the Wi-Fi this history is
   * for, and the others whose Wi-Fi Lounge has messages, last used first. Guests never see other Wi-Fis' history.
   */
  wifis: `${API_PREFIX}/wifis`,
  /**
   * GET (this computer's own window only) → { messages: Message[], mine: string[] }: another Wi-Fi's Lounge, read only,
   * and which senders there were this computer's own windows. Its files can't be fetched from here.
   */
  /** GET → that Wi-Fi's Lounge, read only. POST { text, replyToId? } → the Message kept there, waiting until this computer is back on it. */
  wifiLounge: (id: string) => `${API_PREFIX}/wifis/${id}/lounge`,
  /** POST PairStartRequest (this computer's window only) → { requestId }: asks an announced LANDrop to pair. */
  pairStart: `${API_PREFIX}/pair/start`,
  /** POST PairStart (another LANDrop) → 202: someone asks this computer's user to pair. */
  pairIncoming: `${API_PREFIX}/pair/incoming`,
  /** POST PairCommit (the asked LANDrop, to the asker) → PairReveal: its user allowed; the asker reveals first. */
  pairCommit: `${API_PREFIX}/pair/commit`,
  /** POST PairReveal (the asked LANDrop, to the asker) → 204: its value in turn, checked against its commitment. */
  pairReveal: `${API_PREFIX}/pair/reveal`,
  /** POST PairConfirm (either LANDrop, to the other) → 204: its person confirmed the digits, or didn't. */
  pairConfirm: `${API_PREFIX}/pair/confirm`,
  /** POST PairPasskeyCommit (the typing LANDrop, to the showing one) → { commitment }: one round of proving the code. */
  pairPasskeyCommit: `${API_PREFIX}/pair/passkey-commit`,
  /** POST PairPasskeyReveal (the typing LANDrop, to the showing one) → PairPasskeyAnswer. */
  pairPasskeyReveal: `${API_PREFIX}/pair/passkey-reveal`,
  /** POST PairAnswerRequest (this computer's window only) → 204. */
  pairAnswer: `${API_PREFIX}/pair/answer`,
  /** POST { requestId, reason? } (this computer's window, or the other LANDrop) → 204: stop a pairing. */
  pairCancel: `${API_PREFIX}/pair/cancel`,
  /** GET → PairedSettings; PUT PairedSettings (this computer's window only). */
  pairedSettings: `${API_PREFIX}/paired/settings`,
  /**
   * POST (this computer's own window only) → BluetoothOnResponse: turns Bluetooth on where the computer lets an app
   * do that (Windows), or names the settings page to open where it doesn't (a Mac).
   */
  bluetoothOn: `${API_PREFIX}/bluetooth/on`,
  /** POST (this computer's window only) → 204: unpair from that device. */
  unpair: (id: string) => `${API_PREFIX}/paired/${id}/unpair`,
  /** POST HistoryAskRequest (this computer's window only) → 204: ask that device for its copy of the chat. */
  historyAsk: (id: string) => `${API_PREFIX}/paired/${id}/history/ask`,
  /** POST HistoryAnswerRequest (this computer's window only) → 204: allow or decline that device's request. */
  historyAnswer: (id: string) => `${API_PREFIX}/paired/${id}/history/answer`,
  /** POST (this computer's window only) → 204: stop waiting for the history asked of that device. */
  historyStop: (id: string) => `${API_PREFIX}/paired/${id}/history/stop`,
  /** The record of one history request, on this laptop: who asked when, the answer, and what came back. */
  historyLog: (requestId: string) => `${API_PREFIX}/paired/history-log/${requestId}`,
  /** POST PeerEvent, signed by a paired device → 204: news from it about the chat with it. */
  peerEvents: `${API_PREFIX}/peer/events`,
  /**
   * GET, signed: held open by a paired phone while its app runs, a line now and then keeping it alive. When it closes,
   * the phone is checked at once, so one closed or crashed shows as away in moments, not after a quiet spell.
   */
  peerLink: `${API_PREFIX}/peer/link`,
  /**
   * POST {sealed: WhereAsk}, signed by a paired device → {sealed: WhereAnswer}: where the devices it asks about are
   * reached now, of those both are paired with. Sealed for the two of them, the answer under the request's nonce.
   */
  peerWhere: `${API_PREFIX}/peer/where`,
  /**
   * POST {sealed: StreamsAsk}, signed by a paired device → {sealed: StreamsAnswer}: which of the files this LANDrop
   * streamed to it it still shares. Asked whenever the two find each other again, so a stop or a share again either
   * missed (one was closed, or reinstalled) is put right. Sealed for the two of them, the answer under the nonce.
   */
  peerStreamsState: `${API_PREFIX}/peer/streams-state`,
  /** A page of an allowed history request, from `cursor` ("start" for the first, then each page's `next`). */
  peerHistoryPage: (requestId: string, cursor: string) => `${API_PREFIX}/peer/history/${requestId}/${cursor}`,
  /** GET, signed by a paired device → the bytes of a picture this LANDrop shared through the clipboard, sealed. */
  peerClip: (id: string) => `${API_PREFIX}/peer/clips/${id}`,
  /** GET, signed by a paired device (and optionally Range) → the bytes of a file in the chat with it. */
  peerFile: (id: string) => `${API_PREFIX}/peer/files/${id}`,
  /**
   * GET, signed: pieces [from, to] (64 KB each, the last perhaps shorter) of a streamed file, sealed for the paired
   * device asking: an 8-byte random start, then each piece with the IV start‖its number and the label
   * "landrop-stream:<message id>:<number>:<1 if the file's last, else 0>". 410 once its sender stopped sharing it.
   */
  peerStream: (id: string, from: string, to: string) => `${API_PREFIX}/peer/streams/${id}/${from}/${to}`,
  /**
   * GET, signed: a streamed photo's, video's or document's picture, at most `size` px on its longer side, made by its
   * sender (a computer, or a phone for its photos and videos), as a JPEG sealed for the paired device asking with the label "landrop-thumb:<message id>". 404
   * where its sender can't make one (the asker then reads the file itself); 410 once its sender stopped sharing it.
   */
  peerThumb: (id: string, size: string) => `${API_PREFIX}/peer/thumbs/${id}/${size}`,
  /** This laptop's own profile photo, for the LANDrops that hear it. */
  peerAvatar: `${API_PREFIX}/peer/avatar`,
  /** GET (this computer's own window only) → PeersReport, for the diagnostics in Settings. */
  peers: `${API_PREFIX}/peers`,
  /** GET → ConnectionCheckResponse (host only). */
  connectionCheck: `${API_PREFIX}/connection/check`,
  /** POST { deviceId? } → RestoreConnectionResponse (host only). */
  restoreConnection: `${API_PREFIX}/connection/restore`,
  /** GET (host only) → StorageReport; sends storage:progress to the asking device while it measures. */
  storage: `${API_PREFIX}/storage`,
  /** GET (host only) → { files: StorageFile[] }: a chat's stored files, biggest first. */
  storageChat: (chatId: string) => `${API_PREFIX}/storage/chats/${chatId}`,
  /** POST StorageRemoveRequest (host only) → StorageRemoved: removes files for everyone, leaving their messages. */
  storageRemove: `${API_PREFIX}/storage/remove`,
  /** POST (host only) → StorageRemoved: deletes the chats and files kept for Wi-Fi networks other than this one. */
  storageOtherNetworks: `${API_PREFIX}/storage/other-networks`,
  /** GET → 204 with Clear-Site-Data "cache": the browser drops its cached pages and pictures of LANDrop, nothing else. */
  clearCache: `${API_PREFIX}/clear-cache`,
  /** POST RenameNetworkDeviceRequest (host only) → 200: names a device the last scan found. */
  networkName: `${API_PREFIX}/network/name`,
  ws: `${API_PREFIX}/ws`,
  messages: `${API_PREFIX}/messages`,
  messagesMany: `${API_PREFIX}/messages/many`,
  streamShareMany: `${API_PREFIX}/messages/stream/share`,
  /** POST CreateGroupRequest → Group. */
  groups: `${API_PREFIX}/groups`,
  /** PATCH UpdateChatMetaRequest → ChatMeta, for any chat the device is in. */
  chatMeta: (chatId: string) => `${API_PREFIX}/chats/${chatId}/meta`,
  /** PATCH UpdateGroupRequest → Group. */
  group: (id: string) => `${API_PREFIX}/groups/${id}`,
  /** POST: this device leaves the group. */
  leaveGroup: (id: string) => `${API_PREFIX}/groups/${id}/leave`,
  /** POST RemoveGroupMemberRequest: a group of paired devices' creator removes a member. */
  removeFromGroup: (id: string) => `${API_PREFIX}/groups/${id}/remove`,
  /** DELETE: deletes the chat's history for this device only; the others in it keep theirs. */
  chat: (id: string) => `${API_PREFIX}/chats/${id}`,
  /** POST MarkReadRequest: this device has read the chat up to then. */
  chatRead: (id: string) => `${API_PREFIX}/chats/${id}/read`,
  /** GET ?before|after|around=<message id>&limit= → ChatPage: a page of the chat, as it's scrolled; with &album=, of that album only. */
  chatPage: (id: string) => `${API_PREFIX}/chats/${id}/page`,
  /** POST ChatUnreadRequest → ChatUnread: each chat's unread count, whatever its length. */
  chatUnread: `${API_PREFIX}/chats/unread`,
  /** GET (SharedQuery) → SharedPage: a page of the chat info's Media, Files or Links, with what the chat holds. */
  chatShared: (id: string) => `${API_PREFIX}/chats/${id}/shared`,
  /** GET ?q= → ChatSearchCount: how many of the whole chat match, up to SEARCH_CAP. */
  chatSearch: (id: string) => `${API_PREFIX}/chats/${id}/search`,
  /** GET ?q=&at=&row=&older=&dense= → ChatSearchStep: the next match from a hit, read from the whole chat. */
  chatSearchStep: (id: string) => `${API_PREFIX}/chats/${id}/search/step`,
  /**
   * POST a PNG or JPEG (at most MAX_CLIP_PICTURE_BYTES) → SharedClip: shares a copied picture with every device, as
   * clip:share does text. 413 when it's too big; the same picture shared again by the same device answers 409.
   */
  clipPictures: `${API_PREFIX}/clips/pictures`,
  /** GET (with ?token=) → a shared clipboard picture's bytes. */
  clipPicture: (id: string) => `${API_PREFIX}/clips/${id}/picture`,
  /** GET (with ?token=) → the device's profile photo. PUT a JPEG, PNG or WebP (yours only); DELETE removes it. */
  deviceAvatar: (id: string) => `${API_PREFIX}/devices/${id}/avatar`,
  /** POST MergeDevicesRequest (host only) → { devices: KnownDevice[] }: from now on these are shown as one device. */
  mergeDevices: `${API_PREFIX}/devices/merge`,
  /** POST { upTo } → 204: this device has seen its notifications up to then. */
  notificationsRead: `${API_PREFIX}/notifications/read`,
  /** GET ?dir=… → FolderListing: what's directly inside one subfolder ("" or no dir for the top). */
  folderFiles: (id: string) => `${API_PREFIX}/messages/${id}/folder`,
  /** GET ?path=…&token=… → one file from a shared folder (add &preview=1 to show a photo or video inline). */
  folderFile: (id: string) => `${API_PREFIX}/messages/${id}/folder/file`,
  /** GET → MessageInfo. */
  messageInfo: (id: string) => `${API_PREFIX}/messages/${id}/info`,
  /** POST → 204: this device copied someone else's message; its sender sees it in Message info. */
  messageCopied: (id: string) => `${API_PREFIX}/messages/${id}/copied`,
  /** POST ReactRequest → 204: this device's reaction to a message (null takes it back); its chat hears message:reactions. */
  messageReact: (id: string) => `${API_PREFIX}/messages/${id}/react`,
  message: (id: string) => `${API_PREFIX}/messages/${id}`,
  /** GET → { messages: TrashedMessage[] }: the chat's messages this device deleted for itself, kept TRASH_KEEP_MS. */
  chatTrash: (id: string) => `${API_PREFIX}/chats/${id}/trash`,
  /** POST: puts a message deleted for me back in its chat; its tabs hear message:restored. */
  messageRestore: (id: string) => `${API_PREFIX}/messages/${id}/restore`,
  /** POST ForwardMessageRequest → the new Message. */
  forward: `${API_PREFIX}/messages/forward`,
  attachmentData: (id: string) => `${API_PREFIX}/messages/${id}/attachment/data`,
  attachmentChecksum: (id: string) => `${API_PREFIX}/messages/${id}/attachment/checksum`,
  /** POST: your own file that didn't finish sending waits for its bytes again ("uploading"), to be uploaded once more. */
  attachmentRetry: (id: string) => `${API_PREFIX}/messages/${id}/attachment/retry`,
  attachment: (id: string) => `${API_PREFIX}/messages/${id}/attachment`,
  attachmentPreview: (id: string) => `${API_PREFIX}/messages/${id}/attachment/preview`,
  /** GET ?ids=<id>,<id>…&name=<folder>&token=… → the chosen files' originals as one stored zip, inside `name` if given. */
  zip: `${API_PREFIX}/messages/zip`,
  streamData: (requestId: string) => `${API_PREFIX}/streams/${requestId}`,
  /** POST from the sender's tab, which holds the file again → 204: an offline streamed file is live again. */
  rehost: (id: string) => `${API_PREFIX}/messages/${id}/rehost`,
  /** POST (this computer's window only) → 204: save a copy of a file streamed to this computer, read whole from its sender. */
  streamKeep: (id: string) => `${API_PREFIX}/messages/${id}/stream/keep`,
  /** POST StreamShareRequest (this computer's window only) → 204: stop sharing one of this computer's own streamed files, or share it again. */
  streamShare: (id: string) => `${API_PREFIX}/messages/${id}/stream/share`,
} as const;
