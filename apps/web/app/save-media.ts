import { MAX_ZIP_ITEMS, isAvailable, type Message } from "@landrop/protocol";

/** How several files are saved: loose or in one folder, and whether as one zip. */
export interface SaveChoice {
  layout: "files" | "folder";
  zip: boolean;
}

const CHOICE_KEY = "landrop.save";

/**
 * Last time's choice on this device. The first time: separate files, zipped only in a browser, where each file
 * would otherwise be its own download (the LANDrop app saves them straight into Downloads).
 */
export function loadChoice(inApp: boolean): SaveChoice {
  try {
    const kept = JSON.parse(localStorage.getItem(CHOICE_KEY) ?? "null") as SaveChoice | null;
    if (kept && (kept.layout === "files" || kept.layout === "folder") && typeof kept.zip === "boolean") return kept;
  } catch {
    // Unreadable: start over.
  }
  return { layout: "files", zip: !inApp };
}

export function saveChoice(choice: SaveChoice) {
  try {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {
    // Private browsing: asked again next time.
  }
}

const dayOf = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** "Sam · 4 Dec 2026" when one person sent them all on one day, else "LANDrop · <the newest one's day>". */
export function folderNameFor(messages: Message[], nameOf: (id: string | undefined, fallback: string) => string): string {
  const newest = Math.max(...messages.map((m) => m.createdAt));
  const first = messages[0]!;
  const oneSender = messages.every((m) => m.senderId === first.senderId);
  const oneDay = messages.every((m) => dayOf(m.createdAt) === dayOf(first.createdAt));
  // A device's name can hold characters a folder name can't.
  const who = oneSender && oneDay ? nameOf(first.senderId, first.senderName).replace(/[\\/:]/g, "_") : "LANDrop";
  return `${who} · ${dayOf(newest)}`;
}

/**
 * The files that can be saved now; how many others (still sending, offline, failed) can't; and how many are
 * shared folders, which are saved from their own bubble instead.
 */
export function pickSavable(messages: Message[]): { savable: Message[]; unavailable: number; folders: number } {
  const files = messages.filter((m) => m.attachment && !m.attachment.folder);
  const savable = files.filter((m) => isAvailable(m.attachment!));
  return { savable, unavailable: files.length - savable.length, folders: messages.filter((m) => m.attachment?.folder).length };
}

/** More than one zip link can name. */
export const zipTooBig = (count: number) => count > MAX_ZIP_ITEMS;
