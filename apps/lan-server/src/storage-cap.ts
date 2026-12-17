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
  let total = files.reduce((n, f) => n + f.size, 0) + incoming;
  const remove: string[] = [];
  const oldestFirst = files.filter((f) => !f.protected).sort((a, b) => a.receivedAt - b.receivedAt);
  for (const f of oldestFirst) {
    if (total <= cap) break;
    remove.push(f.id);
    total -= f.size;
  }
  return { remove };
}
