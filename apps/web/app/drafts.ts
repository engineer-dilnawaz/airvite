/**
 * Drafts: what's typed in each chat and not sent, and the files picked there with Copy or Stream, kept when you leave
 * the chat and when AirVite closes. The words live in localStorage; the files in IndexedDB, as far as they fit.
 */

import { useSyncExternalStore } from "react";

const TEXT_KEY = "landrop.drafts";
const DB_NAME = "landrop.drafts";
const TRAYS = "trays";
/** Picked files bigger than this together aren't kept past closing: they stay while the window is open, the words always. */
export const MAX_KEPT_TRAY_BYTES = 512 * 1024 * 1024;

/** A picked file, and whether it streams (true), uploads (false) or does what Settings say (undefined). */
export interface KeptPick {
  file: File;
  stream?: boolean;
}

export function loadTextDrafts(): Record<string, string> {
  try {
    const kept = JSON.parse(localStorage.getItem(TEXT_KEY) ?? "null") as Record<string, string> | null;
    return kept && typeof kept === "object" ? kept : {};
  } catch {
    return {};
  }
}

/** Keeps the non-blank drafts; `except` keeps what was stored for that chat (a message being edited isn't a draft). */
export function saveTextDrafts(drafts: Record<string, string>, except?: string) {
  try {
    const before = except ? loadTextDrafts() : {};
    const kept = Object.fromEntries(Object.entries(drafts).filter(([id, text]) => id !== except && text.trim()));
    if (except && before[except]) kept[except] = before[except];
    if (Object.keys(kept).length) localStorage.setItem(TEXT_KEY, JSON.stringify(kept));
    else localStorage.removeItem(TEXT_KEY);
  } catch {
    // Storage unavailable or full: the drafts stay while the window is open.
  }
}

/**
 * The words of every chat's draft, kept outside React so typing redraws only the message box: a key press is a quiet
 * change, which only `useDraft` hears. Any other change (sent, cleared, words added from elsewhere) is told to
 * `useDrafts` too, which the rest of the app reads, e.g. for the chat list. Saved a moment after each change.
 */
let drafts: Record<string, string> | undefined;
/** When each chat's draft was last changed, for the chat list's order (newest draft first); kept beside the words. */
const AT_KEY = "landrop.drafts.at";
let times: Record<string, number> | undefined;
const typed = new Set<() => void>();
const told = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** The chat whose message is being edited: its words aren't a draft, so they aren't saved. */
let editingChat: string | undefined;

const current = () => (drafts ??= typeof window === "undefined" ? {} : loadTextDrafts());
const timesNow = (): Record<string, number> => {
  if (times) return times;
  try {
    const kept = JSON.parse(typeof window === "undefined" ? "null" : (localStorage.getItem(AT_KEY) ?? "null")) as Record<string, number> | null;
    times = kept && typeof kept === "object" ? kept : {};
  } catch {
    times = {};
  }
  return times;
};
const save = () => {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  saveTextDrafts(current(), editingChat);
  try {
    const d = current();
    const kept = Object.fromEntries(Object.entries(timesNow()).filter(([id]) => d[id]?.trim()));
    if (Object.keys(kept).length) localStorage.setItem(AT_KEY, JSON.stringify(kept));
    else localStorage.removeItem(AT_KEY);
  } catch {
    // Storage unavailable or full: the order holds while the window is open.
  }
};

export const draftStore = {
  all: current,
  /** One chat's words; `quiet` while typing in it, so only its message box redraws. */
  set(chatId: string, text: string, quiet = false) {
    draftStore.update((d) => ({ ...d, [chatId]: text }), quiet);
  },
  /** When a chat's draft was last changed; undefined without one, or for one kept before times were. */
  at: (chatId: string): number | undefined => timesNow()[chatId],
  update(change: (d: Record<string, string>) => Record<string, string>, quiet = false) {
    const before = current();
    drafts = change(before);
    const at = timesNow();
    for (const id of new Set([...Object.keys(before), ...Object.keys(drafts)])) {
      const words = drafts[id]?.trim();
      if (words === (before[id]?.trim() ?? undefined) || (!words && !before[id]?.trim())) continue;
      if (words) at[id] = Date.now();
      else delete at[id];
    }
    for (const l of typed) l();
    if (!quiet) for (const l of told) l();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 400);
  },
  /** A message being edited in `chatId`, or none: kept drafts are written again either way. */
  editing(chatId: string | undefined) {
    editingChat = chatId;
    save();
  },
};

if (typeof window !== "undefined") window.addEventListener("pagehide", () => saveTimer !== undefined && save());

const NO_DRAFTS: Record<string, string> = {};
const onTyped = (l: () => void) => (typed.add(l), () => void typed.delete(l));
const onTold = (l: () => void) => (told.add(l), () => void told.delete(l));
/** One chat's draft, as it's typed. */
export const useDraft = (chatId: string) => useSyncExternalStore(onTyped, () => current()[chatId] ?? "", () => "");
/** Every chat's drafts, redrawn for changes other than typing. */
export const useDrafts = () => useSyncExternalStore(onTold, current, () => NO_DRAFTS);

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(TRAYS);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Writes to the kept files, done once the write is. */
async function writeTrays(run: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TRAYS, "readwrite");
      run(tx.objectStore(TRAYS));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** Every chat's kept files, by chat id; nothing if storage can't be read. */
export async function loadTrays(): Promise<Record<string, KeptPick[]>> {
  try {
    const trays: Record<string, KeptPick[]> = {};
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(TRAYS, "readonly");
        const req = tx.objectStore(TRAYS).openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          if (Array.isArray(cursor.value) && cursor.value.length) trays[String(cursor.key)] = cursor.value as KeptPick[];
          cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
    return trays;
  } catch {
    return {};
  }
}

/** Keeps a chat's picked files, or forgets them when there are none or they're too big to keep; failures stay quiet. */
export async function saveTray(chatId: string, picks: KeptPick[]) {
  const keep = picks.length > 0 && picks.reduce((sum, p) => sum + p.file.size, 0) <= MAX_KEPT_TRAY_BYTES;
  try {
    await writeTrays((store) => (keep ? store.put(picks, chatId) : store.delete(chatId)));
  } catch {
    // Full, or private browsing: the files stay while the window is open, and the words are kept regardless.
    await writeTrays((store) => store.delete(chatId)).catch(() => {});
  }
}

/** A chat's picked files as its row in the chat list says them: "Photo", "3 videos", a name, "4 items". */
export function trayLabel(files: File[]): string | undefined {
  const n = files.length;
  if (!n) return undefined;
  if (files.every((f) => f.type.startsWith("image/"))) return n === 1 ? "Photo" : `${n.toLocaleString()} photos`;
  if (files.every((f) => f.type.startsWith("video/"))) return n === 1 ? "Video" : `${n.toLocaleString()} videos`;
  return n === 1 ? files[0].name : `${n.toLocaleString()} items`;
}
