"use client";

import { createSHA256 } from "hash-wasm";
import pLimit from "p-limit";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type RefObject } from "react";
import {
  DEFAULT_LAN_PORT,
  GROUP_CHAT_ID,
  MAX_ATTACHMENT_BYTES,
  PROTOCOL_VERSION,
  chatMembers,
  isAvailable,
  isGroupId,
  isPairChat,
  isPairedChat,
  isGuestChat,
  guestChatId,
  type GuestInvite,
  MAX_PICK,
  isPhoneGroupChat,
  MINE_CHAT_ID,
  type TrashedMessage,
  DELETE_FOR_EVERYONE_MS,
  pairChatId,
  previewKind,
  privateChatId,
  storageCapLabel,
  routes,
  type PairedSettings,
  type StorageCap,
  type ClientMessage,
  type AppNotification,
  MAX_NOTIFICATIONS,
  MAX_SHARED_CLIPS,
  MAX_TEXT_LENGTH,
  type SharedClip,
  type FolderListing,
  type Device,
  type ChatMeta,
  type ChatPage,
  type ChatSearchCount,
  type ChatSearchStep,
  type SharedPage,
  type ChatUnread,
  CHAT_FIRST,
  CHAT_HELD,
  GRID_THUMB_PX,
  CHAT_PAGE,
  type Group,
  type HistoryLog,
  type KnownDevice,
  type LoungePeer,
  type PairEvent,
  type Message,
  type ReactRequest,
  type MessageInfo,
  type RenameNetworkDeviceRequest,
  type NetworkDevice,
  type ServerEvent,
  type GuestAsk,
  type BluetoothOnResponse,
  type BluetoothState,
  type WifiNetwork,
} from "@landrop/protocol";
import { inWindow, pagesOf, plusOne, trimmed, withPage, type Pages } from "./chat-pages";
import { ChatAvatar, ChatList, chatOrder, type ChatKind, type ChatSummary } from "./chat-list";
import { AndroidAppOnly, useAndroidGate, useInstallApp } from "./install-app";
import { parseJson } from "./json-viewer";
import { mediaShape, smallPreview } from "./thumb";
import { ChatView, type OpenChat } from "./chat-view";
import { MentionChooser, PersonSheet, type MentionsHere } from "./mentions";
import { sameName, type Mentionable } from "@landrop/protocol/mentions";
import { guessDeviceName } from "./device-name";
import { DevicePicker, GuestAskSheet, type PickableDevice } from "./device-picker";
import { GroupInfoScreen, GroupMembersSheet, type Contact } from "./group-sheets";
import { JoinPane } from "./join-dialog";
import { PairRequestSheet } from "./pair-card";
import { HistoryLogSheet } from "./history-log";
import { pairFailedText } from "./pair-code";
import { PairSheet, type Pairing } from "./pair-sheet";
import { FolderBrowser } from "./folder-browser";
import { MediaViewer, type MediaItem } from "./media-viewer";
import { AlbumView } from "./album";
import { SaveSheet, onIPhone, saveOneNow } from "./save-sheet";
import { useCopyOffer } from "./copy-offer";
import { CantShowSheet, FileViewer, canOpenFile } from "./file-viewer";
import { ChatFiles, chatCounts } from "./chat-files";
import { useShared } from "./shared-pages";
import { TrashView } from "./trash-view";
import { MessageInfoSheet } from "./message-info";
import { receiptOf, recipientsOf, type ReceiptContext, type Reads } from "./receipts";
import { BottomTabs, Rail, type Panel } from "./nav";
import { ClipboardPanel, useAutoShare } from "./clipboard";
import { NotificationsPanel } from "./notifications";
import { UpdateBar, WhatsNew } from "./host-update";
import { DevBubble } from "./dev-mode";
import { ProblemSheet } from "./problem-sheet";
import { setProgress } from "./progress";
import { notePage, PerfMonitor, perfNotes } from "./perf-monitor";
import { DEFAULT_LOUNGE_NAME, JOINED_AGAIN_AFTER_MS, endedHere, hidesEndedFiles, keepLoungeSeen, loungeShown, onSenderNow, readFromSender, readLoungeSeen, setHidesEndedFiles, streamShown } from "./lounge";
import { LoungeAbout, LoungeMembersSheet, LoungeSettings } from "./lounge-info";
import { WifiSendSheet, WifiSheet, wifiLabel } from "./wifi-sheet";
import { MAX_PINNED_CHATS, pinChat, unpinChat, usePins } from "./pins";
import { StorageAskSheet, ThumbsAskSheet } from "./storage";
import { draftStore, loadTrays, saveTray, useDraft, useDrafts, trayLabel, type KeptPick } from "./drafts";
import { SendToScreen } from "./send-to";
import { SharesPane, pickedFromPaths, shareEvent, sharesViewFromHash, type SharesView } from "./share-links";
import { ConfirmRemoveSheet, ConfirmUnshareSheet, CopyChoiceSheet, ForwardSheet, SelectionBar, rememberForwardedTo, saveWordsAsText, type SelectionActions } from "./selection";
import { groupAlbums, tileKind } from "./albums";
import { AudioPage } from "./audio-card";
import { nowPlayingId, stopNow } from "./voice";
import { removedText } from "./bubble";
import { Settings, SettingsDetail, liveTyping, sendStream, showSendWay, type SettingsPage } from "./settings";
import { TYPING_SHOWS_MS, typingLabel, typingStore, useTyping, useTypingSender } from "./typing";
import { Sidebar } from "./sidebar";
import { ConnectionBar, NetPill, VpnBar } from "./connection-bar";
import { WelcomeStats } from "./welcome-stats";
import {
  AvatarPhotos,
  ChatActionsSheet,
  BottomSheet,
  ChatSheet,
  FILLED_BUTTON,
  Sheet,
  TEXT_BUTTON,
  Toast,
  toastMs,
  RestartIcon,
  CopyIcon,
  ForwardIcon,
  InfoIcon,
  ReplyIcon,
  EditIcon,
  SaveIcon,
  TrashIcon,
  type ToastNotice,
  LockIcon,
  UserIcon,
  Logo,
  PlusIcon,
  RenameDialog,
  copyText,
  formatBytes,
  formatDay,
  formatTime,
  textAsFile,
} from "./ui";
import { TOAST_AFTER_RELOAD_KEY, freshStart } from "./fresh-start";
import { searchAcross } from "./chat-search";
import { useRestoreConnection } from "./restore-connection";

// Once for AirVite, before anything reads what this browser kept: chats' drafts and state go, settings stay.
if (typeof window !== "undefined") freshStart();

const LAN_PORT = Number(process.env.NEXT_PUBLIC_LANDROP_PORT ?? DEFAULT_LAN_PORT);
/**
 * The built app is served by the LAN server itself, so it talks to whatever address it was opened
 * from. Only `next dev` serves the page separately and must point at the server's port.
 */
const serverHost = () => (process.env.NODE_ENV === "development" ? `${location.hostname}:${LAN_PORT}` : location.host);
const HASH_SLICE_BYTES = 8 * 1024 * 1024;
const RECONNECT_MS = 2000;
/** The host's history while this computer is on no network (the server's NO_NETWORK). */
const NO_NETWORK_ID = "no-network";
const KEPT_DEVICES = "landrop:devices";
function readKeptDevices(): NetworkDevice[] | undefined {
  try {
    const kept = typeof localStorage === "undefined" ? null : localStorage.getItem(KEPT_DEVICES);
    return kept ? (JSON.parse(kept) as NetworkDevice[]) : undefined;
  } catch {
    return undefined;
  }
}
function keepDevices(devices: NetworkDevice[]) {
  try {
    localStorage.setItem(KEPT_DEVICES, JSON.stringify(devices));
  } catch {
    // Storage full or off: the list still shows, it just isn't kept for next time.
  }
}
/** One empty list for devices with no pairings recorded, so the chat isn't redrawn for a new one each time. */
const NO_PAIR_EVENTS: readonly PairEvent[] = [];
/** An attempt to reach an address that doesn't answer can hang for a minute; give up sooner and try again. */
const CONNECT_TIMEOUT_MS = 5000;
/** How long a ping may go unanswered before the connection counts as dead. */
const PING_TIMEOUT_MS = 4000;
/** While the app is on screen, check the connection this often (the host drops silent ones after ~30s). */
const PING_EVERY_MS = 25_000;
const IDENTITY_KEY = "landrop.identity";
const READ_KEY = "landrop.read";
/** How long Forward waits for a Lounge file to start coming from its sender before saying it couldn't get it. */
const FORWARD_WAIT_MS = 15_000;
/** A chat with nothing picked: the same empty list every time, so nothing redraws for it. */
const NO_FILES: File[] = [];

interface State {
  connection: "connecting" | "online" | "offline";
  self?: Device;
  token?: string;
  isHost: boolean;
  /** This laptop's own name for itself (e.g. "Sara’s MacBook Pro"), offered when its window is first named. */
  suggestedName?: string;
  /** This laptop's Bluetooth, in its own window: the Devices tab asks for what it needs. */
  bluetooth?: BluetoothState;
  /** Files the host has looked at so far while measuring its storage. */
  storageScanned?: number;
  /** No storage limit chosen yet, and keeping new files would remove these: this computer's window asks once. */
  storageAsk?: { files: number; bytes: number; cap: StorageCap };
  /** This computer's window: browsers joining as guests with only an invite, waiting to hear whether they're past guests. */
  guestAsks?: GuestAsk[];
  /** The host machine is on a VPN: devices may stop finding each other while it is. */
  vpn: boolean;
  online: Device[];
  /** The other LANDrops the host hears on the Wi-Fi now: in the Lounge with us. */
  lounge: LoungePeer[];
  /** The host's Wi-Fi Lounge is off (its Settings → Wi-Fi Lounge): it isn't shown anywhere, as the host says. */
  loungeOff: boolean;
  /** Every known device by id with its current name, so renames apply to earlier messages too. */
  devices: Record<string, KnownDevice>;
  messages: Message[];
  /** How much of each chat is loaded: whether there's more before it, and whether it stops short of its newest. */
  pages: Pages;
  /** The newest message of a chat whose newest end isn't loaded (scrolled far back): for the chat list. */
  latest: Record<string, Message>;
  /** Unread messages in each chat as the host counted them, then kept up as they come; none until it answers. */
  unread?: Record<string, number>;
  /** The groups this device is in, by id. */
  groups: Record<string, Group>;
  /** Newest message time read in each chat on this device ("*" covers chats never opened). Server clock. */
  readAt?: Record<string, number>;
  /** How far every member has read each chat, from the host: drives the ticks on your messages. */
  reads: Reads;
  /** How many times each of your messages was copied since this page loaded: an open Message info fetches again. */
  copied: Record<string, number>;
  /** What the members of each chat share: its pinned message, and the LANDrop group's name. */
  meta: Record<string, ChatMeta>;
  /** Clipboard entries shared with every device, newest first. */
  clips: SharedClip[];
  /** This device's Notifications tab, newest first. */
  notifications: AppNotification[];
  /** Pairings in progress on this laptop, by request id: ones it asked for, and ones asked of it. */
  pairings: Record<string, Pairing>;
  /** The last pairing to finish here, so the side that accepted it can open the new chat. */
  justPaired?: { requestId: string; deviceId: string };
  /** Paired laptops asking for this laptop's copy of the chat, waiting for Allow or Decline. */
  historyAsks: { requestId: string; deviceId: string; total: number; bytes: number }[];
  /** Histories coming back from paired laptops, by chat. */
  restoring: Record<string, { got: number; total?: number }>;
  notice?: string;
  /** The message a notice is about, which its Show button opens. */
  noticeAt?: { chatId: string; messageId: string };
  /** The notice says something was done, so it shows a tick rather than an "!". */
  noticeDone?: boolean;
}

type Action =
  /** `using`: this device was watching or saving the file of the message the event is about. */
  | { type: "event"; event: ServerEvent; using?: boolean }
  | { type: "disconnected" }
  | { type: "notice"; notice?: string; done?: boolean }
  | { type: "storageAsked" }
  | { type: "guestAsked"; askId: string }
  | { type: "loadRead"; stored: Record<string, number> | null }
  | { type: "read"; chatId: string }
  /** A page of a chat read from the host (see chat-pages.ts). */
  | { type: "page"; chatId: string; page: ChatPage; how: "older" | "newer" | "replace" }
  /** A chat left: back to its newest page. */
  | { type: "trim"; chatId: string }
  | { type: "unread"; unread: Record<string, number> }
  /** This window answered part of a pairing; undefined drops it (cancelled here). */
  | { type: "pairing"; requestId: string; patch?: Partial<Pairing> }
  | { type: "historyAnswered"; requestId: string };

const initialState: State = { connection: "connecting", isHost: false, vpn: false, online: [], lounge: [], loungeOff: false, devices: {}, messages: [], pages: {}, latest: {}, groups: {}, reads: {}, copied: {}, meta: {}, clips: [], notifications: [], pairings: {}, historyAsks: [], restoring: {} };

function upsert(messages: Message[], message: Message): Message[] {
  const index = messages.findIndex((m) => m.id === message.id);
  if (index === -1) {
    // A new one goes where its time puts it, as the stored copy orders them: a paired device's words can arrive before
    // the files they caption, and must still land after them to be drawn as the album's caption.
    let at = messages.length;
    while (at > 0 && messages[at - 1]!.createdAt > message.createdAt) at--;
    return [...messages.slice(0, at), message, ...messages.slice(at)];
  }
  const next = [...messages];
  next[index] = keepReactions(messages[index]!, message);
  return next;
}

/**
 * A changed message keeps the reactions it had unless it says otherwise: they come with its page and with
 * message:reactions, not with every change. Deleted for everyone, it has none.
 */
function keepReactions(was: Message, now: Message): Message {
  return now.reactions === undefined && was.reactions && !now.deleted ? { ...now, reactions: was.reactions } : now;
}

/** Merges presence into the directory; a device that just went offline was last seen now. */
function withPresence(devices: Record<string, KnownDevice>, before: Device[], online: Device[]) {
  const next = { ...devices };
  const now = Date.now();
  for (const d of before) if (!online.some((o) => o.id === d.id) && next[d.id]) next[d.id] = { ...next[d.id], lastSeen: now };
  for (const d of online) next[d.id] = { ...next[d.id], ...d, lastSeen: now };
  return next;
}

/**
 * Each browser has its own identity, so a phone used from two browsers is two devices. The ones on
 * one phone or computer (same `machine`) are shown as one contact.
 */
function contacts(devices: KnownDevice[], selfMachine: string | undefined): KnownDevice[][] {
  const byMachine = new Map<string, KnownDevice[]>();
  for (const d of devices) {
    // Our own other browsers aren't someone to chat with.
    if (selfMachine && d.machine === selfMachine) continue;
    const key = d.machine ?? d.id;
    byMachine.set(key, [...(byMachine.get(key) ?? []), d]);
  }
  return [...byMachine.values()];
}

/** Every private chat with the phone or computer `chatId` is with: one per browser on it. */
function contactChats(devices: Record<string, KnownDevice>, selfId: string, chatId: string): string[] {
  const members = chatMembers(chatId);
  const machine = Array.isArray(members) ? devices[members.find((id) => id !== selfId) ?? ""]?.machine : undefined;
  if (!machine) return [chatId];
  return Object.values(devices)
    .filter((d) => d.machine === machine && d.id !== selfId)
    .map((d) => privateChatId(selfId, d.id));
}

/** Those the Lounge finds until this long after the page first connects were already there when it opened. */
const LOUNGE_SETTLES_MS = 10_000;
/** How long "… joined" shows under the Lounge's header. */
const JOINED_SHOWS_MS = 4_000;

function reducer(state: State, action: Action): State {
  if (action.type === "disconnected") return { ...state, connection: "offline", online: [], lounge: [], token: undefined, guestAsks: undefined };
  if (action.type === "storageAsked") return { ...state, storageAsk: undefined };
  if (action.type === "guestAsked") return { ...state, guestAsks: state.guestAsks?.filter((a) => a.id !== action.askId) };
  if (action.type === "notice") return { ...state, notice: action.notice, noticeAt: undefined, noticeDone: action.done };
  if (action.type === "pairing") {
    const { [action.requestId]: current, ...rest } = state.pairings;
    if (!action.patch) return { ...state, pairings: rest };
    return current ? { ...state, pairings: { ...rest, [action.requestId]: { ...current, ...action.patch } } } : state;
  }
  if (action.type === "historyAnswered") return { ...state, historyAsks: state.historyAsks.filter((a) => a.requestId !== action.requestId) };
  if (action.type === "loadRead") {
    if (state.readAt) return state;
    // A device's first visit: everything already in the history counts as read.
    let newest = 0;
    for (const m of state.messages) newest = Math.max(newest, m.createdAt);
    return { ...state, readAt: action.stored ?? { "*": newest } };
  }
  if (action.type === "read") {
    const ids = state.self ? contactChats(state.devices, state.self.id, action.chatId) : [action.chatId];
    // The messages are in time order: the chat's newest is the last of them in it, usually the one that just came.
    let newest = 0;
    for (let i = state.messages.length - 1; i >= 0; i--) {
      if (ids.includes(state.messages[i]!.chatId)) {
        newest = state.messages[i]!.createdAt;
        break;
      }
    }
    for (const id of ids) newest = Math.max(newest, state.latest[id]?.createdAt ?? 0);
    if (!state.readAt || ids.every((id) => newest <= (state.readAt?.[id] ?? 0))) return state;
    const unread = state.unread && { ...state.unread };
    for (const id of ids) if (unread) delete unread[id];
    return { ...state, unread, readAt: { ...state.readAt, ...Object.fromEntries(ids.map((id) => [id, newest])) } };
  }
  if (action.type === "page") {
    const { messages, pages } = withPage(state.messages, state.pages, action.chatId, action.page, action.how);
    if (pages[action.chatId]!.newer || !state.latest[action.chatId]) return { ...state, messages, pages };
    const latest = { ...state.latest };
    delete latest[action.chatId];
    return { ...state, messages, pages, latest };
  }
  if (action.type === "trim") return { ...state, ...trimmed(state.messages, state.pages, action.chatId) };
  if (action.type === "unread") return { ...state, unread: action.unread };
  const e = action.event;
  switch (e.type) {
    // Handled on the connection: the page connects again as the restored device.
    case "session:restore":
      return state;
    case "session:welcome":
      return {
        ...state,
        connection: "online",
        self: e.self,
        token: e.token,
        isHost: e.isHost,
        suggestedName: e.suggestedName,
        bluetooth: e.bluetooth,
        // A host from before this was sent says nothing, which is the same as no VPN.
        vpn: e.vpn ?? false,
        online: e.online,
        lounge: e.lounge ?? [],
        loungeOff: !!e.loungeOff,
        devices: withPresence(Object.fromEntries(e.directory.map((d) => [d.id, d])), [], e.online),
        // By time, as each chat's stored copy is: a new one then finds its place in its chat (upsert).
        messages: [...e.messages].sort((a, b) => a.createdAt - b.createdAt),
        pages: pagesOf(e.messages),
        latest: {},
        // Asked of the host again, for this connection.
        unread: undefined,
        groups: Object.fromEntries(e.groups.map((g) => [g.id, g])),
        reads: e.reads.reduce<Reads>((all, r) => ({ ...all, [r.chatId]: { ...all[r.chatId], [r.deviceId]: r.upTo } }), {}),
        meta: Object.fromEntries(e.chatMeta.map((m) => [m.chatId, m])),
        clips: e.clips ?? [],
        notifications: e.notifications ?? [],
      };
    // Kept outside this state (typing.ts), so each letter of a live draft redraws only that draft.
    case "typing":
      return state;
    case "notification:created":
      return { ...state, notifications: [e.notification, ...state.notifications.filter((n) => n.id !== e.notification.id)].slice(0, MAX_NOTIFICATIONS) };
    case "notifications:read":
      return { ...state, notifications: state.notifications.map((n) => (n.at <= e.upTo && !n.read ? { ...n, read: true } : n)) };
    case "clip:shared":
      return { ...state, clips: [e.clip, ...state.clips.filter((c) => c.id !== e.clip.id)].slice(0, MAX_SHARED_CLIPS) };
    case "clip:unshared":
      return { ...state, clips: state.clips.filter((c) => c.id !== e.id) };
    case "clip:copied":
      return {
        ...state,
        clips: state.clips.map((c) => (c.id === e.id ? { ...c, copies: [e.copy, ...(c.copies ?? []).filter((x) => x.deviceId !== e.copy.deviceId)] } : c)),
      };
    case "storage:progress":
      return { ...state, storageScanned: e.files };
    case "storage:ask":
      return { ...state, storageAsk: { files: e.files, bytes: e.bytes, cap: e.cap } };
    case "guest:asking":
      return { ...state, guestAsks: [...(state.guestAsks ?? []).filter((a) => a.id !== e.ask.id), e.ask] };
    case "guest:asked":
      return { ...state, guestAsks: state.guestAsks?.filter((a) => a.id !== e.askId) };
    // Share links' screens follow these themselves (share-links.tsx); nothing here keeps them.
    case "share:updated":
    case "share:request":
    case "share:deleted":
    case "share:viewer":
      return state;
    case "storage:refused":
      return { ...state, notice: `Too big for your storage limit (${storageCapLabel(e.cap)}). Change it in Settings → Storage.`, noticeAt: undefined, noticeDone: true };
    case "vpn":
      return { ...state, vpn: e.on };
    case "pong":
      // Handled with the connection check; nothing to show.
      return state;
    case "chat:meta":
      return { ...state, meta: { ...state.meta, [e.meta.chatId]: e.meta } };
    case "network:changed":
      // Handled where the Devices list is fetched.
      return state;
    case "bluetooth":
      return { ...state, bluetooth: e.state };
    case "device:updated":
      // The host sends the whole device, so a removed photo really is gone.
      return { ...state, devices: { ...state.devices, [e.device.id]: e.device } };
    case "chat:read": {
      const { chatId, deviceId, upTo } = e.read;
      const chat = state.reads[chatId] ?? {};
      if ((chat[deviceId] ?? 0) >= upTo) return state;
      return { ...state, reads: { ...state.reads, [chatId]: { ...chat, [deviceId]: upTo } } };
    }
    case "message:copied":
      return { ...state, copied: { ...state.copied, [e.messageId]: (state.copied[e.messageId] ?? 0) + 1 } };
    case "presence:update": {
      const loungeOff = !!e.loungeOff;
      // Turned off on the host: what this page had of the Lounge goes with it.
      const messages = loungeOff && !state.loungeOff ? state.messages.filter((m) => m.chatId !== GROUP_CHAT_ID) : state.messages;
      return { ...state, online: e.online, lounge: e.lounge ?? [], loungeOff, messages, devices: withPresence(state.devices, state.online, e.online) };
    }
    case "group:updated":
      return { ...state, groups: { ...state.groups, [e.group.id]: e.group } };
    case "group:left": {
      const groups = { ...state.groups };
      delete groups[e.groupId];
      return { ...state, groups, messages: state.messages.filter((m) => m.chatId !== e.groupId) };
    }
    case "chat:cleared":
      return { ...state, messages: state.messages.filter((m) => m.chatId !== e.chatId || m.createdAt > e.before) };
    case "messages:created": {
      // A restored history's part: replaced where known, the rest woven in by time in one pass, as both are in time order.
      const at = new Map(state.messages.map((m, i) => [m.id, i]));
      const kept = [...state.messages];
      const fresh: Message[] = [];
      for (const m of e.messages) {
        const i = at.get(m.id);
        // Those before what's loaded of the chat come with its pages.
        if (i === undefined) {
          if (inWindow(state.messages, state.pages, m)) fresh.push(m);
        }
        else kept[i] = m;
      }
      if (!fresh.length) return { ...state, messages: kept };
      fresh.sort((a, b) => a.createdAt - b.createdAt);
      const messages: Message[] = [];
      let i = 0;
      let j = 0;
      while (i < kept.length || j < fresh.length) {
        if (j >= fresh.length || (i < kept.length && kept[i]!.createdAt <= fresh[j]!.createdAt)) messages.push(kept[i++]!);
        else messages.push(fresh[j++]!);
      }
      return { ...state, messages };
    }
    case "message:created": {
      const m = e.message;
      const known = state.messages.some((x) => x.id === m.id);
      const read = state.readAt?.[m.chatId] ?? state.readAt?.["*"] ?? Infinity;
      const unread = state.unread && !known && m.senderId !== state.self?.id && m.createdAt > read ? { ...state.unread, [m.chatId]: plusOne(state.unread[m.chatId]) } : state.unread;
      // Scrolled far back in it: the chat list shows it, the chat reads it when scrolled down to it.
      if (!known && !inWindow(state.messages, state.pages, m)) {
        const was = state.latest[m.chatId];
        return { ...state, unread, latest: was && was.createdAt > m.createdAt ? state.latest : { ...state.latest, [m.chatId]: m } };
      }
      return { ...state, messages: upsert(state.messages, m), unread };
    }
    case "message:updated": {
      const known = state.messages.some((m) => m.id === e.message.id);
      // One not loaded stays with its page, which reads it as it is now.
      const messages = known || inWindow(state.messages, state.pages, e.message) ? upsert(state.messages, e.message) : state.messages;
      const was = state.messages.find((m) => m.id === e.message.id)?.attachment?.status;
      const a = e.message.attachment;
      const sender = state.devices[e.message.senderId]?.name ?? e.message.senderName;
      const at = { chatId: e.message.chatId, messageId: e.message.id };
      // Someone else's streamed file came back: worth a word, with a way to it.
      if (a && was === "offline" && a.status === "live" && e.message.senderId !== state.self?.id) {
        return { ...state, messages, notice: `${sender} shared “${a.name}” again.`, noticeAt: at };
      }
      // Only someone watching or saving a streamed file needs telling that it stopped; the chat shows it otherwise.
      if (a && was === "live" && a.status === "offline" && action.using) {
        return { ...state, messages, notice: `“${a.name}” stopped: ${sender} went offline.`, noticeAt: at };
      }
      return { ...state, messages };
    }
    // Several at once: files the host removed to free up space, each now a placeholder.
    case "messages:updated": {
      const changed = new Map(e.messages.map((m) => [m.id, m]));
      return { ...state, messages: state.messages.map((m) => (changed.has(m.id) ? keepReactions(m, changed.get(m.id)!) : m)) };
    }
    // Only that message is drawn again: its chips change, nothing else does.
    case "message:reactions": {
      const i = state.messages.findIndex((m) => m.id === e.messageId);
      if (i === -1) return state;
      const messages = [...state.messages];
      messages[i] = { ...messages[i]!, reactions: e.reactions.length ? e.reactions : undefined };
      return { ...state, messages };
    }
    // Deleted for this device only: it simply leaves this chat.
    case "message:restored":
      return inWindow(state.messages, state.pages, e.message) || state.messages.some((m) => m.id === e.message.id) ? { ...state, messages: upsert(state.messages, e.message) } : state;
    case "message:hidden":
      return { ...state, messages: state.messages.filter((m) => m.id !== e.messageId) };
    case "message:deleted": {
      // It stays where it was, emptied, as the server keeps it: "This message was deleted".
      const messages = state.messages.map((m): Message =>
        m.id === e.messageId ? { id: m.id, chatId: m.chatId, senderId: m.senderId, senderName: m.senderName, createdAt: m.createdAt, deleted: true } : m,
      );
      return { ...state, messages };
    }
    case "stream:request":
      return state;
    case "pair:incoming":
    case "pair:waiting": {
      const asker = e.type === "pair:waiting";
      const known = state.pairings[e.requestId];
      return { ...state, pairings: { ...state.pairings, [e.requestId]: { ...known, requestId: e.requestId, name: e.name, mode: e.mode, asker } } };
    }
    case "pair:code": {
      const known = state.pairings[e.requestId];
      if (!known) return state;
      // A second code in type mode means the one typed was wrong; the showing side gets a new one.
      const newCode = !!known.digits && e.mode === "type";
      return { ...state, pairings: { ...state.pairings, [e.requestId]: { ...known, ready: true, digits: e.digits, newCode } } };
    }
    case "pair:retry": {
      const known = state.pairings[e.requestId];
      if (!known) return state;
      return { ...state, pairings: { ...state.pairings, [e.requestId]: { ...known, triesLeft: e.triesLeft } } };
    }
    case "pair:done": {
      const pairings = { ...state.pairings };
      delete pairings[e.requestId];
      return {
        ...state,
        pairings,
        justPaired: { requestId: e.requestId, deviceId: e.device.id },
        devices: { ...state.devices, [e.device.id]: e.device },
        notice: `Paired with ${e.device.name}`,
        noticeAt: undefined,
        noticeDone: true,
      };
    }
    case "pair:failed": {
      const { [e.requestId]: failed, ...pairings } = state.pairings;
      if (!failed) return { ...state, pairings };
      return { ...state, pairings, notice: pairFailedText(e.reason, failed.name), noticeAt: undefined, noticeDone: false };
    }
    case "history:asked":
      return { ...state, historyAsks: [...state.historyAsks.filter((a) => a.deviceId !== e.deviceId), { requestId: e.requestId, deviceId: e.deviceId, total: e.total, bytes: e.bytes }] };
    case "history:progress": {
      const restoring = { ...state.restoring };
      delete restoring[e.chatId];
      const id = e.chatId.slice("pair:".length);
      const name = state.devices[id]?.name ?? "The other laptop";
      // Ended: its device no longer says it's asked, so the notice goes with it.
      const ended = (rest: Partial<State>) => {
        const device = state.devices[id];
        const { historyAsked: _, ...settled } = device ?? ({} as KnownDevice);
        return { ...state, restoring, ...(device?.historyAsked && { devices: { ...state.devices, [id]: settled as KnownDevice } }), ...rest };
      };
      if (e.stopped) return ended({});
      if (e.declined) return ended({ notice: `${name} declined to send your history`, noticeAt: undefined, noticeDone: false });
      if (e.got >= e.total) return ended({ notice: e.total ? "History restored" : `${name} has no history to send`, noticeAt: undefined, noticeDone: true });
      return { ...state, restoring: { ...restoring, [e.chatId]: { got: e.got, total: e.total } } };
    }
    // Kept outside this state (progress.ts), so a tick redraws only its bubble.
    case "attachment:progress":
      return state;
    case "error":
      return { ...state, notice: e.message, noticeAt: undefined };
  }
}

