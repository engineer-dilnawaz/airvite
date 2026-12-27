/** A file that counts toward the storage limit, as eviction weighs it. */
export interface CountedFile {
  id: string;
  size: number;
  /** When it was stored here: the oldest go first. */
  receivedAt: number;
  /** Never removed: a pinned message's file, or one being sent to someone right now. */
  protected?: boolean;
}

/** The files to remove, oldest first, or that the incoming file is bigger than the whole limit and isn't kept. */
export type Eviction = { remove: string[] } | { tooBig: true };

/**
 * What to remove so `incoming` more bytes fit within `cap` (0 is no limit): the oldest unprotected files first, as
 * few as it takes. When even removing every unprotected file isn't enough (pinned ones fill the limit), all of those
 * go and the new file is kept anyway: going over beats losing what someone pinned.
 */
export function planEviction(files: readonly CountedFile[], incoming: number, cap: number): Eviction {
  if (cap <= 0) return { remove: [] };
  if (incoming > cap) return { tooBig: true };
  const total = files.reduce((n, f) => n + f.size, 0) + incoming;
  return { remove: oldestToRemove([...files].sort((a, b) => a.receivedAt - b.receivedAt), total, cap).map((f) => f.id) };
}

/**
 * The files of `oldest` (oldest first) to remove so `total` bytes come within `cap`: the oldest unprotected, as few as
 * it takes. Read only as far as that, so a store can hand them over a few at a time; none at all when within it.
 */
export function oldestToRemove<T extends CountedFile>(oldest: Iterable<T>, total: number, cap: number): T[] {
  const remove: T[] = [];
  if (total <= cap) return remove;
  for (const f of oldest) {
    if (f.protected) continue;
    remove.push(f);
    total -= f.size;
    if (total <= cap) break;
  }
  return remove;
}
