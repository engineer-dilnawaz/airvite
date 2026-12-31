// The guest's chats, remembered in this site's localStorage so /g with no link (a bookmark, the Home Screen) can hop
// to them again. Each entry keeps the whole link (h, i, k, g): `k` is the invite's secret key, so it stays in this
// https origin's storage only, never in a URL query and never sent to the server. One entry per host (`g`), newest
// invite wins, newest first, at most MAX_CHATS.
import { hopOf } from "./guest-hop";

export const CHATS_KEY = "airvite.guestChats";
export const MAX_CHATS = 20;

export type SavedChat = { g: string; h: string; i: string; k: string; name: string; lastOpened: number };

/** The chat a guest link is for, or null when the link isn't a valid one. `n` (optional) is the host's name. */
export function chatOf(hash: string, now: number): SavedChat | null {
  if (!hopOf(hash)) return null;
  const at = new URLSearchParams(hash.replace(/^#/, ""));
  const h = at.get("h")!;
  const name = (at.get("n") ?? "").trim().slice(0, 60) || `Chat on ${h}`;
  return { g: at.get("g")!, h, i: at.get("i")!, k: at.get("k")!, name, lastOpened: now };
}

/** The link that hops to a saved chat again, exactly as its QR did. */
export function hashOf(chat: SavedChat): string {
  const at = new URLSearchParams({ h: chat.h, i: chat.i, k: chat.k, g: chat.g, n: chat.name });
  return `#${at.toString()}`;
}

/** The list with `chat` saved: same host replaced, newest first, capped. */
export function saveChat(list: SavedChat[], chat: SavedChat): SavedChat[] {
  return [chat, ...list.filter((c) => c.g !== chat.g)].sort((a, b) => b.lastOpened - a.lastOpened).slice(0, MAX_CHATS);
}

export function removeChat(list: SavedChat[], g: string): SavedChat[] {
  return list.filter((c) => c.g !== g);
}

/** The stored list, keeping only well-formed entries whose link still checks out. */
export function parseChats(raw: string | null): SavedChat[] {
  try {
    const data: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(data)) return [];
    return data
      .filter((c): c is SavedChat => !!c && typeof c === "object" && typeof c.name === "string" && typeof c.lastOpened === "number" && !!hopOf(hashOf(c)))
      .sort((a, b) => b.lastOpened - a.lastOpened)
      .slice(0, MAX_CHATS);
  } catch {
    return [];
  }
}

/** localStorage, or nothing (private mode, blocked storage): every access goes through these. */
export function readChats(): SavedChat[] {
  try {
    return parseChats(localStorage.getItem(CHATS_KEY));
  } catch {
    return [];
  }
}
export function writeChats(list: SavedChat[]): void {
  try {
    localStorage.setItem(CHATS_KEY, JSON.stringify(list));
  } catch {
    // Storage unavailable: the chat just isn't remembered.
  }
}
