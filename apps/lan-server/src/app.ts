import type { Broadcaster } from "./broadcast.js";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { hostname, networkInterfaces, platform, type NetworkInterfaceInfo } from "node:os";
import type { Socket } from "node:net";
import { PassThrough, Readable, pipeline } from "node:stream";
import { createGunzip } from "node:zlib";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import type { z } from "zod";
import {
  ClientMessageSchema,
  GROUP_CHAT_ID,
  isGroupId,
  CreateGroupRequestSchema,
  CreateMessageRequestSchema,
  ForwardMessageRequestSchema,
  GuestAnswerSchema,
  ShareAccessSchema,
  ShareAnswerSchema,
  ShareLastsSchema,
  ShareCreateSchema,
  ShareAddFilesSchema,
  CHAT_FIRST,
  ChatPageQuerySchema,
  ChatSearchQuerySchema,
  ChatSearchStepQuerySchema,
  type ChatSearchCount,
  type ChatSearchStep,
  SharedQuerySchema,
  type ChatUnread,
  ChatUnreadRequestSchema,
  MAX_AVATAR_BYTES,
  MAX_CLIP_PICTURE_BYTES,
  MAX_FOLDER_LIST_BYTES,
  MAX_ATTACHMENT_BYTES,
  MAX_TEXT_LENGTH,
  MarkReadRequestSchema,
  PairedSettingsSchema,
  HistoryAskRequestSchema,
  HistoryAnswerRequestSchema,
  PROTOCOL_VERSION,
  type BluetoothOnResponse,
  type PeersReport,
  type ConnectionCheckResponse,
  type RestoreConnectionResponse,
  SubmitChecksumRequestSchema,
  StreamShareRequestSchema,
  StreamShareManyRequestSchema,
  CreateMessagesRequestSchema,
  UpdateChatMetaRequestSchema,
  MergeDevicesRequestSchema,
  NotificationsReadRequestSchema,
  describeNotification,
  type AppNotification,
  type Group,
  RenameNetworkDeviceRequestSchema,
  FeedbackRequestSchema,
  type Feedback,
  UpdateGroupRequestSchema,
  RemoveGroupMemberRequestSchema,
  MAX_ZIP_ITEMS,
  previewKind,
  GRID_THUMB_PX,
  LOUNGE_THUMB_SIZES,
  THUMB_CACHE_BYTES,
  privateChatId,
  pairChatId,
  isPairedChat,
  type GuestInvite,
  isPhoneGroupChat,
  phoneGroupChatId,
  EditMessageRequestSchema,
  routes,
  type Attachment,
  type Device,
  type FolderFile,
  type KnownDevice,
  type LoungeMessage,
  LoungeMessagesSchema,
  LoungeSeenSchema,
  LoungeReactionSchema,
  type LoungeReaction,
  ReactRequestSchema,
  type LoungeSeen,
  LOUNGE_CATCH_UP_MS,
  type Message,
  type NetworkDevice,
  type ServerEvent,
  type LoungePeer,
  STORAGE_CAP_CHOICES,
  countsTowardStorageCap,
  type StorageReport,
  type WifiNetwork,
} from "@landrop/protocol";
import { mentionsMe } from "@landrop/protocol/mentions";
import { ChatStore, HttpError, imageType, machineId, platformOf, type GuestPlatform, type StorageProblem } from "./chat.js";
export type { StorageProblem } from "./chat.js";
import { LiveFiles, type TabKey } from "./live.js";
import { hardwareAddressOf, inSubnet, neighboursReadable as hostNeighboursReadable, routerAddress, scanNetwork as scanHostNetwork, type ScannedDevice } from "./network.js";
import { FolderIndex } from "./folder.js";
import { zipFolder } from "./zip.js";
import { isAllowedOrigin } from "./origin.js";
import type { ContactsStore, PairedDevice } from "./contacts.js";
import type { Discovery } from "./discovery.js";
import { PEER_GRACE_MS, PeerDirectory, peerMode, probeHealth, worthTrying } from "./peers.js";
import { clock as timeOfDay, hostPort, journal, peerRef, restoreMissLine, seconds } from "./journal.js";
import { blockerLine, blockersOf, currentMode, modeLine, readMode, type Blocker } from "./mode.js";
import { autoRestoreDue } from "./restore.js";
import { proveHealth, securityCode } from "./pair-crypto.js";
import { computerName } from "./computer-name.js";
import { registerPairing } from "./pairing.js";
import { bluetoothFinder, type Radio } from "./bluetooth.js";
import { registerStorage } from "./storage.js";
import { oldestToRemove, type CountedFile } from "./storage-cap.js";
import { cleanInSlices } from "./files-clean.js";
import { APK_DOWNLOAD, appJump, registerInstallers } from "./installers.js";
import { PEER_CONTENT_TYPE, registerPaired } from "./paired.js";
import { registerGuests, type Guests, type GuestIssues } from "./guests.js";

/** The largest thumbnail asked for (a tall photo in its bubble, BUBBLE_THUMB_STEPS), and how much of them is kept in memory. */
const THUMB_MAX_PX = 1440;
/** The most a Lounge picture fetched from its holder may be: a 1440 px JPEG is a few hundred KB. */
const LOUNGE_THUMB_MAX_BYTES = 4 * 1024 * 1024;
/** The largest websocket message: a guest's report with five screenshots (guests.ts). The app's own socket allows far less. */
const GUEST_SOCKET_BYTES = 8 * 1024 * 1024;
const THUMB_MEMORY_BYTES = 64 * 1024 * 1024;

export interface AppOptions {
  dataDir: string;
  /**
   * A photo's, video's or document's picture at most `px` on its longer side, made by the computer itself (Quick Look
   * on a Mac, the Windows shell): the grid draws that instead of reading each whole file. None where there's no maker.
   */
  thumbnail?: (path: string, px: number, name: string) => Promise<Buffer | undefined>;
  logger?: boolean;
  heartbeatMs?: number;
  /** Decides whether a remote address is the host machine; tests substitute their own. */
  isHost?: (address: string | undefined) => boolean;
  /** How long a disconnected tab's live files wait for it to reconnect before leaving the chat. */
  liveGraceMs?: number;
  /** The LANDrop app's version, reported on routes.health so every device can show it. */
  appVersion?: string;
  /**
   * Which network this history belongs to (startHost's folder name for it), reported on routes.health so the
   * Android app keeps a separate space for each Wi-Fi it meets.
   */
  networkId?: string;
  /** The built web app. Served at "/", so devices open one address for both the app and the API. */
  webDir?: string;
  /**
   * A test build (AirVite Test, or the unpackaged dev app): says `test: true` on routes.health, and only ever treats
   * other test builds as peers, as a real one only real ones.
   */
  test?: boolean;
  /** Where the host app keeps the installer it updated with, offered on routes.getLanDrop; none in tests and the terminal server. */
  installersDir?: string;
  /** Lists the other devices on the host's network, checking each for LANDrop on this port; tests substitute their own. */
  scanNetwork?: (port: number, test?: boolean) => Promise<ScannedDevice[]>;
  /** This laptop's addresses on the Wi-Fi, as it tells a paired device over Bluetooth; tests substitute their own. */
  ownUrls?: (port: number) => string[];
  /** Whether the system lets this app see the network's devices (macOS Local Network access); tests substitute their own. */
  neighboursReadable?: () => Promise<boolean>;
  /**
   * What identifies the phone or computer at an address, shared by all its browsers: by default its
   * Wi-Fi hardware address, or "host" for this machine. Tests substitute their own.
   */
  machineOf?: (address: string) => Promise<string | undefined>;
  /**
   * Called for each message a device other than the host sends to a chat the host takes part in,
   * so the host app can tell its user about it. `groupName` is set when the chat is a group. `again` is
   * set when it's a streamed file that went offline and is being shared again. `mentioned` is set when it names
   * the host's user with an @mention in a group or the Wi-Fi Lounge; `groupName` is then the Lounge's name there.
   * `repliedToMe` is set when it replies to one of the host's own messages.
   */
  /** `streams`: not a new message but streams its sender stopped (off) or shared again (on), one notice for a batch. */
  onMessage?: (event: { message: Message; groupName?: string; again?: true; mentioned?: true; repliedToMe?: true; streams?: { off: number; on: number } }) => void;
  /**
   * Passes a device's feedback on to the developer; true if it was sent. Without it (tests, a development build),
   * the feedback route answers that it is not available.
   */
  onFeedback?: (feedback: Feedback & { platform: string }) => Promise<boolean>;
  /**
   * The devices this laptop paired with, and how it finds them: kept by the host across Wi-Fi changes. Without it
   * (the terminal server, most tests) there is no pairing.
   */
  paired?: { contacts: ContactsStore; discovery: Discovery; bluetooth?: Radio; broadcast?: Broadcaster };
  /** How long a paired laptop may go unheard before a failed check makes it away; tests shorten it. */
  peerGraceMs?: number;
  /** Restore connection's first step: the host looks at which network this computer is on now (startHost's check). */
  rereadNetwork?: () => Promise<void>;
  /** This laptop's clock: only ever something else in tests of a wrong one. */
  clock?: () => number;
  /** The history file couldn't be saved to (disk full, access refused) or had vanished; the host app tells its user. */
  onStorageProblem?: (problem: StorageProblem) => void;
  /** Something new in the Notifications tab of this computer's own LANDrop, worded, so the host app can show an alert. Its kind lets the app's switches pick which to show. */
  onNotification?: (notification: { kind: AppNotification["kind"]; text: string; link: string }) => void;
  /** Someone asks to open one of this computer's private share links: the host app tells its user (opens `link`). */
  onShareRequest?: (request: { shareId: string; name: string; link: string }) => void;
  /** The host app's own folder of files it made for share links (Clipboard pictures): one in it goes when its link is deleted. */
  shareFilesDir?: string;
  /**
   * Someone else reacted to one of the host's own messages (never for a reaction taken back), so the host app can say
   * "<name> reacted ❤️ to: <message>". `groupName` is set in a group, the Lounge's name in the Wi-Fi Lounge.
   */
  onReaction?: (event: { message: Message; name: string; emoji: string; groupName?: string }) => void;
  /** True the first time it's asked after a start that cleared an older LANDrop's data, so the window says so once. */
  takeResetNote?: () => boolean;
  /**
   * The other Wi-Fis this computer kept a history for, and their Lounges read only: startHost's, which keeps them.
   * Only ever answered to this computer's own window. Without it (the terminal server, most tests) there are none.
   */
  wifis?: {
    list: () => { current: WifiNetwork; past: WifiNetwork[] };
    lounge: (id: string) => { messages: Message[]; mine: string[] } | undefined;
    /** Words for that Wi-Fi's Lounge, kept there waiting until this computer is back on it. */
    say: (id: string, from: Device, text: string, replyToId?: string) => Message;
  };
  /** Whether this computer is on a Wi-Fi now; off it, what's said in the Lounge waits for it. Always, without the host. */
  online?: () => boolean;
  /** The built guest page; by default guest.html in `webDir`. */
  guestPage?: string;
  /** Where a guest's developer reports go (the desktop app's Developer mode); without it they're dropped. */
  guestIssues?: GuestIssues;
}

interface Session {
  device: Device;
  token: string;
  tab: TabKey;
  /** Where the device connects from, so network scans can leave out devices already using LANDrop. */
  address: string;
  /** This computer's own LANDrop window rather than a guest. */
  host: boolean;
  /** The Android app's background connection, only for notifications: not shown as online, never sent typing. */
  background: boolean;
  /** Shows and shares live drafts. */
  liveTyping: boolean;
}

/**
 * Live files are fetched from the sender in pieces that start small, because players often read a
 * few KB and hang up, and double up to the maximum for sustained playback and downloads.
 * A viewer holds at most one piece in host memory.
 */
const LIVE_FIRST_PIECE_BYTES = 128 * 1024;
const LIVE_MAX_PIECE_BYTES = 2 * 1024 * 1024;

/** Network scans are reused this long, so everyone opening "Available devices" at once costs one scan. */
const NETWORK_SCAN_TTL_MS = 15_000;
/** How often, at most, the network is scanned for a paired laptop that Bonjour can't hear. */
const FALLBACK_SCAN_MS = 60_000;
/** Restore connection waits this long for answers before saying who came back. */
const RESTORE_SETTLE_MS = 4_000;
/** How long an answer to the Wi-Fi broadcast asked for a failed delivery is waited for before "no answer" is noted. */
const WHERE_ANSWER_MS = 15_000;
/** How often stuck paired devices are looked for, for the automatic Restore. */
const AUTO_RESTORE_TICK_MS = 15_000;
/** How long an address is taken to still belong to the same phone. */
const SAME_ADDRESS_MS = 24 * 60 * 60 * 1000;

type MessageParams = { id: string };

declare module "fastify" {
  interface FastifyInstance {
    /** The host is back on the same network after losing it: see buildApp. */
    networkBack(): void;
    /** Restore connection, from the host (see buildApp): who came back and who didn't. */
    restoreConnection(deviceId: string | undefined, why: string): Promise<RestoreConnectionResponse>;
    /** This laptop's name to other LANDrops, as its window has it (for the connection journal's upload). */
    selfName(): string;
    /** Developer mode's test data in this network's history, or out of it (test-data.ts); what to tell the user. */
    testData(fill: boolean): Promise<string>;
    /** Settings → Storage → Clear Wi-Fi Lounge now: this Wi-Fi's Lounge, messages and files, goes from this computer. */
    clearLounge(): Promise<void>;
    /** A fresh guest invite (guests.ts), for the host app's own menu; undefined without a Wi-Fi address or paired chats. */
    guestInvite(): { url: string; until: number } | undefined;
  }
}

