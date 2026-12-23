import { useEffect, useRef, useState, type RefObject } from "react";
import { MAX_LIVE_DRAFT, type ClientMessage } from "@landrop/protocol";
import { LIVE_TYPING_EVENT, liveTyping } from "./settings";

/** Someone typing in a chat, as last heard. Gone once `until` passes without news, so a phone that slept never sticks. */
export interface Typist {
  draft?: string;
  attachments?: string;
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

/** The header and chat list line: "typing…" in a private chat, "Sam is typing…" in a group. */
export function typingLabel(kind: "private" | "group" | "everyone" | "mine", typists: { name: string; attachments?: string }[]): string | undefined {
  if (!typists.length) return undefined;
  if (kind === "private") return typists[0].attachments ?? "typing…";
  const [a, b] = typists.map((t) => t.name);
  if (typists.length === 1) return `${a} is typing…`;
  if (typists.length === 2) return `${a} and ${b} are typing…`;
  return `${typists.length.toLocaleString()} people are typing…`;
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
