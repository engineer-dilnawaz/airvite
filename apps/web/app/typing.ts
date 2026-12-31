import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { MAX_LIVE_DRAFT, type ClientMessage } from "@landrop/protocol";
import { LIVE_TYPING_EVENT, liveTyping } from "./settings";

/** Someone typing in a chat, as last heard. Gone once `until` passes without news, so a phone that slept never sticks. */
export interface Typist {
  draft?: string;
  attachments?: string;
  /** Recording a voice note, not typing: "recording audio…". */
  recording?: boolean;
  until: number;
}

/** How long "typing…" shows after the last word from the typist. */
export const TYPING_SHOWS_MS = 6000;
/** "typing…" alone is refreshed this often. A live draft goes on every keystroke, so it appears letter by letter. */
const TYPING_EVERY_MS = 3000;

/**
 * What's picked to send, as the other side's header says it while you pick (Live typing on both): "1 photo picked",
 * "3 videos picked", or "20 files picked" when they're of more than one kind. As the phones say it.
 */
export function attachmentSummary(files: File[]): string | undefined {
  if (!files.length) return undefined;
  const kinds = new Set(files.map((f) => (f.type.startsWith("image/") ? "photo" : f.type.startsWith("video/") ? "video" : "file")));
  const kind = kinds.size === 1 ? [...kinds][0] : "file";
  return `${files.length.toLocaleString()} ${kind}${files.length === 1 ? "" : "s"} picked`;
}

/** The header and chat list line: "typing…" in a private chat, "Sam is typing…" in a group; "recording audio…" for a voice note. */
export function typingLabel(kind: "private" | "group" | "everyone" | "mine", typists: { name: string; attachments?: string; recording?: boolean }[]): string | undefined {
  if (!typists.length) return undefined;
  if (kind === "private") return typists[0].recording ? "recording audio…" : (typists[0].attachments ?? "typing…");
  const [a, b] = typists.map((t) => t.name);
  if (typists.length === 1) return `${a} is ${typists[0].recording ? "recording audio" : "typing"}…`;
  if (typists.length === 2) return `${a} and ${b} are typing…`;
  return `${typists.length.toLocaleString()} people are typing…`;
}

/**
 * Who's typing where, as last heard: chat id → device id → what they've shared of it. Kept outside React so each
 * letter of someone's live draft redraws only the draft shown in their chat. Someone starting or stopping, or their
 * picked files changing, is told to `useTyping` too, which the chat list and the header read.
 */
let typing: Record<string, Record<string, Typist>> = {};
const lettered = new Set<() => void>();
const told = new Set<() => void>();
let expiry: ReturnType<typeof setTimeout> | undefined;

function changed(loud: boolean) {
  for (const l of lettered) l();
  if (loud) for (const l of told) l();
}

/** Drops those not heard from in time, then waits for the next to go. */
function expire() {
  clearTimeout(expiry);
  expiry = undefined;
  const now = Date.now();
  let next = Infinity;
  let gone = false;
  for (const [chatId, chat] of Object.entries(typing)) {
    for (const [deviceId, t] of Object.entries(chat)) {
      if (t.until > now) next = Math.min(next, t.until);
      else {
        typing = withTypist(typing, chatId, deviceId, undefined);
        gone = true;
      }
    }
  }
  if (gone) changed(true);
  if (next < Infinity) expiry = setTimeout(expire, next - now);
}

/** `typing` with one typist set, or removed when undefined. */
function withTypist(all: typeof typing, chatId: string, deviceId: string, typist: Typist | undefined): typeof typing {
  const chat = { ...all[chatId] };
  if (typist) chat[deviceId] = typist;
  else delete chat[deviceId];
  const next = { ...all, [chatId]: chat };
  if (!Object.keys(chat).length) delete next[chatId];
  return next;
}

export const typingStore = {
  /** What a device shared of its typing in a chat; undefined when it stopped (or sent it). */
  set(chatId: string, deviceId: string, typist: Typist | undefined) {
    const was = typing[chatId]?.[deviceId];
    if (!was && !typist) return;
    typing = withTypist(typing, chatId, deviceId, typist);
    // Only more letters of the same draft is quiet: the list and the header read the same either way.
    changed(!was || !typist || !!was.draft !== !!typist.draft || was.attachments !== typist.attachments || !!was.recording !== !!typist.recording);
    if (typist && expiry === undefined) expiry = setTimeout(expire, typist.until - Date.now());
  },
  /** Nobody: the connection went, or came back with nobody typing yet. */
  clear() {
    if (!Object.keys(typing).length) return;
    typing = {};
    changed(true);
  },
};