export async function buildApp({
  dataDir,
  thumbnail,
  logger = false,
  heartbeatMs = 15_000,
  isHost = isHostAddress,
  liveGraceMs = 10_000,
  appVersion,
  networkId,
  webDir,
  test = false,
  installersDir,
  scanNetwork = scanHostNetwork,
  neighboursReadable = hostNeighboursReadable,
  machineOf = async (address) => (isHost(address) ? "host" : hardwareAddressOf(address)),
  onMessage,
  onNotification,
  onShareRequest,
  shareFilesDir,
  onReaction,
  onFeedback,
  onStorageProblem,
  paired,
  peerGraceMs,
  rereadNetwork,
  clock,
  takeResetNote,
  ownUrls = joinUrls,
  wifis,
  online: onWifi,
  guestPage = webDir && join(webDir, "guest.html"),
  guestIssues,
}: AppOptions) {
  const app = Fastify({
    // Shutdown must not wait on a client that never finishes reading a response (e.g. a sleeping phone).
    forceCloseConnections: true,
    logger: logger && {
      // Download URLs carry the session token in the query string; keep it out of logs.
      serializers: {
        req: (req: FastifyRequest) => ({ method: req.method, url: req.url.split("?")[0], from: req.ip }),
      },
    },
  });

  /** One entry per open socket; a device may have several tabs open. */
  const sessions = new Map<WebSocket, Session>();
  const sessionByToken = new Map<string, Session>();
  /** Devices that have connected from the host machine itself, i.e. the host app's own chat window. */
  const hostDeviceIds = new Set<string>();

  /** Devices with a page open here now, once each. */
  const pagesOpen = (): Device[] => [...new Map([...sessions.values()].filter((s) => !s.background).map((s) => [s.device.id, s.device])).values()];
  /** Who's online as every page shows it: devices with a page open here. */
  const online = (): Device[] => pagesOpen();
  /** The other LANDrops heard on this Wi-Fi now: every page lists them among the Wi-Fi Lounge's members. */
  const loungeHere = (): LoungePeer[] =>
    shuttingDown ? [] : (peers?.hereNow() ?? []).map((p) => ({ id: p.id, name: p.name, ...(p.avatarAt && { avatarAt: p.avatarAt }), ...(p.face && { face: p.face }) }));
  /**
   * Settings → Wi-Fi Lounge: whether this computer has the Lounge now. It belongs to this computer's owner, off until
   * turned on; a bare server without a host (as in tests) has no owner to ask, and keeps the Lounge on as before. Read
   * once and kept here, changed with the setting: every chat's check asks it.
   */
  let loungeIsOn = !paired || paired.contacts.loungeOn();
  const loungeOn = () => loungeIsOn;
  /** A Lounge route refused while the Lounge is off, as if there were no such thing here. */
  const loungeOnly = () => {
    if (!loungeOn()) throw new HttpError(404, "The Wi-Fi Lounge is off on this computer");
  };
  const presence = (): ServerEvent => ({ type: "presence:update", online: online(), lounge: loungeHere(), ...(!loungeOn() && { loungeOff: true as const }) });
  const sendToDevice = (deviceId: string, event: ServerEvent) => {
    const data = JSON.stringify(event);
    for (const [socket, s] of sessions) if (s.device.id === deviceId && socket.readyState === socket.OPEN) socket.send(data);
  };
  /** Adds to a device's Notifications tab, tells its open tabs, and the host app when it's this computer's own. */
  const notifyDevice = (deviceId: string, n: Pick<AppNotification, "kind" | "deviceId" | "excerpt" | "link" | "count">) => {
    const notification = store.notify(deviceId, n);
    sendToDevice(deviceId, { type: "notification:created", notification });
    if (hostDeviceIds.has(deviceId)) {
      onNotification?.({ kind: n.kind, text: describeNotification(n, (id) => store.deviceName(id) ?? paired?.contacts.byId(id)?.name ?? "A device"), link: n.link });
    }
  };
  /**
   * Sends to every connected device, or only to the members of a chat (plus any devices in `alsoTo`): the Lounge's are
   * everyone while it's on, and no one while it's off.
   */
  const broadcast = (event: ServerEvent, chatId?: string, alsoTo: string[] = []) => {
    const members = chatId === undefined ? "everyone" : (store.members(chatId) ?? []);
    const data = JSON.stringify(event);
    for (const [socket, session] of sessions) {
      if (members !== "everyone" && !members.includes(session.device.id) && !alsoTo.includes(session.device.id)) continue;
      if (socket.readyState === socket.OPEN) socket.send(data);
    }
  };

  /**
   * Tells a chat's members on this computer that `from` is typing there, or stopped. A draft, and what's picked, reach
   * only devices that have live typing on; the caller passes them only when the typist has it on too.
   */
  const deliverTyping = (chatId: string, from: string, typing: boolean, draft: string | undefined, attachments: string | undefined) => {
    const members = store.members(chatId);
    if (!members) return;
    for (const [socket, s] of sessions) {
      if (s.background || s.device.id === from || socket.readyState !== socket.OPEN) continue;
      if (members !== "everyone" && !members.includes(s.device.id)) continue;
      const shown = draft !== undefined && s.liveTyping ? draft : undefined;
      socket.send(JSON.stringify({ type: "typing", chatId, deviceId: from, typing, ...(shown !== undefined ? { draft: shown } : {}), ...(attachments && s.liveTyping ? { attachments } : {}) } satisfies ServerEvent));
    }
  };

  // A browser that never sends a readable HTTP request never reaches a route. The usual cause is one
  // insisting on HTTPS (Chrome's "Always use secure connections"); log it so "the page won't load on
  // that phone" can be traced. Resets are just phones dropping idle connections, so they're skipped.
  // Runs before Fastify's own handler, which closes the socket and loses its address.
  app.server.prependListener("clientError", (err: NodeJS.ErrnoException, socket: Socket) => {
    if (err.code === "ECONNRESET") return;
    app.log.warn(
      { from: socket.remoteAddress, code: err.code },
      "unreadable request: is that browser forcing HTTPS? AirVite serves plain HTTP on the local network",
    );
  });

  const store = await ChatStore.open(dataDir, broadcast, onStorageProblem);
  store.loungeOn = loungeOn;
  const sendToTab = (tab: TabKey, event: ServerEvent) => {
    for (const [socket, session] of sessions) {
      if (session.tab !== tab || socket.readyState !== socket.OPEN) continue;
      socket.send(JSON.stringify(event));
      return true;
    }
    return false;
  };
  const live = new LiveFiles(
    sendToTab,
    (id) => {
      store.takeOffline(id);
    },
    (id) => {
      const message = store.bringBack(id);
      if (message) sharedAgain(message, [...sessions.values()].some((s) => s.host && s.device.id === message.senderId));
    },
    liveGraceMs,
  );
  // Sockets finish closing after shutdown starts; by then the store must no longer be written to.
  let shuttingDown = false;
  app.addHook("preClose", async () => {
    shuttingDown = true;
  });
  // Being on a VPN isn't a one-off fact: it's checked as it changes, so the app can say so while it lasts. Every
  // 30 seconds: it changes a few times a day, and a check wakes the computer.
  let onVpn = !!vpnAdapter();
  const vpnWatch = setInterval(() => {
    const tunnel = vpnAdapter();
    if (!!tunnel === onVpn) return;
    onVpn = !!tunnel;
    app.log.info(onVpn ? `AirVite sees a VPN (${tunnel}); other devices may not find this computer` : "AirVite no longer sees a VPN");
    broadcast({ type: "vpn", on: onVpn });
  }, 30_000);
  vpnWatch.unref();

  app.addHook("onClose", async () => {
    clearInterval(vpnWatch);
    live.close();
    store.close();
  });

  const authenticate = (request: FastifyRequest, allowQueryToken = false): Session => {
    const header = request.headers.authorization;
    const token = header?.startsWith("Bearer ")
      ? header.slice("Bearer ".length)
      : allowQueryToken
        ? (request.query as { token?: string }).token
        : undefined;
    const session = token ? sessionByToken.get(token) : undefined;
    if (!session) throw new HttpError(401, "Missing or invalid session token");
    return session;
  };

  /**
   * Phones and other computers keep shared files for an hour, so scrolling back doesn't fetch them over the
   * Wi-Fi again. This computer already has them on disk: a browser copy would only fill it twice.
   */
  const cacheFor = (request: FastifyRequest) => (isHost(request.socket.remoteAddress) ? "no-store" : "private, max-age=3600");

  const parse = <S extends z.ZodType>(schema: S, data: unknown): z.infer<S> => {
    const result = schema.safeParse(data);
    if (!result.success) throw new HttpError(400, result.error.issues[0]?.message ?? "Invalid request");
    return result.data;
  };

  await app.register(cors, {
    origin: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    // content-encoding: big folders' lists of files are sent gzipped.
    allowedHeaders: ["authorization", "content-type", "content-encoding"],
  });
  // Big enough for a guest's report with its screenshots (guests.ts); the app's own socket keeps its smaller limit itself.
  await app.register(websocket, { options: { maxPayload: GUEST_SOCKET_BYTES } });
  // Registered after the websocket plugin so its hooks still close rejected upgrade sockets.
  app.addHook("onRequest", async (request) => {
    if (!isAllowedOrigin(request.headers.origin)) throw new HttpError(403, "Origin not allowed");
  });

  // A drawing (SVG) is shown as a picture, which never runs what it carries; opened on its own in a tab it could, so every
  // one sent from here is sandboxed: no script, nothing fetched, in a place of its own.
  app.addHook("onSend", async (_request, reply, payload) => {
    if (String(reply.getHeader("content-type") ?? "").toLowerCase().startsWith("image/svg+xml")) {
      reply.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox").header("x-content-type-options", "nosniff");
    }
    return payload;
  });

  // An Android phone's browser opening this laptop goes into the AirVite app when it has it.
  app.addHook("onRequest", async (request, reply) => {
    if (request.method !== "GET" || request.url.split("?")[0] !== "/") return;
    const jump = appJump(request.headers["user-agent"], request.headers.host, "web" in (request.query as Record<string, unknown>));
    if (jump) return reply.redirect(jump, 302);
  });
  // The app's page is this computer's own window's: a browser elsewhere on the Wi-Fi gets the guest page, which joins
  // with the QR code's invite (or says to scan it).
  app.addHook("onRequest", async (request, reply) => {
    if (request.method !== "GET" || isHost(request.socket.remoteAddress)) return;
    const path = request.url.split("?")[0]!;
    if (path === "/" || path === "/index.html" || path === "/index.txt") return reply.redirect("/g", 302);
  });

  if (webDir) {
    await app.register(fastifyStatic, {
      root: webDir,
      cacheControl: false, // set per file below
      preCompressed: true, // the web build ships .gz copies of its text files
      setHeaders: (res, path) => {
        // Build assets have content hashes in their names and never change; pages must be rechecked
        // so an updated LANDrop reaches phones on their next visit.
        const immutable = /[\\/]_next[\\/]static[\\/]/.test(path);
        res.setHeader("cache-control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
  }
  registerInstallers(app, { installersDir, webDir });

  // News from a paired laptop is kept as its exact text, so its signature can be checked over it.
  app.addContentTypeParser(PEER_CONTENT_TYPE, { parseAs: "string" }, (_request, body, done) => done(null, body));
  // Attachment bodies are streamed by the route itself, never buffered by a parser.
  app.addContentTypeParser("application/octet-stream", (_request, _payload, done) => done(null));
  // Profile photos: read from the raw request by their route, which checks what the bytes really are.
  app.addContentTypeParser(/^image\//, (_request, _payload, done) => done(null));

  // ---------- Control plane ----------

  app.get<{ Querystring: { challenge?: string } }>(routes.health, async (request) => ({
    ok: true,
    protocolVersion: PROTOCOL_VERSION,
    host: hostname(),
    ...(appVersion && { version: appVersion }),
    ...(networkId && { network: networkId }),
    // Another AirVite reads this before taking this one as a peer: a test build and a real one never connect.
    ...(test && { test: true }),
    // Lets a network scan recognise a paired laptop when Bonjour can't be heard on this Wi-Fi, and show it as
    // Bonjour would: its name, the id its default face is drawn from, and when its photo last changed.
    ...(paired && { id: paired.contacts.identity().id, ...announcedFace() }),
    // How it's connected, for the paired device's connection journal (Wi-Fi, VPN, its address): one short line.
    ...(paired && currentMode() && { mode: modeLine(currentMode()!) }),
    // It can be put in groups made on paired phones: a phone that once heard it couldn't stops greying it out.
    ...(paired && { groups: true }),
    // It plays streamed files and streams its own (paired.ts): a paired phone offers Copy or Stream for it from now on.
    ...(paired && { streams: true }),
    // Asked to prove it's this laptop (peers.ts probeHealth): signed, so nobody else can answer as it.
    ...(paired && typeof request.query.challenge === "string" && request.query.challenge.length >= 16 && request.query.challenge.length <= 64 && {
      proof: proveHealth(paired.contacts.identity(), request.query.challenge),
    }),
  }));

  // ---------- Paired devices ----------

  /** Every other LANDrop this laptop knows, and whether each is here: the only thing the window's "Here" reads. */
  /** Bluetooth, where this laptop has it: set up below, once the directory it reports to exists. */
  let nearby: ReturnType<typeof bluetoothFinder> | undefined;
  /** Asking the Wi-Fi who runs LANDrop, where the app turns it on: set up below too. */
  let asking: ReturnType<Broadcaster> | undefined;
  /** Asked of everyone on start and when the network is back; otherwise only while a paired device is away. */
  const askWhoIsHere = (everyone = false) => {
    if (everyone || paired?.contacts.paired().some((d) => !d.unpaired && !peers?.here(d.id))) asking?.ask();
  };
  const peers = paired && new PeerDirectory({ contacts: paired.contacts, network: networkId ?? "unknown", test, graceMs: peerGraceMs, onChange: (id) => peerChanged(id) });
  /** Whether this computer's window was open to hear it. */
  const tellWindow = (event: ServerEvent) => {
    const data = JSON.stringify(event);
    let told = false;
    for (const [socket, s] of sessions) {
      if (s.host && !s.background && socket.readyState === socket.OPEN) {
        socket.send(data);
        told = true;
      }
    }
    return told;
  };
  /** This laptop's name to other LANDrops: its window's, or the computer's until the window has opened. */
  /** The computer's own name, read once at start, to offer its window when it's first named. */
  let suggestedName: string | undefined;
  void computerName().then((name) => (suggestedName = name));
  const selfName = () => [...sessions.values()].find((s) => s.host)?.device.name ?? suggestedName ?? hostname().replace(/\.local$/, "");
  const port = () => (app.server.address() as { port: number }).port;
  const listed = (d: PairedDevice): KnownDevice => {
    const peer = peers?.get(d.id);
    const here = !!peers?.here(d.id);
    const awayWhy = peers?.awayWhy(d.id);
    // Here: the photo it has now. Away: the one kept from when it was here.
    const avatarAt = here ? peer?.avatarAt : d.photoAt;
    const face = peer?.face ?? d.face;
    // A paired phone's browser that joined here before the app was installed is the same phone: found at an address
    // the app was reached at today, and seen there within the week.
    const now = Date.now();
    const asked = paired!.contacts.historyAsked(d.id);
    const browsers =
      d.kind === "phone" && peer
        ? store.phoneBrowsersAt(
            peer.routes.filter((r) => (r.workedAt ?? r.seenAt) >= now - SAME_ADDRESS_MS).map((r) => new URL(r.url).hostname),
            now - 7 * SAME_ADDRESS_MS,
          )
        : undefined;
    return {
      id: d.id,
      name: d.name,
      lastSeen: peer?.lastSeenAt ?? d.lastSeen ?? 0,
      paired: true,
      here,
      state: peers?.state(d.id) ?? "away",
      ...(awayWhy && { awayWhy }),
      ...(d.unpaired && { unpaired: true as const }),
      ...(d.repairedAt && { repairedAt: d.repairedAt }),
      pairEvents: paired!.contacts.pairEvents(d.id),
      securityCode: securityCode(paired!.contacts.identity().publicKey, d.publicKey),
      ...(d.kind && { kind: d.kind }),
      ...(paired!.contacts.playsStreams(d.id) && { streams: true as const }),
      ...(paired!.contacts.cantDoGroups(d.id) && { noGroups: true as const }),
      ...(browsers?.length && { browsers }),
      ...(avatarAt && { avatarAt }),
      ...(face && { face }),
      ...(asked && { historyAsked: { got: asked.got, ...(asked.total !== undefined && { total: asked.total }) } }),
    };
  };
  /** A paired device's chat changed what it shows between the messages (a history request, say): the window redraws it. */
  const tellPaired = (id: string) => {
    const device = paired!.contacts.byId(id);
    if (device) tellWindow({ type: "device:updated", device: listed(device) });
  };
  /** This laptop's own face, as its window shows itself: other LANDrops show the same. */
  const selfFace = () => {
    const id = [...sessions.values()].find((s) => s.host)?.device.id ?? store.hostDevice();
    return id ? { id, avatarAt: store.directory().find((d) => d.id === id)?.avatarAt } : undefined;
  };
  /** What this laptop tells other LANDrops about itself besides its id: as Bonjour announces it, and on routes.health. */
  function announcedFace() {
    const face = selfFace();
    return { name: selfName(), ...(face && { face: face.id }), ...(face?.avatarAt && { avatarAt: face.avatarAt }) };
  }
  const announce = () => {
    const face = selfFace();
    if (paired && app.server.listening)
      paired.discovery.announce({ id: paired.contacts.identity().id, name: selfName(), port: port(), v: PROTOCOL_VERSION, a: face?.avatarAt, f: face?.id });
  };
  /** Photos of LANDrops heard on this Wi-Fi, fetched once per version they announce. */
  const theirPhotos = new Map<string, { a: number; data: Buffer; type: string }>();
  const theirPhoto = async (id: string) => {
    const peer = peers?.get(id);
    const url = peers?.url(id);
    const contact = paired?.contacts.byId(id);
    if (!peer || !url || !peers!.here(id)) {
      // Away: a paired laptop's kept photo.
      const data = contact?.photoAt ? await paired!.contacts.photo(id) : undefined;
      const type = data && imageType(data);
      return data && type ? { a: contact!.photoAt!, data, type } : undefined;
    }
    const a = peer.avatarAt;
    if (!a) return undefined;
    const cached = theirPhotos.get(id);
    if (cached?.a === a) return cached;
    const res = await fetch(url + routes.peerAvatar, { redirect: "error", signal: AbortSignal.timeout(3000) }).catch(() => undefined);
    if (!res?.ok || Number(res.headers.get("content-length") ?? 0) > MAX_AVATAR_BYTES) return undefined;
    const data = Buffer.from(await res.arrayBuffer());
    const type = data.length <= MAX_AVATAR_BYTES ? imageType(data) : undefined;
    if (!type) return undefined;
    const photo = { a, data, type };
    theirPhotos.set(id, photo);
    if (contact && contact.photoAt !== a) await paired!.contacts.keepPhoto(id, a, data);
    return photo;
  };
  const pairing =
    paired &&
    registerPairing(app, {
      contacts: paired.contacts,
      tellWindow,
      windowOnly: (request) => {
        if (!authenticate(request).host) throw new HttpError(403, "Only this computer's own AirVite can do that");
      },
      heard: (id) => {
        const peer = peers?.get(id);
        const url = peers?.url(id);
        return peer && url && peers!.here(id) ? { id, name: peer.name, url, v: peer.v } : undefined;
      },
      selfName,
      port,
      test,
      addressOf: (request) => normalizeAddress(request.socket.remoteAddress),
      onPaired: (device) => {
        // Pairing just talked to it there.
        if (device.url) peers?.worked(device.id, device.url, "inbound", device.name);
        pairedChat?.reachable(device.id);
      },
      onIncoming: ({ requestId, fromId, name }) => {
        for (const id of hostDeviceIds) notifyDevice(id, { kind: "pair-request", deviceId: fromId, excerpt: name, link: `#/pair/${requestId}` });
      },
      // The pairing's one notification says how it went; once paired, it opens the chat. One that ended without pairing
      // opens Devices at that device, where it can be asked again.
      onPairNews: ({ requestId, kind, deviceId, name }) => {
        const link =
          kind === "pair-done"
            ? `#/chat/${encodeURIComponent(pairChatId(deviceId))}`
            : kind === "pair-asked"
              ? `#/pair/${requestId}`
              : `#/devices/${encodeURIComponent(deviceId)}`;
        for (const id of hostDeviceIds) {
          const notification = store.renotify(id, `#/pair/${requestId}`, { kind, deviceId, excerpt: name, link });
          sendToDevice(id, { type: "notification:created", notification });
        }
      },
      listed,
    });
  /** Browser guests this laptop hosts (guests.ts), kept with the paired chats: set up once the paired chats are. */
  let guests: Guests | undefined;
  let lastFallbackScan = 0;
  const pairedChat =
    paired &&
    registerPaired(app, {
      contacts: paired.contacts,
      thumbnail: (id, path, px, name) => cachedThumbnail(id, path, px, name),
      networkId: networkId ?? "unknown",
      now: clock,
      tellWindow: (make) => {
        for (const [socket, s] of sessions) {
          if (!s.host || s.background || socket.readyState !== socket.OPEN) continue;
          const event = make({ device: s.device, liveTyping: s.liveTyping });
          if (event) socket.send(JSON.stringify(event));
        }
      },
      onMessage: (message, groupName) => {
        const mentioned = !!groupName && mentionsMe(message.text, selfName());
        // This laptop's own messages are stored as "self" in its paired chats.
        const repliedToMe = message.replyTo?.senderId === "self";
        onMessage?.({ message, ...(groupName && { groupName }), ...(mentioned && { mentioned: true as const }), ...(repliedToMe && { repliedToMe: true as const }) });
      },
      onStreamNews: (message, streams, groupName) => onMessage?.({ message, streams, ...(groupName && { groupName }) }),
      onReaction: (message, name, emoji, groupName) => onReaction?.({ message, name, emoji, ...(groupName && { groupName }) }),
      onAddedToGroup: (group, device) => {
        for (const id of hostDeviceIds) notifyDevice(id, { kind: "group-added", deviceId: device.id, excerpt: group.name, link: `#/chat/${encodeURIComponent(phoneGroupChatId(group.id))}` });
      },
      onHistoryNews: (kind, device, requestId) => {
        // Each opens the chat with them, where a request waiting for an answer shows Allow and Decline. A request's link
        // also names it, so Notifications can answer it in place.
        const chat = `#/chat/${encodeURIComponent(pairChatId(device.id))}`;
        const link = kind === "history-request" ? `${chat}/history/${encodeURIComponent(requestId)}` : chat;
        for (const id of hostDeviceIds) notifyDevice(id, { kind, deviceId: device.id, excerpt: device.name, link });
        tellWindow({ type: "device:updated", device: listed(device) });
      },
      onClipCopied: (id, device) => {
        const clip = store.sharedClip(id);
        if (clip && hostDeviceIds.has(clip.deviceId)) notifyDevice(clip.deviceId, { kind: "clip-copied", deviceId: device.id, excerpt: excerptOf(clip.text), link: `#/clipboard/shared/${encodeURIComponent(id)}` });
      },
      onUnpaired: (id, byThem) => {
        const device = paired!.contacts.byId(id);
        if (device) tellWindow({ type: "device:updated", device: listed(device) });
        // Guests here can't reach it any more: it shows as offline to them.
        if (device?.kind === "phone") broadcast(presence());
        if (device && byThem) {
          for (const host of hostDeviceIds) notifyDevice(host, { kind: "pair-unpaired", deviceId: id, excerpt: device.name, link: `#/chat/${encodeURIComponent(pairChatId(id))}` });
        }
      },
      urlOf: (id) => peers?.url(id),
      isHere: (id) => !!peers?.here(id) || !!guests?.here(id),
      onHint: (id, url) => void peers?.offered(id, url, "gossip"),
      onReached: (id, url, delivered = 1) => {
        peers?.worked(id, url, "remembered");
        // Delivered again after failing: noted once, as the phones word it.
        if (undelivered.delete(id)) {
          whereAsked.delete(id);
          journal(`delivered ${delivered} waiting ${delivered === 1 ? "message" : "messages"} to ${peerRef(paired!.contacts.byId(id)?.name, id)}`);
        }
      },
      onHeardFrom: (id, address) => peers?.heardFrom(id, address),
      onLinkLost: (id) => void peers?.linkLost(id),
      onUnreachable: (id, reason) => {
        const failedAt = peers?.url(id);
        peers?.failed(id, reason);
        const device = paired!.contacts.byId(id);
        // Each retry that fails the same way is counted, not noted again: the journal stays readable while it's stuck.
        const key = `${failedAt}|${reason}`;
        const failing = undelivered.get(id);
        if (failing?.key === key) failing.tries++;
        else {
          undelivered.set(id, { key, tries: 1 });
          journal(`couldn't deliver to ${peerRef(device?.name, id)} at ${hostPort(failedAt)}: ${reason} (${paired!.contacts.waitingCount(id)} waiting)`, true);
          // The Wi-Fi is asked below; noted once while it stays undelivered, and whether it answered in time.
          if (!whereAsked.has(id)) {
            const askedAt = Date.now();
            whereAsked.add(id);
            journal(`asked the Wi-Fi where ${peerRef(device?.name, id)} is (broadcast)`);
            setTimeout(() => {
              if ((broadcastHeard.get(id) ?? 0) < askedAt) journal(`no answer from ${peerRef(device?.name, id)} on the Wi-Fi`);
            }, WHERE_ANSWER_MS).unref();
          }
        }
        // Not reached where it's known to be, even while it shows here (it may be back on another port): the Wi-Fi is
        // asked where it is now, at most every few seconds, as the phones do.
        asking?.ask();
        // Bonjour finds it wherever it is when it can be heard; a scan is the fallback, at most once a minute, once
        // it hasn't been reached for that long either.
        const reachedAt = peers?.get(id)?.lastReachedAt ?? 0;
        if (!app.server.listening || Date.now() - reachedAt < FALLBACK_SCAN_MS || Date.now() - lastFallbackScan < FALLBACK_SCAN_MS) return;
        lastFallbackScan = Date.now();
        void scanNetwork((app.server.address() as { port: number }).port, test)
          .then((devices) => {
            for (const d of devices) {
              const found = d.landrop?.id && paired!.contacts.byId(d.landrop.id);
              if (!found || found.unpaired) continue;
              // The scan only read who it says it is: kept once it proves it.
              void peers?.offered(found.id, d.landrop!.url, "scan");
            }
          })
          .catch((err) => app.log.debug(err, "the fallback scan failed"));
      },
      // Only what this computer's own window shared goes to paired devices; a guest's stays on this Wi-Fi.
      ownClipPicture: (id) => {
        const clip = store.sharedClip(id);
        const picture = store.clipPicture(id);
        return clip && picture && (hostDeviceIds.has(clip.deviceId) || store.hostDevice() === clip.deviceId) ? picture : undefined;
      },
      mayKeep: (attachment) => mayKeep(attachment),
      onFileStored: (id) => {
        void keepWithinCap(id);
        makeAhead(id);
      },
      guests: {
        chats: () => guests?.chats() ?? [],
        sent: (message) => guests?.sent(message),
        cleared: (chatId) => guests?.cleared(chatId),
        bytes: (message, start, end) => {
          if (!guests) throw new HttpError(503, "Its sender isn't here");
          return guests.bytes(message, start, end);
        },
      },
    });
  if (paired && pairedChat) {
    const apk = webDir ? await stat(join(webDir, "LANDrop.apk")).then((f) => (f.isFile() ? { href: APK_DOWNLOAD, size: f.size } : undefined), () => undefined) : undefined;
    guests = registerGuests(app, {
      contacts: paired.contacts,
      chats: pairedChat,
      selfName,
      selfFace: () => selfFace()?.id,
      address: () => ownUrls(port())[0],
      pagePath: guestPage,
      apk,
      thumbnail: (id, attachment, px) => thumbnailOf(id, attachment, px),
      tellWindow: (event) => tellWindow(event),
      issues: guestIssues,
      shares: store.shares,
      shareThumbnail: (id, path, px, name) => cachedThumbnail(id, path, px, name),
      shareFilesDir,
      onShareRequest: ({ shareId, name }) => onShareRequest?.({ shareId, name, link: `#/shares/${encodeURIComponent(shareId)}` }),
      log: app.log,
    });
  }
  store.onFileStored = (id) => {
    void keepWithinCap(id);
    makeAhead(id);
  };

  // ---------- Storage limit (Settings → Storage → Keep at most) ----------

  /** The limit for this whole computer, kept with its paired settings; without those (a bare server) there's none. */
  const storageCap = () => paired?.contacts.storageCap() ?? 0;
  /** Until a limit is chosen nothing is removed or refused: the window is asked first (askToChoose). */
  const capChosen = () => paired?.contacts.storageCapChosen() !== undefined;
  /** When the window was last asked to choose: "Decide later" waits this long, or until the next start, to ask again. */
  let askedAt = 0;
  const ASK_AGAIN_MS = 6 * 3_600_000;
  /** Stored files being read out right now (downloads, previews, zips): never removed mid-way. */
  const serving = new Map<string, number>();
  /**
   * How many files count toward the limit, and their bytes, as both histories keep them: photos, videos and zips this computer received from others.
   * In its own LANDrop's chats, that's what anyone but its own windows sent into a chat its window is in (a private chat
   * with it, a group it's in, the Lounge, Lounge files fetched from other LANDrops); chats between guests that it only
   * carries aren't its user's downloads. In paired chats, what the other device sent. A pinned one, or one being read
   * now, is never removed.
   */
  function countedTotal(): { files: number; bytes: number } {
    const here = store.capTotal(store.hostDevice());
    const pairedHere = paired?.contacts.capTotal() ?? { files: 0, bytes: 0 };
    return { files: here.files + pairedHere.files, bytes: here.bytes + pairedHere.bytes };
  }
  /** Those files oldest first, both histories', read a few at a time as making room asks: `kept` is protected too. */
  function* countedOldest(kept?: string): Generator<CountedFile & { paired: boolean }> {
    const pinned = store.pinnedIds();
    const mark = <T extends CountedFile>(f: T, onPaired: boolean) => ({ ...f, paired: onPaired, protected: pinned.has(f.id) || serving.has(f.id) || f.id === kept });
    const here = store.capOldest(store.hostDevice(), store.hostDevices());
    const there = paired?.contacts.capOldest() ?? [][Symbol.iterator]();
    let a = here.next();
    let b = there.next();
    // The two merged by when they were stored, this Wi-Fi's first when the same.
    while (!a.done || !b.done) {
      if (!a.done && (b.done || a.value.receivedAt <= b.value.receivedAt)) {
        yield mark(a.value, false);
        a = here.next();
      } else if (!b.done) {
        yield mark(b.value, true);
        b = there.next();
      }
    }
  }
  /** The file just kept, if it counts toward the limit. */
  const countedFile = (id: string) => {
    const here = store.capFile(id, store.hostDevice(), store.hostDevices());
    const there = here ? undefined : paired?.contacts.capFile(id);
    return here ? { ...here, paired: false } : there && { ...there, paired: true };
  };
  /** False for a counted file bigger than the whole limit: it isn't fetched, and this computer's window hears why. */
  function mayKeep(file: { name: string; mimeType: string; size: number }): boolean {
    const cap = storageCap();
    if (!cap || !capChosen() || !countsTowardStorageCap(file) || file.size <= cap) return true;
    tellWindow({ type: "storage:refused", name: file.name, cap });
    return false;
  }
  /** Removes files to stay within the limit: each chat is told once of its changed messages. */
  async function evict(ids: string[], onPaired: Set<string>) {
    const byChat = new Map<string, Message[]>();
    const by = store.hostDevice() ?? "host";
    for (const id of ids) {
      if (onPaired.has(id)) {
        await pairedChat?.evictFile(id);
        continue;
      }
      const message = await store.evictFile(id, by);
      if (message) byChat.set(message.chatId, [...(byChat.get(message.chatId) ?? []), message]);
    }
    for (const [chatId, messages] of byChat) broadcast({ type: "messages:updated", chatId, messages }, chatId);
  }
  /**
   * Makes room within the limit: the oldest counted files go first. `stored` is the file just kept, never the one to
   * make room (a paired chat's file is as old as its message); bigger than the whole limit, it goes itself and the
   * window hears why. One at a time, so two files arriving together don't both remove the same ones.
   */
  let capping = Promise.resolve();
  function keepWithinCap(stored?: string): Promise<void> {
    capping = capping
      .then(async () => {
        const cap = storageCap();
        if (!cap) return;
        const fresh = stored ? countedFile(stored) : undefined;
        // Not counted (this computer's own, or not a photo, video or zip): it needs no room.
        if (stored && !fresh) return;
        // The kept total: within the limit, nothing more is read.
        const total = countedTotal().bytes;
        if (!capChosen()) {
          // Keeps everything and asks once what to do, when staying within the default would remove some.
          if (Date.now() - askedAt < ASK_AGAIN_MS) return;
          const plan = oldestToRemove(countedOldest(stored), total, cap);
          if (!plan.length) return;
          const bytes = plan.reduce((n, f) => n + f.size, 0);
          if (tellWindow({ type: "storage:ask", files: plan.length, bytes, cap })) askedAt = Date.now();
          return;
        }
        if (fresh && fresh.size > cap) {
          const message = fresh.paired ? paired?.contacts.message(fresh.id) : store.get(fresh.id);
          await evict([fresh.id], new Set(fresh.paired ? [fresh.id] : []));
          if (message?.attachment) tellWindow({ type: "storage:refused", name: message.attachment.name, cap });
          return;
        }
        const plan = oldestToRemove(countedOldest(stored), total, cap);
        if (plan.length) await evict(plan.map((f) => f.id), new Set(plan.filter((f) => f.paired).map((f) => f.id)));
      })
      .catch((err) => app.log.warn(err, "couldn't keep files within the storage limit"));
    return capping;
  }
  /** Settings → Storage: what counts toward the limit now, and what each choice would remove. */
  const keptReport = (): StorageReport["kept"] => {
    // Without paired settings there's nowhere to keep a limit, so none is offered.
    if (!paired) return undefined;
    const total = countedTotal();
    // Read once, for the smallest limit: what a bigger one removes is the start of that, the oldest first.
    const smallest = Math.min(...STORAGE_CAP_CHOICES.filter((cap) => cap > 0));
    const most = oldestToRemove(countedOldest(), total.bytes, smallest);
    const removes = STORAGE_CAP_CHOICES.map((cap) => {
      let files = 0;
      let bytes = 0;
      while (cap > 0 && files < most.length && total.bytes - bytes > cap) bytes += most[files++]!.size;
      return { cap, files, bytes };
    });
    return { files: total.files, bytes: total.bytes, cap: paired.contacts.storageCap(), removes };
  };

  app.post<{ Params: { id: string } }>(routes.unpair(":id"), async (request, reply) => {
    const { chat } = windowSession(request);
    const device = paired!.contacts.byId(request.params.id);
    if (!device) throw new HttpError(404, "Not a paired device");
    if (!device.unpaired) chat.unpair(device.id);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>(routes.historyAsk(":id"), async (request, reply) => {
    const { chat } = windowSession(request);
    chat.askHistory(request.params.id, parse(HistoryAskRequestSchema, request.body).wantFiles);
    tellPaired(request.params.id);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>(routes.historyStop(":id"), async (request, reply) => {
    const { chat } = windowSession(request);
    chat.stopHistory(request.params.id);
    tellPaired(request.params.id);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>(routes.historyAnswer(":id"), async (request, reply) => {
    const { chat } = windowSession(request);
    const { requestId, allowed } = parse(HistoryAnswerRequestSchema, request.body);
    chat.answerHistory(request.params.id, requestId, allowed);
    tellPaired(request.params.id);
    return reply.code(204).send();
  });
  app.get(routes.historyLog(":requestId"), async (request) => {
    windowSession(request);
    const log = paired!.contacts.historyLog((request.params as { requestId: string }).requestId);
    if (!log) throw new HttpError(404, "No such history request");
    return log;
  });
  // The diagnostics in Settings: the one place peers' addresses are shown.
  app.get(routes.peers, async (request): Promise<PeersReport> => {
    windowSession(request);
    return {
      network: networkId ?? "unknown",
      graceMs: peerGraceMs ?? PEER_GRACE_MS,
      ...(paired?.bluetooth && { bluetooth: paired.bluetooth.state() }),
      peers: peers!.report((id) => {
        const device = paired!.contacts.byId(id);
        return !!device && !device.unpaired;
      }),
    };
  });
  const pairedSettings = () => ({
    thumbCache: paired!.contacts.thumbCache(),
    pairMode: paired!.contacts.pairMode(),
    loungeClean: paired!.contacts.loungeClean(),
    filesClean: paired!.contacts.filesClean(),
    storageCap: paired!.contacts.storageCap(),
    lounge: loungeIsOn,
  });
  /** Auto-clean: the Lounge keeps only as many days as it's set to, checked now and every hour. */
  const cleanLounge = () => {
    const days = paired?.contacts.loungeClean() ?? 0;
    if (days) void store.cleanLounge(Date.now() - days * 86_400_000);
  };
  cleanLounge();
  const loungeSweep = setInterval(cleanLounge, 3_600_000);
  app.addHook("onClose", async () => clearInterval(loungeSweep));
  /**
   * Remove old files: files others sent more than the chosen days ago go from this computer only, their messages
   * staying as "Removed to save space": paired chats' copies, and Lounge files fetched from the LANDrop holding them.
   * Never this computer's own, and never a file its chats read from here alone. Checked now, every hour and when it's
   * changed, one run at a time, a slice at a time.
   */
  let cleaningFiles = Promise.resolve();
  const cleanFiles = () =>
    (cleaningFiles = cleaningFiles
      .then(async () => {
        const days = paired?.contacts.filesClean() ?? 0;
        if (!days || !paired) return;
        const before = Date.now() - days * 86_400_000;
        await cleanInSlices((n) => paired.contacts.dueToClean(before, n), (ids) => evict(ids, new Set(ids)));
        await cleanInSlices((n) => store.dueToClean(before, n), (ids) => evict(ids, new Set()));
      })
      .catch((err) => app.log.warn(err, "couldn't remove old files")));
  void cleanFiles();
  const filesSweep = setInterval(() => void cleanFiles(), 3_600_000);
  app.addHook("onClose", async () => {
    clearInterval(filesSweep);
    await cleaningFiles;
  });
  app.get(routes.pairedSettings, async (request) => {
    windowSession(request);
    return pairedSettings();
  });
  app.post(routes.bluetoothOn, async (request): Promise<BluetoothOnResponse> => {
    windowSession(request);
    if (!paired?.bluetooth) throw new HttpError(404, "This computer has no Bluetooth helper");
    // A Mac doesn't let an app turn Bluetooth on: its settings page does it in one click.
    if (platform() === "darwin") return { openSettings: MAC_BLUETOOTH_SETTINGS };
    paired.bluetooth.turnOn();
    return {};
  });
  app.put(routes.pairedSettings, async (request) => {
    windowSession(request);
    // pairedHistory from an older window is ignored: paired chats always show every message.
    const { pairMode, loungeClean, filesClean, storageCap, thumbCache, lounge } = parse(PairedSettingsSchema.partial(), request.body);
    if (thumbCache) {
      paired!.contacts.setThumbCache(thumbCache);
      // Made each time from now: those kept go at once. Kept: made ahead from now.
      if (thumbCache === "fresh") for (const s of thumbStores()) s.trimThumbnails(0);
      else makeAhead();
    }
    if (pairMode) paired!.contacts.setPairMode(pairMode);
    if (lounge !== undefined && lounge !== loungeIsOn) {
      paired!.contacts.setLoungeOn(lounge);
      loungeIsOn = lounge;
      // Every page hears at once; turned on, it catches up on what the other LANDrops here keep, as when one is found.
      broadcast(presence());
      if (lounge) {
        for (const d of loungePeers()) void catchUpLounge(d.url);
        sendWaitingLounge();
      }
    }
    if (loungeClean !== undefined) {
      paired!.contacts.setLoungeClean(loungeClean);
      cleanLounge();
    }
    if (filesClean !== undefined) {
      paired!.contacts.setFilesClean(filesClean);
      await cleanFiles();
    }
    // A lower limit applies at once: the window confirmed what it removes first.
    if (storageCap !== undefined) {
      paired!.contacts.setStorageCap(storageCap);
      await keepWithinCap();
    }
    return pairedSettings();
  });

  /** The window's session for a paired chat's route; guests get 403. */
  const windowSession = (request: FastifyRequest) => {
    const session = authenticate(request);
    if (!session.host || !pairedChat) throw new HttpError(403, "Only this computer's own AirVite can do that");
    return { session, chat: pairedChat };
  };
  /** Paired devices seen here this run: one of them leaving is a drop, uploaded soon. */
  const wasHereBefore = new Set<string>();
  /** Paired devices a delivery to failed since one last went through: how (address and reason), and how many times. */
  const undelivered = new Map<string, { key: string; tries: number }>();
  /** Paired devices the Wi-Fi was asked about for a failed delivery, until one gets through. */
  const whereAsked = new Set<string>();
  /** When each paired device last answered the Wi-Fi broadcast (for Restore's line, and "no answer from"). */
  const broadcastHeard = new Map<string, number>();
  /** Where Bonjour last said each LANDrop is, so the journal notes only what changed (and Restore says whether it's heard). */
  const bonjourHeard = new Map<string, string>();
  /** What the window was last told of each peer, so it hears only of what it shows changing. */
  const told = new Map<string, { state: string; why?: string; url?: string; name: string; a?: number; f?: string }>();
  /** The Lounge's members changed: every page hears once, a moment later, however many changed together. */
  let loungeSoon: ReturnType<typeof setTimeout> | undefined;
  const loungeChanged = () => {
    clearTimeout(loungeSoon);
    loungeSoon = setTimeout(() => broadcast(presence()), 250);
    loungeSoon.unref();
  };
  app.addHook("onClose", async () => clearTimeout(loungeSoon));
  /** The peer directory changed what it knows of a LANDrop: everything that follows from whether it's here. */
  function peerChanged(id: string) {
    const peer = peers!.get(id)!;
    const here = peers!.here(id);
    const now = { state: peers!.state(id), why: peers!.awayWhy(id), url: peers!.url(id), name: peer.name, a: peer.avatarAt, f: peer.face };
    const was = told.get(id);
    told.set(id, now);
    // Arrived, left, or changed its name or face while here: the Lounge's members are listed on every page.
    if ((was?.state === "here") !== here || (here && (was?.name !== now.name || was?.a !== now.a || was?.f !== now.f))) loungeChanged();
    if (was && JSON.stringify(was) === JSON.stringify(now)) {
      // Only seen again (it signed for a message, say): the window's "Delivered" follows when it was last seen.
      const found = paired!.contacts.byId(id);
      if (found) tellWindow({ type: "device:updated", device: listed(found) });
      return;
    }
    // The connection journal: a paired device arriving or leaving, where, and why it left.
    if ((was?.state === "here") !== here && paired!.contacts.byId(id)) {
      const theirMode = peerMode(id);
      journal(
        here
          ? `${peerRef(now.name, id)} here · ${hostPort(now.url)}${theirMode ? ` · their mode: ${theirMode}` : ""}`
          : `${peerRef(now.name, id)} away · last error: ${peer.lastError ?? (now.why ? now.why : "none")} · last seen ${peer.lastSeenAt ? timeOfDay(peer.lastSeenAt) : "?"}`,
        !here && wasHereBefore.has(id),
      );
      if (here) wasHereBefore.add(id);
    }
    // Bluetooth looks while a paired device is away, and the Wi-Fi is asked who's on it.
    if (was?.state !== now.state) nearby?.update();
    if (was?.state !== now.state && now.state === "away") askWhoIsHere();
    // Gossip: one paired device reached, or one lost, and those reached are asked where the others are.
    if (was?.state !== now.state && paired!.contacts.byId(id)) {
      for (const d of paired!.contacts.paired()) if (!d.unpaired && peers!.here(d.id)) pairedChat?.askWhere(d.id);
    }
    // The Devices list and the diagnostics may have changed: the window fetches them again if it's showing them.
    tellWindow({ type: "network:changed" });
    const wasHere = was?.state === "here";
    const back = here && (!wasHere || was?.url !== now.url);
    if (back && now.url) {
      void catchUpLounge(now.url);
      sendWaitingLounge();
      // Lounge files someone here asked for while it was away: they come now, from where they stopped.
      if (loungeOn()) for (const fileId of store.wantedFrom(id)) void store.pullLounge(fileId, now.url);
    }
    // Bonjour still lists one that left without a goodbye: back just as it was, it would announce nothing new.
    if (wasHere && !here) paired!.discovery.forget(id);
    const found = paired!.contacts.byId(id);
    if (!found) return;
    if (back) pairedChat?.reachable(id);
    // A paired laptop renamed is called by its new name here too, in its chat and in Devices.
    const renamed = !!now.name && found.name !== now.name;
    if (renamed) paired!.contacts.rename(id, now.name);
    const device = renamed ? { ...found, name: now.name } : found;
    // "Here", "Reaching" or "Away" (and why) under its name follows the directory. So do its name and photo.
    if (renamed || was?.state !== now.state || was?.why !== now.why || was?.a !== now.a || was?.f !== now.f) tellWindow({ type: "device:updated", device: listed(device) });
  }
  if (paired && peers) {
    let closed = false;
    // The window's Devices tab asks for what Bluetooth needs, as it changes.
    const stopState = paired.bluetooth?.onState((state) => tellWindow({ type: "bluetooth", state }));
    app.addHook("onClose", async () => stopState?.());
    if (paired.bluetooth)
      nearby = bluetoothFinder({
        radio: paired.bluetooth,
        contacts: paired.contacts,
        self: () => ({ id: paired.contacts.identity().id, name: selfName(), v: PROTOCOL_VERSION, urls: ownUrls(port()).slice(0, 4) }),
        away: () => paired.contacts.paired().filter((d) => !peers.here(d.id)),
        // Found nearby: tried at each address it gave, and here once one answers. Its photo stays as it was known.
        found: (info) => {
          const known = peers.get(info.id);
          journal(`found ${peerRef(info.name, info.id)} at ${info.urls.map(hostPort).join(", ") || "no address"} via bluetooth`);
          for (const url of info.urls) peers.sighted(info.id, url, "bluetooth", { name: info.name, v: info.v, avatarAt: known?.avatarAt, face: known?.face });
        },
      });
    // Where Bonjour isn't heard, the Wi-Fi is asked who runs LANDrop. An answer is only an address: what's there is
    // asked who it is, and kept as a paired device's route only once it proves it. Any other is listed as Bonjour would
    // have listed it, so a device Bonjour can't hear (a Huawei phone's) still shows, as on the phones (Node.kt).
    asking = paired.broadcast?.({
      test,
      port: () => (app.server.listening ? port() : undefined),
      found: (url) => {
        if (closed) return;
        void fetch(`${url}${routes.health}`, { redirect: "error", signal: AbortSignal.timeout(1_500) })
          .then((res) => res.json() as Promise<{ id?: string; test?: boolean; name?: string; host?: string; protocolVersion?: number; face?: string; avatarAt?: number }>)
          .then(({ id, test: theirs, ...them }) => {
            if ((theirs === true) !== test) return;
            if (!id || id === paired.contacts.identity().id) return;
            const device = id ? paired.contacts.byId(id) : undefined;
            if (device) {
              broadcastHeard.set(device.id, Date.now());
              journal(`found ${peerRef(device.name, device.id)} at ${hostPort(url)} via broadcast${peers.here(device.id) && peers.url(device.id) !== url ? ` (was ${hostPort(peers.url(device.id))})` : ""}`);
            }
            // Here at another address (a port that changed with a restart) is still worth checking: see worthTrying.
            if (device && !device.unpaired) {
              if (worthTrying(true, peers.here(device.id) ? peers.url(device.id) : undefined, url)) void peers.offered(device.id, url, "broadcast");
            } else if (!(peers.here(id) && peers.url(id) === url)) {
              const name = them.name ?? them.host?.replace(/\.local$/, "") ?? "";
              peers.sighted(id, url, "broadcast", { name, v: them.protocolVersion ?? 0, avatarAt: them.avatarAt, face: them.face });
            }
          })
          .catch(() => {});
      },
      onError: (err) => app.log.debug(err, "asking the Wi-Fi who runs AirVite failed"),
    });
    const stopHearing = paired.discovery.onSeen((d) => {
      if (closed) return;
      // A goodbye (or one just replaced by a new name) changes nothing yet: the directory checks once it stays quiet.
      if (d.gone) {
        if (bonjourHeard.delete(d.id)) journal(`lost ${peerRef(d.name, d.id)} on Bonjour`);
        return peers.quiet(d.id);
      }
      if (bonjourHeard.get(d.id) !== d.url) journal(`found ${peerRef(d.name, d.id)} at ${hostPort(d.url)} via Bonjour`);
      bonjourHeard.set(d.id, d.url);
      peers.sighted(d.id, d.url, "bonjour", { name: d.name, v: d.v, avatarAt: d.a, face: d.f });
      const device = paired.contacts.byId(d.id);
      // A phone paired before phones said so is drawn as one from now on.
      if (device && d.k === "phone" && device.kind !== "phone") {
        paired.contacts.markPhone(d.id);
        tellWindow({ type: "device:updated", device: listed(paired.contacts.byId(d.id)!) });
      }
      // Keep its photo for when it's away; drop the kept one once it has none.
      if (device && d.a && d.a !== device.photoAt) void theirPhoto(d.id).catch(() => {});
      else if (device && !d.a && device.photoAt) void paired.contacts.dropPhoto(d.id).catch(() => {});
    });
    app.addHook("onListen", async () => {
      announce();
      nearby?.update();
      // Those known before a restart are tried where they were, without waiting for anyone to announce them.
      peers.reconnect();
      askWhoIsHere(true);
    });
    app.addHook("onClose", async () => {
      closed = true;
      stopHearing();
      nearby?.stop();
      asking?.close();
      peers.close();
      pairing?.close();
      pairedChat?.close();
      guests?.close();
    });
  }

  // Read on each request: the host may have changed networks since it started.
  app.get(routes.join, async () => ({ urls: joinUrls((app.server.address() as { port: number }).port) }));
  // Invite a guest: a fresh QR link to the guest page. Only this computer's own window hosts guests.
  app.post(routes.guestInvite, async (request): Promise<GuestInvite> => {
    windowSession(request);
    if (!guests) throw new HttpError(404, "Guests aren't hosted here");
    const invite = guests.invite();
    if (!invite) throw new HttpError(409, "Join a Wi-Fi first: guests reach this computer over it.");
    return invite;
  });
  app.post<{ Params: { id: string } }>(routes.guestRemove(":id"), async (request, reply) => {
    windowSession(request);
    if (!guests) throw new HttpError(404, "No such guest");
    guests.remove(request.params.id);
    return reply.code(204).send();
  });
  // Who a browser joining with only an invite is: one of the past guests, or someone new.
  app.post<{ Params: { id: string } }>(routes.guestAnswer(":id"), async (request, reply) => {
    windowSession(request);
    if (!guests) throw new HttpError(404, "They've already joined");
    guests.answer(request.params.id, parse(GuestAnswerSchema, request.body ?? {}).guestId);
    return reply.code(204).send();
  });
  // Share links (guests.ts, shares.ts): only this computer's own window makes, lists and answers them.
  /** Files picked for a link, named from where they are and typed from their name when the window didn't say. */
  const pickedShareFiles = (files: { path: string; mime?: string; ratio?: number; seconds?: number }[]) =>
    files.map((f) => {
      const name = basename(f.path);
      return { ...f, name, mime: f.mime?.includes("/") ? f.mime : (typeFromName(name) ?? "application/octet-stream") };
    });
  const shareHost = (request: FastifyRequest) => {
    windowSession(request);
    if (!guests) throw new HttpError(404, "Share links aren't hosted here");
    return guests;
  };
  app.get(routes.shares, async (request) => ({ shares: shareHost(request).shares() }));
  app.post(routes.shares, async (request) => {
    const host = shareHost(request);
    const body = parse(ShareCreateSchema, request.body ?? {});
    return host.createShare({ ...body, files: pickedShareFiles(body.files) });
  });
  app.get<{ Params: { id: string } }>(routes.share(":id"), async (request) => shareHost(request).share(request.params.id));
  app.post<{ Params: { id: string } }>(routes.shareStop(":id"), async (request, reply) => {
    shareHost(request).stopShare(request.params.id);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>(routes.shareDelete(":id"), async (request, reply) => {
    shareHost(request).deleteShare(request.params.id);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>(routes.shareAnswer(":id"), async (request, reply) => {
    const { who, allow } = parse(ShareAnswerSchema, request.body ?? {});
    shareHost(request).answerShare(request.params.id, who, allow);
    return reply.code(204).send();
  });
  // Changing a live link (contract, "Share link editing"): each answers with the link as it is now.
  app.post<{ Params: { id: string } }>(routes.shareAccess(":id"), async (request) => {
    const host = shareHost(request);
    return host.setShareAccess(request.params.id, parse(ShareAccessSchema, request.body ?? {}).private);
  });
  app.post<{ Params: { id: string } }>(routes.shareLasts(":id"), async (request) => {
    const host = shareHost(request);
    return host.setShareLasts(request.params.id, parse(ShareLastsSchema, request.body ?? {}).expiry);
  });
  app.post<{ Params: { id: string } }>(routes.shareAddFiles(":id"), async (request) => {
    const host = shareHost(request);
    return host.addShareFiles(request.params.id, pickedShareFiles(parse(ShareAddFilesSchema, request.body ?? {}).files));
  });
  app.post<{ Params: { id: string; fileId: string } }>(routes.shareRemoveFile(":id", ":fileId"), async (request) => shareHost(request).removeShareFile(request.params.id, request.params.fileId));
  app.post<{ Params: { id: string } }>(routes.shareAgain(":id"), async (request) => shareHost(request).shareAgain(request.params.id));
  // A share's file itself for the window's own viewers (a video seeks by range): <video> can't send a header, so ?token=.
  app.get<{ Params: { id: string; fileId: string } }>(routes.shareFile(":id", ":fileId"), async (request, reply) => {
    const session = authenticate(request, true);
    if (!session.host || !guests) throw new HttpError(403, "Only this computer's own AirVite can do that");
    const f = await guests.shareFilePath(request.params.id, request.params.fileId);
    if (!f) throw new HttpError(404, "This file isn't there any more");
    reply.header("x-content-type-options", "nosniff").header("accept-ranges", "bytes").header("cache-control", "no-store");
    const range = parseRange(request.headers.range, f.size);
    if (range === "unsatisfiable") return reply.code(416).header("content-range", `bytes */${f.size}`).send();
    const { start, end } = range ?? { start: 0, end: f.size - 1 };
    if (range) reply.code(206).header("content-range", `bytes ${start}-${end}/${f.size}`);
    return reply
      .header("content-length", Math.max(0, end - start + 1))
      .type(f.mime || "application/octet-stream")
      .send(f.size === 0 ? "" : createReadStream(f.at, { start, end }));
  });
  // A share file's picture for the window's list and tiles: <img> can't send a header, so the token may come as ?token=.
  app.get<{ Params: { id: string; fileId: string; size: string } }>(routes.shareThumb(":id", ":fileId", ":size"), async (request, reply) => {
    const session = authenticate(request, true);
    if (!session.host || !guests) throw new HttpError(403, "Only this computer's own AirVite can do that");
    const size = Number(request.params.size);
    if (!Number.isInteger(size) || size < 32 || size > 1440) throw new HttpError(404, "No thumbnail");
    const jpeg = await guests.shareThumb(request.params.id, request.params.fileId, size);
    if (!jpeg) throw new HttpError(404, "No thumbnail");
    return reply.header("content-type", "image/jpeg").header("x-content-type-options", "nosniff").header("cache-control", "no-store").send(jpeg);
  });
  // Only this computer's own app may ask; guests' browsers get nothing.
  app.get(routes.usage, async (request, reply) => {
    if (!isHost(request.socket.remoteAddress)) return reply.code(403).send({ message: "Only the host can read this" });
    return store.usageSince(Date.now() - 24 * 60 * 60 * 1000);
  });

  /**
   * When the hardware address can't be read (macOS without Local Network access), browsers of one kind
   * on one address are one phone: the router gives each device its own address and keeps it for days.
   * Only within a day, since the address may since have gone to another phone; never for unknown kinds.
   */
  function machineByAddress(deviceId: string, address: string, platform: GuestPlatform): string | undefined {
    if (platform === "other") return undefined;
    return store.machineAt(address, platform, deviceId, Date.now() - SAME_ADDRESS_MS) ?? machineId(`address:${address}:${deviceId}`);
  }

  // Other Wi-Fis' history is this computer's user's alone: a guest on this Wi-Fi must never read what was said on another.
  const onlyOwnWindow = (request: FastifyRequest) => {
    if (!authenticate(request).host || !isHost(request.socket.remoteAddress)) throw new HttpError(403, "Only this computer's own AirVite can see other Wi-Fis");
  };
  app.get(routes.wifis, async (request) => {
    onlyOwnWindow(request);
    return wifis?.list() ?? { current: { id: networkId ?? "", name: routerAddress() ?? "This Wi-Fi", lastUsed: Date.now() }, past: [] };
  });
  app.get<{ Params: { id: string } }>(routes.wifiLounge(":id"), async (request) => {
    onlyOwnWindow(request);
    loungeOnly();
    const lounge = wifis?.lounge(request.params.id);
    if (!lounge) throw new HttpError(404, "No Lounge kept for that Wi-Fi");
    return lounge;
  });
  // Said in another Wi-Fi's Lounge from this computer's own window: it waits there, and goes when this computer is back.
  app.post<{ Params: { id: string } }>(routes.wifiLounge(":id"), async (request, reply) => {
    onlyOwnWindow(request);
    loungeOnly();
    const { device } = authenticate(request);
    const body = parse(CreateMessageRequestSchema, request.body);
    if (!("text" in body)) throw new HttpError(400, "Photos and files go in the Lounge once you're on its Wi-Fi");
    if (!wifis) throw new HttpError(404, "No Lounge kept for that Wi-Fi");
    return reply.code(201).send(wifis.say(request.params.id, device, body.text, body.replyToId));
  });

  let networkScan: { at: number; devices: Promise<ScannedDevice[]> } | undefined;
  app.get(routes.network, async (request) => {
    authenticate(request);
    // "Scan again" asks for a fresh scan; opening the picker reuses a recent one.
    const fresh = (request.query as { fresh?: string }).fresh === "1";
    if (fresh || !networkScan || Date.now() - networkScan.at > NETWORK_SCAN_TTL_MS) {
      const devices = scanNetwork((app.server.address() as { port: number }).port, test);
      networkScan = { at: Date.now(), devices };
      devices.catch(() => (networkScan = undefined)); // try again next time
    }
    // Anything already on LANDrop is in its own list: open now (by address), or joined before (by machine).
    const usingLanDrop = new Set([...sessions.values()].map((s) => s.address));
    const knownMachines = new Set(store.directory().map((d) => d.machine));
    const devices = (await networkScan.devices).filter(
      (d) => !usingLanDrop.has(d.address) && !(d.mac && knownMachines.has(machineId(d.mac))),
    );
    // Only worth a word when nothing at all was found: the scan asks devices directly when the table is hidden.
    const blocked = devices.length === 0 && !(await neighboursReadable());
    const names = store.networkNames();
    // LANDrops heard by Bonjour, to pair with: only this computer's own window pairs.
    // One that quit without a goodbye (crashed, lost power) is forgotten once it doesn't answer as itself.
    const forWindow = authenticate(request).host;
    const candidates = forWindow && peers ? peers.hereNow() : [];
    const answered = await Promise.all(candidates.map((d) => probeHealth(d.url, d.id, paired!.contacts, test)));
    const alive = candidates.filter((d, i) => {
      if (answered[i] === true) return true;
      peers!.failed(d.id, answered[i] as string);
      // Bonjour still lists it (no goodbye came), so back as it was it would announce nothing new to hear.
      paired?.discovery.forget(d.id);
      return false;
    });
    const announced: NetworkDevice[] = alive.map((d) => ({ address: new URL(d.url).hostname, kind: "computer" as const, landrop: { name: d.name, url: d.url, id: d.id, ...(d.avatarAt && { avatarAt: d.avatarAt }), ...(d.face && { face: d.face }) } }));
    const scanned = devices.filter((d) => !announced.some((a) => a.landrop!.url === d.landrop?.url || (d.landrop?.id && a.landrop!.id === d.landrop.id)));
    return {
      devices: [
        ...announced,
        ...scanned.map(({ mac, ...device }) => {
          const name = names.get(networkKey(device.address, mac));
          return name ? { ...device, name } : device;
        }),
      ],
      ...(blocked && { localNetworkBlocked: true }),
    };
  });

  app.post(routes.networkName, async (request, reply) => {
    authenticate(request);
    if (!isHost(request.socket.remoteAddress)) return reply.code(403).send({ message: "Only the host can name devices" });
    const { address, name } = parse(RenameNetworkDeviceRequestSchema, request.body);
    const found = (await networkScan?.devices.catch(() => undefined))?.find((d) => d.address === address);
    if (!found) throw new HttpError(404, "That device isn't on the Wi-Fi now");
    store.setNetworkName(networkKey(address, found.mac), name);
    return { ok: true };
  });

  app.get(routes.ws, { websocket: true }, (socket, request) => {
    let session: Session | undefined;
    let alive = true;
    socket.on("pong", () => (alive = true));
    // A big message still going out on a slow link (a long history) holds its pong back: alive while it keeps moving.
    let unsent = 0;
    const heartbeat = setInterval(() => {
      const moving = socket.bufferedAmount > 0 && socket.bufferedAmount < (unsent || Infinity);
      unsent = socket.bufferedAmount;
      if (!alive && !moving) return socket.terminate();
      alive = false;
      socket.ping();
    }, heartbeatMs);

    const reply = (event: ServerEvent) => socket.send(JSON.stringify(event));

    const onMessage = (raw: { toString(): string }) => {
      let json: unknown;
      try {
        json = JSON.parse(raw.toString());
      } catch {
        return reply({ type: "error", message: "Malformed message" });
      }
      // Checked before the schema: an older page's hello doesn't match today's, and must still learn to reload.
      const hello = json as { type?: unknown; protocolVersion?: unknown } | null;
      if (!session && hello?.type === "hello" && hello.protocolVersion !== PROTOCOL_VERSION) {
        reply({ type: "error", message: "This page is out of date. Reload to update AirVite." });
        return socket.close(1008, "Unsupported protocol version");
      }
      const parsed = ClientMessageSchema.safeParse(json);
      if (!parsed.success) return reply({ type: "error", message: "Invalid message" });
      const message = parsed.data;

      if (message.type === "hello") {
        if (session) return reply({ type: "error", message: "Already joined" });
        // Only this computer's own window gets the app now: a browser elsewhere is a guest, on the guest page (guests.ts).
        if (!isHost(request.socket.remoteAddress)) {
          reply({ type: "error", message: "Scan the QR code on the computer to chat with it." });
          return socket.close(1008, "Guests use the guest page");
        }
        const join = () => {
          const isNew = !store.hasDevice(message.deviceId);
          // A browser can't join as a paired device, or as this laptop: it would read and speak in their chats here.
          const taken = isNew && !!paired && (!!paired.contacts.byId(message.deviceId) || paired.contacts.identity().id === message.deviceId);
          if (taken || !store.authenticateDevice(message.deviceId, message.deviceSecret, message.name)) {
            reply({ type: "error", message: "This device identity is already used by another device." });
            return socket.close(1008, "Device identity mismatch");
          }
          session = {
            device: { id: message.deviceId, name: message.name },
            token: randomBytes(32).toString("base64url"),
            // Scoped to the device so another device can't claim this tab's live files.
            tab: `${message.deviceId}:${message.tabId}`,
            address: normalizeAddress(request.socket.remoteAddress),
            host: isHost(request.socket.remoteAddress),
            background: !!message.background,
            liveTyping: !!message.liveTyping,
          };
          const platform = platformOf(request.headers["user-agent"]);
          store.setConnection(message.deviceId, platform, session.address);
          if (!session.background) live.tabConnected(session.tab);
          for (const other of sessions.values()) {
            if (other.device.id === session.device.id) other.device.name = session.device.name;
          }
          sessions.set(socket, session);
          sessionByToken.set(session.token, session);
          const { device, address } = session;
          // Worked out after joining, so a slow lookup never delays it; lists group browsers once it's known.
          machineOf(address)
            .then((key) => {
              if (!sessions.has(socket)) return;
              const found = key ? machineId(key) : machineByAddress(device.id, address, platform);
              if (!found) return;
              const machine = store.setMachine(device.id, found);
              for (const s of sessions.values()) if (s.device.id === device.id) s.device.machine = machine;
              broadcast(presence());
            })
            .catch((err) => app.log.warn(err, "couldn't identify the device's machine"));
          reply({
            type: "session:welcome",
            self: session.device,
            token: session.token,
            online: online(),
            lounge: loungeHere(),
            ...(!loungeOn() && { loungeOff: true as const }),
            // This laptop's paired devices and chats are its own window's, never a guest's.
            directory: [
              ...store.directory(),
              ...(session.host && paired ? paired.contacts.paired().map(listed) : []),
              // The browser guests this laptop hosts, as their chats name them: its own window's only.
              ...(session.host ? (guests?.listed() ?? []) : []),
            ],
            // The background connection only needs names, for its notifications: no history.
            messages: session.background
              ? []
              : [...store.history(session.device.id, CHAT_FIRST), ...(session.host && pairedChat ? pairedChat.history(session.device) : [])],
            groups: [...store.groupsOf(session.device.id), ...(session.host && pairedChat ? pairedChat.groups(session.device) : [])],
            reads: [...store.readsFor(session.device.id), ...(session.host && pairedChat ? pairedChat.reads(session.device) : [])],
            chatMeta: store.metaFor(session.device.id),
            isHost: isHost(request.socket.remoteAddress),
            vpn: onVpn,
            clips: session.background
              ? []
              : [...store.clips(session.device.id), ...(session.host && pairedChat ? pairedChat.clips() : [])].sort((a, b) => b.at - a.at),
            notifications: session.background ? [] : store.notificationsFor(session.device.id),
            ...(session.host && !session.background && takeResetNote?.() && { reset: true as const }),
            ...(session.host && suggestedName && { suggestedName }),
            ...(session.host && paired?.bluetooth && { bluetooth: paired.bluetooth.state() }),
          });
          if (session.background) return;
          if (isHost(request.socket.remoteAddress)) {
            hostDeviceIds.add(session.device.id);
            for (const event of pairing?.waiting() ?? []) reply(event);
            // Guests waiting to be let in: the question stays until it's answered, in a window opened later too.
            for (const ask of guests?.asking() ?? []) reply({ type: "guest:asking", ask });
            announce();
          }
          if (isNew) {
            for (const other of store.directory()) {
              if (other.id === device.id) continue;
              notifyDevice(other.id, { kind: "joined", deviceId: device.id, link: `#/chat/${encodeURIComponent(privateChatId(other.id, device.id))}` });
            }
          }
          return broadcast(presence());
        };
        return join();
      }

      if (!session) return reply({ type: "error", message: "Send hello first" });

      if (message.type === "ping") return reply({ type: "pong" });

      if (message.type === "liveTyping") {
        session.liveTyping = message.on;
        return;
      }

      if (message.type === "typing") {
        if (session.background) return;
        if (isPairedChat(message.chatId)) {
          const live = session.liveTyping && message.typing;
          if (session.host) pairedChat?.typing(message.chatId, message.typing, live ? message.draft : undefined, live ? message.attachments : undefined);
          return;
        }
        const members = store.members(message.chatId);
        if (!members || (members !== "everyone" && !members.includes(session.device.id))) return;
        const { chatId, typing } = message;
        // Drafts, and what's picked, only between two devices that both chose live typing.
        const live = session.liveTyping && typing;
        deliverTyping(chatId, session.device.id, typing, live ? message.draft : undefined, live ? message.attachments : undefined);
        return;
      }

      if (message.type === "clip:share") {
        const clip = store.shareClip(session.device.id, message.text);
        if (!clip) return;
        broadcast({ type: "clip:shared", clip });
        if (session.host) pairedChat?.shareClip(clip);
        return;
      }

      if (message.type === "clip:copied") {
        if (session.host && pairedChat?.copiedClip(message.id)) return;
        const copied = store.copiedClip(message.id, session.device.id);
        if (!copied) return;
        sendToDevice(copied.sharer, { type: "clip:copied", id: message.id, copy: copied.copy });
        const clip = store.sharedClip(message.id);
        notifyDevice(copied.sharer, { kind: "clip-copied", deviceId: copied.copy.deviceId, excerpt: clip && excerptOf(clip.text), link: `#/clipboard/shared/${encodeURIComponent(message.id)}` });
        return;
      }

      if (message.type === "clip:unshare") {
        const clip = store.sharedClip(message.id);
        const result = store.unshareClip(message.id, session.device.id);
        // A paired device's entry, shown here, is theirs to take back too.
        if (result === "gone" && session.host && pairedChat?.clips().some((c) => c.id === message.id)) return reply({ type: "error", message: "Only whoever shared this can stop sharing it" });
        if (result === "removed" && session.host && clip && hostDeviceIds.has(clip.deviceId)) pairedChat?.unshareClip(message.id);
        if (result === "denied") return reply({ type: "error", message: "Only whoever shared this can stop sharing it" });
        if (result !== "removed") return;
        broadcast({ type: "clip:unshared", id: message.id });
        // Everyone else who could see it hears it's gone.
        for (const other of store.directory()) {
          if (other.id === session.device.id) continue;
          notifyDevice(other.id, { kind: "clip-unshared", deviceId: session.device.id, excerpt: clip && excerptOf(clip.text), link: "#/clipboard/shared" });
        }
        return;
      }

      if (message.type === "profile:update") {
        store.rename(session.device.id, message.name);
        for (const s of sessions.values()) if (s.device.id === session.device.id) s.device.name = message.name;
        // Other LANDrops know this laptop by its window's name.
        if (session.host) announce();
        broadcast(presence());
      }
    };
    // A failing database call must cost this socket, not the whole app: thrown here, it would be uncaught.
    socket.on("message", (raw: Buffer | ArrayBuffer | Buffer[]) => {
      // The websocket allows a guest's big report (GUEST_SOCKET_BYTES); the app's own messages stay within this.
      const bytes = Array.isArray(raw) ? raw.reduce((n, b) => n + b.length, 0) : raw instanceof ArrayBuffer ? raw.byteLength : raw.length;
      if (bytes > MAX_TEXT_LENGTH * 2) return socket.close(1009, "Message too big");
      try {
        onMessage(raw);
      } catch (err) {
        app.log.error(err, "handling a socket message failed");
        reply({ type: "error", message: err instanceof HttpError ? err.message : "AirVite couldn't do that. Try again." });
        socket.close(1011, "Server error");
      }
    });

    socket.on("close", () => {
      clearInterval(heartbeat);
      if (!session) return;
      sessions.delete(socket);
      sessionByToken.delete(session.token);
      const { id } = session.device;
      // Gone once its last page is: the Android app's background connection doesn't keep it here.
      if (!shuttingDown && !session.background && ![...sessions.values()].some((s) => s.device.id === id && !s.background)) {
        try {
          store.touch(id);
        } catch (err) {
          app.log.error(err, "recording when a device left failed");
        }
        store.failUploadsFrom(id).catch((err) => app.log.error(err, "failing uploads failed"));
      }
      if (session.background) return;
      if (!shuttingDown) live.tabDisconnected(session.tab);
      broadcast(presence());
    });
  });

  // Room for a folder's list of files, which can run to tens of megabytes; senders gzip big ones.
  /** Lets the host app know about a message from another device, if the host is in that chat. */
  const tellHost = (message: Message, request: FastifyRequest) => tellHostOf({ message }, isHost(request.socket.remoteAddress));
  const tellHostOf = (event: { message: Message; again?: true }, fromHostMachine: boolean) => {
    if (!onMessage || fromHostMachine) return;
    const members = store.members(event.message.chatId);
    if (members === "everyone" || (members && members.some((id) => hostDeviceIds.has(id)))) {
      const { chatId, text } = event.message;
      const mentioned = (members === "everyone" || isGroupId(chatId)) && mentionsMe(text, selfName());
      const repliedToMe = !!event.message.replyTo?.senderId && hostDeviceIds.has(event.message.replyTo.senderId);
      const loungeName = () => store.metaFor("").find((m) => m.chatId === GROUP_CHAT_ID)?.name ?? "Wi-Fi Lounge";
      onMessage({
        ...event,
        groupName: store.groupName(chatId) ?? (mentioned && chatId === GROUP_CHAT_ID ? loungeName() : undefined),
        ...(mentioned && { mentioned: true as const }),
        ...(repliedToMe && { repliedToMe: true as const }),
      });
    }
  };
  // ---------- The Wi-Fi Lounge between LANDrops ----------

  /** The other LANDrops found on this Wi-Fi, which each keep the Lounge too. */
  function loungePeers() {
    return peers?.hereNow() ?? [];
  }
  /** This LANDrop's id, which its own Lounge files' cards name as where to fetch them. */
  const loungeId = () => paired?.contacts.identity().id ?? "";
  /** What this LANDrop signs its own Lounge cards with, and its guests': its pair identity. */
  const loungeIdentity = () => paired?.contacts.identity();
  /**
   * LANDrops that can't be reached back follow the Lounge here instead: each is sent what this one learns. Files'
   * cards only to those that said they know them.
   */
  const loungeFollowers = new Set<{
    files: boolean;
    seen: boolean;
    reactions: boolean;
    send: (m: LoungeMessage) => void;
    sendSeen: (s: LoungeSeen) => void;
    sendReactions: (r: { reactions: LoungeReaction[] }) => void;
  }>();
  /** A Lounge message learned here, to everyone following this LANDrop. */
  function toFollowers(m: LoungeMessage) {
    for (const f of loungeFollowers) if (f.files || !m.file) f.send(m);
  }
  /**
   * Who has seen Lounge messages, to every other LANDrop found here and every one following this one that asked for
   * it: the sender's LANDrop keeps it, the rest ignore it. Lounge only; a private chat is never said to be seen here.
   */
  function seenToLounge(seen: LoungeSeen["seen"]) {
    if (!seen.length || !loungeOn()) return;
    for (const f of loungeFollowers) if (f.seen) f.sendSeen({ seen });
    const body = JSON.stringify({ seen });
    for (const d of loungePeers()) {
      void fetch(d.url + routes.loungeSeen, { redirect: "error", method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(5000) }).catch(() => {});
    }
  }
  /**
   * Reactions to Lounge messages, to every other LANDrop found here (with the Lounge's messages, none of them) and
   * every one following this one that asked for them.
   */
  function reactionsToLounge(reactions: LoungeReaction[]) {
    if (!reactions.length || !loungeOn()) return;
    for (const f of loungeFollowers) if (f.reactions) f.sendReactions({ reactions });
    const body = JSON.stringify({ messages: [], reactions });
    for (const d of loungePeers()) {
      void fetch(d.url + routes.lounge, { redirect: "error", method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(5000) }).catch(() => {});
    }
  }
  /** The Lounge's name, as its notifications say it. */
  const loungeName = () => store.metaFor("").find((m) => m.chatId === GROUP_CHAT_ID)?.name ?? "Wi-Fi Lounge";
  /** Someone else reacted to a message one of this computer's own windows sent: the host app says so. */
  function tellHostReaction(message: Message, name: string, emoji: string | null) {
    if (!emoji || !onReaction || !message.senderId || !hostDeviceIds.has(message.senderId)) return;
    onReaction({ message, name, emoji, groupName: message.chatId === GROUP_CHAT_ID ? loungeName() : store.groupName(message.chatId) });
  }
  /**
   * A device here read the Lounge up to `upTo`: the other LANDrops' messages it hadn't been said to have seen are said
   * now, in one note, as said by this LANDrop for its own windows (as they speak in the Lounge) and by name for a guest.
   */
  function seenByDevice(device: Device, upTo: number) {
    const ids = store.loungeSeenToTell(device.id, upTo);
    if (!ids.length) return;
    const viewerId = store.hostDevices().has(device.id) ? loungeId() : device.id;
    if (!viewerId) return;
    const at = Date.now();
    seenToLounge(ids.map((messageId) => ({ messageId, viewerId, viewerName: device.name, at })));
  }
  /**
   * Something said in the Lounge here goes to every other LANDrop found on this Wi-Fi, which keeps its own copy: words,
   * or a file's card once the file can be fetched.
   */
  function toLounge(message: Message) {
    // Still waiting for this Wi-Fi: it goes as it is then (edited or deleted since), and never before. Nothing while the Lounge is off.
    if (message.chatId !== GROUP_CHAT_ID || !loungeOn() || store.get(message.id)?.waiting) return;
    const m = store.loungeMessage(message.id, loungeId(), loungeIdentity());
    if (!m) return;
    toFollowers(m);
    const body = JSON.stringify({ messages: [m] });
    for (const d of loungePeers()) {
      void fetch(d.url + routes.lounge, { redirect: "error", method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(5000) }).catch(() => {});
    }
  }
  /** This computer's own Lounge messages said while away go now that it's back on this Wi-Fi, to every LANDrop here. */
  function sendWaitingLounge() {
    if (onWifi?.() === false || !loungeOn()) return;
    for (const m of store.loungeWaiting()) {
      store.loungeSent(m.id);
      // Deleted before it went: nobody ever had it, so there's nothing to tell.
      if (!m.deleted) toLounge(m);
    }
  }
  /** Keeps what another LANDrop handed over or had kept; each new one shows here like any Lounge message. None while it's off. */
  function fromLounge(messages: LoungeMessage[]) {
    if (!loungeOn()) return;
    for (const m of messages) {
      // Only this LANDrop's own windows speak as it.
      if (m.senderId === loungeId()) continue;
      const known = store.inLounge(m.id);
      const message = store.receiveLounge(m);
      if (!message) continue;
      // An edit isn't news to be told of again, nor a deletion.
      if (!known && !message.deleted) tellHostOf({ message }, false);
      // A voice note comes at once, like words; its sender's LANDrop is usually the one handing it over.
      if (!known && message.attachment?.status === "remote" && message.attachment.wanted && m.file) {
        const at = loungePeers().find((d) => d.id === m.file!.holder);
        if (at) void store.pullLounge(message.id, at.url);
      }
      // On to whoever follows this LANDrop: they may not have been handed it themselves.
      const card = store.loungeMessage(message.id, loungeId(), loungeIdentity());
      if (card) toFollowers(card);
    }
  }
  /**
   * Reactions another LANDrop handed over or gave with a catch-up: each read alone (one that can't be is skipped), kept
   * for a Lounge message here, the host app told of one to its own; handed over ones (`onward`) go on to whoever follows
   * this LANDrop and asked for them.
   */
  function reactionsFromLounge(raw: unknown[] | undefined, onward: boolean) {
    if (!raw?.length || !loungeOn()) return;
    const reactions = raw.flatMap((r) => {
      const read = LoungeReactionSchema.safeParse(r);
      return read.success ? [read.data] : [];
    });
    const nameOf = (id: string) => loungePeers().find((d) => d.id === id)?.name;
    for (const { message, name, emoji } of store.loungeReactions(reactions, loungeId(), nameOf)) tellHostReaction(message, name, emoji);
    if (onward && reactions.length) for (const f of loungeFollowers) if (f.reactions) f.sendReactions({ reactions });
  }
  /** Catches up on what a LANDrop just found kept in the Lounge while this one wasn't there to hear it. */
  // Declared, not assigned, so a LANDrop heard while the app is still being built can already be caught up with.
  async function catchUpLounge(url: string) {
    if (!loungeOn()) return;
    try {
      const res = await fetch(`${url}${routes.lounge}?since=${Date.now() - LOUNGE_CATCH_UP_MS}&files=1&reactions=1`, { redirect: "error", signal: AbortSignal.timeout(10_000) });
      if (res.ok) {
        const { messages, reactions } = parse(LoungeMessagesSchema, await res.json());
        fromLounge(messages);
        reactionsFromLounge(reactions, false);
      }
    } catch {
      // Not there after all, or not a LANDrop that has the Lounge yet: it hands over what's said from now on.
    }
  }
  // Open to anyone on the Wi-Fi, as the Lounge itself is: only texts, each checked, and none speaking for a device here.
  app.post(routes.lounge, { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const { messages, reactions } = parse(LoungeMessagesSchema, request.body);
    fromLounge(messages);
    reactionsFromLounge(reactions, true);
    return reply.code(204).send();
  });
  // Who saw which Lounge messages, from the LANDrop they saw them on: kept for those said here, and passed on to whoever
  // follows this LANDrop (they may not have been told themselves). Open to anyone on the Wi-Fi, as the Lounge is.
  app.post(routes.loungeSeen, async (request, reply) => {
    const { seen } = parse(LoungeSeenSchema, request.body);
    // With the Lounge off here, taken and dropped: the other LANDrop has nothing to try again.
    if (!loungeOn()) return reply.code(204).send();
    store.loungeSeen(seen, loungeId());
    for (const f of loungeFollowers) if (f.seen) f.sendSeen({ seen });
    return reply.code(204).send();
  });
  // A LANDrop that can't be reached back follows the Lounge here: everything this one learns, as it happens. Who saw
  // what only for one that asks (?seen=1): an older one would take it for a message.
  app.get<{ Querystring: { files?: string; seen?: string; reactions?: string } }>(routes.loungeLive, async (request, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    reply.raw.write(": following\n\n");
    const send = {
      files: !!request.query.files,
      seen: !!request.query.seen,
      reactions: !!request.query.reactions,
      send: (m: LoungeMessage) => reply.raw.write(`data: ${JSON.stringify(m)}\n\n`),
      sendSeen: (s: LoungeSeen) => reply.raw.write(`event: seen\ndata: ${JSON.stringify(s)}\n\n`),
      sendReactions: (r: { reactions: LoungeReaction[] }) => reply.raw.write(`event: reactions\ndata: ${JSON.stringify(r)}\n\n`),
    };
    loungeFollowers.add(send);
    // A quiet Lounge still says something now and then, so a connection nothing passes through isn't dropped.
    const beat = setInterval(() => reply.raw.write(": still here\n\n"), 25_000);
    const stop = () => {
      clearInterval(beat);
      loungeFollowers.delete(send);
    };
    request.raw.on("close", stop);
    request.raw.on("error", stop);
  });
  // With &reactions=1 the reactions to the messages it gives come too; an older LANDrop never asks, and gets none.
  app.get<{ Querystring: { since?: string; files?: string; reactions?: string } }>(routes.lounge, async (request) => {
    // Off here: as a Lounge with nothing said in it, so the one asking doesn't ask again.
    if (!loungeOn()) return { messages: [] };
    const since = Math.max(Number(request.query.since) || 0, Date.now() - LOUNGE_CATCH_UP_MS);
    const messages = store.loungeSince(since, loungeId(), !!request.query.files, loungeIdentity());
    if (!request.query.reactions) return { messages };
    const reactions = store.loungeReactionsOf(messages.map((m) => m.id), loungeId());
    return { messages, ...(reactions.length && { reactions }) };
  });
  // A file shared in the Lounge here, to any LANDrop that asks while it's offered, as the Lounge is open to all on this
  // Wi-Fi. Only this LANDrop's own, never one it fetched; always as a download, never shown inline. Ranges resume.
  app.get<{ Params: MessageParams }>(routes.loungeFile(":id"), async (request, reply) => {
    loungeOnly();
    const attachment = store.loungeServable(request.params.id);
    reply.header("content-type", "application/octet-stream").header("content-disposition", contentDisposition(attachment.name)).header("cache-control", "no-store");
    return sendFile(request, reply, request.params.id, attachment);
  });
  // A picture of one of this LANDrop's own Lounge photos or videos, offered as its file is (routes.loungeFile), at a
  // grid tile's or bubble's size: another LANDrop shows it from a few KB instead of reading the whole file.
  app.get<{ Params: { id: string; size: string } }>(routes.loungeThumb(":id", ":size"), async (request, reply) => {
    const size = Number(request.params.size);
    if (!LOUNGE_THUMB_SIZES.includes(size)) throw new HttpError(404, "No thumbnail");
    loungeOnly();
    const attachment = store.loungeServable(request.params.id);
    const kind = previewKind(attachment);
    const jpeg = kind === "image" || kind === "video" ? await thumbnailOf(request.params.id, attachment, size) : undefined;
    if (!jpeg) throw new HttpError(404, "No thumbnail");
    return reply.header("content-type", "image/jpeg").header("x-content-type-options", "nosniff").header("cache-control", "private, max-age=31536000, immutable").send(jpeg);
  });
  // Someone here asks for a Lounge file kept on another LANDrop: fetched now if it's here, else the moment it's back.
  app.post<{ Params: MessageParams }>(routes.loungeWant(":id"), async (request, reply) => {
    loungeOnly();
    const { device, host } = authenticate(request);
    const wanted = store.get(request.params.id)?.attachment;
    // Bigger than this computer's whole storage limit: not fetched, nor waited for. Its window hears why (mayKeep).
    if (wanted?.status === "remote" && !mayKeep(wanted)) {
      store.refuseLounge(request.params.id);
      if (host) return reply.code(204).send();
      throw new HttpError(413, "Too big for this computer's storage limit");
    }
    const { message, holder } = store.want(request.params.id, device.id);
    const at = loungePeers().find((d) => d.id === holder);
    if (at && message.attachment?.status === "remote") void store.pullLounge(message.id, at.url);
    return reply.code(204).send();
  });
  // Its sender stops sharing their Lounge file: every LANDrop hears so, and none can fetch it from now on.
  app.post<{ Params: MessageParams }>(routes.loungeStop(":id"), async (request, reply) => {
    loungeOnly();
    const { device } = authenticate(request);
    toLounge(store.stopSharing(request.params.id, device.id));
    return reply.code(204).send();
  });
  // Its sender deletes their Lounge message for everyone: this LANDrop signs the deletion and every LANDrop hears it.
  app.post<{ Params: MessageParams }>(routes.loungeDelete(":id"), async (request, reply) => {
    loungeOnly();
    const { device } = authenticate(request);
    toLounge(await store.deleteLounge(request.params.id, device.id));
    return reply.code(204).send();
  });
  // Its sender shares their Lounge file again: every LANDrop hears it can be fetched once more.
  app.post<{ Params: MessageParams }>(routes.loungeShare(":id"), async (request, reply) => {
    loungeOnly();
    const { device } = authenticate(request);
    toLounge(store.shareAgain(request.params.id, device.id));
    return reply.code(204).send();
  });

  /** A streamed file that went offline is shared again: whoever it's with hears so. */
  const sharedAgain = (message: Message, fromHostMachine: boolean) => {
    tellHostOf({ message, again: true }, fromHostMachine);
  };

  app.post(routes.messages, { bodyLimit: MAX_FOLDER_LIST_BYTES, preParsing: gunzipBody }, async (request, reply) => {
    const body = parse(CreateMessageRequestSchema, request.body);
    if (isPairedChat(body.chatId)) {
      const { session, chat } = windowSession(request);
      const message =
        "text" in body ? chat.sendText(session.device, body.chatId, body.text, body.replyToId) : chat.createAttachment(session.device, body.chatId, body.attachment, body.replyToId, body.albumId);
      return reply.code(201).send(message);
    }
    const { device, tab } = authenticate(request);
    // Off the Wi-Fi, words for the Lounge wait for it; its files' bytes are fetched from here, so they go only while on it.
    const away = body.chatId === GROUP_CHAT_ID && onWifi?.() === false;
    if (away && "attachment" in body) throw new HttpError(409, "Photos and files go in the Lounge once you're on its Wi-Fi");
    const message =
      "text" in body
        ? store.createText(device, body.chatId, body.text, body.replyToId, away)
        : store.createAttachment(device, body.chatId, body.attachment, body.replyToId, body.albumId, body);
    // A folder's sender also serves it while it uploads, so it can be opened straight away.
    if (message.attachment?.status === "live" || message.attachment?.folder) live.own(message.id, tab);
    // Indexed now, while its list is in hand, so the first person to open it doesn't wait.
    if ("attachment" in body && body.attachment.folder) indexOf(message.id, body.attachment.folder.files);
    tellHost(message, request);
    toLounge(message);
    return reply.code(201).send(message);
  });

  // A whole pick to a paired chat in one go: the others hear it as one album, not one file at a time.
  app.post(routes.messagesMany, { bodyLimit: MAX_FOLDER_LIST_BYTES, preParsing: gunzipBody }, async (request, reply) => {
    const body = parse(CreateMessagesRequestSchema, request.body);
    if (!isPairedChat(body.chatId)) throw new HttpError(400, "Only a paired chat takes a whole pick at once");
    const { session, chat } = windowSession(request);
    // All or none: one over the cap would otherwise leave the album half sent.
    if (body.attachments.some((a) => !a.live && a.size > MAX_ATTACHMENT_BYTES)) throw new HttpError(400, "Too big to copy: over 500 MB. Stream it instead");
    const messages = chat.createAttachments(session.device, body.chatId, body.attachments, body.replyToId, body.albumId, body.albumCount, body.albumFrom);
    return reply.code(201).send({ messages });
  });

  app.post(routes.forward, async (request, reply) => {
    const { device } = authenticate(request);
    const body = parse(ForwardMessageRequestSchema, request.body);
    const message = await store.forward(device, body.messageId, body.chatId);
    tellHost(message, request);
    toLounge(message);
    return reply.code(201).send(message);
  });

  app.patch<{ Params: MessageParams }>(routes.message(":id"), async (request) => {
    const { text } = parse(EditMessageRequestSchema, request.body);
    if (pairedChat?.owns(request.params.id)) {
      const { session, chat } = windowSession(request);
      return chat.edit(session.device, request.params.id, text);
    }
    const { device } = authenticate(request);
    const edited = store.edit(request.params.id, device.id, text);
    // The Lounge's other LANDrops take the new words too.
    toLounge(edited);
    return edited;
  });

  // `?for=me` deletes it for this device alone; otherwise for everyone (only your own, within DELETE_FOR_EVERYONE_MS).
  app.delete<{ Params: MessageParams; Querystring: { for?: string } }>(routes.message(":id"), async (request, reply) => {
    const forMe = request.query.for === "me";
    if (pairedChat?.owns(request.params.id)) {
      const { chat } = windowSession(request);
      if (forMe) chat.forgetMessage(request.params.id);
      else chat.deleteMessage(request.params.id);
      return reply.code(204).send();
    }
    const { device } = authenticate(request);
    if (forMe && !store.inLounge(request.params.id)) {
      const chatId = store.hide(request.params.id, device.id);
      sendToDevice(device.id, { type: "message:hidden", messageId: request.params.id, chatId });
      return reply.code(204).send();
    }
    // The Wi-Fi Lounge belongs to no one: deleting there is for this device alone, whoever sent it.
    if (store.inLounge(request.params.id)) {
      loungeOnly();
      store.hide(request.params.id, device.id);
      sendToDevice(device.id, { type: "message:hidden", messageId: request.params.id, chatId: GROUP_CHAT_ID });
      return reply.code(204).send();
    }
    await store.remove(request.params.id, device.id, isHost(request.socket.remoteAddress));
    return reply.code(204).send();
  });

  // Deleted for me: what this device deleted for itself in a chat, to look at and put back for TRASH_KEEP_MS.
  app.get<{ Params: MessageParams }>(routes.chatTrash(":id"), async (request) => {
    if (isPairedChat(request.params.id)) {
      const { session, chat } = windowSession(request);
      return { messages: await chat.trashed(session.device, request.params.id) };
    }
    const { device } = authenticate(request);
    return { messages: store.trashed(request.params.id, device.id) };
  });

  app.post<{ Params: MessageParams }>(routes.messageRestore(":id"), async (request, reply) => {
    if (pairedChat?.ownsTrashed(request.params.id)) {
      windowSession(request).chat.restore(request.params.id);
      return reply.code(204).send();
    }
    const { device } = authenticate(request);
    const message = store.restore(request.params.id, device.id);
    sendToDevice(device.id, { type: "message:restored", message });
    return reply.code(204).send();
  });

  app.delete<{ Params: MessageParams }>(routes.chat(":id"), async (request, reply) => {
    if (isPairedChat(request.params.id)) {
      windowSession(request).chat.clear(request.params.id);
      return reply.code(204).send();
    }
    const { device } = authenticate(request);
    const before = store.clearChat(request.params.id, device.id);
    // Every open tab of this device drops the messages; nobody else's copy changes.
    for (const [socket, s] of sessions) {
      if (s.device.id === device.id) socket.send(JSON.stringify({ type: "chat:cleared", chatId: request.params.id, before } satisfies ServerEvent));
    }
    return reply.code(204).send();
  });

  app.post<{ Params: MessageParams }>(routes.chatRead(":id"), async (request, reply) => {
    const { upTo } = parse(MarkReadRequestSchema, request.body);
    if (isPairedChat(request.params.id)) {
      const { session, chat } = windowSession(request);
      chat.read(session.device, request.params.id, upTo);
      return reply.code(204).send();
    }
    const { device } = authenticate(request);
    const read = store.markRead(request.params.id, device.id, upTo);
    // Everyone in the chat updates their ticks, including this device's other tabs.
    if (read) broadcast({ type: "chat:read", read }, read.chatId);
    // In the Lounge, the other LANDrops whose messages it now read hear who saw them.
    if (read && read.chatId === GROUP_CHAT_ID) seenByDevice(device, read.upTo);
    return reply.code(204).send();
  });

  // A page of a chat as it's scrolled, read by its index from there: the same cost at any length.
  app.get<{ Params: MessageParams }>(routes.chatPage(":id"), async (request) => {
    const { limit, ...at } = parse(ChatPageQuerySchema, request.query);
    if (isPairedChat(request.params.id)) {
      const { session, chat } = windowSession(request);
      return chat.page(session.device, request.params.id, at, limit);
    }
    const { device } = authenticate(request);
    return store.page(device.id, request.params.id, at, limit);
  });

  // A page of a chat info's Media, Files or Links, with what the whole chat holds, kept by the database.
  app.get<{ Params: MessageParams }>(routes.chatShared(":id"), async (request) => {
    const query = parse(SharedQuerySchema, request.query);
    if (isPairedChat(request.params.id)) {
      const { session, chat } = windowSession(request);
      return chat.shared(session.device, request.params.id, query);
    }
    const { device } = authenticate(request);
    return store.shared(device.id, request.params.id, query);
  });

  // Search in a chat, in the whole of it on this computer, through its words' index (search-index.ts): how many match,
  // up to SEARCH_CAP, and each match stepped to from the last, so neither grows with the chat.
  // A search read slice by slice stops once whoever asked has gone (a new search, the chat closed).
  const gone = (request: FastifyRequest) => () => request.raw.socket?.destroyed === true;
  app.get<{ Params: MessageParams }>(routes.chatSearch(":id"), async (request): Promise<ChatSearchCount> => {
    const { q } = parse(ChatSearchQuerySchema, request.query);
    if (isPairedChat(request.params.id)) {
      const { chat } = windowSession(request);
      return { count: await chat.searchCount(request.params.id, q, gone(request)) };
    }
    const { device } = authenticate(request);
    return { count: await store.searchCount(device.id, request.params.id, q, gone(request)) };
  });

  app.get<{ Params: MessageParams }>(routes.chatSearchStep(":id"), async (request): Promise<ChatSearchStep> => {
    const { q, at, row, older, dense } = parse(ChatSearchStepQuerySchema, request.query);
    const from = at === undefined || row === undefined ? undefined : { at, row };
    if (isPairedChat(request.params.id)) {
      const { chat } = windowSession(request);
      return { hit: await chat.searchStep(request.params.id, q, from, older, dense, gone(request)) };
    }
    const { device } = authenticate(request);
    return { hit: await store.searchStep(device.id, request.params.id, q, from, older, dense, gone(request)) };
  });

  // Each chat's unread count from how far this page has read it, counted here rather than from what it has loaded.
  app.post(routes.chatUnread, async (request): Promise<ChatUnread> => {
    const { reads, fallback } = parse(ChatUnreadRequestSchema, request.body);
    const session = authenticate(request);
    return {
      unread: {
        ...store.unread(session.device.id, reads, fallback),
        ...(session.host && pairedChat ? pairedChat.unread(reads, fallback) : {}),
      },
    };
  });

  app.get<{ Params: MessageParams }>(routes.messageInfo(":id"), async (request) => {
    if (pairedChat?.owns(request.params.id)) return windowSession(request).chat.info(request.params.id);
    const { device } = authenticate(request);
    return store.messageInfo(request.params.id, device.id);
  });
  // This device reacts to a message, replacing its reaction there; null takes it back. Its chat hears message:reactions.
  app.post<{ Params: MessageParams }>(routes.messageReact(":id"), async (request, reply) => {
    const { emoji } = parse(ReactRequestSchema, request.body);
    if (pairedChat?.owns(request.params.id)) {
      windowSession(request).chat.react(request.params.id, emoji);
      return reply.code(204).send();
    }
    const { device } = authenticate(request);
    const { message, changed, at } = store.react(device, request.params.id, emoji);
    if (!changed) return reply.code(204).send();
    const fromHost = hostDeviceIds.has(device.id);
    if (!fromHost) tellHostReaction(message, device.name, emoji);
    // In the Lounge, every other LANDrop hears it: this computer's own windows react as it, as they speak there.
    const by = fromHost ? loungeId() : device.id;
    if (message.chatId === GROUP_CHAT_ID && by && onWifi?.() !== false) reactionsToLounge([{ messageId: message.id, by, name: device.name, emoji, at }]);
    return reply.code(204).send();
  });
  // This device copied someone else's message: its sender sees who and how often in Message info.
  app.post<{ Params: MessageParams }>(routes.messageCopied(":id"), async (request, reply) => {
    if (pairedChat?.owns(request.params.id)) {
      windowSession(request).chat.copied(request.params.id);
      return reply.code(204).send();
    }
    const { device } = authenticate(request);
    const message = store.markCopied(request.params.id, device.id);
    if (message?.senderId) sendToDevice(message.senderId, { type: "message:copied", chatId: message.chatId, messageId: message.id });
    return reply.code(204).send();
  });

  app.post(routes.groups, async (request, reply) => {
    const create = parse(CreateGroupRequestSchema, request.body);
    // A group of paired devices is this laptop's own, made from its own window, as a phone makes one.
    if (create.paired) {
      const { session, chat } = windowSession(request);
      return reply.code(201).send(chat.createGroup(session.device, create));
    }
    const { device } = authenticate(request);
    const { name, members, icon } = create;
    const group = store.createGroup(device.id, name, members, icon);
    tellHostAdded(group, device.id, []);
    return reply.code(201).send(group);
  });

  // A device may send a few a day; that is plenty for feedback and stops a stuck button flooding the developer.
  const feedbackSent = new Map<string, number[]>();
  app.post(routes.feedback, async (request, reply) => {
    const { device } = authenticate(request);
    const input = parse(FeedbackRequestSchema, request.body);
    if (!onFeedback) throw new HttpError(503, "Feedback is not available in this build");
    const recent = (feedbackSent.get(device.id) ?? []).filter((at) => Date.now() - at < 60 * 60 * 1000);
    if (recent.length >= 5) throw new HttpError(429, "You have sent a few already. Try again in a while.");
    const sent = await onFeedback({ ...input, platform: isHost(request.socket.remoteAddress) ? "desktop" : platformOf(request.headers["user-agent"]) });
    if (!sent) throw new HttpError(502, "Could not send that. Check this computer's internet and try again.");
    feedbackSent.set(device.id, [...recent, Date.now()]);
    return reply.code(204).send();
  });

  app.patch<{ Params: MessageParams }>(routes.group(":id"), async (request) => {
    if (isPhoneGroupChat(request.params.id)) {
      const { session, chat } = windowSession(request);
      return chat.updateGroup(session.device, request.params.id, parse(UpdateGroupRequestSchema, request.body));
    }
    const { device } = authenticate(request);
    const before = store.members(request.params.id);
    const group = store.updateGroup(request.params.id, device.id, parse(UpdateGroupRequestSchema, request.body));
    tellHostAdded(group, device.id, Array.isArray(before) ? before : []);
    return group;
  });

  /** This computer's own user was just put in a group by someone else: their Notifications tab, and an alert, say so. */
  function tellHostAdded(group: Group, by: string, before: string[]) {
    for (const id of hostDeviceIds) {
      if (id === by || before.includes(id) || !group.members.includes(id)) continue;
      notifyDevice(id, { kind: "group-added", deviceId: by, excerpt: group.name, link: `#/chat/${encodeURIComponent(group.id)}` });
    }
  }

  app.patch<{ Params: { chatId: string } }>(routes.chatMeta(":chatId"), async (request) => {
    const { device } = authenticate(request);
    return store.updateMeta(request.params.chatId, device.id, parse(UpdateChatMetaRequestSchema, request.body));
  });

  app.post<{ Params: MessageParams }>(routes.leaveGroup(":id"), async (request, reply) => {
    if (isPhoneGroupChat(request.params.id)) {
      windowSession(request).chat.leaveGroup(request.params.id);
      return reply.code(204).send();
    }
    const { device } = authenticate(request);
    await store.leaveGroup(request.params.id, device.id);
    return reply.code(204).send();
  });

  // Only a group of paired devices; only its creator (the window's chat refuses anyone else).
  app.post<{ Params: MessageParams }>(routes.removeFromGroup(":id"), async (request, reply) => {
    if (!isPhoneGroupChat(request.params.id)) throw new HttpError(404, "Group not found");
    windowSession(request).chat.removeFromGroup(request.params.id, parse(RemoveGroupMemberRequestSchema, request.body).member);
    return reply.code(204).send();
  });

  // ---------- Clipboard pictures ----------

  app.post(routes.clipPictures, async (request, reply) => {
    const session = authenticate(request);
    const declared = Number(request.headers["content-length"] ?? 0);
    if (declared > MAX_CLIP_PICTURE_BYTES) throw new HttpError(413, "That picture is too big to share: over 10 MB");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request.raw as AsyncIterable<Buffer>) {
      size += chunk.length;
      // Stop reading early rather than buffer an oversized body.
      if (size > MAX_CLIP_PICTURE_BYTES) throw new HttpError(413, "That picture is too big to share: over 10 MB");
      chunks.push(chunk);
    }
    const clip = await store.shareClipPicture(session.device.id, Buffer.concat(chunks));
    if (!clip) return reply.code(409).send({ message: "You've already shared this picture" });
    broadcast({ type: "clip:shared", clip });
    if (session.host && pairedChat) {
      // Kept first, so a paired device that fetches it at once finds it; without the copy, this Wi-Fi's still serves.
      const picture = store.clipPicture(clip.id);
      if (picture) await pairedChat.keepOwnClipPicture(clip.id, picture.path).catch((err) => app.log.warn(err, "couldn't keep a shared picture for paired devices"));
      pairedChat.shareClip(clip);
    }
    return clip;
  });

  app.get<{ Params: MessageParams }>(routes.clipPicture(":id"), async (request, reply) => {
    const session = authenticate(request, true);
    // Everyone's shared on this Wi-Fi; a paired device's only for this computer's own window, as its clips are.
    const own = store.clipPicture(request.params.id);
    const theirs = !own && session.host ? pairedChat?.clipPicture(request.params.id) : undefined;
    const picture = own ?? theirs;
    if (!picture) throw new HttpError(404, "No such picture");
    // An entry's picture never changes: its id names it.
    return reply
      .header("content-type", picture.mimeType)
      .header("content-length", picture.size)
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'; sandbox")
      .header("cache-control", "private, max-age=31536000, immutable")
      .send(createReadStream(picture.path));
  });

  // ---------- Profile photos ----------

  app.put<{ Params: MessageParams }>(routes.deviceAvatar(":id"), async (request) => {
    const { device } = authenticate(request);
    if (request.params.id !== device.id) throw new HttpError(403, "You can only change your own photo");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request.raw as AsyncIterable<Buffer>) {
      size += chunk.length;
      // Stop reading early rather than buffer an oversized body.
      if (size > MAX_AVATAR_BYTES) throw new HttpError(413, "That photo is too large");
      chunks.push(chunk);
    }
    const updated = await store.setAvatar(device.id, Buffer.concat(chunks));
    broadcast({ type: "device:updated", device: updated });
    announce();
    return updated;
  });

  app.delete<{ Params: MessageParams }>(routes.deviceAvatar(":id"), async (request) => {
    const { device } = authenticate(request);
    if (request.params.id !== device.id) throw new HttpError(403, "You can only change your own photo");
    const updated = await store.removeAvatar(device.id);
    broadcast({ type: "device:updated", device: updated });
    announce();
    return updated;
  });

  app.post(routes.mergeDevices, async (request, reply) => {
    authenticate(request);
    if (!isHost(request.socket.remoteAddress)) return reply.code(403).send({ message: "Only the host can merge devices" });
    const merged = store.mergeDevices(parse(MergeDevicesRequestSchema, request.body).deviceIds);
    for (const device of merged) {
      for (const s of sessions.values()) if (s.device.id === device.id) s.device.machine = device.machine;
      broadcast({ type: "device:updated", device });
    }
    broadcast(presence());
    return { devices: merged };
  });

  registerStorage(app, {
    store,
    dataDir,
    networkId,
    hostSession: (request) => {
      const session = authenticate(request);
      if (!session.host) throw new HttpError(403, "Only the host computer can manage its storage");
      return session;
    },
    sendToDevice,
    broadcast,
    notifyDevice,
    hostDeviceIds,
    kept: keptReport,
    thumbs: () => (paired ? { cache: paired.contacts.thumbCache(), bytes: store.thumbnailBytes() + paired.contacts.thumbnailBytes() } : undefined),
  });

  app.post(routes.notificationsRead, async (request, reply) => {
    const { device } = authenticate(request);
    const { upTo } = parse(NotificationsReadRequestSchema, request.body);
    store.readNotifications(device.id, upTo);
    sendToDevice(device.id, { type: "notifications:read", upTo });
    return reply.code(204).send();
  });

  /** This laptop's own photo, for the LANDrops on this Wi-Fi: it's the face they show next to its name. */
  app.get(routes.peerAvatar, async (_request, reply) => {
    const own = selfFace();
    const avatar = own && (await store.avatar(own.id));
    if (!avatar) throw new HttpError(404, "No photo");
    return reply.header("content-type", avatar.type).header("x-content-type-options", "nosniff").header("content-security-policy", "default-src 'none'; sandbox").header("cache-control", "no-store").send(avatar.data);
  });

  app.get<{ Params: MessageParams }>(routes.deviceAvatar(":id"), async (request, reply) => {
    const session = authenticate(request, true);
    // Another LANDrop laptop's photo comes from that laptop, for this computer's own window; a phone guests chat with
    // through this computer, for them too.
    const avatar = (await store.avatar(request.params.id)) ?? (session.host ? await theirPhoto(request.params.id) : undefined);
    if (!avatar) throw new HttpError(404, "No photo");
    // The URL carries the photo's version, so it can be cached until it changes.
    return reply
      .header("content-type", avatar.type)
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'; sandbox")
      .header("cache-control", "private, max-age=31536000, immutable")
      .send(avatar.data);
  });

  // ---------- Data plane ----------

  app.put<{ Params: MessageParams }>(routes.attachmentData(":id"), async (request) => {
    const length = request.headers["content-length"];
    if (pairedChat?.owns(request.params.id)) {
      return windowSession(request).chat.receiveUpload(request.params.id, request.raw, length === undefined ? undefined : Number(length));
    }
    const { device } = authenticate(request);
    return store.receive(request.params.id, device.id, request.raw, length === undefined ? undefined : Number(length));
  });

  // Send again: your own file that didn't finish sending waits for its bytes once more, then uploads as before.
  app.post<{ Params: MessageParams }>(routes.attachmentRetry(":id"), async (request, reply) => {
    if (pairedChat?.owns(request.params.id)) windowSession(request).chat.retryUpload(request.params.id);
    else store.retryUpload(request.params.id, authenticate(request).device.id);
    return reply.code(204).send();
  });

  app.put<{ Params: MessageParams }>(routes.streamData(":id"), async (request, reply) => {
    const { tab } = authenticate(request);
    await live.deliver(request.params.id, tab, request.raw, Number(request.headers["content-length"]));
    return reply.code(204).send();
  });

  // The sender picked an offline file again: this tab serves it from now on.
  app.post<{ Params: MessageParams }>(routes.rehost(":id"), async (request, reply) => {
    const { device, tab } = authenticate(request);
    const { message, again } = store.rehost(request.params.id, device.id);
    live.own(message.id, tab);
    if (again) sharedAgain(message, isHost(request.socket.remoteAddress));
    return reply.code(204).send();
  });

  // Save a copy of a file a paired device streamed to this laptop: read whole from it and kept here.
  app.post<{ Params: MessageParams }>(routes.streamKeep(":id"), async (request, reply) => {
    if (!pairedChat?.owns(request.params.id)) throw new HttpError(404, "Message not found");
    await windowSession(request).chat.keepStreamed(request.params.id);
    return reply.code(204).send();
  });

  // Stop sharing one of this laptop's own streamed files, or share it again.
  app.post<{ Params: MessageParams }>(routes.streamShare(":id"), async (request, reply) => {
    if (!pairedChat?.owns(request.params.id)) throw new HttpError(404, "Message not found");
    const { shared } = parse(StreamShareRequestSchema, request.body);
    windowSession(request).chat.shareStreamed(request.params.id, shared);
    return reply.code(204).send();
  });

  // An album's streams stopped, or shared again, at once: the others hear it once, not once per file.
  app.post(routes.streamShareMany, async (request, reply) => {
    const { ids, shared, album } = parse(StreamShareManyRequestSchema, request.body);
    const { chat } = windowSession(request);
    const own = ids.filter((id) => pairedChat?.owns(id));
    if (album) chat.shareAlbum(own, shared);
    else for (const id of own) chat.shareStreamed(id, shared);
    return reply.code(204).send();
  });

  app.post<{ Params: MessageParams }>(routes.attachmentChecksum(":id"), async (request) => {
    const { sha256 } = parse(SubmitChecksumRequestSchema, request.body);
    if (pairedChat?.owns(request.params.id)) {
      const { session, chat } = windowSession(request);
      return chat.verifyUpload(session.device, request.params.id, sha256);
    }
    const { device } = authenticate(request);
    const message = await store.verify(request.params.id, device.id, sha256);
    // A Lounge file is offered to the other LANDrops once it's all here; one for a paired phone goes to it now.
    toLounge(message);
    return message;
  });

  /** An attachment the requester may read now, from a paired chat (this laptop's window only) or this Wi-Fi's history. */
  const readableAttachment = (request: FastifyRequest, id: string): Attachment => {
    if (pairedChat?.owns(id) || pairedChat?.ownsTrashed(id)) {
      if (!authenticate(request, true).host) throw new HttpError(404, "Attachment not found");
      return pairedChat.availableAttachment(id);
    }
    return store.availableAttachment(id, authenticate(request, true).device.id);
  };

  app.get<{ Params: MessageParams }>(routes.attachment(":id"), async (request, reply) => {
    // Someone else's Lounge file not fetched here, opened to read (a PDF, a text file): from its sender, kept nowhere here.
    const remote = store.loungeRemote(request.params.id, authenticate(request, true).device.id);
    if (remote) return readFromHolder(request, reply, request.params.id, remote, false);
    const attachment = readableAttachment(request, request.params.id);
    // A neutral type and "attachment" disposition: downloads are saved, never rendered or executed.
    reply
      .header("content-type", "application/octet-stream")
      .header("content-disposition", contentDisposition(attachment.name));
    // This computer has the file on disk already: don't let its browser keep a second copy.
    if (isHost(request.socket.remoteAddress)) reply.header("cache-control", "no-store");
    // Not on this computer: the browser keeping it a while is what spares its sender sending it again.
    if (attachment.streamed && attachment.status === "live") reply.header("cache-control", "private, max-age=3600");
    if (attachment.folder) return sendFolderZip(reply, request.params.id, attachment);
    return sendFile(request, reply, request.params.id, attachment);
  });

  app.get<{ Querystring: { ids?: string; name?: string } }>(routes.zip, async (request, reply) => {
    authenticate(request, true);
    const ids = [...new Set((request.query.ids ?? "").split(",").filter(Boolean))];
    if (!ids.length || ids.length > MAX_ZIP_ITEMS) throw new HttpError(400, `Choose 1 to ${MAX_ZIP_ITEMS} files`);
    // Every file must be readable now: one left out silently would make a zip that looks complete but isn't.
    const chosen = ids.map((id) => ({ id, attachment: readableAttachment(request, id) }));
    // A folder's bytes are its files back to back: as one entry they'd be one unusable file. Folders are saved from their own bubble.
    if (chosen.some(({ attachment }) => attachment.folder)) throw new HttpError(415, "Folders are saved from their own message");
    const folder = zipName(request.query.name ?? "");
    const taken = new Set<string>();
    const files = chosen.map(({ attachment }) => {
      const name = uniqueName(zipName(attachment.name) || "file", taken);
      return { path: folder ? `${folder}/${name}` : name, size: attachment.size };
    });
    // The chosen files back to back, as zipFolder reads a folder's bytes.
    async function* everything() {
      for (const { id, attachment } of chosen) yield* await readBytes(id, attachment, 0, attachment.size - 1);
    }
    const { size, stream } = zipFolder(files, async () => everything());
    reply
      .header("content-type", "application/zip")
      .header("content-disposition", contentDisposition(`${folder || "AirVite"}.zip`))
      .header("x-content-type-options", "nosniff")
      .header("content-length", size);
    if (isHost(request.socket.remoteAddress)) reply.header("cache-control", "no-store");
    return reply.send(stream);
  });

  app.get<{ Params: MessageParams; Querystring: { size?: string } }>(routes.attachmentPreview(":id"), async (request, reply) => {
    // ?size=N: its thumbnail, made from the file on this computer, or 404 where none can be (the caller then reads the
    // file itself). A grid of thousands reads a few KB for each tile instead of each whole photo or video.
    if (request.query.size !== undefined) return sendThumbnail(request, reply, request.params.id, Number(request.query.size));
    // Someone else's Lounge photo or video not fetched here: read from its sender as it's shown, kept nowhere here.
    const remote = store.loungeRemote(request.params.id, authenticate(request, true).device.id);
    if (remote) return readFromHolder(request, reply, request.params.id, remote, true);
    const attachment = readableAttachment(request, request.params.id);
    if (!previewKind(attachment)) throw new HttpError(415, "This attachment has no preview");
    // Only allow-listed image, video and audio types reach here. The sandboxing CSP means that even a
    // file mislabelled by its sender can't run script if someone opens this URL directly.
    reply
      .header("content-type", attachment.mimeType.toLowerCase())
      .header("content-disposition", contentDisposition(attachment.name).replace(/^attachment/, "inline"))
      .header("content-security-policy", "default-src 'none'; sandbox")
      .header("cache-control", attachment.streamed && attachment.status === "live" ? "private, max-age=3600" : cacheFor(request));
    return sendFile(request, reply, request.params.id, attachment);
  });

  /**
   * Thumbnails, each made once: kept with the history (thumbs.ts) so they outlive a restart, and the most used in memory
   * as well, oldest let go past the cap. A grid's tile is then a quick read, not Quick Look making it again.
   */
  const thumbs = new Map<string, Buffer>();
  let thumbBytes = 0;
  // Asked again while it's being made (a grid and the background at once): the same making is waited for.
  const making = new Map<string, Promise<Buffer | undefined>>();
  const thumbStore = (id: string) => (pairedChat?.owns(id) ? pairedChat : store);
  const thumbStores = () => (pairedChat ? [store, pairedChat] : [store]);
  /** Kept unless chosen to be made each time; until asked, those seen are kept but none made ahead. */
  const thumbCache = () => paired?.contacts.thumbCache();
  async function cachedThumbnail(id: string, path: string, size: number, name: string): Promise<Buffer | undefined> {
    return keptThumbnail(id, size, () => (thumbnail ? thumbnail(path, size, name).catch(() => undefined) : Promise.resolve(undefined)));
  }
  async function keptThumbnail(id: string, size: number, make: () => Promise<Buffer | undefined>): Promise<Buffer | undefined> {
    const key = `${id} ${size}`;
    const kept = thumbs.get(key);
    if (kept) {
      // Used again: it moves to the newest end.
      thumbs.delete(key);
      thumbs.set(key, kept);
      return kept;
    }
    let jpeg: Buffer | undefined;
    const keep = thumbCache() !== "fresh";
    try {
      if (keep) jpeg = thumbStore(id).thumbnail(id, size);
    } catch {
      // The history can't be read just now: made again instead.
    }
    if (!jpeg) {
      let made = making.get(key);
      if (!made) {
        made = make().then((made) => {
          try {
            // Chosen again meanwhile: made each time from now, so not kept.
            if (made && thumbCache() !== "fresh") {
              // Within THUMB_CACHE_BYTES across this Wi-Fi's history and the paired chats: the least recently seen go.
              const into = thumbStore(id);
              into.keepThumbnail(id, size, made);
              into.trimThumbnails(THUMB_CACHE_BYTES - thumbStores().reduce((n, s) => n + (s === into ? 0 : s.thumbnailBytes()), 0));
            }
          } catch {
            // Not kept this time; made again next time.
          }
          return made;
        });
        making.set(key, made);
        void made.finally(() => making.delete(key));
      }
      jpeg = await made;
    }
    if (!jpeg) return undefined;
    thumbs.set(key, jpeg);
    thumbBytes += jpeg.length;
    for (const [k, b] of thumbs) {
      if (thumbBytes <= THUMB_MEMORY_BYTES) break;
      thumbs.delete(k);
      thumbBytes -= b.length;
    }
    return jpeg;
  }
  /** A message's thumbnail: made by its sender (streamed here from a paired device, which has the file), or from its file here. */
  async function thumbnailOf(id: string, attachment: Attachment, size: number): Promise<Buffer | undefined> {
    if (attachment.streamed && attachment.status === "live" && pairedChat?.owns(id)) return keptThumbnail(id, size, () => pairedChat.senderThumbnail(id, size));
    const path = pairedChat?.owns(id) || pairedChat?.ownsTrashed(id) ? await pairedChat.localPath(id) : attachment.status === "ready" ? store.storedPath(id) : undefined;
    return path ? cachedThumbnail(id, path, size, attachment.name) : undefined;
  }
  /**
   * Someone else's Lounge photo or video still on its sender: its picture from the LANDrop holding it (routes.loungeThumb),
   * at the nearest size it serves, kept like any other so it's fetched once. Undefined where the holder has none (an older
   * LANDrop, or away): the window then reads the file from its sender as before.
   */
  async function holderThumbnail(id: string, holder: string, size: number): Promise<Buffer | undefined> {
    const px = [...LOUNGE_THUMB_SIZES].reverse().find((s) => s <= size) ?? LOUNGE_THUMB_SIZES[0]!;
    return keptThumbnail(id, px, async () => {
      const at = loungePeers().find((d) => d.id === holder);
      if (!at) return undefined;
      try {
        let res = await fetch(at.url + routes.loungeThumb(id, px), { redirect: "error", signal: AbortSignal.timeout(15_000) });
        // The holder is busy making others (503): asked again when it says, a couple of times, then read as before.
        for (let tries = 1; res.status === 503 && tries < 3; tries++) {
          await res.body?.cancel().catch(() => {});
          const wait = Math.min(Math.max(Number(res.headers.get("retry-after")) || 2, 1), 5);
          await new Promise((r) => setTimeout(r, wait * 1000));
          res = await fetch(at.url + routes.loungeThumb(id, px), { redirect: "error", signal: AbortSignal.timeout(15_000) });
        }
        if (!res.ok || !res.body || res.headers.get("content-type")?.split(";")[0]?.trim() !== "image/jpeg") return undefined;
        const chunks: Buffer[] = [];
        let length = 0;
        for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
          length += chunk.length;
          // No picture of a bubble's size is this big: not taken.
          if (length > LOUNGE_THUMB_MAX_BYTES) return undefined;
          chunks.push(Buffer.from(chunk));
        }
        const jpeg = Buffer.concat(chunks);
        return jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg[2] === 0xff ? jpeg : undefined;
      } catch {
        return undefined;
      }
    });
  }
  const sendThumbnail = async (request: FastifyRequest, reply: FastifyReply, id: string, size: number) => {
    const remote = store.loungeRemote(id, authenticate(request, true).device.id);
    const attachment = remote ? undefined : readableAttachment(request, id);
    if (!Number.isInteger(size) || size < 32 || size > THUMB_MAX_PX) throw new HttpError(404, "No thumbnail");
    const jpeg = remote
      ? previewKind(remote.attachment) === "image" || previewKind(remote.attachment) === "video" ? await holderThumbnail(id, remote.holder, size) : undefined
      : await thumbnailOf(id, attachment!, size);
    if (!jpeg) throw new HttpError(404, "No thumbnail");
    return reply
      .header("content-type", "image/jpeg")
      .header("x-content-type-options", "nosniff")
      // A message's thumbnail never changes: another device keeps it rather than asking again across the Wi-Fi.
      .header("cache-control", isHost(request.socket.remoteAddress) ? "no-store" : "private, max-age=31536000, immutable")
      .send(jpeg);
  };

  /**
   * Grid thumbnails made ahead, one at a time beside whatever a screen asks for, so a grid finds them ready: each photo
   * and video as it's stored, and once, a few at a time, those kept from before.
   */
  const ahead: string[] = [];
  let aheadRunning = false;
  let backlog: { chat: string; at: number; row: number } | undefined | "done";
  function makeAhead(id?: string): void {
    if (!thumbnail || thumbCache() !== "keep") return;
    if (id) ahead.push(id);
    if (!aheadRunning) void runAhead();
  }
  async function runAhead(): Promise<void> {
    aheadRunning = true;
    try {
      // Until it's chosen to make them each time instead.
      while (thumbCache() === "keep") {
        if (!ahead.length && backlog !== "done") {
          const next = store.withoutThumbnails(GRID_THUMB_PX, backlog, 20);
          ahead.push(...next.map((n) => n.id));
          backlog = next.at(-1) ?? "done";
        }
        const id = ahead.shift();
        if (!id) return;
        try {
          const attachment = pairedChat?.owns(id) ? pairedChat.availableAttachment(id) : store.get(id)?.attachment;
          const kind = attachment && previewKind(attachment);
          if (attachment && (kind === "image" || kind === "video")) await thumbnailOf(id, attachment, GRID_THUMB_PX);
        } catch {
          // Gone or unreadable meanwhile: nothing to make.
        }
      }
    } finally {
      aheadRunning = false;
    }
  }
  makeAhead();

  /**
   * Bytes of a Lounge photo or video from the LANDrop holding it, passed straight through, so it shows and plays here
   * without being kept. The holder is asked from the first byte wanted to its end (a phone serves only that kind of
   * range) and the reply is cut to what was asked; one that ignores ranges is skipped through. Its sender away: 503.
   * `inline` as routes.attachmentPreview serves (only photos, videos and audio); otherwise as routes.attachment does.
   */
  const readFromHolder = async (
    request: FastifyRequest,
    reply: FastifyReply,
    id: string,
    { attachment, holder }: { attachment: Attachment; holder: string },
    inline: boolean,
  ) => {
    if (inline && !previewKind(attachment)) throw new HttpError(415, "This attachment has no preview");
    const at = loungePeers().find((d) => d.id === holder);
    if (!at) throw new HttpError(503, "Its sender isn't here");
    const range = parseRange(request.headers.range, attachment.size);
    if (range === "unsatisfiable") return reply.code(416).header("content-range", `bytes */${attachment.size}`).send();
    const { start, end } = range ?? { start: 0, end: attachment.size - 1 };
    const controller = new AbortController();
    reply.raw.once("close", () => controller.abort());
    // Only the answer must come soon: a video may then play for as long as it lasts.
    const slow = setTimeout(() => controller.abort(), 10_000);
    let res: Response;
    try {
      res = await fetch(at.url + routes.loungeFile(id), { redirect: "error", headers: start > 0 ? { range: `bytes=${start}-` } : {}, signal: controller.signal });
    } catch {
      throw new HttpError(503, "Its sender isn't here");
    } finally {
      clearTimeout(slow);
    }
    if (res.status === 404 || res.status === 410) throw new HttpError(410, "No longer shared");
    if (!res.ok || !res.body) throw new HttpError(502, "Its sender couldn't send it");
    const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
    const skipFirst = res.status === 206 ? 0 : start;
    // The holder's answer cut to what was asked, read only as fast as it's sent on (Readable.from): once all of it is
    // here, the rest isn't read from the holder; cut off by it mid-way, this fails rather than ending short.
    const cut = Readable.from(
      (async function* () {
        let skip = skipFirst;
        let left = end - start + 1;
        for await (const chunk of body as AsyncIterable<Buffer>) {
          const from = Math.min(skip, chunk.length);
          skip -= from;
          const piece = chunk.subarray(from, from + left);
          left -= piece.length;
          if (piece.length) yield piece;
          if (left <= 0) return;
        }
        if (left > 0) throw new Error("Its sender stopped sending it");
      })(),
      { objectMode: false },
    );
    if (range) reply.code(206).header("content-range", `bytes ${start}-${end}/${attachment.size}`);
    if (inline) {
      reply
        .header("content-type", attachment.mimeType.toLowerCase())
        .header("content-disposition", contentDisposition(attachment.name).replace(/^attachment/, "inline"))
        .header("content-security-policy", "default-src 'none'; sandbox");
    } else {
      reply.header("content-type", "application/octet-stream").header("content-disposition", contentDisposition(attachment.name));
    }
    return reply
      .header("x-content-type-options", "nosniff")
      .header("accept-ranges", "bytes")
      // Not on this computer: the browser keeping it a while is what spares the sender sending it again.
      .header("cache-control", "private, max-age=3600")
      .header("content-length", end - start + 1)
      .send(cut);
  };

  /**
   * Sends an attachment, honouring a single Range request so videos can stream and seek (required by
   * iOS Safari). Stored files come from disk; live files from their sender's tab.
   */
  const sendFile = (request: FastifyRequest, reply: FastifyReply, id: string, attachment: Attachment) =>
    sendSlice(request, reply, id, attachment, 0, attachment.size);

  /** Sends `length` bytes of an attachment from `base` as if they were a whole file: one file inside a folder's zip. */
  const sendSlice = async (request: FastifyRequest, reply: FastifyReply, id: string, attachment: Attachment, base: number, length: number) => {
    reply.header("x-content-type-options", "nosniff").header("accept-ranges", "bytes");
    const range = parseRange(request.headers.range, length);
    if (range === "unsatisfiable") {
      return reply.code(416).header("content-range", `bytes */${length}`).send();
    }
    const { start, end } = range ?? { start: 0, end: length - 1 };
    const body = await readBytes(id, attachment, base + start, base + end);
    if (range) reply.code(206).header("content-range", `bytes ${start}-${end}/${length}`);
    return reply.header("content-length", end - start + 1).send(body);
  };

  /**
   * Bytes [start, end] of an attachment: from disk once it's stored, until then from its sender's tab.
   */
  const readBytes = async (id: string, attachment: Attachment, start: number, end: number): Promise<AsyncIterable<Buffer>> => {
    // Streamed to this laptop by a paired device: read from it as it's wanted, never kept here.
    if (attachment.streamed && attachment.status === "live" && pairedChat) return pairedChat.readStream(id, start, end);
    if (attachment.status !== "ready") {
      return streamLive(id, start, end);
    }
    if (end < start) return Readable.from([]);
    const stream = pairedChat?.owns(id) || pairedChat?.ownsTrashed(id) ? await pairedChat.openFile(id, { start, end }) : store.openFile(id, { start, end });
    // Being read: the storage limit leaves it be until it's done.
    serving.set(id, (serving.get(id) ?? 0) + 1);
    stream.once("close", () => {
      const left = (serving.get(id) ?? 1) - 1;
      if (left) serving.set(id, left);
      else serving.delete(id);
    });
    return stream;
  };

  // ---------- Shared folders ----------

  /**
   * Indexes of recently opened folders: a folder never changes. Kept to about two million files in
   * all, so a few huge folders can't use up the host's memory.
   */
  const folderIndexes = new Map<string, FolderIndex>();
  const indexOf = (id: string, files?: FolderFile[]) => {
    let index = folderIndexes.get(id);
    if (index) folderIndexes.delete(id); // re-added below as the most recent
    else index = new FolderIndex(files ?? store.folderFiles(id));
    folderIndexes.set(id, index);
    let cached = [...folderIndexes.values()].reduce((sum, i) => sum + i.files.length, 0);
    for (const [key, old] of folderIndexes) {
      if (cached <= FOLDER_INDEX_BUDGET || key === id) break;
      folderIndexes.delete(key);
      cached -= old.files.length;
    }
    return index;
  };
  const folderAttachment = (id: string, deviceId: string) => {
    const attachment = store.availableAttachment(id, deviceId);
    if (!attachment.folder) throw new HttpError(415, "This attachment isn't a folder");
    return attachment;
  };

  app.get<{ Params: MessageParams; Querystring: { dir?: string } }>(routes.folderFiles(":id"), async (request) => {
    const { device } = authenticate(request);
    folderAttachment(request.params.id, device.id);
    return indexOf(request.params.id).list(request.query.dir ?? "");
  });

  app.get<{ Params: MessageParams; Querystring: { path?: string; preview?: string } }>(routes.folderFile(":id"), async (request, reply) => {
    const { device } = authenticate(request, true);
    const { id } = request.params;
    const attachment = folderAttachment(id, device.id);
    const found = indexOf(id).find(request.query.path ?? "");
    if (!found) throw new HttpError(404, "That file isn't in this folder");
    const { file, start } = found;
    const name = file.path.split("/").pop()!;
    const mimeType = typeFromName(name);
    // Same rules as attachments: only allow-listed photos, videos and audio show inline, sandboxed.
    if (request.query.preview && mimeType && previewKind({ mimeType, size: file.size })) {
      reply
        .header("content-type", mimeType)
        .header("content-disposition", contentDisposition(name).replace(/^attachment/, "inline"))
        .header("content-security-policy", "default-src 'none'; sandbox")
        .header("cache-control", cacheFor(request));
    } else {
      reply.header("content-type", "application/octet-stream").header("content-disposition", contentDisposition(name));
    }
    return sendSlice(request, reply, id, attachment, start, file.size);
  });

  /** The whole folder as a zip, built as it downloads. It can't resume part-way, so ranges aren't offered. */
  const sendFolderZip = (reply: FastifyReply, id: string, attachment: Attachment) => {
    const { size, stream } = zipFolder(indexOf(id).files, () => readBytes(id, attachment, 0, attachment.size - 1));
    return reply.header("x-content-type-options", "nosniff").header("content-length", size).send(stream);
  };

  /**
   * Relays bytes [start, end] of a live file piece by piece. The next piece is only requested once
   * the viewer has taken the current one: players open many ranges and read a little of each, and
   * fetching ahead would make the sender read far more than anyone watches. The first piece is
   * awaited before responding, so an offline sender is a clean error status; a sender lost mid-way
   * aborts the response, so the viewer's download fails instead of silently ending short.
   */
  const streamLive = async (id: string, start: number, end: number) => {
    const out = new PassThrough();
    if (end < start) return out.end();
    let size = LIVE_FIRST_PIECE_BYTES;
    const fetchPiece = (at: number) => {
      const piece = live.request(id, at, Math.min(end, at + size - 1));
      size = Math.min(size * 2, LIVE_MAX_PIECE_BYTES);
      return piece;
    };
    // Resolves when the viewer wants more, or has gone (a destroyed stream never drains).
    const writable = () =>
      new Promise<void>((resolve) => {
        const done = () => {
          out.off("drain", done).off("close", done);
          resolve();
        };
        out.on("drain", done).on("close", done);
      });
    const first = await fetchPiece(start);
    void (async () => {
      for (let at = start, piece = first; ; piece = await fetchPiece(at)) {
        at += piece.length;
        if (!out.write(piece)) await writable();
        if (out.destroyed) return;
        if (at > end) return out.end();
      }
    })().catch((err: Error) => out.destroy(err));
    return out;
  };

  // ---------- Restore connection ----------

  /** What may stop this computer reaching `deviceId` (or anyone), worded for its person, each with a settings page where one fixes it. */
  const connectionCheck = (deviceId?: string): ConnectionCheckResponse & { found: Blocker[] } => {
    const mode = currentMode() ?? readMode(networkInterfaces());
    const device = deviceId ? paired?.contacts.byId(deviceId) : undefined;
    const lastAt = device && peers?.url(device.id);
    const found = blockersOf(mode, device && { name: device.name, address: lastAt ? new URL(lastAt).hostname : undefined });
    const mac = platform() === "darwin";
    const computer = mac ? "Mac" : "PC";
    const networkPage = mac ? "x-apple.systempreferences:com.apple.Network-Settings.extension" : "ms-settings:network-status";
    const blockers = found.map((b) => {
      if (b.kind === "vpn") return { kind: b.kind, text: `A VPN is on (${b.adapter}). It can hide this ${computer} from others on the Wi-Fi. Turn it off, then try again.`, openSettings: mac ? networkPage : "ms-settings:network-vpn" };
      if (b.kind === "offline") return { kind: b.kind, text: `This ${computer} isn't on Wi-Fi or Ethernet. Join the same Wi-Fi as your other devices.`, openSettings: mac ? networkPage : "ms-settings:network-wifi" };
      if (b.kind === "no-address") return { kind: b.kind, text: `This ${computer} has no address on the local network yet. Join the Wi-Fi again, or wait a moment.`, openSettings: networkPage };
      return { kind: b.kind, text: `${b.name} was last on another network (${b.address}). Put both on the same Wi-Fi.` };
    });
    return { mode: modeLine(mode), blockers, found };
  };

  /** One run at a time: a second ask while one runs gets the same answer. */
  let restoring: Promise<RestoreConnectionResponse> | undefined;
  /**
   * Restore connection: looks at the network again, checks this computer's own server answers at its address,
   * announces it again (Bonjour, the Wi-Fi broadcast), drops what it believed about who's here and checks every paired
   * device afresh (the signed health challenge is the handshake), asks those here where the others are, and sends
   * everything waiting now. The server itself isn't restarted: it serves this computer's own window, and a network
   * change already reopens it (startHost). Every step is journaled, with who came back and who didn't and why.
   */
  const restoreConnection = (deviceId: string | undefined, why: string): Promise<RestoreConnectionResponse> => {
    if (!paired || !peers) return Promise.resolve({ back: [], still: [] });
    restoring ??= (async () => {
      try {
        const target = deviceId ? paired.contacts.byId(deviceId) : undefined;
        const started = Date.now();
        if (why === "auto") journal(`restore: started quietly${target ? ` for ${peerRef(target.name, target.id)}` : ""}`, true);
        else journal(`Restore connection tapped (${target ? `chat with ${peerRef(target.name, target.id)}` : "Devices"})`, true);
        await rereadNetwork?.().catch(() => {});
        if (closedForRestore) return { back: [], still: [] };
        const mode = currentMode() ?? readMode(networkInterfaces());
        journal(`restore: network ${networkId ?? "none"} · ${modeLine(mode)}`);
        const theirMode = target && peerMode(target.id);
        journal(`restore: blockers: ${connectionCheck(deviceId).found.map(blockerLine).join("; ") || "none"}${target && theirMode ? ` · ${target.name} last mode: ${theirMode}` : ""}`);
        const own = mode.address && app.server.listening ? `http://${mode.address}:${port()}` : undefined;
        const answers = own ? await fetch(own + routes.health, { redirect: "error", signal: AbortSignal.timeout(1_500) }).then((r) => r.ok, () => false) : false;
        journal(own ? `restore: server ${answers ? "answers" : "doesn't answer"} at ${hostPort(own)}, kept running` : "restore: no local address to check this computer's server at");
        paired.discovery.refresh?.();
        announce();
        asking?.ask();
        nearby?.update();
        journal("restore: announced again (Bonjour, broadcast)");
        const targets = paired.contacts.paired().filter((d) => !d.unpaired && (!deviceId || d.id === deviceId));
        await peers.restore();
        for (const d of paired.contacts.paired()) if (!d.unpaired && peers.here(d.id)) pairedChat?.askWhere(d.id);
        const waiting = paired.contacts.withNews();
        journal(`restore: sending what waits for ${waiting.length ? waiting.map((d) => `${peerRef(d.name, d.id)} (${paired.contacts.waitingCount(d.id)})`).join(", ") : "nobody"}`);
        for (const d of waiting) pairedChat?.reachable(d.id);
        // Answers to the broadcast and Bonjour take a moment, and so do the first deliveries.
        await new Promise((resolve) => setTimeout(resolve, RESTORE_SETTLE_MS).unref());
        if (closedForRestore) return { back: [], still: [] };
        const back = targets.filter((d) => peers.here(d.id)).map((d) => d.name);
        const still = targets.filter((d) => !peers.here(d.id)).map((d) => ({ name: d.name, why: peers.get(d.id)?.lastError ?? peers.awayWhy(d.id) ?? "not heard" }));
        const took = seconds(Date.now() - started);
        const backIn = targets.filter((d) => peers.here(d.id));
        if (backIn.length) journal(`restore: back in touch with ${backIn.map((d) => peerRef(d.name, d.id)).join(", ")} (${took})`, true);
        for (const d of targets.filter((t) => !peers.here(t.id))) {
          journal(restoreMissLine(peerRef(d.name, d.id), { bonjour: bonjourHeard.has(d.id), broadcast: (broadcastHeard.get(d.id) ?? 0) >= started }), true);
        }
        if (!targets.length) journal(`restore: done, no paired devices (${took})`, true);
        return { back, still };
      } catch (err) {
        journal(`restore: failed: ${(err as Error).message}`, true);
        throw err;
      } finally {
        restoring = undefined;
      }
    })();
    return restoring;
  };
  let closedForRestore = false;
  app.addHook("onClose", async () => {
    closedForRestore = true;
  });

  app.get<{ Querystring: { deviceId?: string } }>(routes.connectionCheck, async (request): Promise<ConnectionCheckResponse> => {
    windowSession(request);
    const { mode, blockers } = connectionCheck(typeof request.query.deviceId === "string" ? request.query.deviceId : undefined);
    return { mode, blockers };
  });
  app.post<{ Body: { deviceId?: unknown } | undefined }>(routes.restoreConnection, async (request): Promise<RestoreConnectionResponse> => {
    windowSession(request);
    const deviceId = typeof request.body?.deviceId === "string" ? request.body.deviceId : undefined;
    return restoreConnection(deviceId, "asked");
  });

  // Automatic: a paired device believed here (or nearby) with messages waiting over a minute gets one quiet Restore,
  // at most every five minutes (restore.ts). The blockers seen are journaled, as nobody is asked to fix them.
  if (paired && peers) {
    const waitingSince = new Map<string, number>();
    const autoRan = new Map<string, number>();
    const auto = setInterval(() => {
      try {
        const now = Date.now();
        const stuck = new Set(paired.contacts.withNews().filter((d) => !d.unpaired).map((d) => d.id));
        for (const id of [...waitingSince.keys()]) if (!stuck.has(id)) waitingSince.delete(id);
        for (const id of stuck) {
          if (!waitingSince.has(id)) waitingSince.set(id, now);
          const believedHere = peers.here(id) || peers.awayWhy(id) === "nearby";
          if (restoring || !autoRestoreDue({ waitingSince: waitingSince.get(id), believedHere, lastRun: autoRan.get(id), now })) continue;
          autoRan.set(id, now);
          const device = paired.contacts.byId(id);
          journal(`auto-restore with ${peerRef(device?.name, id)}: messages waiting ${Math.round((now - waitingSince.get(id)!) / 1000)} s`, true);
          void restoreConnection(id, "auto").catch(() => {});
          break;
        }
      } catch {
        // Never into the app; the next tick looks again.
      }
    }, AUTO_RESTORE_TICK_MS);
    auto.unref();
    app.addHook("onClose", async () => clearInterval(auto));
  }

  /**
   * The computer is back on the same Wi-Fi after losing it a moment: what's waiting goes now, and devices that
   * went away meanwhile are tried at once, rather than at the next retry, which may be minutes off by then.
   */
  const networkBack = () => {
    if (!paired || !peers) return;
    peers.reconnect();
    for (const device of paired.contacts.withNews()) pairedChat?.reachable(device.id);
    askWhoIsHere(true);
    sendWaitingLounge();
  };

  app.decorate("networkBack", networkBack);
  app.decorate("restoreConnection", restoreConnection);
  app.decorate("selfName", selfName);
  app.decorate("clearLounge", () => store.cleanLounge(Number.MAX_SAFE_INTEGER));
  app.decorate("guestInvite", () => guests?.invite());
  app.decorate("testData", async (fill: boolean) => {
    if (!fill) {
      await store.removeTestData();
      return "Test data removed";
    }
    return `Added ${(await store.fillTestData()).toLocaleString("en")} test messages`;
  });
  return app;
}

/** How many files' worth of folder indexes the host keeps in memory. */
const FOLDER_INDEX_BUDGET = 2_000_000;

/**
 * Unpacks a gzipped request body. The route's body limit then applies to the unpacked bytes, so a
 * small compressed body can't expand without bound.
 */
async function gunzipBody(request: FastifyRequest, _reply: FastifyReply, payload: Readable) {
  if (request.headers["content-encoding"] !== "gzip") return payload;
  // The length on the wire is the compressed one; the unpacked body is measured against the limit instead.
  delete request.headers["content-length"];
  return pipeline(payload, createGunzip(), () => {});
}

/** Parses a single "bytes=" range. Multi-range requests are answered with the whole file. */
export function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | "unsatisfiable" | undefined {
  const match = header && /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return undefined;
  const [start, end] =
    match[1] === ""
      ? [Math.max(0, size - Number(match[2])), size - 1] // suffix range: the last N bytes
      : [Number(match[1]), match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1)];
  return start > end || start >= size ? "unsatisfiable" : { start, end };
}

/** What the host's name for a network device is kept under: its hardware address (hashed) when known, so it follows the device to a new address. */
const networkKey = (address: string, mac: string | undefined) => (mac ? `mac:${machineId(mac)}` : `address:${address}`);

/** Hashed: other devices only need to compare machines, not learn hardware addresses. */
/** The addresses other devices on this machine's networks can open to reach LANDrop, the likeliest first (the QR code uses it). */
export function joinUrls(port: number): string[] {
  return orderJoinAddresses(networkInterfaces(), routerAddress()).map((address) => `http://${address}:${port}`);
}

/** System Settings → Bluetooth, where a Mac's Bluetooth is turned on. */
const MAC_BLUETOOTH_SETTINGS = "x-apple.systempreferences:com.apple.BluetoothSettings";

/**
 * The VPN tunnel this machine is on, if there is one, by its adapter's name. A Mac keeps utun0–3 up for other
 * services at all times, so a tunnel only counts once it carries an IPv4 address, which is what a VPN gives it.
 */
export function vpnAdapter(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()): string | undefined {
  return Object.entries(interfaces).find(
    ([name, nets]) =>
      VPN_ADAPTER.test(name) &&
      (nets ?? []).some((net) => net.family === "IPv4" && !net.internal && !net.address.startsWith("169.254.")),
  )?.[0];
}

/** Tunnels a VPN brings up. Narrower than the list below: a container or virtual machine is not a VPN. */
const VPN_ADAPTER = /^utun|^tun\d|^ppp|^wg\d|^tap\d|ipsec|wireguard|tailscale|zerotier|nordlynx|proton|mullvad|openvpn|anyconnect|globalprotect|forticlient|vpn/i;

/** Adapters other devices can't reach: virtual machines, containers, VPN tunnels, hotspots for nearby Apple devices. */
const VIRTUAL_ADAPTER = /vethernet|hyper-v|wsl|virtualbox|vboxnet|vmware|vmnet|docker|bridge|utun|tun\d|tap|ppp|ipsec|zerotier|tailscale|wireguard|vpn|bluetooth|awdl|llw|anpi/i;

/**
 * This machine's IPv4 addresses in the order to offer them: the one on the router's network first (the
 * Wi-Fi everyone else is on), then real adapters, then virtual ones. Self-assigned 169.254 addresses,
 * which mean an adapter got no network, are left out. A VPN that takes all traffic puts the router on its
 * tunnel, which no one on the Wi-Fi can reach, so a tunnel never goes first.
 */
export function orderJoinAddresses(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>, gateway: string | undefined): string[] {
  const rank = (name: string, net: NetworkInterfaceInfo) =>
    VPN_ADAPTER.test(name) ? 2 : gateway && inSubnet(gateway, net) ? 0 : VIRTUAL_ADAPTER.test(name) ? 2 : 1;
  return Object.entries(interfaces)
    .flatMap(([name, nets]) => (nets ?? []).map((net) => ({ name, net })))
    .filter(({ net }) => net.family === "IPv4" && !net.internal && !net.address.startsWith("169.254."))
    .map((entry, order) => ({ ...entry, order, rank: rank(entry.name, entry.net) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(({ net }) => net.address);
}

/** True when the request comes from the machine running this server. */
/** The start of a clipboard entry, on one line, for a notification. */
function excerptOf(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

function isHostAddress(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = normalizeAddress(address);
  if (normalized === "127.0.0.1" || normalized === "::1") return true;
  return Object.values(networkInterfaces()).some((nets) => nets?.some((n) => n.address === normalized));
}

/** IPv4 clients of a dual-stack server appear as "::ffff:192.168.0.5". */
function normalizeAddress(address: string | undefined): string {
  return (address ?? "").replace(/^::ffff:/, "");
}

/** Builds an attachment header that can't smuggle paths, quotes or header breaks. */
/** A name usable as one part of a path inside a zip: no folders, no climbing out, no control characters. */
function zipName(name: string): string {
  const safe = name.replace(/[\\/]/g, "_").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return safe === "." || safe === ".." ? "" : safe;
}

/** `name`, or `name (2)`, `name (3)`… before its extension if already taken (ignoring case); records the one returned. */
function uniqueName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

export function contentDisposition(name: string): string {
  const safe = name.replace(/[\\/]/g, "_").replace(/[\u0000-\u001f\u007f]/g, "").trim() || "download";
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_").replace(/["%]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

/** Types for files inside a folder, which carry only their names. Only ones LANDrop can preview. */
const TYPES_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  heic: "image/heic",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  aac: "audio/aac",
};

export function typeFromName(name: string): string | undefined {
  return TYPES_BY_EXTENSION[name.split(".").pop()!.toLowerCase()];
}
