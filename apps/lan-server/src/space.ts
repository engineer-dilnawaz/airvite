import { statfs } from "node:fs/promises";
import { HttpError } from "./chat.js";

/**
 * Room kept free on this computer's disk, whatever comes in: a file that would leave less is refused before a byte of
 * it is written. The history saves into it (a message, a journal for each save), so a disk filled by a big file never
 * leaves the chats unable to save, and the system itself still has room to run.
 */
export const SPACE_MARGIN_BYTES = 200 * 1024 * 1024;

/** What a refused file's sender is told, and what the laptop's own window shows. */
export const NO_ROOM = "There's no room for it on this computer. Free up some space there, then send it again.";

/** The disk's free space where `dir` is, as this app may use it; undefined when the system won't say. Swapped in tests. */
export const space = {
  async free(dir: string): Promise<number | undefined> {
    try {
      const s = await statfs(dir);
      return s.bavail * s.bsize;
    } catch {
      return undefined;
    }
  },
};

/**
 * Throws 507 Insufficient Storage when `bytes` more in `dir` would leave less than the margin. A disk that won't say
 * how full it is lets the file through: the writes themselves still fail safely, into a part file kept apart.
 */
export async function ensureRoom(dir: string, bytes: number): Promise<void> {
  const free = await space.free(dir);
  if (free !== undefined && free - Math.max(0, bytes) < SPACE_MARGIN_BYTES) {
    noRoom(dir, bytes);
    throw new HttpError(507, NO_ROOM);
  }
}

const ROOM_CHECK_MS = 60_000;

/**
 * Whether the disk is too full to take more, for the laptop's window to say so until there's room: set when a file is
 * refused or a save fails for want of room, and looked at each minute after. It clears once the smallest file refused
 * since fits, and what waited comes on its own, as its sender tries again. `onChange` is the host app's.
 */
export const room = {
  full: false,
  onChange: undefined as ((full: boolean) => void) | undefined,
  needed: Infinity,
  timer: undefined as ReturnType<typeof setInterval> | undefined,
};

/** A file of `bytes` was refused, or a save failed (0), for want of room in `dir`. */
export function noRoom(dir: string, bytes = 0): void {
  room.needed = Math.min(room.needed, Math.max(0, bytes));
  if (room.full) return;
  room.full = true;
  room.onChange?.(true);
  room.timer = setInterval(() => void roomAgain(dir), ROOM_CHECK_MS);
  room.timer.unref();
}

/** Clears the full state once the smallest file refused fits; exported for tests. */
export async function roomAgain(dir: string): Promise<void> {
  const free = await space.free(dir);
  if (!room.full || free === undefined || free - room.needed < SPACE_MARGIN_BYTES) return;
  clearInterval(room.timer);
  room.full = false;
  room.needed = Infinity;
  room.onChange?.(false);
}