/** The open chat lives in the URL hash, so the browser's back button returns to the list. */
const serverBase = () => `${location.protocol}//${serverHost()}`;

/** The host's addresses on its networks, which other devices can open. */
async function fetchNetworkAddresses(): Promise<string[]> {
  const res = await fetch(serverBase() + routes.join);
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return ((await res.json()) as { urls: string[] }).urls;
}

/** The other devices on the host's Wi-Fi that aren't using LANDrop. The host scans, so this takes a few seconds. */
async function fetchNetworkDevices(token: string, fresh: boolean): Promise<{ devices: NetworkDevice[]; localNetworkBlocked?: boolean }> {
  const res = await fetch(serverBase() + routes.network + (fresh ? "?fresh=1" : ""), { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return (await res.json()) as { devices: NetworkDevice[]; localNetworkBlocked?: boolean };
}

/** Sends the host exactly the bytes a viewer asked for. The browser reads just that slice from disk. */
async function serveLiveRange(
  { requestId, messageId, start, end }: Extract<ServerEvent, { type: "stream:request" }>,
  liveFiles: Map<string, File>,
  /** Live files still being announced; a viewer can ask for one before the announcement returns its id. */
  announcements: Set<Promise<unknown>>,
  token: string | undefined,
) {
  if (!liveFiles.has(messageId)) await Promise.allSettled(announcements);
  const file = liveFiles.get(messageId);
  if (!file) return; // Not held by this page; the host times the request out.
  await fetch(serverBase() + routes.streamData(requestId), {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" },
    body: file.slice(start, end + 1),
  }).catch(() => {
    // The viewer stopped (seeked or closed) and the host cut this piece short.
  });
}

/** The open chat, from an address like #/chat/<chat>, or #/chat/<chat>/<message> to show one message in it. */
function chatIdFromHash(): string | undefined {
  const match = /^#\/chat\/([^/]+)/.exec(location.hash);
  const id = match && decodeURIComponent(match[1]);
  return id && (chatMembers(id) || isGroupId(id) || isPairedChat(id)) ? id : undefined;
}

/** Addresses that open a tab, as alerts and the Android app's notifications link to them. */
const TAB_LINKS: Record<string, Panel> = { "#/clipboard": "clipboard", "#/alerts": "alerts" };

const messageIdFromHash = (): string | undefined => /^#\/chat\/[^/]+\/([0-9a-f-]{36})$/.exec(location.hash)?.[1];

/**
 * Under a paired device's name while it's offline: "connecting…" while it's being tried, else when it was last seen
 * and why it's offline, as far as this laptop can tell. Messages to it wait and go once it's online.
 */
function offlineSubtitle(d: KnownDevice): string {
  if (d.state === "reaching") return "connecting…";
  const seen = d.lastSeen ? formatLastSeen(d.lastSeen) : "offline";
  if (d.awayWhy === "nearby") return `${seen} · nearby, but this Wi-Fi doesn’t connect you`;
  if (d.awayWhy === "quiet") return `${seen} · AirVite may be closed on it, or it’s asleep`;
  return `${seen} · not on this Wi-Fi`;
}

/** The id of a sent pick's photo or video shown before the host has it. */
const HOLDING = "holding:";

/**
 * The held messages of picks the host doesn't have all of yet. A pick goes over in parts, and gives way to its
 * messages all at once, when the last part is in, instead of one album shrinking while another grows.
 */
function stillHeld<T extends { message: Message; sent?: string }>(holding: T[], onHost: ReadonlySet<string>): T[] {
  const pickOf = (h: T) => h.message.id.slice(0, h.message.id.lastIndexOf("-"));
  const waiting = new Set(holding.filter((h) => !h.sent || !onHost.has(h.sent)).map(pickOf));
  return holding.filter((h) => waiting.has(pickOf(h)));
}

/** An Android phone's browser gets only the app (see useAndroidGate); everyone else, the page. */

export default function LanDrop() {
  const gate = useAndroidGate();
  if (gate === "app") return <AndroidAppOnly />;
  // A moment while the computer is asked whether it has the app: nothing connects before the answer.
  if (gate === "checking") return null;
  return <LanDropPage />;
}

function LanDropPage() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [chatId, setChatId] = useState<string>();
  /** Unsent text per chat, like WhatsApp drafts; kept across restarts. */
  const drafts = useDrafts();
  /** Who's typing where; each letter of a live draft doesn't redraw this, only the draft in its chat. */
  const typing = useTyping();
  const setDrafts = draftStore.update;
  /** Picked files per chat, not sent yet: each chat keeps its own, across restarts as far as they fit. */
  const [trays, setTrays] = useState<Record<string, File[]>>({});
  /** Changes one chat's picked files. */
  const setTray = (id: string, update: (files: File[]) => File[]) =>
    setTrays((all) => {
      const next = update(all[id] ?? NO_FILES);
      const rest = { ...all };
      delete rest[id];
      return next.length ? { ...rest, [id]: next } : rest;
    });
  const [replyTo, setReplyTo] = useState<Message>();
  /** One of your own messages being changed: its words are in the box, and sending saves them instead. */
  const [editing, setEditing] = useState<Message>();
  /** Mirrors chatId for socket and visibility handlers, which outlive a render. */
  const chatIdRef = useRef<string | undefined>(undefined);
  /** The message whose press-and-hold menu is open. */
  /** Files being saved: the save popup is open for them. */
  const [saving, setSaving] = useState<Message[]>();
  /** An album open full screen: its items, and the one pressed. */
  // `albumId`: its pick, so what arrives of it while it's open joins it.
  const [openAlbum, setOpenAlbum] = useState<{ ids: string[]; startId: string; albumId?: string }>();
  /** The photo viewer was opened from an album: it moves between that album's items only. */
  const [viewingWithin, setViewingWithin] = useState<string[]>();
  /** Messages picked for copying, saving, forwarding or removing together, in the chat they were picked in. */
  const [selection, setSelection] = useState<{ chatId: string; ids: string[] }>();
  /** Picking where to forward: the picked messages, or the one whose menu was open (nothing stays picked after). */
  const [forwarding, setForwarding] = useState<"picked" | "single">();
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  /** Your own Lounge file, asked to be removed for everyone: confirmed first. */
  const [unsharing, setUnsharing] = useState<string>();
  /** The shared folder open in the folder browser, by message id. */
  const [openFolder, setOpenFolder] = useState<string>();
  /** The open chat's Media and files screen is showing. */
  const [showingFiles, setShowingFiles] = useState(false);
  const [showingTrash, setShowingTrash] = useState(false);
  /** The Wi-Fi Lounge's info: its name, members, media and settings. */
  const [showingLoungeInfo, setShowingLoungeInfo] = useState(false);
  const [showingLoungeMembers, setShowingLoungeMembers] = useState(false);
  /** Lounge files that ended before they were fetched here are left out of the chat, on this device only. */
  const [hideEnded, setHideEnded] = useState(hidesEndedFiles);
  /** The message whose info (who has read it) is open. */
  /** The message whose info is open, and the album it stands for when it's one. */
  const [infoFor, setInfoFor] = useState<{ id: string; album?: string[] }>();
  /** The chat whose press-and-hold menu is open in the list. */
  const [heldChat, setHeldChat] = useState<ChatSummary>();
  /** A browser guest whose Remove is being confirmed. */
  const [removingGuest, setRemovingGuest] = useState<KnownDevice>();
  /** The chat whose actions (pin, clear or delete) are open; "Clear" or "Delete" then asks via heldChat. */
  const [chatMenu, setChatMenu] = useState<ChatSummary>();
  /** The chats pinned to the top of the list on this device: a personal choice, up to two. */
  const pins = usePins();
  /** What the chat everyone shares is called: one name everywhere, as on the phones. */
  const loungeName = DEFAULT_LOUNGE_NAME;
  /** A chat's name in Settings → Storage: the Lounge's, a group's, or the other person's. */
  const storageChatTitle = (id: string) => {
    if (id === GROUP_CHAT_ID) return loungeName;
    if (id === MINE_CHAT_ID) return youTitle;
    const members = chatMembers(id);
    const other = Array.isArray(members) ? members.find((m) => m !== state.self?.id) : undefined;
    return state.groups[id]?.name ?? (other && state.devices[other]?.name) ?? "Chat";
  };
  /** The laptop being paired with from this one, and its request once sent. */
  const [pairingWith, setPairingWith] = useState<{ id: string; name: string; requestId?: string }>();
  const [unpairing, setUnpairing] = useState<KnownDevice>();
  /** Picked messages whose words are being copied or saved as a .txt, from the bar's Copy. */
  const [copying, setCopying] = useState<Message[]>();
  /** Someone @mentioned whom you have no chat with: who they are, and how to reach them. */
  const [mentioned, setMentioned] = useState<Mentionable>();
  /** A tapped mention's name that two or more in the chat share: who they are, to pick one. */
  const [mentionChoice, setMentionChoice] = useState<Mentionable[]>();
  /** A paired laptop whose security code is showing. */
  const [checkingCode, setCheckingCode] = useState<KnownDevice>();
  const [askingHistory, setAskingHistory] = useState<KnownDevice>();
  /** Picking devices for a new group, or to add to the open group. */
  const [groupPicker, setGroupPicker] = useState<"create" | "add">();
  const [groupInfo, setGroupInfo] = useState(false);
  const [leaving, setLeaving] = useState<Group>();
  const [dragging, setDragging] = useState(false);
  /** The name dialog: "rename" from the avatar, "welcome" when a new device first joins. */
  const [renaming, setRenaming] = useState<"rename" | "welcome">();
  // Once per visit in an Android browser whose computer serves the app.
  const appOffer = useInstallApp({ offerOnOpen: true });
  /** Set for a brand-new device, whose guessed name the user should confirm once it has joined. */
  const askForName = useRef(false);
  const [inviting, setInviting] = useState(false);
  /** The Share links screen, when open (this computer's own window only). */
  const [sharesView, setSharesView] = useState<SharesView>();
  /** The "Available devices" screen, shown in place of the chat list. */
  /** What the list column shows: chats, the device list (WhatsApp's "New chat") or settings. */
  const [panel, setPanel] = useState<Panel>("chats");
  /** The settings page open on the right; none on a phone until one is tapped (computers show Profile). */
  const [settingsPage, setSettingsPage] = useState<SettingsPage>();
  /** Switching panel always lands on the settings list, never on a page left open earlier. */
  const goTo = (next: Panel) => {
    setSettingsPage(undefined);
    setInviting(false);
    setSharesView(undefined);
    setPanel(next);
  };
  /** Where a notification's link points inside Clipboard › Shared or Devices, until that tab has shown it. */
  const [clipFocus, setClipFocus] = useState<{ clipId?: string }>();
  const [deviceFocus, setDeviceFocus] = useState<{ deviceId: string }>();
  /**
   * Opens a tab an address points at: #/clipboard and #/alerts as they are, Clipboard › Shared (at one entry), Devices
   * at one device, or Settings › Storage. Uses only setters, so the address listener set up once can call it.
   */
  function openTabLink(link: string): boolean {
    const tab = TAB_LINKS[link];
    const shared = /^#\/clipboard\/shared(?:\/([^/]+))?$/.exec(link);
    const device = /^#\/devices\/([^/]+)$/.exec(link);
    const shares = sharesViewFromHash(link);
    if (tab) goTo(tab);
    else if (shares) {
      // The desktop app's New Share Link… and a request's notification: that Share links screen.
      setInviting(false);
      setSharesView(shares);
    }
    else if (shared) {
      goTo("clipboard");
      setClipFocus({ clipId: shared[1] && decodeURIComponent(shared[1]) });
    } else if (device) {
      goTo("devices");
      setDeviceFocus({ deviceId: decodeURIComponent(device[1]) });
    } else if (link === "#/settings/storage") {
      goTo("settings");
      setSettingsPage("storage");
    } else if (link === "#/invite") {
      // The desktop app's Invite a Guest…: the QR code to chat with this computer.
      setInviting(true);
    } else return false;
    return true;
  }
  const picking = panel === "devices";
  /** The picker's "Not on LANDrop" list; undefined while a scan runs. */
  // The last list found is kept on this device, so Devices opens with it at once instead of empty after a reload.
  const [networkDevices, setNetworkDevicesNow] = useState<NetworkDevice[] | undefined>(readKeptDevices);
  const setNetworkDevices = (devices: NetworkDevice[]) => {
    setNetworkDevicesNow(devices);
    keepDevices(devices);
  };
  /** Which scan last finished: while it isn't the current one, new devices may still turn up below those listed. */
  const [scanned, setScanned] = useState<string>();
  /** The host's system won't let it see the Wi-Fi's devices (macOS Local Network access is off). */
  const [localNetworkBlocked, setLocalNetworkBlocked] = useState(false);
  /** Bumped by "Scan again" to rerun the scan below. */
  const [networkScan, setNetworkScan] = useState(0);
  /** dragenter/dragleave fire for every child element; count them so the overlay doesn't flicker. */
  const dragDepth = useRef(0);
  /**
   * The "Copied" toast: what was copied for it, if it came from a clipboard entry, and `leaving` once it's on its way
   * out. Kept until it's fully gone, so that entry's copy buttons stay off until then.
   */
  const [copied, setCopied] = useState<{ text: string; n: number; source?: string; leaving?: true }>();
  // Copying the same entry again while its toast shows changes nothing.
  const showCopied = (text = "Copied", source?: string) =>
    setCopied((c) => (source !== undefined && c?.source === source ? c : { text, source, n: (c?.n ?? 0) + 1 }));
  useEffect(() => {
    if (copied === undefined || copied.leaving) return;
    const n = copied.n;
    const timer = setTimeout(() => setCopied((c) => (c?.n === n ? { ...c, leaving: true } : c)), toastMs(copied.text));
    return () => clearTimeout(timer);
  }, [copied]);
  // Every Save link in the app (bubbles, viewers, folders) says where the file went. Only taps count: the save
  // sheet's own scripted downloads aren't trusted clicks, and it announces them itself.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const link = e.isTrusted && e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[download]") : null;
      if (link) dispatch({ type: "notice", notice: `Saving “${link.download || "the file"}” to ${onIPhone() ? "Files" : "Downloads"}`, done: true });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  // Something done goes by itself once it's been read; an error stays until it's dismissed.
  useEffect(() => {
    if (state.notice === undefined || !state.noticeDone) return;
    const notice = state.notice;
    const timer = setTimeout(() => dispatch({ type: "notice" }), toastMs(notice));
    return () => clearTimeout(timer);
  }, [state.notice, state.noticeAt, state.noticeDone]);
  // Said once after the window reloaded on purpose (Settings → Storage → Clear all content now).
  useEffect(() => {
    try {
      const notice = sessionStorage.getItem(TOAST_AFTER_RELOAD_KEY);
      if (!notice) return;
      sessionStorage.removeItem(TOAST_AFTER_RELOAD_KEY);
      dispatch({ type: "notice", notice, done: true });
    } catch {
      // Storage blocked: nothing was left to say.
    }
  }, []);
  /** The VPN bar was put away for this VPN; a new one brings it back. */
  const [vpnSeen, setVpnSeen] = useState(false);
  const onVpn = state.vpn;
  useEffect(() => {
    if (!onVpn) return setVpnSeen(false);
    // Said once as it comes on, so it's noticed even while the app is somewhere the bar isn't being read.
    dispatch({ type: "notice", notice: "A VPN came on. Devices may stop finding each other.", done: true });
  }, [onVpn]);
  const noticeAt = state.noticeAt;
  const noticeToast: ToastNotice | undefined =
    state.notice === undefined
      ? undefined
      : {
          text: state.notice,
          n: `notice:${state.notice}`,
          done: state.noticeDone,
          onClose: state.noticeDone ? undefined : () => dispatch({ type: "notice" }),
          action: noticeAt && {
            label: "Show",
            onPress: () => {
              openChat(noticeAt.chatId, noticeAt.messageId);
              dispatch({ type: "notice" });
            },
          },
        };
  const [viewing, setViewing] = useState<string>();
  /** The PDF, text or code file open in the viewer. */
  const [reading, setReading] = useState<string>();
  /** A file AirVite can't show, tapped: it asks before saving. */
  const [cantShow, setCantShow] = useState<Message>();
  /** An audio file opened from an album: its full-screen player. */
  const [listening, setListening] = useState<Message>();
  /**
   * Your own photos and videos, shown from the file on this device: at once while they upload, and
   * afterwards without loading again. Object URLs point at the file on disk; nothing is copied.
   */
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>({});
  // A pick sent to a paired device shows at once, from the files here, while every preview is made to send it whole;
  // each gives way to its message once the host has it.
  const [holding, setHolding] = useState<{ message: Message; sent?: string }[]>([]);
  /** A message the address points at, to bring into view once the chat shows it. */
  const [focusId, setFocusId] = useState<string>();
  const socketRef = useRef<WebSocket | null>(null);
  /** Checks the connection now and reconnects if it's gone: the "Try again" button. */
  const reconnectRef = useRef<() => void>(() => {});
  const tokenRef = useRef<string | undefined>(undefined);
  /** A fresh guest invite from this computer, for the QR code and Copy link: the same function each render. */
  const makeGuestInvite = useCallback(async (): Promise<GuestInvite> => {
    const res = await fetch(serverBase() + routes.guestInvite, { method: "POST", headers: { authorization: `Bearer ${tokenRef.current}` } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message ?? `Request failed (${res.status})`);
    return json as GuestInvite;
  }, []);
  const identityRef = useRef<Identity | null>(null);
  /** Uploads in progress by message id, so they can be stopped if the connection drops. */
  const uploadsRef = useRef(new Map<string, { stopped: boolean; xhr?: XMLHttpRequest }>());
  /** Your own files that didn't finish sending, kept while this window is open so tapping their red "!" sends them again. */
  const failedFilesRef = useRef(new Map<string, File>());
  /** This page's id: live files are held in its memory, so they belong to it rather than to the device. */
  const tabIdRef = useRef<string>(undefined);
  /** True until the first hello of an identity this browser just made up, so the host may give back the phone's old one. */
  const freshRef = useRef<boolean>(undefined);
  /** Files over the upload cap, by message id, served live to whoever watches or saves them. */
  const liveFilesRef = useRef(new Map<string, File>());
  /** Files Forward is waiting for, by message id: settled as they're stored here, or can't be. */
  const readyWaiters = useRef(new Map<string, { resolve: () => void; reject: (err: Error) => void; coming: boolean }>());
  useEffect(() => {
    for (const [id, waiter] of readyWaiters.current) {
      const a = state.messages.find((m) => m.id === id)?.attachment;
      const settle = (err?: Error) => {
        readyWaiters.current.delete(id);
        if (err) waiter.reject(err);
        else waiter.resolve();
      };
      if (a && isAvailable(a)) settle();
      else if (a?.status === "uploading") waiter.coming = true;
      // Gone, failed, its sender left with it or stopped sharing it, or it was on its way and then wasn't.
      else if (!a || a.status === "failed" || a.status === "offline" || a.stopped || (waiter.coming && a.status === "remote")) settle(new Error("Not got"));
    }
  }, [state.messages]);
  /** What Forward is getting, and how far it's come, said in the toast until it's done. */
  const [gettingForward, setGettingForward] = useState<string>();
  const liveAnnouncementsRef = useRef(new Set<Promise<unknown>>());
  /** Attachments this device has played or saved, so their sudden removal can be explained. */
  const usedRef = useRef(new Set<string>());

  const selfId = state.self?.id;
  /** This device, and the song open full screen: read by the socket's handler when a sender stops sharing one. */
  const stopWatch = useRef<{ self?: string; listening?: string }>({});
  useEffect(() => {
    stopWatch.current = { self: selfId, listening: listening?.id };
  }, [selfId, listening?.id]);

  async function api<T>(path: string, method: string, body?: unknown): Promise<T> {
    // A Blob is JSON already written out: a folder's announcement.
    const payload = body === undefined || body instanceof Blob ? body : new Blob([JSON.stringify(body)]);
    // Only a big folder's announcement, with its list of files, gets this large; the host unpacks it.
    const gzip = payload !== undefined && payload.size > GZIP_OVER_BYTES;
    const res = await fetch(serverBase() + path, {
      method,
      headers: {
        authorization: `Bearer ${tokenRef.current}`,
        ...(payload !== undefined && { "content-type": "application/json" }),
        ...(gzip && { "content-encoding": "gzip" }),
      },
      body: gzip ? await new Response(payload.stream().pipeThrough(new CompressionStream("gzip"))).blob() : payload,
    });
    if (res.status === 204) return undefined as T;
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message ?? `Request failed (${res.status})`);
    return json as T;
  }

  /** Restore connection, from Devices and from a paired chat that shows offline: its check, sheet and Toast. */
  const restore = useRestoreConnection(api, (notice, done) => dispatch({ type: "notice", notice, done }));

  // iPhones keep the page the same size when the keyboard opens and scroll it up instead, which pushes the
  // header away and leaves the composer half hidden. Sizing the app to the visible area keeps both on screen.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !matchMedia("(pointer: coarse)").matches) return;
    const root = document.documentElement;
    const fit = () => {
      // Only while the keyboard is up. At any other time the page keeps its normal height, so a pull-down
      // bounce or the browser's toolbar moving can never resize the app under the finger.
      if (window.innerHeight - viewport.height > 100) {
        root.style.setProperty("--vvh", `${viewport.height}px`);
        root.style.setProperty("--vvt", `${viewport.offsetTop}px`);
        // Safari pans the page when the keyboard opens; undo that.
        if (viewport.offsetTop > 30) window.scrollTo(0, 0);
      } else {
        root.style.removeProperty("--vvh");
        root.style.removeProperty("--vvt");
      }
    };
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    return () => {
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
      root.style.removeProperty("--vvh");
      root.style.removeProperty("--vvt");
    };
  }, []);
  useEffect(() => {
    const loaded = loadIdentity();
    identityRef.current = loaded.identity;
    askForName.current = loaded.isNew;
    freshRef.current ??= loaded.isNew;
    tabIdRef.current = randomHex(16);
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setTimeout> | undefined;
    let awaitingPong = false;

    /** The connection is gone (closed, or silently dead): show it, and reconnect now or after a pause. */
    const lost = (socket: WebSocket, now: boolean) => {
      if (disposed || socketRef.current !== socket) return;
      socketRef.current = null;
      clearTimeout(connectTimer);
      clearTimeout(pingTimer);
      awaitingPong = false;
      tokenRef.current = undefined;
      for (const upload of uploadsRef.current.values()) {
        upload.stopped = true;
        upload.xhr?.abort();
      }
      dispatch({ type: "disconnected" });
      typingStore.clear();
      // Closing a dead connection can take long to finish; nothing waits for it.
      socket.onclose = null;
      socket.close();
      if (now) open();
      else retry = setTimeout(open, RECONNECT_MS);
    };

    /**
     * Makes sure the connection really works. A phone that slept, or switched Wi-Fi, can keep a connection
     * that looks open but is dead; a ping with no answer proves it, and a fresh one replaces it.
     */
    const check = () => {
      const socket = socketRef.current;
      if (!socket || socket.readyState >= WebSocket.CLOSING) return open();
      if (socket.readyState !== WebSocket.OPEN || awaitingPong) return;
      awaitingPong = true;
      socket.send(JSON.stringify({ type: "ping" } satisfies ClientMessage));
      clearTimeout(pingTimer);
      pingTimer = setTimeout(() => awaitingPong && lost(socket, true), PING_TIMEOUT_MS);
    };
    reconnectRef.current = check;

    const open = () => {
      clearTimeout(retry);
      clearTimeout(connectTimer);
      const scheme = location.protocol === "https:" ? "wss" : "ws";
      const socket = new WebSocket(`${scheme}://${serverHost()}${routes.ws}`);
      socketRef.current = socket;
      connectTimer = setTimeout(() => socket.readyState === WebSocket.CONNECTING && lost(socket, false), CONNECT_TIMEOUT_MS);
      socket.onopen = () => {
        clearTimeout(connectTimer);
        const { deviceId, deviceSecret, name } = identityRef.current!;
        const hello: ClientMessage = {
          type: "hello",
          protocolVersion: PROTOCOL_VERSION,
          deviceId,
          deviceSecret,
          tabId: tabIdRef.current!,
          name,
          ...(freshRef.current && { fresh: true }),
          liveTyping: liveTyping(),
        };
        freshRef.current = false;
        socket.send(JSON.stringify(hello));
      };
      socket.onmessage = (raw) => {
        const event = JSON.parse(raw.data) as ServerEvent;
        // Any answer while a ping is out proves the connection is alive. A host from before pings existed
        // answers "Invalid message"; that reply is expected, so it isn't shown.
        if (awaitingPong) {
          awaitingPong = false;
          clearTimeout(pingTimer);
          if (event.type === "pong" || (event.type === "error" && event.message === "Invalid message")) return;
        }
        if (event.type === "pong") return;
        // The host knows this phone: become the device it was, with its chats, and connect again as it.
        if (event.type === "session:restore") {
          identityRef.current = { deviceId: event.deviceId, deviceSecret: event.deviceSecret, name: event.name };
          saveIdentity(identityRef.current);
          askForName.current = false;
          return lost(socket, true);
        }
        if (event.type === "session:welcome") {
          tokenRef.current = event.token;
          // A first visit opens on "Available devices", to show straight away who else is around.
          const welcome = () => {
            setRenaming("welcome");
            goTo("devices");
          };
          const naming = askForName.current;
          askForName.current = false;
          // A laptop named before it could ask the computer is still called by the browser's guess ("Mac · Chrome"):
          // it becomes the computer's own name, which the other laptops then see too. A name someone chose stays.
          if (!naming && event.isHost && event.suggestedName && event.self.name === guessDeviceName(navigator.userAgent, navigator.maxTouchPoints)) rename(event.suggestedName);
          if (naming) welcome();
        }
        // The LANDrops heard on the Wi-Fi changed: the Devices list, if open, is fetched again.
        if (event.type === "network:changed") return setNetworkChanged((n) => n + 1);
        // Share links' news goes to whichever of its screens is open, which reads the rest itself.
        if (event.type === "share:updated" || event.type === "share:request" || event.type === "share:deleted" || event.type === "share:viewer") return shareEvent(event);
        if (event.type === "stream:request") {
          return void serveLiveRange(event, liveFilesRef.current, liveAnnouncementsRef.current, tokenRef.current);
        }
        if (event.type === "message:deleted") liveFilesRef.current.delete(event.messageId);
        // A file's progress goes to its bubble alone, and is let go once the file is no longer on its way.
        if (event.type === "attachment:progress") return setProgress(event.messageId, event);
        // Who's typing goes to its own store too; sending is the end of typing it.
        if (event.type === "typing") {
          return typingStore.set(event.chatId, event.deviceId, event.typing ? { draft: event.draft, attachments: event.attachments, recording: event.recording, until: Date.now() + TYPING_SHOWS_MS } : undefined);
        }
        if (event.type === "message:created") typingStore.set(event.message.chatId, event.message.senderId, undefined);
        if (event.type === "session:welcome") typingStore.clear();
        if (event.type === "message:deleted") setProgress(event.messageId, undefined);
        if (event.type === "message:updated" && !onItsWay(event.message)) setProgress(event.message.id, undefined);
        if (event.type === "messages:updated") for (const m of event.messages) if (!onItsWay(m)) setProgress(m.id, undefined);
        // The message being replied to was deleted (for you, or by everyone): there's nothing left to quote.
        if (event.type === "message:deleted" || event.type === "message:hidden") setReplyTo((r) => (r?.id === event.messageId ? undefined : r));
        dispatch({ type: "event", event, using: event.type === "message:updated" && usedRef.current.has(event.message.id) });
        // Someone else's song playing here, or open full screen, that its sender stops sharing: it stops and closes at
        // once, saying why, as on the phones. A copy kept here ("ready") plays on.
        const changed = event.type === "message:updated" ? [event.message] : event.type === "messages:updated" ? event.messages : [];
        const { self, listening: full } = stopWatch.current;
        const gone = changed.find(
          (m) => m.senderId !== self && !!m.attachment?.stopped && m.attachment.status !== "ready" && (m.id === nowPlayingId() || m.id === full),
        );
        if (gone) {
          if (gone.id === nowPlayingId()) stopNow();
          if (gone.id === full) setListening(undefined);
          dispatch({ type: "notice", notice: `${gone.senderName} stopped sharing it`, done: true });
        }
        // Back after the host restarted: this page still holds the files it streamed, so they stream again.
        if (event.type === "session:welcome") {
          for (const m of event.messages) {
            if (m.senderId === event.self.id && m.attachment?.status === "offline" && liveFilesRef.current.has(m.id)) {
              void fetch(serverBase() + routes.rehost(m.id), { method: "POST", headers: { authorization: `Bearer ${event.token}` } }).catch(() => {});
            }
          }
        }
        if (event.type === "session:welcome") dispatch({ type: "loadRead", stored: loadReadState() });
        // Said once, by the computer or the Android app, after this version's first start cleared an older one's data.
        if (event.type === "session:welcome" && (event.reset || appResetNote())) {
          dispatch({ type: "notice", notice: "AirVite was reset for the new pairing. Old chats were removed.", done: true });
        }
        // Messages arriving in the chat on screen are read as they arrive.
        const open = chatIdRef.current;
        // The reducer ignores messages from other chats; the open one may span several browsers of one phone.
        const arrived = event.type === "session:welcome" || event.type === "message:created";
        if (open && arrived && document.visibilityState === "visible") dispatch({ type: "read", chatId: open });
      };
      socket.onclose = () => lost(socket, false);
    };

    // Phones suspend background pages: check the connection the moment the user comes back, when the
    // network returns, and every so often while the app is on screen.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      check();
      if (chatIdRef.current) dispatch({ type: "read", chatId: chatIdRef.current });
    };
    const onOnline = () => check();
    const onPageShow = (e: PageTransitionEvent) => e.persisted && check();
    const heartbeat = setInterval(() => document.visibilityState === "visible" && check(), PING_EVERY_MS);
    const onHash = () => {
      // A link to a tab opens it, and leaves the address as it was before.
      if (openTabLink(location.hash)) history.replaceState(history.state, "", location.pathname + location.search);
      // The desktop's alert for a request to pair: show that request again (it may still be arriving).
      const pair = /^#\/pair\/([^/]+)/.exec(location.hash);
      if (pair) {
        history.replaceState(history.state, "", location.pathname + location.search);
        const requestId = decodeURIComponent(pair[1]);
        setLaterPairings((later) => new Set([...later].filter((id) => id !== requestId)));
      }
      // The desktop's alert for a step of a history request: its record.
      const historyLog = /^#\/history\/([^/]+)/.exec(location.hash);
      if (historyLog) {
        history.replaceState(history.state, "", location.pathname + location.search);
        setHistoryLogId(decodeURIComponent(historyLog[1]));
      }
      const id = chatIdFromHash();
      chatIdRef.current = id;
      setChatId(id);
      // Left the Lounge: those still waiting to be shown as joining aren't news by the time it's opened again.
      if (id !== GROUP_CHAT_ID) setJoinedQueue((q) => (q.length ? [] : q));
      setFocusId(id && messageIdFromHash());
      if (id) dispatch({ type: "read", chatId: id });
    };
    // Playing a video or saving a file anywhere (bubble, menu, viewer) marks it in use. Listened for
    // in the capture phase because media events don't bubble.
    const onUse = (e: Event) => {
      const target = e.target as HTMLElement;
      const url = target instanceof HTMLMediaElement ? target.currentSrc : target.closest?.("a[download]")?.getAttribute("href");
      const id = url && /\/messages\/([^/]+)\/attachment/.exec(url)?.[1];
      if (id) usedRef.current.add(id);
    };
    document.addEventListener("play", onUse, true);
    document.addEventListener("click", onUse, true);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("hashchange", onHash);
    onHash();
    open();
    return () => {
      disposed = true;
      clearTimeout(retry);
      clearTimeout(connectTimer);
      clearTimeout(pingTimer);
      clearInterval(heartbeat);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("play", onUse, true);
      document.removeEventListener("click", onUse, true);
      window.removeEventListener("hashchange", onHash);
      socketRef.current?.close();
    };
  }, []);

  // Read state is per device and only ever written here; changes come from the handlers above.
  useEffect(() => {
    if (!state.readAt) return;
    try {
      localStorage.setItem(READ_KEY, JSON.stringify(state.readAt));
    } catch {
      // Not persisted; unread counts reset on reload.
    }
  }, [state.readAt]);

  // Tells the host how far this device has read each chat, for the senders' blue ticks. Only reads
  // further than the host already knows are sent; the host's chat:read reply updates `reads`. Reads moments apart go
  // as one, the furthest: a big pick arriving in an open chat once sent one for every file.
  const reporting = useRef(new Map<string, number>());
  // Each chat's unread count, asked of the host once a connection has its history and this page knows what it read:
  // the host counts the whole chat, where this page only has its newest messages.
  const askingUnread = useRef(false);
  const unreadMissing = state.unread === undefined;
  useEffect(() => {
    if (!state.token || !state.readAt || !unreadMissing || askingUnread.current) return;
    askingUnread.current = true;
    const { "*": fallback, ...reads } = state.readAt;
    api<ChatUnread>(routes.chatUnread, "POST", { reads, fallback })
      .then((r) => dispatch({ type: "unread", unread: r.unread }))
      .catch(() => {})
      .finally(() => (askingUnread.current = false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per connection
  }, [state.token, !!state.readAt, unreadMissing]);
  const readAtNow = useRef(state.readAt);
  const reportSoon = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    readAtNow.current = state.readAt;
    const self = state.self?.id;
    if (!self || !state.token || !state.readAt) return;
    for (const [chatId, upTo] of Object.entries(state.readAt)) {
      if (chatId === "*" || upTo <= (state.reads[chatId]?.[self] ?? 0) || upTo <= (reporting.current.get(chatId) ?? 0)) continue;
      if (reportSoon.current.has(chatId)) continue;
      reportSoon.current.set(
        chatId,
        setTimeout(() => {
          reportSoon.current.delete(chatId);
          const furthest = Math.max(upTo, readAtNow.current?.[chatId] ?? 0);
          reporting.current.set(chatId, furthest);
          // A chat this device has since left or deleted is refused; nothing to report there.
          api(routes.chatRead(chatId), "POST", { upTo: furthest }).catch(() => {});
        }, READ_REPORT_MS),
      );
    }
  }, [state.readAt, state.reads, state.self, state.token]);

  // Rescanned each time the picker opens, and again whenever the host hears a LANDrop come or go; the previous list
  // stays up meanwhile.
  const [networkChanged, setNetworkChanged] = useState(0);
  const token = state.token;
  useEffect(() => {
    if (!picking || !token) return;
    let cancelled = false;
    const scanKey = `${networkScan}:${networkChanged}`;
    fetchNetworkDevices(token, networkScan > 0)
      .then(
        (scan) => {
          if (cancelled) return;
          setNetworkDevices(scan.devices);
          setLocalNetworkBlocked(!!scan.localNetworkBlocked);
        },
        // A failed scan keeps what was found before rather than emptying the list.
        () => !cancelled && setNetworkDevicesNow((devices) => devices ?? []),
      )
      .finally(() => !cancelled && setScanned(scanKey));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setNetworkDevices is a new function each render
  }, [picking, token, networkScan, networkChanged]);

  /** `messageId`: brings that message into view, as a notification or a notice's Show button does. */
  function openChat(id: string | undefined, messageId?: string) {
    setInviting(false);
    setSharesView(undefined);
    // Each chat keeps its own draft and picked files; a reply belongs to the chat it was made in.
    setReplyTo(undefined);
    setSelection(undefined);
    setShowingFiles(false);
    setShowingLoungeInfo(false);
    if (id) {
      // Marked as opened from inside LANDrop, so closing can go back to the list. Like WhatsApp, only one
      // chat sits above the list: switching chats replaces it, so Back always returns to the list.
      const url = `#/chat/${encodeURIComponent(id)}${messageId ? `/${messageId}` : ""}`;
      if (history.state?.openedHere && chatIdFromHash()) history.replaceState(history.state, "", url);
      else history.pushState({ openedHere: true }, "", url);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    } else if (chatIdFromHash()) {
      // The phone's back gesture keeps working; a chat opened straight from a link has no list to go back to.
      if (history.state?.openedHere) history.back();
      else location.replace("#");
    }
  }

  /**
   * Streams one of your files that went offline again. This page streams it if it still holds it;
   * otherwise you pick it again, and it must be the same file: same name and size.
   */
  function shareAgain(message: Message) {
    const a = message.attachment!;
    const send = () =>
      api(routes.rehost(message.id), "POST").catch((err: Error) => {
        dispatch({ type: "notice", notice: `Couldn't share “${a.name}” again: ${err.message}` });
      });
    if (liveFilesRef.current.has(message.id)) return void send();
    const input = document.createElement("input");
    input.type = "file";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.name !== a.name || file.size !== a.size) {
        return dispatch({ type: "notice", notice: `That isn't “${a.name}” (${formatBytes(a.size)}). Pick the same file to share it again.` });
      }
      liveFilesRef.current.set(message.id, file);
      void send();
    };
    input.click();
  }

  // On the host computer: copies that match a "share automatically" rule go out as soon as they're copied.
  useAutoShare(state.connection === "online", state.clips, selfId, (text) => sendMessage({ type: "clip:share", text }));
  // In the laptop app's window: something just copied in another app, offered above the message box to send in a tap.
  const copyOffer = useCopyOffer(
    (text) => void send([], { text }),
    (file) => void send([file], { text: "" }),
    (notice) => dispatch({ type: "notice", notice }),
    // Tapped to paste, as on the phones: the words after what's typed, a picture among what's picked.
    (text) => {
      const id = activeChat?.id;
      if (id) setDrafts((d) => ({ ...d, [id]: (d[id] ?? "").trim() ? `${d[id]} ${text}` : text }));
    },
    (file) => chooseFiles([file]),
  );

  /** Sends one message over the live connection; offline, says so rather than dropping it silently. */
  /** Opens what an alert is about: a chat, or a tab. */
  function openLink(link: string) {
    const pair = /^#\/pair\/([^/]+)/.exec(link);
    if (pair) return reopenPairing(decodeURIComponent(pair[1]));
    const historyLog = /^#\/history\/([^/]+)/.exec(link);
    if (historyLog) return setHistoryLogId(decodeURIComponent(historyLog[1]));
    const chat = /^#\/chat\/([^/]+)/.exec(link);
    if (chat) {
      goTo("chats");
      return openChat(decodeURIComponent(chat[1]));
    }
    openTabLink(link);
  }
  const newAlerts = state.notifications.filter((n) => !n.read).length;
  // Looking at the Alerts tab reads them, on every tab of this device.
  const newestAlert = state.notifications[0]?.at;
  useEffect(() => {
    if (panel !== "alerts" || !newAlerts || !newestAlert || !state.token) return;
    void fetch(serverBase() + routes.notificationsRead, {
      method: "POST",
      headers: { authorization: `Bearer ${state.token}`, "content-type": "application/json" },
      body: JSON.stringify({ upTo: newestAlert }),
    }).catch(() => {});
  }, [panel, newAlerts, newestAlert, state.token]);


  function sendMessage(message: ClientMessage) {
    const socket = socketRef.current;
    if (socket?.readyState !== WebSocket.OPEN) return dispatch({ type: "notice", notice: "Not connected to AirVite. Try again in a moment." });
    socket.send(JSON.stringify(message));
  }

  function rename(name: string) {
    setRenaming(undefined);
    const current = identityRef.current;
    if (!current || !name || name === current.name) return;
    identityRef.current = { ...current, name };
    saveIdentity(identityRef.current);
    const update: ClientMessage = { type: "profile:update", name };
    socketRef.current?.send(JSON.stringify(update));
  }

  /** Shares a copied picture with every device; the host says why when it can't (too big, say). */
  async function sharePicture(data: Uint8Array) {
    try {
      const type = data[0] === 0xff ? "image/jpeg" : "image/png";
      const res = await fetch(serverBase() + routes.clipPictures, {
        method: "POST",
        headers: { authorization: `Bearer ${tokenRef.current}`, "content-type": type },
        body: new Blob([new Uint8Array(data)], { type }),
      });
      // Already shared: a double press.
      if (!res.ok && res.status !== 409) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? "Couldn't share that picture");
    } catch (err) {
      dispatch({ type: "notice", notice: err instanceof TypeError ? "Couldn't share that picture. Check the connection and try again." : (err as Error).message });
    }
  }

  /** Sets this device's profile photo (a square JPEG made by Settings), or removes it with undefined. */
  async function setPhoto(photo: Blob | undefined) {
    if (!selfId) return;
    try {
      if (!photo) return void (await api(routes.deviceAvatar(selfId), "DELETE"));
      const res = await fetch(serverBase() + routes.deviceAvatar(selfId), {
        method: "PUT",
        headers: { authorization: `Bearer ${tokenRef.current}`, "content-type": photo.type },
        body: photo,
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? "Couldn't save that photo");
    } catch (err) {
      dispatch({ type: "notice", notice: (err as Error).message });
    }
  }

  /**
   * Adds a picked or dropped folder to the message. Listing a big folder takes a while, so it shows
   * in the composer with its progress, and can be stopped, until it's ready.
   */
  /** Files whose stream-or-upload the user chose in the composer, against what Settings would do. */
  const [streamChoice, setStreamChoice] = useState(new Map<File, boolean>());

  // Drafts outlast closing AirVite: the words a moment after typing stops (and as the page goes), never the words of a
  // message being edited; the picked files and their Copy or Stream as they change, once the kept ones are back.
  useEffect(() => draftStore.editing(editing?.chatId), [editing?.chatId]);
  /** What's kept of each chat's picked files, as last written; undefined until they're read back. */
  const keptTrays = useRef<Record<string, KeptPick[]>>(undefined);
  useEffect(() => {
    let cancelled = false;
    void loadTrays().then((kept) => {
      if (cancelled) return;
      keptTrays.current = kept;
      // Anything picked meanwhile stays; the kept files fill only the chats with none.
      setTrays((all) => {
        const merged = { ...all };
        for (const [id, picks] of Object.entries(kept)) if (!merged[id]?.length) merged[id] = picks.map((p) => p.file);
        return merged;
      });
      setStreamChoice((all) => {
        const next = new Map(all);
        for (const picks of Object.values(kept)) for (const p of picks) if (p.stream !== undefined) next.set(p.file, p.stream);
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    const before = keptTrays.current;
    if (!before) return;
    const now: Record<string, KeptPick[]> = {};
    for (const [id, picks] of Object.entries(trays)) now[id] = picks.map((file) => ({ file, stream: streamChoice.get(file) }));
    keptTrays.current = now;
    for (const id of new Set([...Object.keys(before), ...Object.keys(now)])) {
      const was = before[id] ?? [];
      const is = now[id] ?? [];
      if (was.length !== is.length || was.some((p, i) => p.file !== is[i].file || p.stream !== is[i].stream)) void saveTray(id, is);
    }
  }, [trays, streamChoice]);
  /** Copy or Stream, picked in the tray for a paired phone or a phone group, for everything in it. */
  const [trayWay, setTrayWay] = useState<boolean>();
  // Nothing picked any more, or another chat: the next files start on Send files as again.
  const trayPicked = ((chatId && trays[chatId]) || NO_FILES).length > 0;
  useEffect(() => {
    setTrayWay(undefined);
  }, [chatId]);
  useEffect(() => {
    if (!trayPicked) setTrayWay(undefined);
  }, [trayPicked]);
  /**
   * Whether files may stream to a paired chat, as on the phones: your chat with a paired device, or a group made on
   * phones, everyone in it able to play streams. They stay on this laptop and the others read them from here.
   */
  const pairedCanStream = (chatId: string) => {
    const others = isPairChat(chatId)
      ? [chatId.slice("pair:".length)]
      : isPhoneGroupChat(chatId)
        ? (state.groups[chatId]?.members ?? []).filter((id) => id !== selfId)
        : [];
    const devices = others.map((id) => state.devices[id]).filter((d) => d?.paired && !d.unpaired);
    return devices.length > 0 && devices.every((d) => d!.streams);
  };
  /** Too big to upload: it can only stream. */
  const mustStream = (file: File) => file.size > MAX_ATTACHMENT_BYTES;
  /** Whether a file streams from this device rather than being uploaded, when sent to `chatId`. */
  const streams = (file: File, chatId: string) => {
    // The Wi-Fi Lounge keeps every file on this LANDrop, whatever its size, and each one there pulls it when they ask:
    // nothing streams from this page, which may close.
    if (chatId === GROUP_CHAT_ID) return false;
    // A browser guest reads files from here as they're wanted: nothing is ever copied to them, as on the phone.
    if (isGuestChat(chatId)) return true;
    if (mustStream(file)) return true;
    // The chat with yourself keeps a copy of everything here: nobody else is there to stream to.
    if (chatId === MINE_CHAT_ID) return false;
    // Copy or Stream as switched over what's picked, else Send files as in Settings; with the switch hidden, always that.
    const show = showSendWay();
    // To phones that play streams: one way for everything picked.
    if (isPairedChat(chatId) && pairedCanStream(chatId)) return (show ? trayWay : undefined) ?? sendStream();
    // A paired laptop keeps its own copy of every file: always uploaded, never streamed.
    if (isPairedChat(chatId)) return false;
    const chosen = show ? streamChoice.get(file) : undefined;
    if (chosen !== undefined) return chosen;
    // Streamed, every file plays from here: it opens at once and leaves when this device does.
    return sendStream();
  };

  /**
   * Words too long to be a message become a file instead, so a whole API response or log pasted in still goes,
   * opens in the viewer and can be saved. JSON keeps its own name, so it opens as a tree.
   */

  function chooseFiles(picked: File[]) {
    if (!activeChat) return;
    setTray(activeChat.id, (current) => [...current, ...picked]);
    dispatch({ type: "notice", notice: undefined });
  }

  /**
   * Sends the typed text and picked files, plus `extra` files such as a voice message just recorded. With `only`, just
   * those words and `extra` go (something copied, sent from above the message box), and the box and tray are left be.
   */
  async function send(extra: File[] = [], only?: { text: string }, to?: string) {
    // The contact's browser that's open now, which may not be the one the chat was opened with; or files sent to
    // AirVite, for the chat picked for them.
    const chatId = to ?? activeChat?.id;
    if (!chatId) return;
    if (state.connection !== "online") {
      return dispatch({ type: "notice", notice: "Not connected to the AirVite host yet. Reconnecting…" });
    }
    let body = (only ? only.text : (draftStore.all()[chatId] ?? "")).trim();
    if (!only && editing?.chatId === chatId) {
      const was = editing;
      if (!body) return;
      setEditing(undefined);
      setDrafts((d) => ({ ...d, [chatId]: "" }));
      if (body === was.text) return;
      try {
        await api(routes.message(was.id), "PATCH", { text: body.slice(0, MAX_TEXT_LENGTH) });
      } catch {
        dispatch({ type: "notice", notice: "Couldn’t save the edit. Try again." });
      }
      return;
    }
    const toUpload = only ? [...extra] : [...(trays[chatId] ?? NO_FILES), ...extra];
    // A message has a limit; a file doesn't. A paste that long is asked about as it's pasted, so anything
    // still over it here was built up in the box: it goes as a file too, without making a fuss about it.
    if (body.length > MAX_TEXT_LENGTH) {
      toUpload.push(textAsFile(body, parseJson(body) !== undefined));
      body = "";
    }
    if (!body && toUpload.length === 0) return;
    // The reply quote goes on the first message sent: the text, or else the first attachment.
    let replyToId = only ? undefined : replyTo?.id;
    const quoting = only ? undefined : replyTo;
    // The Wi-Fi Lounge away from its Wi-Fi, as on the phones: words wait for the Wi-Fi shown above them, or one picked
    // now when this computer is on none; files go only while on it, as their bytes are fetched from here.
    const loungeAway = chatId === GROUP_CHAT_ID && state.isHost && !!wifis && (!!shownWifi || wifis.current.id === NO_NETWORK_ID || (!!netState && netState !== "local"));
    if (loungeAway && toUpload.length) {
      return dispatch({ type: "notice", notice: "Photos and files go in the Lounge once you're on its Wi-Fi" });
    }
    const awayTo = !loungeAway ? undefined : shownWifi ? shownWifi.wifi : wifis!.current.id === NO_NETWORK_ID ? (wifis!.past.length === 1 ? wifis!.past[0] : null) : undefined;
    if (awayTo === null) {
      if (!wifis!.past.length) return dispatch({ type: "notice", notice: "Join a Wi-Fi to talk in the Lounge" });
      // The words stay in the box, with their quote, until a Wi-Fi is picked for them.
      return setChoosingWifi(true);
    }
    if (awayTo) {
      try {
        await sayInWifi(awayTo, body, replyToId);
      } catch (err) {
        return dispatch({ type: "notice", notice: `Couldn't send: ${(err as Error).message}` });
      }
      if (!only) {
        setDrafts((d) => ({ ...d, [chatId]: "" }));
        setReplyTo(undefined);
      }
      return;
    }
    /** How many of `toUpload` reached the host; the rest go back to the tray if sending stops. */
    let announced = 0;
    if (!only) {
      setDrafts((d) => ({ ...d, [chatId]: "" }));
      setTray(chatId, () => []);
      // Other chats' drafts keep their Copy or Stream choices.
      setStreamChoice((all) => {
        const next = new Map(all);
        toUpload.forEach((f) => next.delete(f));
        return next;
      });
      setTrayWay(undefined);
      setReplyTo(undefined);
    }
    try {
      // The files go first and the words after them, so text typed with photos shows as their album's
      // caption, like WhatsApp. The words are sent even if a file fails, so nothing typed is lost.
      try {
        await sendFiles(chatId);
      } finally {
        if (body) {
          try {
            const sent = await api<Message>(routes.messages, "POST", { chatId, text: body, replyToId });
            if (sent.waiting && wifis) dispatch({ type: "notice", notice: `It goes when you're back on ${wifiLabel(wifis.current, [wifis.current, ...wifis.past])}` });
          } catch (err) {
            // Not sent, so it goes back in the box (before anything typed since), with its quote, to send again.
            setDrafts((d) => ({ ...d, [chatId]: d[chatId] ? `${body}\n${d[chatId]}` : body }));
            if (replyToId && quoting) setReplyTo((r) => r ?? quoting);
            throw err;
          }
        }
      }
    } catch (err) {
      // Files the host never heard of go back to the tray, ahead of any picked since.
      const unsent = toUpload.slice(announced);
      if (unsent.length) setTray(chatId, (f) => [...unsent, ...f]);
      dispatch({ type: "notice", notice: `Couldn't send: ${(err as Error).message}` });
    }

    async function sendFiles(chatId: string) {
      // Every file is announced before any uploads, so a batch shows as one whole album at once and its
      // progress only goes forward, instead of shrinking each time another file joins.
      const uploads: [string, File][] = [];
      // Each held photo's or video's picture, made from its file once.
      const shownFrom = new Map<File, string>();
      // A photo or video takes its small preview along, so the others see it before the file arrives; a streamed one
      // its shape and length too, as nothing of it is there to measure. A few are made at once, ahead of the announcing.
      const previewQueue = pLimit(PREVIEWS_AT_ONCE);
      // One id for the whole pick, so it shows as one album wherever it's seen, however many requests carry it.
      const albumId = toUpload.length > 1 ? randomUuid() : undefined;
      // To a paired device, an album goes as the phones send one: photos and videos first, each with its place and the
      // album's size, and a preview only for its first few, the bubble's covers. The other side draws it whole at once
      // and asks for any other tile's picture as it's shown.
      const album = isPairedChat(chatId) && !!albumId;
      // Every album in that order, so each file's place (albumIndex) is where it's drawn wherever it's seen.
      if (albumId) toUpload.sort((a, b) => Number(!/^(image|video)\//.test(a.type)) - Number(!/^(image|video)\//.test(b.type)));
      const previews = toUpload.map((file, i) => {
        const keptHere = streams(file, chatId) && isPairedChat(chatId);
        // Past the first few hundred, none: making them all held a big pick back for minutes before any of it went.
        // A streamed photo without one is shown from the photo itself on the other side.
        if (i >= (album ? ALBUM_COVERS : PREVIEWED_OF_A_PICK)) return Promise.resolve([undefined, {}] as const);
        return previewQueue(async () => {
          const { thumb, ...shape } = await smallPreview(file);
          // The shape comes from the preview's own decoding, so every photo's bubble asks for a thumbnail that fits it;
          // measured apart only when that couldn't and it's streamed from here.
          return [thumb, shape.ratio || !keptHere ? shape : await mediaShape(file)] as const;
        });
      });
      // Over the cap, a file isn't uploaded: it stays on this device and is streamed to whoever opens it. Streamed to a
      // paired phone: kept on this laptop, its sender, and read from here. In the app, from where the file is on this
      // computer, nothing uploaded; in a browser, which can't say where it is, uploaded here like a copy.
      const attachmentOf = async (file: File, i: number) => {
        const live = streams(file, chatId);
        const keptHere = live && isPairedChat(chatId);
        const path = keptHere ? window.landrop?.files?.path(file) : undefined;
        const [thumb, shape] = await previews[i]!;
        return { name: file.name, size: file.size, mimeType: file.type || "application/octet-stream", live, ...(thumb && { thumb }), ...shape, ...(path && { path }) };
      };
      // Shown here straight away, from the files, the whole pick at once: an album is drawn whole the moment Send is
      // pressed, its "+N" never climbing as its files are announced. A paired chat holds every pick so; elsewhere, an album.
      const holdIt = isPairedChat(chatId) || !!albumId;
      const at0 = Date.now();
      const shown = !holdIt
        ? []
        : toUpload.map((file, i): Message => {
            const id = `${HOLDING}${at0}-${i}`;
            if (/^(image|video)\//.test(file.type)) shownFrom.set(file, URL.createObjectURL(file));
            return { id, chatId, senderId: selfId ?? "", senderName: state.self?.name ?? "", createdAt: at0 + i, attachment: { name: file.name, size: file.size, mimeType: file.type || "application/octet-stream", status: "uploading", ...(streams(file, chatId) && { streamed: true }) }, ...(albumId && { albumId }) };
          });
      const ids = new Set(shown.map((m) => m.id));
      if (holdIt) {
        setLocalPreviews((all) => ({ ...all, ...Object.fromEntries(shown.flatMap((m, i) => (shownFrom.has(toUpload[i]!) ? [[m.id, shownFrom.get(toUpload[i]!)!]] : []))) }));
        // Those held before whose messages have come are let go.
        setHolding((all) => [...all.filter((h) => !h.sent || !onHost.has(h.sent)), ...shown.map((message) => ({ message }))]);
      }
      try {
        if (isPairedChat(chatId)) {
          // A paired chat takes the whole pick at once, once every preview is ready: the others see one whole album
          // arrive, not one file at a time.
          try {
            const attachments = await Promise.all(toUpload.map(attachmentOf));
            for (let at = 0; at < attachments.length; at += MAX_PICK) {
              const { messages } = await api<{ messages: Message[] }>(routes.messagesMany, "POST", { chatId, replyToId, albumId, ...(albumId && { albumCount: toUpload.length, albumFrom: at }), attachments: attachments.slice(at, at + MAX_PICK) });
              replyToId = undefined;
              const sentAs = new Map(messages.map((m, j) => [shown[at + j]!.id, m.id]));
              setHolding((all) => all.map((h) => (sentAs.has(h.message.id) ? { ...h, sent: sentAs.get(h.message.id) } : h)));
              for (const [j, message] of messages.entries()) {
                announced++;
                sent(message, toUpload[at + j]!, attachments[at + j]!.live, attachments[at + j]!.live);
              }
            }
          } catch (err) {
            // Not sent: what was shown goes, and its files go back to the tray.
            setHolding((all) => all.filter((h) => !ids.has(h.message.id) || h.sent));
            throw err;
          }
          return;
        }
        try {
          for (const [i, file] of toUpload.entries()) {
            const attachment = await attachmentOf(file, i);
            const { live } = attachment;
            // Each with the album's size and its place, so others' and this one's own album draw whole from its first file.
            const announcement = api<Message>(routes.messages, "POST", { chatId, replyToId, attachment, albumId, ...(albumId && { albumCount: toUpload.length, albumIndex: i }) });
            if (live) liveAnnouncementsRef.current.add(announcement);
            const message = await announcement.finally(() => liveAnnouncementsRef.current.delete(announcement));
            announced++;
            replyToId = undefined;
            if (holdIt) setHolding((all) => all.map((h) => (h.message.id === shown[i]!.id ? { ...h, sent: message.id } : h)));
            sent(message, file, live, false);
          }
        } catch (err) {
          // Not sent: what was shown of it goes, and its files go back to the tray.
          setHolding((all) => all.filter((h) => !ids.has(h.message.id) || h.sent));
          throw err;
        }
      } finally {
        previewQueue.clearQueue();
        // Even if a later file couldn't be announced, the ones that were still go.
        for (const [id, file] of uploads) void uploadAttachment(id, file);
      }
      /** A file the host now has a message for: shown from here at once, and uploaded unless it's read from where it is. */
      function sent(message: Message, file: File, live: boolean, keptHere: boolean) {
        if (live && !keptHere) liveFilesRef.current.set(message.id, file);
        // Your own photos show from the file here at once, streamed or not, instead of loading back.
        const kind = message.attachment ? previewKind(message.attachment) : undefined;
        if (kind === "image" || kind === "video") {
          // The same picture as was shown while it was held, so it isn't drawn again.
          const url = shownFrom.get(file) ?? URL.createObjectURL(file);
          setLocalPreviews((all) => ({ ...all, [message.id]: url }));
        }
        // A live file needs no word here: its stream icon says so, and explains when pressed. One read from where it is
        // here is ready at once: nothing to upload.
        if (!live || (keptHere && message.attachment?.status !== "ready")) uploads.push([message.id, file]);
      }
    }
  }

  async function uploadAttachment(messageId: string, file: File) {
    const control: { stopped: boolean; xhr?: XMLHttpRequest } = { stopped: false };
    uploadsRef.current.set(messageId, control);
    try {
      await uploadQueue(async () => {
        if (control.stopped) throw new Error("Stopped");
        // Upload and hash in parallel: the host hashes what arrives, we hash the original.
        const [, sha256] = await Promise.all([putFile(routes.attachmentData(messageId), file, control), hashFile(file, control)]);
        await api(routes.attachmentChecksum(messageId), "POST", { sha256 });
      });
    } catch (err) {
      if (!control.stopped) {
        failedFilesRef.current.set(messageId, file);
        dispatch({ type: "notice", notice: `${file.name} failed to send: ${(err as Error).message}` });
      }
    } finally {
      uploadsRef.current.delete(messageId);
      // A folder was served from here while it uploaded; now the host has it, or it failed.
      liveFilesRef.current.delete(messageId);
    }
  }

  /** The red "!" beside your own file that didn't finish sending: its upload starts over, from the file picked here. */
  async function retryUploads(messages: Message[]) {
    for (const m of messages.filter((x) => x.attachment?.status === "failed")) {
      const file = failedFilesRef.current.get(m.id);
      // Picked in a window since closed or reloaded: this one can't read it.
      if (!file) return dispatch({ type: "notice", notice: "Couldn't read that file. Send it again" });
      try {
        await api(routes.attachmentRetry(m.id), "POST");
      } catch (err) {
        return dispatch({ type: "notice", notice: `Couldn't send it again: ${(err as Error).message}` });
      }
      failedFilesRef.current.delete(m.id);
      void uploadAttachment(m.id, file);
    }
  }

  function putFile(path: string, file: File, control: { stopped: boolean; xhr?: XMLHttpRequest }) {
    return new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      control.xhr = xhr;
      xhr.open("PUT", serverBase() + path);
      xhr.setRequestHeader("authorization", `Bearer ${tokenRef.current}`);
      xhr.setRequestHeader("content-type", "application/octet-stream");
      xhr.onload = () =>
        xhr.status < 300 ? resolve() : reject(new Error(safeMessage(xhr.responseText) ?? `HTTP ${xhr.status}`));
      xhr.onerror = () => reject(new Error("Connection to the host was lost"));
      xhr.onabort = () => reject(new Error("Upload stopped"));
      // The browser streams the File from disk; it is never read into memory here.
      xhr.send(file);
    });
  }

  async function deleteChat(chat: ChatSummary) {
    setHeldChat(undefined);
    // A phone used from several browsers is one chat here, but one chat per browser on the host.
    const ids = chat.kind !== "private" ? [chat.id] : (people.find((p) => p.id === chat.id)?.chatIds ?? [chat.id]);
    try {
      await Promise.all(ids.map((id) => api(routes.chat(id), "DELETE")));
    } catch (err) {
      dispatch({ type: "notice", notice: `Couldn't delete the chat: ${(err as Error).message}` });
    }
  }

  async function createGroup(deviceIds: string[], name: string, icon?: string) {
    // Paired devices make a group they keep among themselves, end-to-end, as phones do; browsers one this computer hosts.
    const paired = deviceIds.every((id) => state.devices[id]?.paired);
    // Your other browsers join a hosted one too, so the group shows wherever you open AirVite.
    const ownBrowsers = paired ? [] : Object.values(state.devices).filter((d) => d.id !== selfId && selfMachine && d.machine === selfMachine);
    try {
      const members = [...deviceIds, ...ownBrowsers.map((d) => d.id)];
      const group = await api<Group>(routes.groups, "POST", { name, icon, members, ...(paired && { paired: true }) });
      dispatch({ type: "event", event: { type: "group:updated", group } });
      setGroupPicker(undefined);
      goTo("chats");
      openChat(group.id);
    } catch (err) {
      dispatch({ type: "notice", notice: `Couldn't create the group: ${(err as Error).message}` });
    }
  }

  async function updateGroup(id: string, change: { name?: string; icon?: string; addMembers?: string[] }) {
    try {
      dispatch({ type: "event", event: { type: "group:updated", group: await api<Group>(routes.group(id), "PATCH", change) } });
      setGroupPicker(undefined);
    } catch (err) {
      dispatch({ type: "notice", notice: `Couldn't change the group: ${(err as Error).message}` });
    }
  }

  /** A group of paired devices this computer left: its messages and files go, and it's off the chat list. */
  async function deleteLeftGroup(group: Group) {
    if (activeChat?.id === group.id) openChat(undefined);
    try {
      await api(routes.chat(group.id), "DELETE");
    } catch (err) {
      dispatch({ type: "notice", notice: `Couldn't delete the group: ${(err as Error).message}` });
    }
  }

  async function leaveGroup(group: Group) {
    setLeaving(undefined);
    setGroupInfo(false);
    // A group of paired devices stays open, to read; a hosted one is gone.
    if (activeChat?.id === group.id && !isPhoneGroupChat(group.id)) openChat(undefined);
    try {
      await api(routes.leaveGroup(group.id), "POST");
    } catch (err) {
      dispatch({ type: "notice", notice: `Couldn't leave the group: ${(err as Error).message}` });
    }
  }

  /** Deletes a message for everyone (the Lounge's own route there), or with `forMe` from this device alone. */
  async function removeMessage(message: Message, forMe: boolean) {
    const upload = uploadsRef.current.get(message.id);
    if (upload) {
      upload.stopped = true;
      upload.xhr?.abort();
    }
    try {
      if (forMe) await api(`${routes.message(message.id)}?for=me`, "DELETE");
      else if (message.chatId === GROUP_CHAT_ID) await api(routes.loungeDelete(message.id), "POST");
      else await api(routes.message(message.id), "DELETE");
    } catch (err) {
      dispatch({ type: "notice", notice: `Couldn't remove: ${(err as Error).message}` });
    }
  }

  /** A device's current name; the name stored on the message is only a fallback for devices not in the directory. */
  // Stable while names don't change, so messages in the open chat aren't redrawn when someone types.
  const devices = state.devices;
  const nameOf = useCallback((id: string | undefined, fallback: string) => (id && devices[id]?.name) || fallback, [devices]);
  // A browser guest this computer hosts is online while their page is open (guests.ts), not in the presence list.
  const isOnline = (id: string) => state.online.some((d) => d.id === id) || (!!state.devices[id]?.guest && !!state.devices[id]?.here);
  /**
   * A device's profile photo, or for a private chat the other person's. A phone or computer shows the
   * same photo whichever of its browsers set it.
   */
  const photoFor = (seed: string) => {
    const members = chatMembers(seed);
    // The chat with yourself wears your own face.
    const id = seed === MINE_CHAT_ID ? selfId : isPairChat(seed) ? seed.slice("pair:".length) : isGuestChat(seed) ? seed.slice("guest:".length) : Array.isArray(members) ? members.find((m) => m !== selfId) : seed;
    const device = id ? state.devices[id] : undefined;
    // Another LANDrop laptop: the face its owner has there. Its photo comes through this computer's host.
    const heard = id ? (networkDevices?.find((d) => d.landrop?.id === id)?.landrop ?? state.lounge.find((p) => p.id === id)) : undefined;
    const art = device?.face ?? heard?.face;
    const at = device?.avatarAt ?? heard?.avatarAt;
    if (!device || device.paired) return { art, photo: at ? `${serverBase()}${routes.deviceAvatar(id!)}?token=${state.token}&v=${at}` : undefined };
    const withPhoto = device.avatarAt
      ? device
      : device.machine
        ? Object.values(state.devices)
            .filter((d) => d.machine === device.machine && d.avatarAt)
            .sort((a, b) => b.avatarAt! - a.avatarAt!)[0]
        : undefined;
    // Its default face from its own id, as its messages draw it; the private chat's id is the same on both sides.
    return { art: id, photo: withPhoto ? `${serverBase()}${routes.deviceAvatar(withPhoto.id)}?token=${state.token}&v=${withPhoto.avatarAt}` : undefined };
  };
  const receiptContext: ReceiptContext = { devices: state.devices, isOnline, groups: state.groups, reads: state.reads };
  const infoMessage = infoFor ? state.messages.find((m) => m.id === infoFor.id) : undefined;
  // Closes by itself if the folder is removed, or its live sender goes offline.
  const folderMessage = openFolder ? state.messages.find((m) => m.id === openFolder && m.attachment?.folder) : undefined;
  const urls = (messageId: string) => ({
    download: `${serverBase()}${routes.attachment(messageId)}?token=${state.token}`,
    preview: `${serverBase()}${routes.attachmentPreview(messageId)}?token=${state.token}`,
    thumb: `${serverBase()}${routes.attachmentPreview(messageId)}?size=${GRID_THUMB_PX}&token=${state.token}`,
    /** Its thumbnail at another size (a photo's in its bubble). */
    sized: (px: number) => `${serverBase()}${routes.attachmentPreview(messageId)}?size=${px}&token=${state.token}`,
  });
  // A file AirVite can show opens in its viewer; any other file asks first, as on the phone, so nothing downloads by itself.
  const openFile = (m: Message) =>
    canOpenFile(m.attachment!.name, m.attachment!.mimeType, m.attachment!.status === "ready" && !m.attachment!.folder) ? setReading(m.id) : setCantShow(m);

  // Paired laptops have chats of their own (pair:<id>), apart from the Wi-Fi's devices.
  const otherDevices = selfId ? Object.values(state.devices).filter((d) => d.id !== selfId && !d.paired && !d.guest) : [];
  const pairedDevices = Object.values(state.devices).filter((d) => d.paired);
  // Browser guests this computer hosts have chats of their own (guest:<id>), as on the phone.
  const guestDevices = Object.values(state.devices).filter((d) => d.guest);
  /** The chat with yourself, wherever it shows as a chat; your own name stays everywhere else. */
  const youTitle = "My Notes";
  // An unpaired chat says so in the chat itself, not in the list.
  const pairedStatus = (d: KnownDevice) => (d.unpaired ? undefined : d.here ? "Online" : d.state === "reaching" ? "Connecting…" : "Offline");
  const selfMachine = selfId ? state.devices[selfId]?.machine : undefined;
  const people = selfId
    ? contacts(otherDevices, state.devices[selfId]?.machine).map((members) => {
        const online = members.filter((d) => isOnline(d.id));
        const lastSeen = Math.max(...members.map((d) => d.lastSeen));
        // Talk to the browser open now, else the one used last.
        const lead = online[0] ?? members.find((d) => d.lastSeen === lastSeen)!;
        return {
          id: privateChatId(selfId, lead.id),
          name: lead.name,
          online: online.length > 0,
          lastSeen,
          chatIds: members.map((d) => privateChatId(selfId, d.id)),
          deviceIds: members.map((d) => d.id),
        };
      })
    : [];
  // ---------- Open chat ----------

  /** Who's typing in these chats (one person's several browsers count once), with names. */
  const typistsIn = (chatIds: string[]) =>
    chatIds.flatMap((c) =>
      Object.entries(typing[c] ?? {})
        .filter(([id]) => id !== selfId)
        .map(([id, t]) => ({ id, name: nameOf(id, "Someone"), ...t })),
    );

  const activeChat = ((): (OpenChat & { chatIds: string[] }) | undefined => {
    if (!chatId || !selfId) return undefined;
    const group = state.groups[chatId];
    if (group) {
      const names = group.members.filter((id) => id !== selfId).map((id) => nameOf(id, group.names?.[id] ?? "Unknown device"));
      return {
        id: chatId,
        chatIds: [chatId],
        title: group.name,
        kind: "group",
        icon: group.icon,
        online: false,
        subtitle: (group.left ? names : [...names, "You"]).join(", "),
        ...(group.left && { left: { onDelete: () => void deleteLeftGroup(group), by: group.removedBy } }),
        ...(group.events && { events: group.events }),
      };
    }
    if (chatId === MINE_CHAT_ID) return { id: chatId, chatIds: [chatId], title: youTitle, kind: "mine", online: false, subtitle: "Message yourself" };
    if (isPairChat(chatId)) {
      const device = state.devices[chatId.slice("pair:".length)];
      if (!device) return undefined;
      return {
        id: chatId,
        chatIds: [chatId],
        title: device.name,
        kind: "private",
        online: !!device.here && !device.unpaired,
        offline: !device.here && !device.unpaired,
        connecting: !device.here && !device.unpaired && device.state === "reaching",
        subtitle: device.unpaired ? "Unpaired" : device.here ? "online" : offlineSubtitle(device),
        paired: {
          unpaired: !!device.unpaired,
          // As it goes (history:progress), else as the host last listed it: asked, and still waiting for an answer.
          restoring: state.restoring[chatId] ?? device.historyAsked,
          onStopHistory: () => void stopHistory(device),
          events: device.pairEvents ?? NO_PAIR_EVENTS,
          here: !!device.here,
          onUnpair: () => setUnpairing(device),
          onSecurityCode: () => setCheckingCode(device),
          onAskHistory: () => setAskingHistory(device),
          onPairAgain: () => setPairingWith({ id: device.id, name: device.name }),
          historyAsk: ((ask) => ask && { total: ask.total, bytes: ask.bytes, onAnswer: (allowed: boolean) => void answerHistory(ask, allowed) })(
            state.historyAsks.find((a) => a.deviceId === device.id),
          ),
          // Never reached on this Wi-Fi and not being tried: the ways that find it by themselves have failed.
          ...(device.kind === "phone" && !device.unpaired && !device.here && device.state === "away" && device.awayWhy === "elsewhere" && { onShowCode: () => setInviting(true) }),
          // Offline: finding it again and sending what waits now, rather than at the next retry.
          ...(state.isHost && !device.unpaired && !device.here && { onRestore: () => restore.start({ id: device.id, name: device.name }) }),
        },
      };
    }
    if (isGuestChat(chatId)) {
      const device = state.devices[chatId.slice("guest:".length)];
      if (!device) return undefined;
      return {
        id: chatId,
        chatIds: [chatId],
        title: device.name,
        kind: "private",
        online: !!device.here,
        offline: !device.here,
        subtitle: device.here ? "online · guest in a browser" : "guest in a browser · offline",
        guest: { ...(device.removed ? { removed: true } : { onRemove: () => setRemovingGuest(device) }) },
        // As the phone's GuestScopeCard: what this chat is, and who can read it.
        scope: {
          icon: <UserIcon size={20} />,
          title: "Guest in a browser",
          body: `${device.name} uses AirVite in a browser on this Wi-Fi. Messages and files are sealed end to end, so only that browser and this computer can read them. Files stay with whoever sent them until they're downloaded. Nothing goes to the internet.`,
        },
      };
    }
    const members = chatMembers(chatId);
    if (members === "everyone") {
      // Off on the host: no Lounge to open.
      if (state.loungeOff) return undefined;
      return {
        id: chatId,
        chatIds: [chatId],
        title: loungeName,
        kind: "everyone",
        online: false,
        // However many are here, the Lounge is the whole Wi-Fi, so that's what it says, as on the phones.
        subtitle: "Everyone on this Wi-Fi",
      };
    }
    const otherId = members?.find((id) => id !== selfId);
    const other = otherId ? state.devices[otherId] : undefined;
    if (!members?.includes(selfId) || !other) return undefined;
    const person = people.find((p) => p.chatIds.includes(chatId));
    // Our own other browsers aren't listed, but a chat with one can still be opened by its link.
    const { id, name, online, lastSeen, chatIds } = person ?? {
      id: chatId,
      name: other.name,
      online: isOnline(other.id),
      lastSeen: other.lastSeen,
      chatIds: [chatId],
    };
    return { id, chatIds, title: name, kind: "private", online, subtitle: online ? "online" : formatLastSeen(lastSeen) };
  })();
  const activeTypists = activeChat ? typistsIn(activeChat.chatIds) : [];
  /** Clear or delete a chat: its sheet asks first. */
  const holdChat = (chat: OpenChat) =>
    setHeldChat(chats.find((c) => c.id === chat.id) ?? { id: chat.id, title: chat.title, kind: chat.kind, online: chat.online, unread: 0, ...(chat.guest && { guest: true }) });
  /** A chat info's ⋮, as the phones': pin it, ask for its history, then the ones you can't take back. */
  const infoMenu = (chat: OpenChat) => [
    { label: pins.chats.includes(chat.id) ? "Unpin chat" : "Pin chat to top", onSelect: () => togglePinChat(chat.id) },
    ...(chat.paired && !chat.paired.unpaired ? [{ label: `Ask ${chat.title} for history`, onSelect: chat.paired.onAskHistory }] : []),
    ...(chat.kind === "group" && !chat.left ? [{ label: "Leave group", onSelect: () => openGroup && setLeaving(openGroup), danger: true }] : []),
    ...(chat.left ? [{ label: "Delete group", onSelect: chat.left.onDelete, danger: true }] : [{ label: chat.kind === "private" ? "Delete chat" : "Clear chat", onSelect: () => holdChat(chat), danger: true }]),
    ...(chat.paired && !chat.paired.unpaired ? [{ label: `Unpair ${chat.title}`, onSelect: chat.paired.onUnpair, danger: true }] : []),
  ];
  // Those whose draft shows above the box don't need a "typing…" line too.
  if (activeChat) activeChat.typing = typingLabel(activeChat.kind, activeTypists.filter((t) => !t.draft && !t.attachments));
  // As on the phones, the header says who's typing in a private chat or group, in place of its status; the Lounge's stays.
  if (activeChat && activeChat.kind !== "everyone") activeChat.typingStatus = typingLabel(activeChat.kind, activeTypists);
  const onHost = new Set(holding.length ? state.messages.map((m) => m.id) : []);
  const holds = stillHeld(holding, onHost);
  const held = holds.map((h) => h.message);
  // Those of a pick still held stay hidden until the whole pick is in, so it never shows as two albums meanwhile; by
  // its album too, as its messages can come before the reply that says which they are.
  const hidden = new Set(holds.flatMap((h) => (h.sent ? [h.sent] : [])));
  const heldAlbums = new Set(holds.flatMap((h) => (h.message.albumId ? [h.message.albumId] : [])));
  // A pick the host has whole is let go at once: kept, it would come back after the chat is deleted.
  if (holds.length < holding.length) setHolding(holds);
  // Offline only once its sender is away: while it's being reached again its files stay as they were, so a dropped beat
  // never flickers them, as on the phones.
  const shownNow = (m: Message) =>
    loungeShown(streamShown(m, (id) => !!state.devices[id]?.here || state.devices[id]?.state === "reaching"), (holder) => state.lounge.some((p) => p.id === holder));
  const chatMessages = activeChat
    ? (held.length ? [...state.messages.filter((m) => !hidden.has(m.id) && !(m.albumId && heldAlbums.has(m.albumId))), ...held] : state.messages)
        .filter((m) => activeChat.chatIds.includes(m.chatId))
        .map(shownNow)
    : [];
  // With Hide expired files on, the Lounge leaves out others' files that ended before they were fetched here.
  const shownMessages = hideEnded && activeChat?.id === GROUP_CHAT_ID ? chatMessages.filter((m) => !endedHere(m)) : chatMessages;
  // For the performance monitor, which reads it once a second.
  useEffect(() => {
    perfNotes.rows = activeChat ? shownMessages.length : undefined;
  });

  // ---------- Pages of the open chat ----------

  // Read from the host as it's scrolled, as the Android app reads its chats (chat-pages.ts): one read at a time per
  // chat and way, whatever the scrolling asks.
  const paging = useRef(new Set<string>());
  function readPage(chatId: string, how: "older" | "newer" | "replace", at: { before?: string; after?: string; around?: string }, limit = CHAT_PAGE): Promise<boolean> {
    const key = `${chatId} ${how}`;
    if (paging.current.has(key)) return Promise.resolve(false);
    paging.current.add(key);
    const query = new URLSearchParams({ ...(at as Record<string, string>), limit: String(limit) });
    const asked = performance.now();
    return api<ChatPage>(`${routes.chatPage(chatId)}?${query}`, "GET")
      .then((page) => (notePage(performance.now() - asked), dispatch({ type: "page", chatId, page, how }), true))
      .catch(() => false)
      .finally(() => paging.current.delete(key));
  }
  const pagesRef = useRef(state.pages);
  pagesRef.current = state.pages;
  const openIds = activeChat?.chatIds;
  const chatPages = {
    older: !!openIds?.some((id) => state.pages[id]?.older),
    newer: !!openIds?.some((id) => state.pages[id]?.newer),
    onOlder: () => {
      for (const id of openIds ?? []) {
        const first = state.pages[id]?.older && state.messages.find((m) => m.chatId === id);
        if (first) void readPage(id, "older", { before: first.id });
      }
    },
    onNewer: () => {
      for (const id of openIds ?? []) {
        const last = state.pages[id]?.newer && state.messages.findLast((m) => m.chatId === id);
        if (last) void readPage(id, "newer", { after: last.id });
      }
    },
    /** A message not loaded (a reply's original, a search result): its chat read around it, it in the middle. */
    onAround: async (messageId: string) => {
      for (const id of openIds ?? []) if (await readPage(id, "replace", { around: messageId }, CHAT_FIRST)) return true;
      return false;
    },
    /** Back to the newest, when scrolled so far back that it was let go. */
    onNewest: () => {
      for (const id of openIds ?? []) if (state.pages[id]?.newer) void readPage(id, "replace", {}, CHAT_FIRST);
    },
  };
  // Search in the open chat asks the host, which looks in the whole of it, not only the pages here (chat-search.ts).
  const chatSearch = openIds
    ? searchAcross(openIds, {
        count: (chatId, q) => api<ChatSearchCount>(`${routes.chatSearch(chatId)}?${new URLSearchParams({ q })}`, "GET").then((r) => r.count),
        step: (chatId, q, from, older, dense) =>
          api<ChatSearchStep>(
            `${routes.chatSearchStep(chatId)}?${new URLSearchParams({ q, older: older ? "1" : "0", dense: dense ? "1" : "0", ...(from && { at: String(from.at), row: String(from.row) }) })}`,
            "GET",
          ).then((r) => r.hit),
      })
    : undefined;
  // A chat left goes back to its newest page, so what was scrolled through isn't kept: read again when it's opened.
  const openKey = openIds?.join(" ");
  useEffect(() => {
    if (!openKey) return;
    return () => {
      for (const id of openKey.split(" ")) {
        if (pagesRef.current[id]?.newer) void readPage(id, "replace", {}, CHAT_FIRST);
        else dispatch({ type: "trim", chatId: id });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when another chat opens
  }, [openKey]);
  // ---------- A chat's info ----------

  // Its lists and counts come from the whole chat on the host, a page at a time, the counts kept there; what's loaded
  // shows as it is now, and what's said while it's open joins it.
  const infoIds = (showingFiles || showingLoungeInfo) && openIds ? openIds : undefined;
  const shared = useShared(infoIds, chatMessages, (chatId, tab, before, limit) =>
    api<SharedPage>(`${routes.chatShared(chatId)}?${new URLSearchParams({ tab, ...(before && { before }), ...(limit && { limit: String(limit) }) })}`, "GET"),
  );
  // A photo or video opened from the info: the viewer goes through the info's, which may be far back from what's loaded.
  const [viewingFrom, setViewingFrom] = useState<Message[]>();
  const openInfoMedia = (m: Message) => {
    setViewingFrom(shared?.tabs.media && [...shared.tabs.media].reverse());
    setViewing(m.id);
  };

  // Your own message sent while far back in the chat: back to the newest, where it is.
  const sentFarBack = openIds?.find((id) => state.latest[id]?.senderId === selfId);
  useEffect(() => {
    if (sentFarBack) void readPage(sentFarBack, "replace", {}, CHAT_FIRST);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when one is sent
  }, [sentFarBack && state.latest[sentFarBack]?.id]);

  // ---------- Who's in the Wi-Fi Lounge ----------

  /**
   * Who's in the Lounge now besides you: the other LANDrops the host hears on this Wi-Fi, and the browsers connected to
   * it. One phone or computer counts once; your own other browsers don't count.
   */
  const loungeMembers: Mentionable[] = [];
  const countedMembers = new Set<string>();
  for (const d of [...state.lounge, ...state.online]) {
    const machine = state.devices[d.id]?.machine;
    if (d.id === selfId || (machine && machine === selfMachine) || countedMembers.has(d.id) || (machine && countedMembers.has(machine))) continue;
    countedMembers.add(d.id);
    if (machine) countedMembers.add(machine);
    loungeMembers.push({ id: d.id, name: nameOf(d.id, d.name) });
  }
  /** Who came into the Lounge while it was open, oldest first: each shows under its header for a moment, one at a time. */
  const [joinedQueue, setJoinedQueue] = useState<Mentionable[]>([]);
  /** When each one was last in the Lounge, so coming back after a Wi-Fi blip isn't joining. */
  const loungeSeen = useRef<Map<string, number>>(undefined);
  const loungeHere = useRef(new Set<string>());
  /** Those found until a moment after this page first connects were already there, not joining. */
  const loungeSettledAt = useRef<number>(undefined);
  const loungeKey = state.connection === "online" ? JSON.stringify(loungeMembers) : "";
  useEffect(() => {
    const now = Date.now();
    const seen = (loungeSeen.current ??= readLoungeSeen());
    const members = loungeKey ? (JSON.parse(loungeKey) as Mentionable[]) : [];
    // Whoever was here until now, gone or not, was last seen now.
    for (const id of loungeHere.current) seen.set(id, now);
    if (loungeKey) loungeSettledAt.current ??= now + LOUNGE_SETTLES_MS;
    const arrived = members.filter((m) => !loungeHere.current.has(m.id) && now - (seen.get(m.id) ?? 0) > JOINED_AGAIN_AFTER_MS);
    for (const m of members) seen.set(m.id, now);
    loungeHere.current = new Set(members.map((m) => m.id));
    keepLoungeSeen(seen);
    if (arrived.length && now >= loungeSettledAt.current! && chatIdRef.current === GROUP_CHAT_ID) setJoinedQueue((q) => [...q, ...arrived]);
  }, [loungeKey]);
  const joinedNow = activeChat?.id === GROUP_CHAT_ID ? joinedQueue[0] : undefined;
  useEffect(() => {
    if (!joinedNow) return;
    const timer = setTimeout(() => setJoinedQueue((q) => q.slice(1)), JOINED_SHOWS_MS);
    return () => clearTimeout(timer);
  }, [joinedNow]);

  // ---------- Other Wi-Fis' Lounge ----------

  // Only this computer's own window sees which Wi-Fi the Lounge is for, and can read the Lounge of the others it was
  // on, read only. The host refuses guests either way.
  const loungeOnHost = activeChat?.id === GROUP_CHAT_ID && state.isHost;
  const [wifis, setWifis] = useState<{ current: WifiNetwork; past: WifiNetwork[] }>();
  const [wifiSheet, setWifiSheet] = useState(false);
  /** Bumped to read the list again: the sheet opening (after the app reads the name again) and a Wi-Fi joined. */
  const [wifiNamed, setWifiNamed] = useState(0);
  /**
   * Another Wi-Fi's Lounge being shown, kept while this session lasts (another Wi-Fi drops it), like the phones' pick;
   * its messages once they've come.
   */
  const [pastWifi, setPastWifi] = useState<{ token: string; wifi: WifiNetwork; messages?: Message[] }>();
  const shownWifi = loungeOnHost && pastWifi?.token === token ? pastWifi : undefined;
  /** All Wi-Fis: every other Wi-Fi's Lounge, once they've come, shown among this one's, only to read. */
  const [allWifis, setAllWifis] = useState<{ token: string; messages?: Message[] }>();
  const shownAll = loungeOnHost && allWifis?.token === token ? allWifis : undefined;
  const elsewhereIds = useMemo(() => new Set(shownAll?.messages?.map((m) => m.id)), [shownAll?.messages]);
  /** Another Wi-Fi's message, or any while another Wi-Fi is shown: only to read, as it isn't kept on this one. */
  const readOnly = (m: Message) => !!shownWifi || elsewhereIds.has(m.id) || m.id.startsWith(HOLDING);
  /** Which Lounge was picked last, kept as on the phones: restored once per Wi-Fi this computer is on. */
  const restoredPick = useRef<string>(undefined);
  // Read for the Lounge, and for the Devices title, which names the Wi-Fi.
  const wifisOnHost = loungeOnHost || (state.isHost && panel === "devices");
  useEffect(() => {
    if (!wifisOnHost || !token) return;
    let cancelled = false;
    api<{ current: WifiNetwork; past: WifiNetwork[] }>(routes.wifis, "GET")
      .then((list) => {
        if (cancelled) return;
        setWifis(list);
        if (restoredPick.current === token) return;
        restoredPick.current = token;
        const saved = savedWifiPick();
        if (saved === "all" && list.past.length) pickWifi("all", list.past);
        else if (saved) {
          const wifi = list.past.find((w) => w.id === saved);
          if (wifi) pickWifi(wifi);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // pickWifi is new each render but only reads what's current when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wifisOnHost, token, wifiNamed]);
  // Joining another Wi-Fi: its name shows without waiting for the sheet to open.
  useEffect(() => {
    if (!wifisOnHost) return;
    return window.landrop?.network?.onState((state) => state === "local" && setWifiNamed((n) => n + 1));
  }, [wifisOnHost]);
  // Whether this computer is on a Wi-Fi now: off it, what's said in the Lounge waits for it, as on the phones.
  const [netState, setNetState] = useState<string>();
  useEffect(() => {
    if (!state.isHost) return;
    let cancelled = false;
    window.landrop?.network
      ?.get()
      .then((s) => !cancelled && setNetState(s))
      .catch(() => {});
    const off = window.landrop?.network?.onState((s) => setNetState(s));
    return () => {
      cancelled = true;
      off?.();
    };
  }, [state.isHost]);
  /** Files sent to AirVite from Finder or Windows' Send to, while their chat is picked. */
  const [sharedIn, setSharedIn] = useState<{ url: string; name: string; size: number; path?: string }[]>();
  useEffect(() => {
    const share = window.landrop?.share;
    if (!share) return;
    const take = () =>
      void share
        .take()
        .then((files) => files.length && setSharedIn((was) => [...(was ?? []), ...files]))
        .catch(() => {});
    take();
    return share.onFiles(take);
  }, []);
  /** Opens a Share links screen, in place of whatever the right side shows. */
  function openShares(view: SharesView) {
    setInviting(false);
    setSharesView(view);
  }
  /** Files sent to AirVite make a new share link instead, read from where they are on this computer. */
  function shareSharedIn() {
    const files = (sharedIn ?? []).flatMap((f) => (f.path ? [{ name: f.name, size: f.size, path: f.path }] : []));
    setSharedIn(undefined);
    openShares({ kind: "new", files: pickedFromPaths(files) });
  }
  /** Sends the files sent to AirVite to the chat picked, and opens it to see them go. */
  async function sendSharedIn(target: ChatSummary) {
    const files = sharedIn ?? [];
    // The Lounge's files go only while this computer is on its Wi-Fi, as their bytes are fetched from here.
    if (target.id === GROUP_CHAT_ID && state.isHost && (wifis?.current.id === NO_NETWORK_ID || (!!netState && netState !== "local"))) {
      return dispatch({ type: "notice", notice: "Photos and files go in the Lounge once you're on its Wi-Fi" });
    }
    setSharedIn(undefined);
    rememberForwardedTo(target.id);
    openChat(target.id);
    setGettingForward(files.length === 1 ? "Getting it ready" : `Getting ${files.length.toLocaleString()} files ready`);
    const picks: File[] = [];
    for (const f of files) {
      try {
        const res = await fetch(f.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        picks.push(new File([blob], f.name, { type: blob.type || "application/octet-stream" }));
      } catch {
        // Counted below as not read.
      }
    }
    setGettingForward(undefined);
    const missed = files.length - picks.length;
    if (missed) dispatch({ type: "notice", notice: `Couldn't read ${missed === 1 ? "a file" : `${missed.toLocaleString()} files`}` });
    if (picks.length) await send(picks, { text: "" }, target.id);
  }
  /** Words waiting to be given a Wi-Fi, while this computer is on none: the sheet asking which is open meanwhile. */
  const [choosingWifi, setChoosingWifi] = useState(false);
  /**
   * Words for another Wi-Fi's Lounge, kept there waiting until this computer is back on it. They show at once when
   * that Wi-Fi is the one shown, and the toast says where they'll go.
   */
  async function sayInWifi(wifi: WifiNetwork, text: string, replyToId?: string): Promise<void> {
    const message = await api<Message>(routes.wifiLounge(wifi.id), "POST", { chatId: GROUP_CHAT_ID, text, replyToId });
    const shown = selfId ? { ...message, senderId: selfId } : message;
    setPastWifi((p) => (p?.wifi.id === wifi.id && p.messages ? { ...p, messages: [...p.messages, shown] } : p));
    dispatch({ type: "notice", notice: `It goes when you're back on ${wifis ? wifiLabel(wifi, [wifis.current, ...wifis.past]) : wifi.name}` });
  }

  /** Another Wi-Fi's Lounge, as kept on this computer: what this computer said there shows as yours, as it did then. */
  async function wifiLounge(wifi: WifiNetwork): Promise<Message[]> {
    const { messages, mine } = await api<{ messages: Message[]; mine: string[] }>(routes.wifiLounge(wifi.id), "GET");
    const own = new Set(mine);
    const asSelf = (id: string | undefined) => (id && selfId && own.has(id) ? selfId : id);
    return messages.map((m) => ({
      ...m,
      senderId: asSelf(m.senderId)!,
      ...(m.replyTo && { replyTo: { ...m.replyTo, senderId: asSelf(m.replyTo.senderId) } }),
    }));
  }

  /** Shows this Wi-Fi's Lounge (undefined), another's, or all of them; remembered for next time. */
  function pickWifi(pick: WifiNetwork | "all" | undefined, past = wifis?.past ?? []) {
    setWifiSheet(false);
    setPastWifi(undefined);
    setAllWifis(undefined);
    saveWifiPick(pick === "all" ? "all" : pick?.id);
    if (!pick || !token) return;
    if (pick === "all") {
      setAllWifis({ token });
      Promise.all(past.map((wifi) => wifiLounge(wifi).catch(() => [] as Message[])))
        .then((lists) => setAllWifis((p) => (p?.token === token ? { token, messages: lists.flat() } : p)));
      return;
    }
    setPastWifi({ token, wifi: pick });
    wifiLounge(pick)
      .then((messages) => setPastWifi((p) => (p?.wifi.id === pick.id ? { ...p, messages } : p)))
      .catch((err: Error) => {
        setPastWifi(undefined);
        dispatch({ type: "notice", notice: `Couldn't open the Lounge from ${pick.name}: ${err.message}` });
      });
  }

  // ---------- @mentions ----------

  /** Opens your chat with whoever sent a message. */
  function openSender(deviceId: string) {
    if (!selfId || deviceId === selfId) return;
    // A LANDrop this one is paired with speaks in the Lounge as itself: its face opens your chat with it.
    const pairedDevice = state.devices[deviceId];
    if (pairedDevice?.paired && !pairedDevice.unpaired) return openChat(pairChatId(deviceId));
    // Their phone or computer as a whole, talking to whichever of its browsers is open now.
    openChat(people.find((p) => p.deviceIds.includes(deviceId))?.id ?? privateChatId(selfId, deviceId));
  }
  // Presence carries the latest name, including renames made in another tab of this browser.
  const selfName = (selfId && state.devices[selfId]?.name) || state.self?.name;
  // Who can be @mentioned here: a group's members, or whoever has spoken in the Lounge; never you.
  const mentionGroup = activeChat?.kind === "group" ? state.groups[activeChat.id] : undefined;
  const mentionPeople: Mentionable[] | undefined = !selfId
    ? undefined
    : mentionGroup
      ? mentionGroup.members.filter((id) => id !== selfId).map((id) => ({ id, name: nameOf(id, mentionGroup.names?.[id] ?? "") }))
      : activeChat?.kind === "everyone"
        ? [...new Map(chatMessages.filter((m) => m.senderId && m.senderId !== selfId).map((m) => [m.senderId!, nameOf(m.senderId, m.senderName)])).entries()].map(([id, name]) => ({ id, name }))
        : undefined;
  // Kept the same object while nothing in it changes, so the chat's messages aren't all redrawn on every update.
  const mentionsKey = mentionPeople && JSON.stringify({ people: mentionPeople.filter((p) => p.name.trim()), selfName: selfName ?? "" });
  const tapMention = useRef<(who: Mentionable) => void>(() => {});
  useEffect(() => {
    // A paired LANDrop, or someone you already talk to: that chat. Anyone else: who they are, to connect.
    tapMention.current = (who) => {
      if (!selfId || who.id === selfId) return;
      const device = state.devices[who.id];
      if (device?.paired && !device.unpaired) return openChat(pairChatId(who.id));
      const person = people.find((p) => p.deviceIds.includes(who.id));
      if (person && state.messages.some((m) => person.chatIds.includes(m.chatId))) return openChat(person.id);
      setMentioned(who);
    };
  });
  const mentions = useMemo<MentionsHere | undefined>(
    () => {
      if (!mentionsKey) return undefined;
      const here = JSON.parse(mentionsKey) as Omit<MentionsHere, "onTap">;
      return {
        ...here,
        onTap: (who) => {
          const same = here.people.filter((p) => sameName(p.name, who.name));
          if (same.length > 1) setMentionChoice(same);
          else tapMention.current(who);
        },
      };
    },
    [mentionsKey],
  );
  // A file removed while it's open closes its viewer.
  const readingMessage = reading ? chatMessages.find((m) => m.id === reading) : undefined;

  // ---------- Chat list ----------

  // Each chat's last message and unread count, worked out once per change of the messages, not on every redraw. Unread
  // is the host's count (it sees the whole chat, not only what's loaded) once it has answered.
  const { lastByChat, unreadByChat } = useMemo(() => {
    const lastByChat = new Map<string, Message>();
    const unreadByChat = new Map<string, number>();
    for (const m of state.messages) {
      lastByChat.set(m.chatId, m);
      if (state.unread) continue;
      const read = state.readAt?.[m.chatId] ?? state.readAt?.["*"] ?? Infinity;
      if (m.senderId !== selfId && m.createdAt > read) unreadByChat.set(m.chatId, (unreadByChat.get(m.chatId) ?? 0) + 1);
    }
    for (const [chatId, m] of Object.entries(state.latest)) lastByChat.set(chatId, m);
    for (const [chatId, n] of Object.entries(state.unread ?? {})) unreadByChat.set(chatId, n);
    return { lastByChat, unreadByChat };
  }, [state.messages, state.latest, state.unread, state.readAt, selfId]);
  const summarize = (id: string, title: string, kind: ChatKind, online: boolean, chatIds = [id]): ChatSummary => {
    const last = chatIds
      .map((c) => lastByChat.get(c))
      .reduce<Message | undefined>((a, b) => (!b || (a && a.createdAt >= b.createdAt) ? a : b), undefined);
    // In the chat with yourself everything is yours: no name goes before it.
    const who = !last || kind === "mine" ? "" : last.senderId === selfId ? "You: " : kind !== "private" ? `${nameOf(last.senderId, last.senderName)}: ` : "";
    return {
      id,
      title,
      kind,
      online,
      preview: last && (last.deleted && last.senderId === selfId ? "🚫 You deleted this message" : last.deleted ? messagePreview(last) : who + messagePreview(last)),
      // Ticks only where one other device answers for it, as on the phone: not the Lounge, a group or your own chat.
      receipt: last && last.senderId === selfId && !last.deleted && kind === "private" ? (last.waiting ? "waiting" : receiptOf(last, receiptContext)) : undefined,
      lastAt: last?.createdAt,
      unread: chatIds.reduce((sum, c) => sum + (unreadByChat.get(c) ?? 0), 0),
      typing: typingLabel(kind, typistsIn(chatIds)),
      ...draftOf(id),
    };
  };
  /** Something picked or typed and not sent, said in place of the last message, and when (for the order); not for the chat open beside it. */
  const draftOf = (id: string): Pick<ChatSummary, "draft" | "draftAt"> => {
    const draft = id === activeChat?.id || id === editing?.chatId ? undefined : [trayLabel(trays[id] ?? NO_FILES), drafts[id]?.trim().replace(/\s*\n\s*/g, " ")].filter(Boolean).join(" · ") || undefined;
    return draft ? { draft, draftAt: draftStore.at(id) ?? 0 } : {};
  };
  // Like WhatsApp: the LANDrop group, your groups, and conversations that have happened. A private chat
  // opened from the device list shows while it's open, and drops out again if it's left without a message.
  const chats: ChatSummary[] = selfId
    ? [
        ...(state.loungeOff ? [] : [summarize(GROUP_CHAT_ID, loungeName, "everyone", false)]),
        // Always there, like WhatsApp's chat with yourself: it sits by its last message like any chat.
        summarize(MINE_CHAT_ID, youTitle, "mine", false),
        ...Object.values(state.groups).map((g) => ({ ...summarize(g.id, g.name, "group", false), icon: g.icon })),
        ...people.map((p) => ({ ...summarize(p.id, p.name, "private", p.online, p.chatIds), device: "phone" as const })),
        ...pairedDevices.map((d) => ({
          ...summarize(pairChatId(d.id), d.name, "private", !!d.here && !d.unpaired),
          offline: !d.here && !d.unpaired,
          connecting: !d.here && !d.unpaired && d.state === "reaching",
          device: d.kind === "phone" ? ("phone" as const) : ("computer" as const),
          paired: true,
          status: pairedStatus(d),
        })),
        // Guests from when they join, as on the phone; a removed one's chat stays until it's cleared.
        ...guestDevices.map((d) => ({ ...summarize(guestChatId(d.id), d.name, "private", !!d.here), offline: !d.here, guest: true, ...(d.removed && { removed: true }) })),
      ]
        .filter((c) => c.kind !== "private" || c.lastAt !== undefined || c.id === activeChat?.id || isPairChat(c.id) || (c.guest && !c.removed))
        .map((c) => ({ ...c, pinned: pins.chats.includes(c.id) }))
        // Pinned chats first, then those with a draft (newest first), then the most recent conversation.
        .sort(chatOrder)
    : [];
  function togglePinChat(id: string) {
    if (pins.chats.includes(id)) return unpinChat(id);
    // Pins for chats that no longer show (a removed device, a left group) must not use up the limit.
    for (const gone of pins.chats) if (!chats.some((c) => c.id === gone)) unpinChat(gone);
    if (!pinChat(id)) dispatch({ type: "notice", notice: `You can pin up to ${MAX_PINNED_CHATS} chats. Unpin one first.` });
  }
  const pinnedId = activeChat ? state.meta[activeChat.id]?.pinnedMessageId : undefined;
  const pinnedMessage = pinnedId ? chatMessages.find((m) => m.id === pinnedId) : undefined;
  /** Pins (or, with null, unpins) a chat's message for everyone in the chat. */
  async function pinMessage(chatId: string, messageId: string | null) {
    try {
      const meta = await api<ChatMeta>(routes.chatMeta(chatId), "PATCH", { pinnedMessageId: messageId });
      dispatch({ type: "event", event: { type: "chat:meta", meta } });
    } catch (err) {
      dispatch({ type: "notice", notice: `Couldn't ${messageId ? "pin" : "unpin"} the message: ${(err as Error).message}` });
    }
  }
  const openGroup = activeChat?.kind === "group" ? state.groups[activeChat.id] : undefined;
  /**
   * Phones and computers that can be put in a group: all of them for a new one, those not in it yet for the open one.
   * Paired devices go in groups of paired devices only (this computer's own window has them), browsers in hosted ones.
   */
  const pairedGroup = !!openGroup && isPhoneGroupChat(openGroup.id);
  // Built only while their sheet or panel shows: names sorted and "last seen" said for every device cost milliseconds.
  const groupContacts: Contact[] = !groupPicker ? [] : [
    ...(groupPicker === "add" && pairedGroup ? [] : people)
      // A phone with the app, paired here, is listed as the app, not again as the browser it first joined with.
      .filter((p) => !p.deviceIds.every((id) => pairedDevices.some((d) => !d.unpaired && d.browsers?.includes(id))))
      .filter((p) => groupPicker !== "add" || !p.deviceIds.some((id) => openGroup?.members.includes(id)))
      .map((p) => ({ key: p.id, name: p.name, deviceIds: p.deviceIds, online: p.online, status: p.online ? "online" : formatLastSeen(p.lastSeen) })),
    ...(groupPicker === "add" && !pairedGroup ? [] : pairedDevices)
      .filter((d) => !d.unpaired && (groupPicker !== "add" || !openGroup?.members.includes(d.id)))
      .map((d) => ({ key: d.id, name: d.name, deviceIds: [d.id], online: !!d.here, status: pairedStatus(d) ?? "", paired: true, ...(d.noGroups && { cantJoin: true }) })),
  ].sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  // A phone that has the app, paired here, is listed once, as the app: not again as the browser it first joined with.
  const appBrowsers = new Set(pairedDevices.flatMap((d) => (d.unpaired ? [] : (d.browsers ?? []))));
  const pickableDevices: PickableDevice[] = panel !== "devices" ? [] : state.isHost
    ? // This computer's own window: the browser guests it hosts, as the phone lists them (Guests · N), here first.
      guestDevices
        .filter((d) => !d.removed)
        .sort((a, b) => Number(!!b.here) - Number(!!a.here) || b.lastSeen - a.lastSeen)
        .map((d) => ({ chatId: guestChatId(d.id), name: d.name, online: !!d.here, status: d.here ? "Online · in a browser" : `In a browser · ${formatLastSeen(d.lastSeen)}`, deviceIds: [d.id] }))
    : people
        .filter((p) => !p.deviceIds.every((id) => appBrowsers.has(id)))
        .map((p) => ({ chatId: p.id, name: p.name, online: p.online, status: p.online ? "online" : formatLastSeen(p.lastSeen), deviceIds: p.deviceIds }))
        .sort((a, b) => a.name.localeCompare(b.name));

  // ---------- Picking several messages ----------

  const picked = selection && activeChat?.id === selection.chatId ? chatMessages.filter((m) => selection.ids.includes(m.id)) : [];
  // Anything can be deleted for you. Your own, sent within DELETE_FOR_EVERYONE_MS, also for everyone. The chat with
  // yourself is on this device alone, so there it's a plain delete.
  const canDeleteForEveryone = (m: Message) => m.senderId === selfId && !m.deleted && Date.now() - m.createdAt <= DELETE_FOR_EVERYONE_MS;
  const removingFromSelf = picked.length > 0 && picked.every((m) => m.chatId === MINE_CHAT_ID);
  const removingForEveryone = !removingFromSelf && picked.length > 0 && picked.every(canDeleteForEveryone);
  /** Only files the host holds can be copied to another chat; live or still-uploading ones aren't there to copy. */
  /**
   * Words, and files that are here or can be got: stored, streamed from a sender who's here, still on its way, or a
   * Wi-Fi Lounge file still on its sender's device. Not one whose sender left with it, or that stopped being shared.
   */
  const canForwardMessage = (m: Message) =>
    !m.deleted &&
    (m.attachment
      ? m.attachment.status === "ready" || m.attachment.status === "live" || m.attachment.status === "uploading" || (m.attachment.status === "remote" && !m.attachment.stopped)
      : !!m.text);
  // Someone's Lounge file still on their device too: Save fetches it here, now or once they're back.
  const canSaveMessage = (m: Message) => !!m.attachment && (isAvailable(m.attachment) || (!shownWifi && onSenderNow(m) && !m.attachment.wanted));
  /** One message picked, or one whole album: what Reply, Info and Pin act on. */
  const pickedOne =
    picked.length === 1
      ? picked[0]
      : picked.length > 1 &&
          groupAlbums(chatMessages).some((i) =>
            i.kind === "album"
              ? i.messages.length + (i.caption ? 1 : 0) === picked.length && i.messages.every((m) => picked.includes(m))
              : // A photo and its caption.
                i.kind === "message" && !!i.caption && picked.length === 2 && picked.includes(i.message) && picked.includes(i.caption),
          )
        ? picked[0]
        : undefined;
  // A photo with its caption is one picture, not an album.
  const pickedAlbum = !!pickedOne && picked.filter((m) => m.attachment).length > 1;
  /** The picked messages' actions: the bar's icons, and ⋮ for the rest. */
  const pickedActions: SelectionActions = {
    pin:
      pickedOne && activeChat
        ? {
            // An album pins as its first item, which the chat shows as the whole album.
            pinned: !!pinnedId && picked.some((m) => m.id === pinnedId),
            onToggle: () => {
              const pinnedHere = !!pinnedId && picked.some((m) => m.id === pinnedId);
              void pinMessage(activeChat.id, pinnedHere ? null : pickedOne.id);
              setSelection(undefined);
            },
          }
        : undefined,
    menu: [
      ...(pickedOne
        ? [
            {
              label: "Info",
              icon: <InfoIcon size={22} />,
              onSelect: () => {
                setInfoFor({ id: pickedOne.id, album: pickedAlbum ? picked.filter((m) => m.attachment).map((m) => m.id) : undefined });
                setSelection(undefined);
              },
            },
            // Your own words can be changed, any time: they show as edited.
            ...(pickedOne.senderId === selfId && pickedOne.text && !pickedOne.attachment && !pickedOne.deleted
              ? [
                  {
                    label: "Edit",
                    icon: <EditIcon size={22} />,
                    onSelect: () => {
                      setEditing(pickedOne);
                      setReplyTo(undefined);
                      setDrafts((d) => ({ ...d, [pickedOne.chatId]: pickedOne.text ?? "" }));
                      setSelection(undefined);
                      setOpenAlbum(undefined);
                    },
                  },
                ]
              : []),
            {
              label: "Reply",
              icon: <ReplyIcon size={22} />,
              onSelect: () => {
                setReplyTo(pickedOne);
                setSelection(undefined);
                setOpenAlbum(undefined);
              },
            },
          ]
        : []),
      ...(picked.some(canForwardMessage)
        ? [{ label: "Forward", icon: <ForwardIcon size={22} />, inBar: true, onSelect: () => {
              setOpenAlbum(undefined);
              setForwarding("picked");
            } }]
        : []),
      ...(picked.some(canSaveMessage) ? [{ label: picked.filter(canSaveMessage).length === 1 ? "Save" : "Save all", icon: <SaveIcon size={22} />, inBar: true, onSelect: savePicked }] : []),
      ...(picked.some((m) => m.text)
        ? [{ label: "Copy", icon: <CopyIcon size={22} />, inBar: true, onSelect: () => {
              setCopying(picked.filter((m) => m.text));
              setSelection(undefined);
            } }]
        : []),
      // Your own Wi-Fi Lounge file, stopped or ended but still here: offered again, until you stop.
      ...(pickedOne && pickedOne.chatId === GROUP_CHAT_ID && pickedOne.senderId === selfId && pickedOne.attachment && !pickedOne.attachment.folder &&
      pickedOne.attachment.status === "ready" && (pickedOne.attachment.stopped || (pickedOne.attachment.expiresAt ?? Infinity) <= Date.now())
        ? [{ label: "Share again", icon: <RestartIcon size={22} />, onSelect: () => {
              void api(routes.loungeShare(pickedOne.id), "POST", {}).catch((err: Error) => dispatch({ type: "notice", notice: `Couldn't share it again: ${err.message}` }));
              setSelection(undefined);
            } }]
        : []),
      // Your own Wi-Fi Lounge file, not removed yet: no other LANDrop can fetch it from now on, and theirs say Removed.
      ...(pickedOne && !pickedAlbum && pickedOne.chatId === GROUP_CHAT_ID && pickedOne.senderId === selfId && pickedOne.attachment &&
      !pickedOne.attachment.folder && !pickedOne.attachment.stopped
        ? [{ label: "Stop sharing", icon: <TrashIcon />, danger: true, onSelect: () => setUnsharing(pickedOne.id) }]
        : []),
      ...(picked.length > 0 ? [{ label: "Delete", icon: <TrashIcon />, danger: true, onSelect: () => setConfirmingRemove(true) }] : []),
    ],
  };
  /** The open album's items still in the chat; it closes when they're all removed. */
  const albumIds = new Set(openAlbum?.albumId ? [] : openAlbum?.ids);
  const loadedAlbum = openAlbum ? chatMessages.filter((m) => (openAlbum.albumId ? m.albumId === openAlbum.albumId : albumIds.has(m.id))) : [];
  // Bigger than what the chat has loaded (its sender said how big, or, from an older one, the chat has more pages): read
  // whole on its own, as the phones read a big album by its id, a page at a time; what's loaded here stays the newest word.
  const albumChat = openAlbum?.albumId ? loadedAlbum[0]?.chatId : undefined;
  const albumSize = loadedAlbum.reduce((n, m) => Math.max(n, m.albumCount ?? 0), 0);
  const albumPartial = !!albumChat && (albumSize ? loadedAlbum.length < albumSize : !!(state.pages[albumChat]?.older || state.pages[albumChat]?.newer));
  const [wholeAlbum, setWholeAlbum] = useState<{ albumId: string; messages: Message[] }>();
  const wholeOf = albumPartial ? openAlbum?.albumId : undefined;
  useEffect(() => {
    if (!wholeOf || !albumChat) return;
    let gone = false;
    void (async () => {
      const read: Message[] = [];
      for (let after: string | undefined; !gone; ) {
        const query = new URLSearchParams({ album: wholeOf, limit: String(CHAT_HELD), ...(after && { after }) });
        const page = await api<ChatPage>(`${routes.chatPage(albumChat)}?${query}`, "GET").catch(() => undefined);
        if (!page || gone) return;
        read.push(...page.messages);
        setWholeAlbum({ albumId: wholeOf, messages: [...read] });
        if (!page.newer || !page.messages.length) return;
        after = page.messages.at(-1)!.id;
      }
    })();
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once each time a partial album opens
  }, [wholeOf, albumChat]);
  const albumRead = wholeAlbum && wholeAlbum.albumId === openAlbum?.albumId ? wholeAlbum.messages : undefined;
  const albumMessages = albumRead?.length
    ? ((local) => [...albumRead.filter((m) => !local.has(m.id)).map(shownNow), ...loadedAlbum].sort((a, b) => a.createdAt - b.createdAt))(new Set(loadedAlbum.map((m) => m.id)))
    : loadedAlbum;
  const inAlbum = new Set(albumMessages.map((m) => m.id));
  /** Picking inside the open album: the chat's own selection, kept to the album (it may be empty while picking starts). */
  const albumPicked = openAlbum && selection && selection.chatId === activeChat?.id ? new Set(selection.ids.filter((id) => inAlbum.has(id))) : undefined;

  function toggleSelected(m: Message) {
    if (!activeChat) return;
    setSelection((current) => {
      const ids = current?.chatId === activeChat.id ? current.ids : [];
      const next = ids.includes(m.id) ? ids.filter((id) => id !== m.id) : [...ids, m.id];
      return next.length ? { chatId: activeChat.id, ids: next } : undefined;
    });
  }

  function toggleManySelected(ms: Message[]) {
    if (!activeChat) return;
    setSelection((current) => {
      const ids = current?.chatId === activeChat.id ? current.ids : [];
      const all = ms.every((m) => ids.includes(m.id));
      const next = all ? ids.filter((id) => !ms.some((m) => m.id === id)) : [...ids, ...ms.map((m) => m.id).filter((id) => !ids.includes(id))];
      return next.length ? { chatId: activeChat.id, ids: next } : undefined;
    });
  }

  /** Press and hold, like WhatsApp: picks the message (or the album), or adds it to those already picked. */
  function holdMessages(ms: Message[]) {
    if (!activeChat) return;
    if (selection?.chatId === activeChat.id && selection.ids.length) return toggleManySelected(ms);
    setSelection({ chatId: activeChat.id, ids: ms.map((m) => m.id) });
  }

  /** The words of picked messages, each with who wrote it when there are several. */
  function wordsOf(ms: Message[]) {
    return ms.map((m) => (ms.length > 1 ? `${m.senderId === selfId ? "You" : nameOf(m.senderId, m.senderName)}: ${m.text}` : m.text!)).join("\n");
  }

  function copyPicked(ms: Message[]) {
    if (ms.length && copyText(wordsOf(ms))) {
      showCopied(ms.length === 1 ? "Copied" : `Copied ${ms.length.toLocaleString()} messages`);
      ms.forEach(reportCopy);
    }
    setCopying(undefined);
  }

  /** Saves picked words as "LANDrop message 2026-12-17 21.05.txt", to attach where pasting that much isn't allowed. */
  function savePickedText(ms: Message[]) {
    saveWordsAsText(wordsOf(ms), ms[0]?.createdAt ?? Date.now());
    setCopying(undefined);
  }

  /**
   * Someone else's message was copied here: its sender sees who and how often in Message info. Not in the Wi-Fi Lounge,
   * which anyone can read, or the chat with yourself. Only a hint for them, so a failure stays quiet.
   */
  /** Reacting: this device's reaction to a message, set on the host, which tells every tab and the others (message:reactions). */
  const reactions = {
    react: (m: Message, emoji: string | null) =>
      void api(routes.messageReact(m.id), "POST", { emoji } satisfies ReactRequest).catch(() =>
        dispatch({ type: "notice", notice: emoji ? "Couldn't react to that message" : "Couldn't remove your reaction", done: true }),
      ),
    // Another Wi-Fi's Lounge is only to read; a message deleted, removed, or still waiting to go can't be reacted to.
    can: (m: Message) => !readOnly(m) && !m.deleted && !m.removed && !m.waiting && (m.text !== undefined || !!m.attachment),
  };

  function reportCopy(m: Message | undefined) {
    if (!m || m.senderId === selfId || m.chatId === GROUP_CHAT_ID || m.chatId === MINE_CHAT_ID || m.deleted) return;
    void api(routes.messageCopied(m.id), "POST").catch(() => {});
  }

  function savePicked() {
    saveMessages(picked);
    setSelection(undefined);
  }

  /** Saves one file straight away; for several, asks how: separate files or one zip. */
  function saveMessages(messages: Message[]) {
    // Someone's Lounge files still on their device are fetched here first, as their Download does.
    const fetching = messages.filter(onSenderNow);
    for (const m of fetching) if (!m.attachment!.wanted) wantLounge(m);
    if (fetching.length) dispatch({ type: "notice", notice: fetching.length === 1 ? `Downloading “${fetching[0]!.attachment!.name}”` : `Downloading ${fetching.length.toLocaleString()} files` });
    // Streamed here: a copy is kept here, read whole from its sender, as on the phones; not downloaded from them.
    const streamed = (m: Message) => m.senderId !== selfId && !!m.attachment?.streamed && m.attachment.status !== "ready";
    if (messages.some(streamed)) void streamAction(messages.filter(streamed), "keep");
    const rest = messages.filter((m) => !onSenderNow(m) && !streamed(m));
    if (!rest.some((m) => m.attachment)) return;
    const saved = saveOneNow(rest, (id) => urls(id).download);
    if (saved) dispatch({ type: "notice", notice: saved, done: true });
    else setSaving(rest);
  }

  /**
   * Files streamed between paired devices: Save copy reads ones streamed here whole from their sender and keeps them;
   * Stop sharing and Share again your own. Each says if it couldn't.
   */
  async function streamAction(messages: Message[], what: "keep" | "stop" | "share") {
    const mine = what !== "keep";
    // Of an album partly copied, only what's streamed is stopped or shared again.
    const chosen = messages.filter((m) => (mine ? m.senderId === selfId && !!m.attachment?.streamed : m.senderId !== selfId && m.attachment?.status === "live" && !m.attachment.stopped));
    // An album's stop, or share again, goes as one: the others hear it once, not once per file.
    if (what !== "keep" && chosen.length > 1 && chosen.every((m) => isPairedChat(m.chatId))) {
      // All of one album: said once for all of it, so it changes there at once, not a file at a time.
      const album = !!chosen[0]!.albumId && chosen.every((m) => m.albumId === chosen[0]!.albumId) && state.messages.filter((m) => m.albumId === chosen[0]!.albumId && m.senderId === selfId && m.attachment?.streamed).length === chosen.length;
      for (let at = 0; at < chosen.length; at += MAX_PICK) {
        await api(routes.streamShareMany, "POST", { ids: chosen.slice(at, at + MAX_PICK).map((m) => m.id), shared: what === "share", album }).catch((err: Error) =>
          dispatch({ type: "notice", notice: `Couldn't ${what === "stop" ? "stop sharing" : "share"} them: ${err.message}` }),
        );
      }
      return;
    }
    if (what === "keep") {
      if (!chosen.length) return;
      dispatch({ type: "notice", notice: chosen.length === 1 ? "Saving a copy" : `Saving copies of ${chosen.length.toLocaleString()} files` });
      // Each shows its ring at once, waiting its turn; a few read from their senders at a time, not a whole album at once.
      for (const m of chosen) setProgress(m.id, { bytesReceived: 0, bytesPerSecond: 0 });
      const queue = [...chosen];
      const next = async (): Promise<void> => {
        const m = queue.shift();
        if (!m) return;
        await api(routes.streamKeep(m.id), "POST").catch((err: Error) => {
          setProgress(m.id, undefined);
          dispatch({ type: "notice", notice: `Couldn't save “${m.attachment!.name}”: ${err.message}` });
        });
        return next();
      };
      await Promise.all(Array.from({ length: Math.min(KEEPS_AT_ONCE, chosen.length) }, next));
      return;
    }
    await Promise.all(
      chosen.map((m) =>
        api(routes.streamShare(m.id), "POST", { shared: what === "share" }).catch((err: Error) =>
          dispatch({ type: "notice", notice: `Couldn't ${what === "stop" ? "stop sharing" : "share"} “${m.attachment!.name}”: ${err.message}` }),
        ),
      ),
    );
  }

  /** Fetches someone's Wi-Fi Lounge file to this computer: now, or the moment its sender is back. */
  function wantLounge(m: Message) {
    void api(routes.loungeWant(m.id), "POST").catch((err: Error) => dispatch({ type: "notice", notice: `Couldn't get “${m.attachment!.name}”: ${err.message}` }));
  }

  /**
   * Forward, as on the phones: the chat picked opens with the files in its composer and the words in its message box,
   * to add a caption and send from there. Files not here yet are got first, with how far it's come in the toast.
   */
  async function forwardPicked(target: ChatSummary) {
    setForwarding(undefined);
    rememberForwardedTo(target.id);
    const chosen = picked.filter(canForwardMessage);
    setSelection(undefined);
    if (!chosen.length) return dispatch({ type: "notice", notice: "That file isn't on this computer yet" });
    const files = chosen.filter((m) => m.attachment);
    // Waiting on a sender: a Lounge file on its sender's device, or one still on its way.
    const fromSenders = files.filter((m) => !isAvailable(m.attachment!) && m.senderId !== selfId);
    const getting =
      fromSenders.length === 1 ? `Getting it from ${nameOf(fromSenders[0].senderId, fromSenders[0].senderName)} first` : fromSenders.length ? `Getting ${fromSenders.length.toLocaleString()} files from their senders first` : `Getting ${files.length === 1 ? "it" : `${files.length.toLocaleString()} files`} ready`;
    if (files.length) setGettingForward(getting);
    const total = files.reduce((sum, m) => sum + m.attachment!.size, 0);
    let done = 0;
    const picks: File[] = [];
    for (const m of files) {
      try {
        picks.push(await forwardFile(m, (bytes) => setGettingForward(`${getting} · ${Math.min(99, Math.floor(((done + bytes) / Math.max(total, 1)) * 100))}%`)));
      } catch {
        // Counted below as not got.
      }
      done += m.attachment!.size;
    }
    setGettingForward(undefined);
    const words = chosen.flatMap((m) => (m.text?.trim() ? [m.text] : [])).join("\n");
    const missed = files.length - picks.length;
    if (missed) dispatch({ type: "notice", notice: `Couldn't get ${missed === 1 ? "a file" : `${missed.toLocaleString()} files`} from their sender` });
    if (!picks.length && !words) return;
    if (picks.length) setTray(target.id, (current) => [...current, ...picks]);
    if (words) setDrafts((d) => ({ ...d, [target.id]: d[target.id]?.trim() ? `${d[target.id]}\n${words}` : words }));
    openChat(target.id);
  }

  /** A forwarded message's file, as a file here: your own streamed one from where you picked it, any other fetched. */
  async function forwardFile(m: Message, onBytes: (bytes: number) => void): Promise<File> {
    const a = m.attachment!;
    const own = liveFilesRef.current.get(m.id);
    if (own && !a.folder) return own;
    if (!isAvailable(a)) await gotHere(m);
    const res = await fetch(urls(m.id).download);
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    // One copy is counted for progress as it comes; the browser keeps the other, on disk when it's big.
    const [counted, kept] = res.body.tee();
    const blob = new Response(kept).blob();
    blob.catch(() => {});
    const reader = counted.getReader();
    let bytes = 0;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) onBytes((bytes += chunk.value.byteLength));
    const name = a.folder ? `${a.name}.zip` : a.name;
    return new File([await blob], name, { type: a.folder ? "application/zip" : a.mimeType });
  }

  /**
   * Waits for a file to be stored here: a Lounge file is asked for from its sender, whose progress its bubble shows.
   * Gives up if it fails, stops being shared, goes, or its sender isn't here to send it.
   */
  function gotHere(m: Message): Promise<void> {
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, coming: m.attachment!.status === "uploading" };
      readyWaiters.current.set(m.id, waiter);
      if (m.attachment!.status === "remote") {
        void api(routes.loungeWant(m.id), "POST").catch((err: Error) => {
          readyWaiters.current.delete(m.id);
          reject(err);
        });
      }
      // Still not on its way after a while: its sender isn't here.
      setTimeout(() => {
        if (readyWaiters.current.get(m.id) === waiter && !waiter.coming) {
          readyWaiters.current.delete(m.id);
          reject(new Error("Its sender isn't here"));
        }
      }, FORWARD_WAIT_MS);
    });
  }

  async function removePicked(forMe: boolean) {
    setConfirmingRemove(false);
    const removing = picked;
    setSelection(undefined);
    // The chat with yourself has no one else: its plain delete is the everyone route.
    for (const m of removing) await removeMessage(m, forMe && m.chatId !== MINE_CHAT_ID);
  }

  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const dropHandlers = {
    onDragEnter: (e: React.DragEvent) => {
      if (!isFileDrag(e) || !activeChat) return;
      e.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!isFileDrag(e) || !activeChat) return;
      e.preventDefault(); // required for the drop event to fire
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!isFileDrag(e) || !activeChat) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!isFileDrag(e) || !activeChat) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      // Folders aren't sent, only files: a folder goes as a .zip.
      const items = [...e.dataTransfer.items].filter((item) => item.kind === "file");
      const entries = items.map((item) => item.webkitGetAsEntry());
      const dropped = items.filter((_, i) => !entries[i]?.isDirectory).map((item) => item.getAsFile()!);
      chooseFiles(dropped.filter(Boolean));
      if (entries.some((entry) => entry?.isDirectory)) dispatch({ type: "notice", notice: "Folders can’t be sent. Zip it and send the .zip." });
    },
  };
  // ---------- Pairing with other laptops ----------

  /** Asks the laptop in the Pair sheet, confirming the way Settings says (typing the code unless changed there). */
  async function startPair() {
    if (!pairingWith) return;
    try {
      const { requestId, incoming } = await api<{ requestId: string; incoming?: true }>(routes.pairStart, "POST", { deviceId: pairingWith.id });
      // They had already asked, and it was put off with Later: their request opens, to Allow, Decline or put off again.
      if (incoming) {
        setPairingWith(undefined);
        return setLaterPairings((later) => new Set([...later].filter((id) => id !== requestId)));
      }
      setPairingWith((p) => p && { ...p, requestId });
    } catch (err) {
      setPairingWith(undefined);
      dispatch({ type: "notice", notice: (err as Error).message });
    }
  }
  /** Answers part of a pairing from this window: Allow, the digits matched, or the digits typed. */
  async function answerPair(requestId: string, answer: { allow?: boolean; match?: boolean; digits?: string }, patch?: Partial<Pairing>) {
    try {
      await api(routes.pairAnswer, "POST", { requestId, ...answer });
      if (patch) dispatch({ type: "pairing", requestId, patch });
    } catch (err) {
      dispatch({ type: "notice", notice: (err as Error).message });
    }
  }
  function closePairSheet() {
    const requestId = pairingWith?.requestId;
    if (requestId && state.pairings[requestId]) {
      void api(routes.pairCancel, "POST", { requestId }).catch(() => {});
      dispatch({ type: "pairing", requestId });
    }
    setPairingWith(undefined);
  }
  // The sheet closes itself once its pairing is done or has failed; the toast says which.
  const pairingSeen = useRef<string | undefined>(undefined);
  const myPairing = pairingWith?.requestId ? state.pairings[pairingWith.requestId] : undefined;
  if (myPairing) pairingSeen.current = myPairing.requestId;
  // Once it's done, the chat with them opens, as AirDrop goes straight to what was sent.
  const pairedWith = pairingWith && state.devices[pairingWith.id];
  useEffect(() => {
    if (!pairingWith?.requestId || myPairing || pairingSeen.current !== pairingWith.requestId) return;
    setPairingWith(undefined);
    if (pairedWith?.paired && !pairedWith.unpaired) openChat(pairChatId(pairedWith.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openChat is a new function each render; runs once as the pairing ends
  }, [pairingWith, myPairing]);
  /** The history request whose record is open, from its alert. */
  const [historyLogId, setHistoryLogId] = useState<string>();
  // Requests put off with Later stay waiting, out of sight, until their alert opens them again.
  const [laterPairings, setLaterPairings] = useState<ReadonlySet<string>>(new Set());
  /** "Chatted before?" questions closed unanswered: the guest still waits, and Chats' card opens it again. */
  const [closedGuestAsks, setClosedGuestAsks] = useState<ReadonlySet<string>>(new Set());
  const openGuestAsk = state.guestAsks?.find((a) => !closedGuestAsks.has(a.id));
  // One pairing at a time on screen: a request that comes while I'm pairing someone waits for that to finish (it's in
  // Notifications meanwhile), and requests from two laptops come one after the other.
  // A request accepted here opens the new chat once it's done, as the side that asked does.
  const accepted = useRef(new Set<string>());
  useEffect(() => {
    const done = state.justPaired;
    if (done && accepted.current.delete(done.requestId)) openChat(pairChatId(done.deviceId));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openChat is a new function each render; runs once per pairing done
  }, [state.justPaired]);
  const incomingPairing = pairingWith ? undefined : Object.values(state.pairings).find((p) => !p.asker && !laterPairings.has(p.requestId));
  function reopenPairing(requestId: string) {
    if (!state.pairings[requestId]) return dispatch({ type: "notice", notice: "That request to pair has ended." });
    setLaterPairings((later) => new Set([...later].filter((id) => id !== requestId)));
    if (pairingWith) dispatch({ type: "notice", notice: `It opens once pairing with ${pairingWith.name} is done` });
  }

  async function unpair(device: KnownDevice) {
    setUnpairing(undefined);
    try {
      await api(routes.unpair(device.id), "POST");
    } catch (err) {
      dispatch({ type: "notice", notice: (err as Error).message });
    }
  }
  async function askHistory(device: KnownDevice, wantFiles: boolean) {
    setAskingHistory(undefined);
    try {
      await api(routes.historyAsk(device.id), "POST", { wantFiles });
      dispatch({ type: "notice", notice: `Asked ${device.name}. Nothing comes until they allow it.`, done: true });
    } catch (err) {
      dispatch({ type: "notice", notice: (err as Error).message });
    }
  }
  async function stopHistory(device: KnownDevice) {
    try {
      await api(routes.historyStop(device.id), "POST");
      dispatch({ type: "notice", notice: `Stopped waiting for ${device.name}`, done: true });
    } catch (err) {
      dispatch({ type: "notice", notice: (err as Error).message });
    }
  }
  async function answerHistory(ask: { requestId: string; deviceId: string }, allowed: boolean) {
    dispatch({ type: "historyAnswered", requestId: ask.requestId });
    try {
      await api(routes.historyAnswer(ask.deviceId), "POST", { requestId: ask.requestId, allowed });
    } catch (err) {
      dispatch({ type: "notice", notice: (err as Error).message });
    }
  }
  /** The host's own settings (how Pair confirms, Lounge auto-clean, storage limit), read when Settings opens on this laptop's own window. */
  const [pairedSettings, setPairedSettings] = useState<PairedSettings>();
  // Also when a chat's info first opens: it asks once whether to keep thumbnails (ThumbsAskSheet); closed without a
  // choice, not again until AirVite opens next.
  const infoOpen = !!infoIds;
  const [thumbsAskLater, setThumbsAskLater] = useState(false);
  useEffect(() => {
    if ((panel !== "settings" && !infoOpen) || !state.isHost || !state.token) return;
    api<PairedSettings>(routes.pairedSettings, "GET").then(setPairedSettings, () => {});
  }, [panel, infoOpen, state.isHost, state.token]);
  async function changePairedSettings(change: Partial<PairedSettings>) {
    try {
      setPairedSettings(await api<PairedSettings>(routes.pairedSettings, "PUT", change));
    } catch (err) {
      dispatch({ type: "notice", notice: (err as Error).message });
    }
  }

  const totalUnread = chats.reduce((sum, c) => sum + c.unread, 0);

  return (
    <AvatarPhotos.Provider value={photoFor}>
      {/* App chrome, not a document: no text selection or iOS callouts anywhere except text fields. */}
      <div
        {...dropHandlers}
        className="relative flex h-[var(--vvh,100svh)] flex-col bg-app select-none [-webkit-touch-callout:none] [-webkit-user-select:none]"
      >
        <UpdateBar />
        <ProblemSheet />
        <DevBubble />
        <PerfMonitor />
        <TypingSender socketRef={socketRef} chatId={chatId} files={(chatId && trays[chatId]) || NO_FILES} />
        <ConnectionBar connection={state.connection} onRetry={() => reconnectRef.current()} />
        <NetPill />
        <VpnBar on={state.vpn && !vpnSeen} onDismiss={() => setVpnSeen(true)} />
        <WhatsNew />
        <div className="relative flex min-h-0 flex-1">
        {/* Phone: one screen at a time. Wider screens: icon rail, list and open chat side by side, like WhatsApp Web. */}
        <Rail
          vpnPutAway={state.vpn && vpnSeen}
          onShowVpn={() => setVpnSeen(false)}
          panel={panel}
          unread={totalUnread}
          alerts={newAlerts}
          selfName={selfName}
          selfId={selfId}
          onPanel={goTo}
          inviting={inviting}
          onInvite={() => setInviting(true)}
          sharing={!inviting && !!sharesView}
          onShareLinks={state.isHost ? () => openShares({ kind: "list" }) : undefined}
          onHome={() => {
            // From anywhere: back to the welcome screen's stats, with Chats selected.
            goTo("chats");
            openChat(undefined);
          }}
        />
        <Sidebar hidden={panel === "settings" ? !!settingsPage : !!activeChat} hiddenEverywhere={inviting || !!sharesView || panel === "clipboard" || panel === "alerts"}>
          {panel === "devices" ? (
            <DevicePicker
              devices={pickableDevices}
              host={state.isHost}
              wifiName={state.isHost && wifis && wifis.current.name !== wifis.current.address ? wifis.current.name : undefined}
              onWifiNamed={() => setWifiNamed((n) => n + 1)}
              focus={deviceFocus}
              onFocused={() => setDeviceFocus(undefined)}
              network={networkDevices}
              scanning={scanned !== `${networkScan}:${networkChanged}`}
              networkAddresses={fetchNetworkAddresses}
              guestInvite={state.isHost ? makeGuestInvite : undefined}
              onShareLinks={state.isHost ? () => openShares({ kind: "list" }) : undefined}
              onRestore={state.isHost ? () => restore.start() : undefined}
              localNetworkBlocked={state.isHost && localNetworkBlocked}
              bluetooth={state.isHost ? state.bluetooth : undefined}
              onBluetoothOn={() =>
                void api<BluetoothOnResponse>(routes.bluetoothOn, "POST").then(
                  (r) => r.openSettings && window.open(r.openSettings),
                  (err: Error) => dispatch({ type: "notice", notice: err.message }),
                )
              }
              // No Merge: guests are each their own browser, and old browser devices no longer join this computer.
              onRenameNetwork={
                state.isHost
                  ? async (address, name) => {
                      try {
                        await api(routes.networkName, "POST", { address, name } satisfies RenameNetworkDeviceRequest);
                        // The host applies names when listing, so its last scan comes back at once with the new one.
                        const scan = await fetchNetworkDevices(tokenRef.current!, false);
                        setNetworkDevices(scan.devices);
                      } catch (err) {
                        dispatch({ type: "notice", notice: (err as Error).message });
                      }
                    }
                  : undefined
              }
              onPick={(id) => {
                goTo("chats");
                openChat(id);
              }}
              onPair={state.isHost ? (d) => setPairingWith(d) : undefined}
              paired={new Map(pairedDevices.map((d) => [d.id, d]))}
              onUnpair={state.isHost ? setUnpairing : undefined}
              onInvite={() => setInviting(true)}
              onRescan={() => setNetworkScan((n) => n + 1)}
            />
          ) : panel === "settings" ? (
            <Settings
              selfName={selfName}
              selfId={selfId}
              isHost={state.isHost}
              page={settingsPage}
              onPage={setSettingsPage}
            />
          ) : (
            <ChatList
              chats={chats}
              activeId={activeChat?.id}
              onOpen={openChat}
              onHold={setChatMenu}
              onInvite={() => setInviting(true)}
              onNewChat={() => goTo("devices")}
              onNewGroup={() => setGroupPicker("create")}
              onSettings={() => goTo("settings")}
              onShareLinks={state.isHost ? () => openShares({ kind: "list" }) : undefined}
              guestAsks={state.guestAsks?.map((a) => ({
                id: a.id,
                onAnswer: () =>
                  setClosedGuestAsks((closed) => {
                    const next = new Set(closed);
                    next.delete(a.id);
                    return next;
                  }),
              }))}
            />
          )}
          <BottomTabs panel={panel} unread={totalUnread} alerts={newAlerts} onPanel={goTo} />
        </Sidebar>
        <section className={`${inviting || sharesView || panel === "clipboard" || panel === "alerts" ? "flex" : panel === "settings" ? (settingsPage ? "flex" : "hidden md:flex") : activeChat ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col`}>
          {inviting ? (
            <JoinPane networkAddresses={fetchNetworkAddresses} invite={makeGuestInvite} onClose={() => setInviting(false)} />
          ) : sharesView && state.isHost ? (
            <SharesPane
              view={sharesView}
              onView={setSharesView}
              onClose={() => setSharesView(undefined)}
              api={api}
              base={serverBase()}
              token={state.token}
              notify={(notice, done) => dispatch({ type: "notice", notice, done })}
              selfName={selfName}
              clipboard={{ clips: state.clips, selfId, nameOf: (id) => nameOf(id, "A device"), pictureUrl: (id) => `${serverBase()}${routes.clipPicture(id)}?token=${state.token}` }}
            />
          ) : panel === "alerts" ? (
            <>
              <NotificationsPanel
                notifications={state.notifications}
                nameOf={(id) => nameOf(id, "A device")}
                onOpen={openLink}
                open={(link) => {
                  const pair = /^#\/pair\/(.+)$/.exec(link);
                  if (pair) return !!state.pairings[decodeURIComponent(pair[1]!)];
                  const history = /\/history\/([^/]+)$/.exec(link);
                  return !!history && state.historyAsks.some((a) => a.requestId === decodeURIComponent(history[1]!));
                }}
                onAnswerHistory={(link, allowed) => {
                  const history = /\/history\/([^/]+)$/.exec(link);
                  const ask = history && state.historyAsks.find((a) => a.requestId === decodeURIComponent(history[1]!));
                  if (ask) void answerHistory(ask, allowed);
                }}
              />
              <BottomTabs panel={panel} unread={totalUnread} alerts={newAlerts} onPanel={goTo} />
            </>
          ) : panel === "clipboard" ? (
            // Full width like the QR screen; on phones it keeps the tab bar, since it's a tab.
            <>
              <ClipboardPanel
                clips={state.clips}
                selfId={selfId}
                nameOf={(id) => nameOf(id, "A device")}
                onShare={(text) => sendMessage({ type: "clip:share", text })}
                onSharePicture={(data) => void sharePicture(data)}
                pictureUrl={(id) => `${serverBase()}${routes.clipPicture(id)}?token=${state.token}`}
                onProblem={(notice) => dispatch({ type: "notice", notice })}
                onUnshare={(id) => sendMessage({ type: "clip:unshare", id })}
                copying={copied?.source}
                onCopied={(text) => showCopied("Copied", text)}
                onMessage={(deviceId) => {
                  if (!selfId || deviceId === selfId) return;
                  // Their phone or computer as a whole, as opening a sender from a message does.
                  goTo("chats");
                  openChat(people.find((p) => p.deviceIds.includes(deviceId))?.id ?? privateChatId(selfId, deviceId));
                }}
                onCopiedShared={(id) => {
                  // Quietly: a missed "who copied" note isn't worth an error.
                  const socket = socketRef.current;
                  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "clip:copied", id } satisfies ClientMessage));
                }}
                focus={clipFocus}
                onFocused={() => setClipFocus(undefined)}
              />
              <BottomTabs panel={panel} unread={totalUnread} alerts={newAlerts} onPanel={goTo} />
            </>
          ) : panel === "settings" ? (
            <SettingsDetail
              page={settingsPage ?? "profile"}
              selfName={selfName}
              selfId={selfId}
              onRename={rename}
              onPhoto={(photo) => void setPhoto(photo)}
              onFeedback={(feedback) => api<void>(routes.feedback, "POST", feedback)}
              onHostVersion={() =>
                fetch(serverBase() + routes.health)
                  .then((res) => res.json() as Promise<{ version?: string }>)
                  .then((health) => health.version)
              }
              paired={state.isHost && pairedSettings ? { settings: pairedSettings, onChange: (change) => void changePairedSettings(change) } : undefined}
              storage={{
                isHost: state.isHost,
                api,
                serverBase: serverBase(),
                scanned: state.storageScanned,
                chatTitle: storageChatTitle,
                chatAvatar: (id) => {
                  const chat = chats.find((c) => c.id === id);
                  return chat ? <ChatAvatar chat={{ ...chat, online: false, offline: false }} size="row" /> : <ChatAvatar chat={{ id, title: storageChatTitle(id), kind: "private", online: false }} size="row" />;
                },
                preview: (id) => urls(id).preview,
                onOpenClipboard: () => goTo("clipboard"),
                onNotice: (notice, done) => dispatch({ type: "notice", notice, done }),
              }}
              peers={state.isHost ? { api, changed: networkChanged } : undefined}
              onBack={() => setSettingsPage(undefined)}
            />
          ) : activeChat ? (
            <ChatView
              chat={shownWifi ? { ...activeChat, typing: undefined, typingStatus: undefined } : activeChat}
              typingIn={shownWifi ? undefined : activeChat.chatIds}
              messages={shownWifi ? (shownWifi.messages ?? []) : shownAll?.messages ? withElsewhere(shownMessages, shownAll.messages) : shownMessages}
              wifi={
                // With one Wi-Fi, All and it are the same, so there's nothing to pick, as on the phones.
                loungeOnHost && wifis && wifis.past.length > 0
                  ? {
                      name: shownWifi ? wifiLabel(shownWifi.wifi, [wifis.current, ...wifis.past]) : shownAll ? "All Wi-Fis" : wifiLabel(wifis.current, [wifis.current, ...wifis.past]),
                      current: !shownWifi,
                      all: !!shownAll,
                      loading: (!!shownWifi && !shownWifi.messages) || (!!shownAll && !shownAll.messages),
                      onOpen: () => setWifiSheet(true),
                    }
                  : undefined
              }
              selfId={selfId}
              pages={shownWifi || shownAll ? undefined : chatPages}
              search={shownWifi || shownAll ? undefined : chatSearch}
              nameOf={nameOf}
              clipboard={{ clips: state.clips, pictureUrl: (id) => `${serverBase()}${routes.clipPicture(id)}?token=${state.token}` }}
              urls={urls}
              composer={{
                files: trays[activeChat.id] ?? NO_FILES,
                replyTo,
                editing: editing?.chatId === activeChat.id ? editing : undefined,
                cancelEdit: () => {
                  setEditing(undefined);
                  setDrafts((d) => ({ ...d, [activeChat.id]: "" }));
                },
                setText: (text) => draftStore.set(activeChat.id, text, true),
                removeFile: (index) => setTray(activeChat.id, (current) => current.filter((_, i) => i !== index)),
                streams: (file) => streams(file, activeChat.id),
                mustStream,
                // As on the phones: offered only where Stream would stream. A paired device that can't play streams,
                // or a phone through this laptop, always gets a copy, so a Stream picked there would only copy.
                canStream:
                  activeChat.id !== GROUP_CHAT_ID &&
                  activeChat.id !== MINE_CHAT_ID &&
                  showSendWay() &&
                  (isPairedChat(activeChat.id) ? pairedCanStream(activeChat.id) : true),
                setStreams: (file, on) => setStreamChoice((all) => new Map(all).set(file, on)),
                // To phones that play streams: one Copy or Stream for everything picked, starting on Send files as.
                way:
                  isPairedChat(activeChat.id) && pairedCanStream(activeChat.id) && showSendWay()
                    ? {
                        stream: (trays[activeChat.id] ?? NO_FILES).some((f) => streams(f, activeChat.id)),
                        choose: setTrayWay,
                      }
                    : undefined,
                chooseFiles,
                cancelReply: () => setReplyTo(undefined),
                send: (extra) => void send(extra),
                wave: () => void send([], { text: "👋" }),
                notice: (notice) => dispatch({ type: "notice", notice }),
                offer: copyOffer,
              }}
              onBack={() => openChat(undefined)}
              onGroupInfo={() => setGroupInfo(true)}
              onLoungeInfo={() => setShowingLoungeInfo(true)}
              onShowFiles={() => setShowingFiles(true)}
              onShowTrash={activeChat.id !== MINE_CHAT_ID ? () => setShowingTrash(true) : undefined}
              onLeaveGroup={() => setLeaving(openGroup)}
              onClearChat={() => holdChat(activeChat)}
              onOpenMedia={(m) => !readOnly(m) && setViewing(m.id)}
            onOpenFolder={(m) => !readOnly(m) && setOpenFolder(m.id)}
              onOpenFile={(m) => !readOnly(m) && openFile(m)}
              onShareAgain={(m) => !readOnly(m) && shareAgain(m)}
              onCopied={(m) => !readOnly(m) && reportCopy(m)}
              onCopyChoice={(m) => setCopying([m])}
              onWant={(m) => !readOnly(m) && wantLounge(m)}
              onRetry={(ms) => !ms.some(readOnly) && void retryUploads(ms)}
              onStream={(ms, what) => streamAction(ms, what)}
              localPreviews={localPreviews}
              focusId={focusId}
              onFocused={() => {
                setFocusId(undefined);
                // Shown: the address goes back to just the chat, so a reload doesn't jump there again.
                history.replaceState(history.state, "", `#/chat/${encodeURIComponent(activeChat.id)}`);
              }}
              receiptOf={(m) => (activeChat.kind === "mine" || readOnly(m) ? undefined : receiptOf(m, receiptContext))}
              onOpenSender={openSender}
              mentions={shownWifi ? undefined : mentions}
              // Another Wi-Fi's Lounge is only to read: nothing there can be answered, changed or opened from here.
              onReply={(m) => !readOnly(m) && setReplyTo(m)}
              onLongPress={(m) => !readOnly(m) && holdMessages([m])}
              onOpenAlbum={(ms, id, item) => {
                if (ms.some(readOnly)) return;
                if (!item) return setOpenAlbum({ ids: ms.map((m) => m.id), startId: id, albumId: ms[0]!.albumId });
                // Swiped through the album's own photos and videos, as on the phones.
                setViewingWithin(ms.map((m) => m.id));
                setViewing(id);
              }}
              onLongPressAlbum={(ms) => !ms.some(readOnly) && holdMessages(ms)}
              reactions={reactions}
              chatPinned={pins.chats.includes(activeChat.id)}
              joined={
                joinedNow && {
                  ...joinedNow,
                  onOpen: () => {
                    setJoinedQueue((q) => q.slice(1));
                    setMentioned(joinedNow);
                  },
                }
              }
              onTogglePinChat={() => togglePinChat(activeChat.id)}
              pinned={
                !shownWifi && pinnedMessage
                  ? {
                      id: pinnedMessage.id,
                      sender: pinnedMessage.senderId === selfId ? "You" : nameOf(pinnedMessage.senderId, pinnedMessage.senderName),
                      preview: messagePreview(pinnedMessage),
                      onUnpin: () => void pinMessage(activeChat.id, null),
                    }
                  : undefined
              }
              selection={
                picked.length && !openAlbum && !shownWifi
                  ? {
                      // No kind chips while picking in a chat, as on the phones.
                      ...pickedActions,
                      ids: new Set(picked.map((m) => m.id)),
                      onToggle: (m: Message) => !readOnly(m) && toggleSelected(m),
                      onToggleMany: (ms: Message[]) => toggleManySelected(ms.filter((m) => !readOnly(m))),
                      onCancel: () => setSelection(undefined),
                    }
                  : undefined
              }
            />
          ) : (
            // WhatsApp Web's welcome pane while no chat is open.
            <div className="relative flex flex-1 flex-col items-center justify-center gap-4 bg-bar px-10 text-center">
              <span className="text-accent">
                <Logo size={96} animated />
              </span>
              <p className="text-[30px] font-light">AirVite</p>
              <p className="max-w-md text-[14px] leading-6 text-muted">
                Send and receive messages and files of any size with every device on this Wi-Fi. Pick a chat to start.
              </p>
              <WelcomeStats
                online={people.filter((p) => p.online).map((p) => ({ id: p.id, name: p.name }))}
                vpn={state.vpn}
              />
              <p className="absolute bottom-8 flex items-center gap-1.5 text-[13px] text-muted">
                <LockIcon />
                Everything stays on your network
              </p>
            </div>
          )}
        </section>

        {/* The app's one toast: "Copied", or else the latest notice. */}
        <Toast
          notice={copied && !copied.leaving ? { ...copied, done: true } : gettingForward ? { text: gettingForward, n: "forward", done: true } : noticeToast}
          onGone={() => setCopied(undefined)}
        />


        {folderMessage && (
          <FolderBrowser
            message={folderMessage}
            listDir={(dir) => api<FolderListing>(`${routes.folderFiles(folderMessage.id)}?dir=${encodeURIComponent(dir)}`, "GET")}
            fileUrl={(path, preview) =>
              `${serverBase()}${routes.folderFile(folderMessage.id)}?token=${state.token}&path=${encodeURIComponent(path)}${preview ? "&preview=1" : ""}`
            }
            onClose={() => setOpenFolder(undefined)}
          />
        )}
        {albumMessages.length > 0 && openAlbum && (
          <AlbumView
            title={albumMessages[0]!.senderId === selfId ? "You" : nameOf(albumMessages[0]!.senderId, albumMessages[0]!.senderName)}
            subtitle={`${formatDay(albumMessages[0]!.createdAt)} · ${Math.max(albumMessages.length, albumMessages[0]!.albumCount ?? 0).toLocaleString()} ${
              albumMessages.every((m) => tileKind(m) === "image") ? "photos" : albumMessages.some((m) => tileKind(m) === "file") ? "items" : "photos and videos"
            }`}
            tiles={albumMessages.map((m) => ({
              message: m,
              src: localPreviews[m.id] ?? urls(m.id).preview,
              kind: tileKind(m)!,
              local: !!localPreviews[m.id],
              // Not while it's still only held here: the host doesn't have it yet.
              ...(!m.id.startsWith(HOLDING) && { thumb: urls(m.id).thumb }),
              own: m.senderId === selfId,
              senderName: nameOf(m.senderId, m.senderName),
            }))}
            startId={openAlbum.startId}
            // Someone else's whose sender (a paired device or a guest) isn't here: what's still to come stays still.
            senderAway={albumMessages[0]!.senderId !== selfId && !!activeChat && activeChat.kind === "private" && (!!activeChat.paired || !!activeChat.guest) && !activeChat.online}
            picked={albumPicked}
            bar={(selectAll) =>
              albumPicked && <SelectionBar {...pickedActions} count={albumPicked.size} selectAll={selectAll} onCancel={() => setSelection(undefined)} />
            }
            onPick={(ids) => activeChat && setSelection({ chatId: activeChat.id, ids })}
            onToggle={(m) =>
              activeChat &&
              setSelection((current) => {
                const ids = current?.chatId === activeChat.id ? current.ids : [];
                return { chatId: activeChat.id, ids: ids.includes(m.id) ? ids.filter((id) => id !== m.id) : [...ids, m.id] };
              })
            }
            onOpenItem={(id) => {
              const m = albumMessages.find((x) => x.id === id)!;
              // An audio file plays full screen, as from its own card; a PDF or text file opens in its viewer, like its
              // own bubble; any other file asks first.
              if (previewKind(m.attachment!) === "audio") return setListening(m);
              if (tileKind(m) === "file") return openFile(m);
              setViewingWithin(albumMessages.map((x) => x.id));
              setViewing(id);
            }}
            onSave={saveMessages}
            onClose={() => {
              setOpenAlbum(undefined);
              setSelection(undefined);
            }}
          />
        )}
        {listening && (
          <AudioPage
            id={listening.id}
            name={listening.attachment!.name}
            src={localPreviews[listening.id] ?? urls(listening.id).preview}
            seconds={listening.attachment!.seconds}
            size={listening.attachment!.size}
            from={listening.senderId === selfId ? "You" : nameOf(listening.senderId, listening.senderName)}
            when={`${formatDay(listening.createdAt)}, ${formatTime(listening.createdAt)}`}
            onClose={() => setListening(undefined)}
            onError={() => {
              setListening(undefined);
              setCantShow(listening);
            }}
          />
        )}
        {saving && (
          <SaveSheet
            messages={saving}
            nameOf={(id, fallback) => (id === selfId ? "You" : nameOf(id, fallback))}
            downloadUrl={(id) => urls(id).download}
            zipUrl={(ids, name) => `${serverBase()}${routes.zip}?ids=${ids.join(",")}${name ? `&name=${encodeURIComponent(name)}` : ""}&token=${state.token}`}
            onDone={(notice) => {
              setSaving(undefined);
              dispatch({ type: "notice", notice, done: true });
            }}
            onClose={() => setSaving(undefined)}
          />
        )}
        {viewing && (
          <MediaViewer
            items={(viewingFrom ?? (viewingWithin ? chatMessages.filter((m) => viewingWithin.includes(m.id)) : chatMessages)).flatMap((m): MediaItem[] => {
              // Your own photo or video opens from this device while it uploads.
              const local = localPreviews[m.id];
              // Someone's Lounge photo or video still on their device: shown and played from there, saved by fetching it here.
              const fromSender = readFromSender(m);
              const kind = m.attachment && (isAvailable(m.attachment) || local || fromSender) ? previewKind(m.attachment) : undefined;
              if (kind !== "image" && kind !== "video") return [];
              const { preview, download, thumb } = local ? { preview: local, download: local, thumb: undefined } : urls(m.id);
              const sender = m.senderId === selfId ? "You" : nameOf(m.senderId, m.senderName);
              const live = m.attachment!.status === "live" ? { own: m.senderId === selfId, senderName: nameOf(m.senderId, m.senderName) } : undefined;
              const save = fromSender && !m.attachment!.wanted ? () => saveMessages([m]) : undefined;
              const stopped = m.senderId === selfId && m.attachment!.streamed ? !!m.attachment!.stopped : undefined;
              return [{ id: m.id, name: m.attachment!.name, kind, src: preview, ...(thumb && !m.id.startsWith(HOLDING) && { thumb }), download: fromSender ? undefined : download, save, title: sender, when: `${formatDay(m.createdAt)}, ${formatTime(m.createdAt)}${live ? " · streamed" : stopped ? " · stopped" : ""}`, size: m.attachment!.size, live, stopped }];
            })}
            startId={viewing}
            onCopied={(id) => reportCopy(chatMessages.find((m) => m.id === id))}
            onSharing={(id, stop) => {
              const m = chatMessages.find((x) => x.id === id);
              if (m) void streamAction([m], stop ? "stop" : "share");
            }}
            onClose={() => {
              setViewing(undefined);
              setViewingFrom(undefined);
              setViewingWithin(undefined);
            }}
          />
        )}

        {showingFiles && activeChat && (
          <ChatFiles
            chat={activeChat}
            menu={infoMenu(activeChat)}
            shared={shared}
            local={state.isHost}
            selfId={selfId}
            nameOf={nameOf}
            urls={urls}
            onOpenMedia={openInfoMedia}
            onOpenFile={openFile}
            onOpenFolder={(m) => setOpenFolder(m.id)}
            onShowMessage={(m) => openChat(m.chatId, m.id)}
            onClose={() => setShowingFiles(false)}
          />
        )}
        {showingTrash && activeChat && (
          <TrashView
            key={activeChat.id}
            title={activeChat.title}
            groupLike={activeChat.kind !== "private"}
            selfId={selfId}
            nameOf={nameOf}
            urls={urls}
            load={() => api<{ messages: TrashedMessage[] }>(routes.chatTrash(activeChat.id), "GET").then((r) => r.messages)}
            onRestore={async (ids) => {
              let failed = 0;
              for (const id of ids) await api(routes.messageRestore(id), "POST").catch(() => failed++);
              dispatch({ type: "notice", notice: failed ? "Couldn't restore some messages" : ids.length === 1 ? "Message restored" : `${ids.length.toLocaleString()} messages restored`, done: true });
            }}
            onClose={() => setShowingTrash(false)}
          />
        )}
        {showingLoungeInfo && activeChat?.id === GROUP_CHAT_ID && (
          <ChatFiles
            chat={activeChat}
            menu={infoMenu(activeChat)}
            about={<LoungeAbout members={loungeMembers.length + 1} counts={chatCounts(shared?.counts)} onMembers={() => setShowingLoungeMembers(true)} />}
            end={
              <LoungeSettings
                hideEnded={hideEnded}
                expired={chatMessages.filter(endedHere).length}
                onHideEnded={(on) => {
                  setHidesEndedFiles(on);
                  setHideEnded(on);
                }}
              />
            }
            shared={shared}
            local={state.isHost}
            selfId={selfId}
            nameOf={nameOf}
            urls={urls}
            onOpenMedia={openInfoMedia}
            onOpenFile={openFile}
            onOpenFolder={(m) => setOpenFolder(m.id)}
            onShowMessage={(m) => openChat(m.chatId, m.id)}
            onClose={() => setShowingLoungeInfo(false)}
          />
        )}
        {showingLoungeMembers && selfId && (
          <LoungeMembersSheet
            selfId={selfId}
            selfName={selfName ?? "You"}
            members={loungeMembers}
            onOpen={(who) => {
              setShowingLoungeMembers(false);
              setMentioned(who);
            }}
            onClose={() => setShowingLoungeMembers(false)}
          />
        )}
        {readingMessage?.attachment && (
          <FileViewer
            name={readingMessage.attachment.name}
            mimeType={readingMessage.attachment.mimeType}
            title={`${readingMessage.senderId === selfId ? "You" : nameOf(readingMessage.senderId, readingMessage.senderName)} · ${formatDay(readingMessage.createdAt)}`}
            size={readingMessage.attachment.size}
            src={urls(readingMessage.id).download}
            // Someone's Lounge file read from their device: kept only by its Download, in the chat.
            download={onSenderNow(readingMessage) ? undefined : urls(readingMessage.id).download}
            live={
              readingMessage.attachment.status === "live"
                ? { own: readingMessage.senderId === selfId, senderName: nameOf(readingMessage.senderId, readingMessage.senderName) }
                : undefined
            }
            onClose={() => setReading(undefined)}
          />
        )}
        {cantShow?.attachment && (
          <CantShowSheet name={cantShow.attachment.name} download={urls(cantShow.id).download} onClose={() => setCantShow(undefined)} />
        )}

        {dragging && (
          <div className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-2xl bg-panel/90 backdrop-blur-sm">
            <div className="flex flex-col items-center gap-2 text-accent">
              <PlusIcon />
              <p className="text-[17px] font-semibold">Drop to attach</p>
              <p className="text-[13px] text-muted">Any size. Over {formatBytes(MAX_ATTACHMENT_BYTES)} is shared live from this device</p>
            </div>
          </div>
        )}

        {/* Opened in an Android browser, from the QR code say: the app is offered first, before naming this browser. */}
        {appOffer.sheet}
        {renaming && !appOffer.offering && (
          <RenameDialog
            current={(renaming === "welcome" && state.suggestedName) || (selfName ?? "")}
            welcome={renaming === "welcome"}
            onSave={rename}
            // Skipping keeps the laptop's own name over the browser's guess: it's the better default.
            onCancel={() => (renaming === "welcome" && state.suggestedName ? rename(state.suggestedName) : setRenaming(undefined))}
          />
        )}

        {mentionChoice && (
          <MentionChooser
            people={mentionChoice}
            onClose={() => setMentionChoice(undefined)}
            onPick={(who) => {
              setMentionChoice(undefined);
              tapMention.current(who);
            }}
          />
        )}
        {mentioned && selfId && (() => {
          const device = state.devices[mentioned.id];
          const heard = networkDevices?.find((d) => d.landrop?.id === mentioned.id)?.landrop ?? state.lounge.find((p) => p.id === mentioned.id);
          const here = isOnline(mentioned.id) || !!device?.here || !!heard;
          const inLounge = state.messages.some((m) => m.chatId === GROUP_CHAT_ID && m.senderId === mentioned.id);
          const close = () => setMentioned(undefined);
          return (
            <PersonSheet
              who={mentioned}
              here={here}
              common={[
                ...(inLounge ? [{ id: GROUP_CHAT_ID, name: loungeName, lounge: true as const }] : []),
                ...Object.values(state.groups)
                  .filter((g) => g.members.includes(mentioned.id) && g.members.includes(selfId))
                  .map((g) => ({ id: g.id, name: g.name })),
              ]}
              onOpen={(id) => {
                close();
                openChat(id);
              }}
              // As tapping their face does: a device on this host opens your chat with it; another LANDrop is paired with.
              onConnect={
                device?.paired && !device.unpaired
                  ? () => {
                      close();
                      openChat(pairChatId(mentioned.id));
                    }
                  : device && !device.paired
                  ? () => {
                      close();
                      openSender(mentioned.id);
                    }
                  : state.isHost && (heard || device?.paired)
                    ? () => {
                        close();
                        setPairingWith({ id: mentioned.id, name: mentioned.name });
                      }
                    : undefined
              }
              onClose={close}
            />
          );
        })()}
        {pairingWith && (
          <PairSheet
            name={pairingWith.name}
            pairing={myPairing}
            onStart={startPair}
            onMatch={(match) => myPairing && void answerPair(myPairing.requestId, { match }, match ? { confirmed: true } : undefined)}
            onClose={closePairSheet}
          />
        )}
        {historyLogId && <HistoryLogSheet key={historyLogId} requestId={historyLogId} load={(id) => api<HistoryLog>(routes.historyLog(id), "GET")} nameOf={(id) => nameOf(id, "A paired laptop")} onClose={() => setHistoryLogId(undefined)} />}
        {incomingPairing && (
          <PairRequestSheet
            key={incomingPairing.requestId}
            pairing={incomingPairing}
            onAllow={(allow) => {
              if (allow) accepted.current.add(incomingPairing.requestId);
              else dispatch({ type: "pairing", requestId: incomingPairing.requestId });
              void answerPair(incomingPairing.requestId, { allow }, allow ? { allowed: true } : undefined);
            }}
            onMatch={(match) => void answerPair(incomingPairing.requestId, { match }, match ? { confirmed: true } : undefined)}
            onDigits={(digits) => void answerPair(incomingPairing.requestId, { digits })}
            onLater={() => setLaterPairings((later) => new Set(later).add(incomingPairing.requestId))}
          />
        )}
        {checkingCode?.securityCode && (
          <Sheet labelledBy="code-title" onClose={() => setCheckingCode(undefined)}>
            <div className="px-6 pb-2 pt-3">
              <h2 id="code-title" className="text-[20px] font-medium tracking-tight">
                Security code
              </h2>
              <p className="mt-1 text-[14px] text-muted">
                Open this on {checkingCode.name} too. If the numbers are the same, your chat is private between the two of you: no other device came between
                you when you connected.
              </p>
              <p
                aria-label={`Code ${checkingCode.securityCode.split("").join(" ")}`}
                className="my-4 text-center font-mono text-[30px] font-medium tracking-[0.12em] tabular-nums"
              >
                {checkingCode.securityCode.match(/.{4}/g)!.join(" ")}
              </p>
              <p className="text-[14px] text-muted">If they’re different, unpair and connect again while you’re together.</p>
              <div className="mt-4 flex justify-end">
                <button onClick={() => setCheckingCode(undefined)} className={FILLED_BUTTON}>
                  Done
                </button>
              </div>
            </div>
          </Sheet>
        )}
        {restore.sheet}
        {unpairing && (
          <Sheet labelledBy="unpair-title" onClose={() => setUnpairing(undefined)}>
            <div className="px-6 pb-2 pt-3">
              <h2 id="unpair-title" className="text-[20px] font-medium tracking-tight">
                Unpair {unpairing.name}?
              </h2>
              <p className="mt-1 text-[14px] text-muted">
                You both keep the chat to read, but nothing more can be sent either way. Anything still waiting to reach {unpairing.name} won’t be sent. You can pair
                again later to carry on.
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <button onClick={() => setUnpairing(undefined)} className={TEXT_BUTTON}>
                  Cancel
                </button>
                <button onClick={() => void unpair(unpairing)} className={`${FILLED_BUTTON} bg-danger !text-panel`}>
                  Unpair
                </button>
              </div>
            </div>
          </Sheet>
        )}
        {copying && <CopyChoiceSheet count={copying.length} onCopy={() => copyPicked(copying)} onSaveText={() => savePickedText(copying)} onClose={() => setCopying(undefined)} />}
        {askingHistory && (
          <Sheet labelledBy="history-title" onClose={() => setAskingHistory(undefined)}>
            <div className="px-6 pb-2 pt-3">
              <h2 id="history-title" className="text-[20px] font-medium tracking-tight">
                Ask {askingHistory.name} for your history
              </h2>
              <p className="mt-1 text-[14px] text-muted">
                {askingHistory.name} sends their copy of this chat once they allow it. Messages you already have aren’t doubled.
              </p>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button onClick={() => setAskingHistory(undefined)} className={TEXT_BUTTON}>
                  Cancel
                </button>
                <button onClick={() => void askHistory(askingHistory, false)} className={TEXT_BUTTON}>
                  Messages only
                </button>
                <button onClick={() => void askHistory(askingHistory, true)} className={FILLED_BUTTON}>
                  Messages and files
                </button>
              </div>
            </div>
          </Sheet>
        )}
        {choosingWifi && wifis && (
          <WifiSendSheet
            wifis={wifis.past}
            onClose={() => setChoosingWifi(false)}
            onPick={(wifi) => {
              setChoosingWifi(false);
              const text = (draftStore.all()[GROUP_CHAT_ID] ?? "").trim();
              if (!text) return;
              sayInWifi(wifi, text.slice(0, MAX_TEXT_LENGTH), replyTo?.id)
                .then(() => {
                  setDrafts((d) => ({ ...d, [GROUP_CHAT_ID]: "" }));
                  setReplyTo(undefined);
                })
                .catch((err: Error) => dispatch({ type: "notice", notice: `Couldn't send: ${err.message}` }));
            }}
          />
        )}
        {wifiSheet && wifis && (
          <WifiSheet current={wifis.current} past={wifis.past} pickedId={shownAll ? "all" : shownWifi?.wifi.id} onPick={(pick) => pickWifi(pick)} onNamed={() => setWifiNamed((n) => n + 1)} onClose={() => setWifiSheet(false)} />
        )}
        {chatMenu && (
          <ChatActionsSheet
            title={chatMenu.title}
            pinned={pins.chats.includes(chatMenu.id)}
            deleteLabel={chatMenu.kind === "private" ? "Delete chat" : "Clear chat"}
            onPin={() => {
              togglePinChat(chatMenu.id);
              setChatMenu(undefined);
            }}
            onDelete={() => {
              setHeldChat(chatMenu);
              setChatMenu(undefined);
            }}
            onClose={() => setChatMenu(undefined)}
          />
        )}
        {heldChat && (
          <ChatSheet
            title={heldChat.title}
            action={heldChat.guest ? "clearGuest" : heldChat.kind === "private" ? "delete" : "clear"}
            onConfirm={() => {
              // A deleted private chat leaves the list, so it can't stay open either. A guest's is only cleared.
              if (heldChat.kind === "private" && !heldChat.guest && activeChat?.id === heldChat.id) openChat(undefined);
              void deleteChat(heldChat);
            }}
            onClose={() => setHeldChat(undefined)}
          />
        )}
        {removingGuest && (
          <ChatSheet
            title={removingGuest.name}
            action="removeGuest"
            onConfirm={() => {
              const id = removingGuest.id;
              setRemovingGuest(undefined);
              api(routes.guestRemove(id), "POST").catch((err: Error) => dispatch({ type: "notice", notice: `Couldn't remove them: ${err.message}` }));
            }}
            onClose={() => setRemovingGuest(undefined)}
          />
        )}
        {leaving && (
          <ChatSheet title={leaving.name} action="leave" onConfirm={() => void leaveGroup(leaving)} onClose={() => setLeaving(undefined)} />
        )}
        {groupPicker && (
          <GroupMembersSheet
            mode={groupPicker}
            contacts={groupContacts}
            onSubmit={(ids, name, icon) =>
              groupPicker === "create" ? createGroup(ids, name, icon) : openGroup ? updateGroup(openGroup.id, { addMembers: ids }) : Promise.resolve()
            }
            onClose={() => setGroupPicker(undefined)}
          />
        )}
        {groupInfo && openGroup && !groupPicker && !leaving && (
          <GroupInfoScreen
            group={openGroup}
            selfId={selfId}
            nameOf={(id) => (id === selfId ? selfName ?? "You" : nameOf(id, openGroup.names?.[id] ?? "Unknown device"))}
            statusOf={(id) => {
              const device = state.devices[id];
              if (device?.unpaired) return "Unpaired";
              if (isOnline(id) || device?.here) return "Online";
              const seen = device?.lastSeen && formatLastSeen(device.lastSeen);
              return seen ? seen.charAt(0).toUpperCase() + seen.slice(1) : "";
            }}
            left={!!openGroup.left}
            canAdd={
              !openGroup.left &&
              (isPhoneGroupChat(openGroup.id)
                ? pairedDevices.some((d) => !d.unpaired && !openGroup.members.includes(d.id))
                : people.some((p) => !p.deviceIds.some((id) => openGroup.members.includes(id))))
            }
            onRename={(name) => updateGroup(openGroup.id, { name })}
            onIcon={(icon) => updateGroup(openGroup.id, { icon })}
            onAdd={() => setGroupPicker("add")}
            onFiles={() => {
              setGroupInfo(false);
              setShowingFiles(true);
            }}
            onOpen={(id) => {
              setGroupInfo(false);
              openSender(id);
            }}
            onLeave={() => setLeaving(openGroup)}
            onRemove={
              isPhoneGroupChat(openGroup.id) && !openGroup.left && openGroup.createdBy === selfId
                ? (member) => void api(routes.removeFromGroup(openGroup.id), "POST", { member }).catch((err: Error) => dispatch({ type: "notice", notice: `Couldn't remove them: ${err.message}` }))
                : undefined
            }
            onClose={() => setGroupInfo(false)}
          />
        )}
        {forwarding && picked.length > 0 && (
          <ForwardSheet chats={chats.filter((c) => c.id !== activeChat?.id)} count={picked.length} onPick={(chat) => void forwardPicked(chat)} onClose={() => {
              // Backing out of a one-message forward leaves nothing picked, as if the menu had just closed.
              if (forwarding === "single") setSelection(undefined);
              setForwarding(undefined);
            }}
          />
        )}
        {sharedIn && (
          <SendToScreen count={sharedIn.length} chats={chats.filter((c) => c.kind !== "mine")} onPick={(chat) => void sendSharedIn(chat)} onShareLink={state.isHost && sharedIn.some((f) => f.path) ? shareSharedIn : undefined} onClose={() => setSharedIn(undefined)} />
        )}
        {infoIds && state.isHost && pairedSettings && !pairedSettings.thumbCache && !thumbsAskLater && (
          <ThumbsAskSheet onChoose={(thumbCache) => void changePairedSettings({ thumbCache })} onClose={() => setThumbsAskLater(true)} />
        )}
        {openGuestAsk && (
          <GuestAskSheet
            key={openGuestAsk.id}
            past={openGuestAsk.past.map((g) => ({ id: g.id, name: g.name, status: `In a browser · ${formatLastSeen(g.lastSeen)}` }))}
            onAnswer={(guestId) => {
              const askId = openGuestAsk.id;
              dispatch({ type: "guestAsked", askId });
              // Already settled (they left): nothing more to do.
              api(routes.guestAnswer(askId), "POST", guestId ? { guestId } : {}).catch(() => {});
            }}
            onClose={() => setClosedGuestAsks((closed) => new Set(closed).add(openGuestAsk.id))}
          />
        )}
        {state.storageAsk && (
          <StorageAskSheet
            {...state.storageAsk}
            onChoose={(cap) => {
              dispatch({ type: "storageAsked" });
              void changePairedSettings({ storageCap: cap });
            }}
            onClose={() => dispatch({ type: "storageAsked" })}
          />
        )}
        {unsharing && (
          <ConfirmUnshareSheet
            onConfirm={() => {
              void api(routes.loungeStop(unsharing), "POST").catch((err: Error) => dispatch({ type: "notice", notice: `Couldn't stop sharing it: ${err.message}` }));
              setUnsharing(undefined);
              setSelection(undefined);
            }}
            onClose={() => setUnsharing(undefined)}
          />
        )}
        {confirmingRemove && picked.length > 0 && (
          <ConfirmRemoveSheet
            count={picked.length}
            self={removingFromSelf}
            onForEveryone={removingForEveryone ? () => void removePicked(false) : undefined}
            onForMe={() => void removePicked(true)}
            onClose={() => setConfirmingRemove(false)}
          />
        )}
        {infoMessage && (
          <MessageInfoSheet
            message={infoMessage}
            album={infoFor?.album && state.messages.filter((m) => infoFor.album!.includes(m.id))}
            previewUrl={infoMessage.attachment && (localPreviews[infoMessage.id] ?? (isAvailable(infoMessage.attachment) ? urls(infoMessage.id).preview : undefined))}
            // Your own messages anywhere; in groups anyone's, to see who has read them. Nobody reads the chat with yourself.
            showReads={infoMessage.chatId !== MINE_CHAT_ID && (infoMessage.senderId === selfId || !Array.isArray(chatMembers(infoMessage.chatId)))}
            recipients={recipientsOf(infoMessage, receiptContext)}
            selfId={selfId}
            senderName={infoMessage.senderId === selfId ? undefined : nameOf(infoMessage.senderId, infoMessage.senderName)}
            copiedCount={state.copied[infoMessage.id] ?? 0}
            loadInfo={() => api<MessageInfo>(routes.messageInfo(infoMessage.id), "GET")}
            onClose={() => setInfoFor(undefined)}
          />
        )}
        </div>
      </div>
    </AvatarPhotos.Provider>
  );
}

/** One-line description of a message for the chat list. */
function messagePreview(m: Message): string {
  if (m.deleted) return "🚫 This message was deleted";
  if (m.removed) return `🚫 ${removedText(m.removed)}`;
  if (m.text) return m.text.replace(/\s+/g, " ");
  const a = m.attachment!;
  const kind = previewKind(a);
  if (kind === "audio") return a.name.startsWith("Voice message") ? "🎤 Voice message" : `🎵 ${a.name}`;
  if (a.mimeType === "image/gif") return "👾 GIF";
  if (a.folder) return `📁 ${a.name.replace(/\.zip$/, "")}`;
  return kind === "image" ? "📷 Photo" : kind === "video" ? "🎥 Video" : `📄 ${a.name}`;
}

/** "last seen today at 3:20 PM", "last seen yesterday at …", or a date, like WhatsApp. */
const WIFI_PICK_KEY = "airvite.lounge-wifi";
/** The Lounge's last pick on this computer: "all", another Wi-Fi's id, or nothing for the one it's on. */
function savedWifiPick(): string | undefined {
  try {
    return localStorage.getItem(WIFI_PICK_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}
function saveWifiPick(pick: string | undefined) {
  try {
    if (pick) localStorage.setItem(WIFI_PICK_KEY, pick);
    else localStorage.removeItem(WIFI_PICK_KEY);
  } catch {
    // Not kept: the Lounge opens on this Wi-Fi next time.
  }
}

/** This Wi-Fi's Lounge with the others' among it, by time; one kept on both shows once, as this Wi-Fi's. */
function withElsewhere(here: Message[], elsewhere: Message[]): Message[] {
  const ids = new Set(here.map((m) => m.id));
  return [...here, ...elsewhere.filter((m) => !ids.has(m.id))].sort((a, b) => a.createdAt - b.createdAt);
}

function formatLastSeen(at: number): string {
  const date = new Date(at);
  const time = formatTime(at);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return `last seen today at ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `last seen yesterday at ${time}`;
  return `last seen ${date.toLocaleDateString([], { day: "numeric", month: "short" })} at ${time}`;
}

function loadReadState(): Record<string, number> | null {
  try {
    return JSON.parse(localStorage.getItem(READ_KEY) ?? "null");
  } catch {
    return null;
  }
}

// ---------- Identity ----------

interface Identity {
  deviceId: string;
  deviceSecret: string;
  name: string;
}

/** A device keeps the same identity across reloads so its messages stay attributed to it. */
function loadIdentity(): { identity: Identity; isNew: boolean } {
  try {
    const stored = JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? "null") as Identity | null;
    if (stored?.deviceId && stored.deviceSecret && stored.name) return { identity: stored, isNew: false };
  } catch {
    // Storage unavailable (e.g. private browsing): fall through to a fresh identity for this visit.
  }
  const name = guessDeviceName(navigator.userAgent, navigator.maxTouchPoints);
  const identity = { ...(appDeviceKey() ?? { deviceId: randomHex(16), deviceSecret: randomHex(32) }), name };
  saveIdentity(identity);
  return { identity, isNew: true };
}

/**
 * The LANDrop Android app's identity for this phone, which the app works out from Android's own id for it, so it
 * stays the same through reinstalls. Undefined in a browser.
 */
function appDeviceKey(): Pick<Identity, "deviceId" | "deviceSecret"> | undefined {
  const app = (window as { LANDropApp?: { deviceKey(): string } }).LANDropApp;
  if (!app) return undefined;
  try {
    const key = JSON.parse(app.deviceKey()) as Partial<Identity>;
    if (/^[0-9a-f]{32}$/.test(key.deviceId ?? "") && /^[0-9a-f]{64}$/.test(key.deviceSecret ?? "")) return { deviceId: key.deviceId!, deviceSecret: key.deviceSecret! };
  } catch {
    // An app this page doesn't understand: a made-up identity, as in a browser.
  }
  return undefined;
}

/** True once in the Android app, after its first start of this version cleared what an older one saved. */
function appResetNote(): boolean {
  const app = (window as { LANDropApp?: { takeResetNote?(): boolean } }).LANDropApp;
  return !!app?.takeResetNote?.();
}

function saveIdentity(identity: Identity) {
  try {
    localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity));
  } catch {
    // Not persisted; the identity lasts for this visit only.
  }
}

/** crypto.getRandomValues works on plain-HTTP LAN pages, unlike crypto.randomUUID. */
function randomHex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A random (version 4) UUID, made as randomHex is. */
function randomUuid(): string {
  const h = randomHex(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20)}`;
}

// ---------- Helpers ----------

/** Files upload a few at a time, each hashed in its turn: hundreds at once run out of memory and take every connection
 *  the browser allows the host, so streams and messages wait behind them. */
const uploadQueue = pLimit(3);
const PREVIEWS_AT_ONCE = 4;
/** Copies of streamed files saved at once, read from their senders; the rest wait their turn. */
const KEEPS_AT_ONCE = 3;
/** Still on its way here, so its progress stays: uploading, or a stream still shared, whose copy may be being saved. */
const onItsWay = (m: Message) => m.attachment?.status === "uploading" || (m.attachment?.status === "live" && !!m.attachment.streamed && !m.attachment.stopped);
/** How many of one pick take a small preview along; the rest go without, so a pick of thousands is sent at once. */
const PREVIEWED_OF_A_PICK = 300;
/** An album to a paired device: its bubble's covers, the only ones that take a preview along. */
const ALBUM_COVERS = 4;
/** Reads of one chat this close together are told to the host as one. */
const READ_REPORT_MS = 400;

/** Request bodies bigger than this are sent gzipped. */
const GZIP_OVER_BYTES = 1024 * 1024;

async function hashFile(file: File, control: { stopped: boolean }): Promise<string> {
  const hasher = await createSHA256();
  hasher.init();
  for (let offset = 0; offset < file.size; offset += HASH_SLICE_BYTES) {
    if (control.stopped) throw new Error("Stopped");
    // One slice in memory at a time; awaiting each read keeps the UI responsive.
    hasher.update(new Uint8Array(await file.slice(offset, offset + HASH_SLICE_BYTES).arrayBuffer()));
  }
  return hasher.digest("hex");
}

function safeMessage(body: string): string | undefined {
  try {
    return JSON.parse(body).message;
  } catch {
    return undefined;
  }
}

/** Tells the chat's other members this device is typing, from the draft as it's typed: alone, so typing redraws only it. */
function TypingSender({ socketRef, chatId, files }: { socketRef: RefObject<WebSocket | null>; chatId: string | undefined; files: File[] }) {
  useTypingSender(socketRef, chatId, useDraft(chatId ?? ""), files);
  return null;
}
