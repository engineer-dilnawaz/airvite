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

/** `name`, or `name (2)`, `name (3)`… before its extension when taken. `taken` holds lowercased names; the one returned is added. */
export function uniqueName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
  taken.add(candidate.toLowerCase());
  return candidate;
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

/** One file to save: its name and where its original bytes are. */
export interface SaveFile {
  name: string;
  url: string;
  size: number;
}

/** A save that stopped part-way: which file, and why. What was saved before it stays. */
export class SaveError extends Error {
  constructor(
    readonly file: string,
    readonly cause: unknown,
  ) {
    super(`Couldn't save ${file}`);
  }
}

/**
 * Streams each file into `dir` (inside a new or existing `folder` there, if given) straight from the host
 * to disk, never whole in memory. Names already there get " (2)", never overwritten. A file that fails
 * part-way is removed, so no half-written file is left looking complete.
 */
export async function saveToDirectory(
  dir: FileSystemDirectoryHandle,
  files: SaveFile[],
  folder: string | undefined,
  signal: AbortSignal,
  onBytes: (bytes: number) => void,
): Promise<void> {
  const target = folder ? await dir.getDirectoryHandle(folder, { create: true }) : dir;
  const taken = new Set<string>();
  for await (const name of (target as DirectoryWithKeys).keys()) taken.add(name.toLowerCase());
  for (const file of files) {
    const name = uniqueName(file.name, taken);
    try {
      const response = await fetch(file.url, { signal });
      if (!response.ok || !response.body) throw new Error(`The host answered ${response.status}`);
      const writable = await (await target.getFileHandle(name, { create: true })).createWritable();
      await response.body.pipeThrough(counter(onBytes)).pipeTo(writable, { signal });
    } catch (error) {
      await target.removeEntry(name).catch(() => {});
      throw new SaveError(file.name, error);
    }
  }
}

/** Saves one download (a zip) to a file the user picked, streamed the same way. */
export async function saveToFile(file: FileSystemFileHandle, url: string, signal: AbortSignal, onBytes: (bytes: number) => void): Promise<void> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`The host answered ${response.status}`);
  await response.body.pipeThrough(counter(onBytes)).pipeTo(await file.createWritable(), { signal });
}

/** Passes bytes through, telling `onBytes` how many each time. */
const counter = (onBytes: (bytes: number) => void) =>
  new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      onBytes(chunk.byteLength);
      controller.enqueue(chunk);
    },
  });

/** Not yet in TypeScript's DOM types. */
type DirectoryWithKeys = FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
