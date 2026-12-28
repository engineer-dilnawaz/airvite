// Opened copies of the phone's files as blob: addresses for the guest page. The phone serves them only sealed, so
// nothing can point at them directly: each is read and opened here when first asked for, while the page draws what it
// has, and told about when it's ready. Kept within a memory budget, the least recently asked for let go first.

type Entry = { url?: string; size: number; used: number; failedAt?: number; progress: number };

/** A failed read is tried again when asked for after this long (the phone may have been out of reach). */
const RETRY_MS = 15_000;
/** Reads running at once. */
const AT_ONCE = 3;
/** Asked for this recently, it's on screen: never let go to make room. */
const IN_USE_MS = 5_000;

export function blobCache(budget: number, onChange: () => void) {
  const entries = new Map<string, Entry>();
  const waiting: Array<() => Promise<void>> = [];
  let running = 0;
  let told = 0;
  /** Open full screen now (a viewer, a player): never let go, as it may still be reading from its address. */
  let pinned = new Set<string>();

  // Many land at once (a screen of thumbnails): the page redraws once for them.
  const tell = () => {
    if (told) return;
    told = window.setTimeout(() => {
      told = 0;
      onChange();
    }, 50);
  };
  const pump = () => {
    while (running < AT_ONCE && waiting.length) {
      // Newest asks first: what's on screen now, not what was scrolled past.
      const run = waiting.pop()!;
      running++;
      void run().finally(() => {
        running--;
        pump();
      });
    }
  };
  /** Over budget: the least recently asked for go, except what's on screen or open, and `keep`. */
  const trim = (keep: string) => {
    let total = 0;
    for (const e of entries.values()) if (e.url) total += e.size;
    const old = [...entries].filter(([k, e]) => e.url && k !== keep && !pinned.has(k) && Date.now() - e.used > IN_USE_MS).sort((a, b) => a[1].used - b[1].used);
    for (const [k, e] of old) {
      if (total <= budget) break;
      URL.revokeObjectURL(e.url!);
      entries.delete(k);
      total -= e.size;
    }
  };

  return {
    /** Its address when it's here; else it's read (unless `start` is false) and undefined meanwhile. */
    get(key: string, load: (onProgress: (bytes: number) => void) => Promise<Blob>, start = true): string | undefined {
      let e = entries.get(key);
      if (e) {
        e.used = Date.now();
        if (e.url || e.failedAt === undefined || Date.now() - e.failedAt < RETRY_MS) return e.url;
      }
      if (!start) return undefined;
      const entry: Entry = e ?? { size: 0, used: Date.now(), progress: 0 };
      entry.failedAt = undefined;
      entries.set(key, entry);
      e = entry;
      waiting.push(async () => {
        if (entries.get(key) !== entry) return;
        try {
          const blob = await load((bytes) => {
            entry.progress = bytes;
            tell();
          });
          if (entries.get(key) !== entry) return;
          entry.url = URL.createObjectURL(blob);
          entry.size = blob.size;
          trim(key);
        } catch {
          entry.failedAt = Date.now();
        }
        tell();
      });
      pump();
      return undefined;
    },
    /** It was read and failed (not found, or the phone is out of reach), lately. */
    failed: (key: string) => entries.get(key)?.failedAt !== undefined,
    pin(keys: Array<string | undefined>) {
      pinned = new Set(keys.filter((k): k is string => !!k));
    },
    /** Bytes opened so far of one being read. */
    progress: (key: string) => entries.get(key)?.progress ?? 0,
  };
}