const onLettered = (l: () => void) => (lettered.add(l), () => void lettered.delete(l));
const onTold = (l: () => void) => (told.add(l), () => void told.delete(l));
const EMPTY: typeof typing = {};
/** Everyone typing in every chat, redrawn when someone starts or stops, not for each letter. */
export const useTyping = () => useSyncExternalStore(onTold, () => typing, () => EMPTY);

const NOBODY: [string, Typist][] = [];
/** Those typing in these chats with what they've typed so far, redrawn letter by letter. Undefined chats: nobody. */
export function useTypistsIn(chatIds: string[] | undefined): [string, Typist][] {
  const key = chatIds?.join(" ") ?? "";
  const last = useRef(NOBODY);
  const read = useCallback(() => {
    const next = key ? key.split(" ").flatMap((c) => Object.entries(typing[c] ?? {})) : NOBODY;
    const was = last.current;
    if (next.length === was.length && next.every(([id, t], i) => id === was[i]![0] && t === was[i]![1])) return was;
    return (last.current = next);
  }, [key]);
  return useSyncExternalStore(onLettered, read, () => NOBODY);
}

/** Sends quietly: a dropped word about typing doesn't hurt. */
function sendOn(socketRef: RefObject<WebSocket | null>, message: ClientMessage) {
  const socket = socketRef.current;
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

/** Whether this device has Live typing on, following the switch in Settings. */
function useLiveTyping(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const update = () => setOn(liveTyping());
    update();
    window.addEventListener(LIVE_TYPING_EVENT, update);
    return () => window.removeEventListener(LIVE_TYPING_EVENT, update);
  }, []);
  return on;
}

/** The draft's end, as much as goes: never starting on the second half of an emoji. */
function lastOf(text: string) {
  const end = text.slice(-MAX_LIVE_DRAFT);
  const first = end.charCodeAt(0);
  return first >= 0xdc00 && first <= 0xdfff ? end.slice(1) : end;
}

/**
 * Tells the host while this device types in the open chat: when the text or picked files change (not merely on
 * opening a chat with an old draft), and "stopped" once the box is empty or the chat is left. With Live typing on,
 * the draft goes too. Returns whether Live typing is on, for the hello.
 */
export function useTypingSender(socketRef: RefObject<WebSocket | null>, chatId: string | undefined, text: string, files: File[]): boolean {
  const live = useLiveTyping();
  const attachments = attachmentSummary(files);
  const last = useRef<{ chatId: string; at: number; typing: boolean }>(undefined);
  /** The chat the current text belongs to: the first text seen in a chat is its old draft, not typing. */
  const seen = useRef<string>(undefined);

  useEffect(() => {
    sendOn(socketRef, { type: "liveTyping", on: live });
  }, [socketRef, live]);

  useEffect(() => {
    if (!chatId) return;
    if (seen.current !== chatId) {
      seen.current = chatId;
      return;
    }
    const typing = !!(text.trim() || attachments);
    const flush = () => {
      sendOn(socketRef, 
        typing
          ? { type: "typing", chatId, typing: true, ...(live && { draft: lastOf(text), ...(attachments && { attachments }) }) }
          : { type: "typing", chatId, typing: false },
      );
      last.current = { chatId, at: Date.now(), typing };
    };
    const prev = last.current?.chatId === chatId ? last.current : undefined;
    if (!typing) {
      if (prev?.typing) flush();
      return;
    }
    // "typing…" alone is throttled, but the latest state always goes out.
    const wait = prev?.typing && !live ? Math.max(0, prev.at + TYPING_EVERY_MS - Date.now()) : 0;
    const timer = setTimeout(flush, wait);
    return () => clearTimeout(timer);
  }, [socketRef, chatId, text, attachments, live]);

  // Leaving a chat (or the page) stops typing there.
  useEffect(
    () => () => {
      if (chatId && last.current?.chatId === chatId && last.current.typing) {
        sendOn(socketRef, { type: "typing", chatId, typing: false });
        last.current = undefined;
      }
    },
    [socketRef, chatId],
  );

  return live;
}
