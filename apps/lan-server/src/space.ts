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
  if (free !== undefined && free - Math.max(0, bytes) < SPACE_MARGIN_BYTES) throw new HttpError(507, NO_ROOM);
}
