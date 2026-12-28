/** How many files Remove old files takes at a time: each slice is a short read and write, so nothing waits on it. */
export const CLEAN_SLICE = 100;

/**
 * Remove old files: takes what `due` says is due, a slice at a time, letting everything else run between slices,
 * until none is left. `due` reads only what's due, oldest first, so a run costs the same however long the history.
 * Stops if a slice comes back unchanged, rather than going round forever. Returns how many went. As the phone's
 * cleanOldFiles (StorageUse.kt).
 */
export async function cleanInSlices(due: (limit: number) => string[], remove: (ids: string[]) => Promise<void>): Promise<number> {
  let gone = 0;
  let last: string[] = [];
  for (;;) {
    const ids = due(CLEAN_SLICE);
    if (!ids.length || (ids.length === last.length && ids.every((id, i) => id === last[i]))) return gone;
    await remove(ids);
    gone += ids.length;
    if (ids.length < CLEAN_SLICE) return gone;
    last = ids;
    await new Promise((resolve) => setImmediate(resolve));
  }
}
