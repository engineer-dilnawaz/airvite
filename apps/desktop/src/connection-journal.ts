import { dayOf, formatLine, type JournalEntry } from "@landrop/lan-server/journal";

/**
 * Uploads the connection journal (lan-server journal.ts) to the website, which appends it to this computer's file
 * for the day in the dev-issues branch (apps/site/app/api/devconnections). During the beta every install sends it;
 * the owner adds consent before the store launch.
 */

/** The website takes this many lines an upload. */
export const MAX_UPLOAD_LINES = 2_000;
/** And of one upload's text at most, far under what the website and GitHub take, so an upload always lands. */
export const MAX_UPLOAD_BYTES = 400_000;
/** And this many uploads an hour from one device: past it, it answers 429. */
export const MAX_UPLOADS_PER_HOUR = 30;
/**
 * What one computer sends in a day at most: high on purpose, since when things go wrong every line is needed; the
 * website starts a new part file every ~900 KB. Past it, the rest waits for tomorrow.
 */
export const MAX_BYTES_PER_DAY = 10_000_000;
/** While there are new lines, they go this often. */
export const UPLOAD_EVERY_MS = 15 * 60_000;
/** After a drop, a failed delivery or a Restore: this soon, however many come together. */
export const UPLOAD_SOON_MS = 60_000;

export interface Batch {
  day: string;
  lines: string[];
  /** The last line's seq: everything up to it counts as sent once this goes. */
  lastSeq: number;
}

/** What goes next: the oldest day's pending lines, at most MAX_UPLOAD_LINES of them. Undefined when nothing waits. */
export function nextBatch(pending: JournalEntry[]): Batch | undefined {
  const first = pending[0];
  if (!first) return undefined;
  const day = dayOf(first.at);
  const same: JournalEntry[] = [];
  let bytes = 0;
  for (const e of pending) {
    bytes += e.text.length + 20;
    if (dayOf(e.at) !== day || same.length === MAX_UPLOAD_LINES || (bytes > MAX_UPLOAD_BYTES && same.length > 0)) break;
    same.push(e);
  }
  return { day, lines: same.map(formatLine), lastSeq: same[same.length - 1]!.seq };
}

/**
 * What an answer means: sent (advance), refused for what it is (400: drop it, or it would be refused forever), or
 * later (429 too many this hour, 503 not set up yet, anything else, or no answer): kept for the next try.
 */
export const outcomeOf = (status: number | undefined): "sent" | "drop" | "later" =>
  status !== undefined && status >= 200 && status < 300 ? "sent" : status === 400 ? "drop" : "later";

/** Whether another upload fits in this hour, given when the last ones went. */
export const roomThisHour = (sentAt: number[], now: number) => sentAt.filter((t) => now - t < 3_600_000).length < MAX_UPLOADS_PER_HOUR;

export interface DeviceInfo {
  id: string;
  name: string;
  platform: "mac" | "windows";
  model?: string;
  os?: string;
  app?: string;
  network?: string;
}

export interface UploaderOptions {
  url: string;
  journal: { pending(): JournalEntry[]; markSent(seq: number): void; onNote(listener: (urgent: boolean) => void): () => void };
  device: () => DeviceInfo | undefined;
  /** POSTs JSON; the answer's status, or undefined when there was none. */
  post?: (url: string, body: unknown) => Promise<number | undefined>;
  now?: () => number;
  /** For tests: a smaller day. */
  maxBytesPerDay?: number;
}

const defaultPost = async (url: string, body: unknown): Promise<number | undefined> => {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    return res.status;
  } catch {
    return undefined;
  }
};

/**
 * Sends what's new every UPLOAD_EVERY_MS while there's something, and UPLOAD_SOON_MS after an urgent line. A day's
 * lines go apart from the next day's; a 429 or 503 (or no internet) keeps them for later; never more than
 * MAX_UPLOADS_PER_HOUR an hour nor maxBytesPerDay a day. Never throws.
 */
export function journalUploader({ url, journal, device, post = defaultPost, now = Date.now, maxBytesPerDay = MAX_BYTES_PER_DAY }: UploaderOptions) {
  const sentAt: number[] = [];
  /** Bytes sent today, by day. */
  let today = { day: "", bytes: 0 };
  let running: Promise<void> | undefined;
  let soon: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  /** Sends batch after batch until nothing waits, the hour is full, or the website says later. */
  const run = (): Promise<void> =>
    (running ??= (async () => {
      // Past the first turn, so the `finally` below never runs before `running` is set.
      await Promise.resolve();
      try {
        for (;;) {
          if (stopped) return;
          const batch = nextBatch(journal.pending());
          const who = device();
          if (!batch || !who) return;
          const at = now();
          if (!roomThisHour(sentAt, at)) return;
          const body = { device: who, day: batch.day, lines: batch.lines };
          const size = JSON.stringify(body).length;
          if (today.day !== dayOf(at)) today = { day: dayOf(at), bytes: 0 };
          if (today.bytes + size > maxBytesPerDay) return;
          sentAt.push(at);
          while (sentAt.length && at - sentAt[0]! >= 3_600_000) sentAt.shift();
          const outcome = outcomeOf(await post(url, body));
          if (outcome === "later") return;
          // Only what landed counts toward the day, so failures never use it up.
          if (outcome === "sent") today.bytes += size;
          journal.markSent(batch.lastSeq);
        }
      } catch {
        // Tried again at the next turn.
      } finally {
        running = undefined;
      }
    })());

  const every = setInterval(() => void run(), UPLOAD_EVERY_MS);
  every.unref?.();
  const stopListening = journal.onNote((urgent) => {
    if (!urgent || soon || stopped) return;
    soon = setTimeout(() => {
      soon = undefined;
      void run();
    }, UPLOAD_SOON_MS);
    soon.unref?.();
  });

  return {
    run,
    stop() {
      stopped = true;
      clearInterval(every);
      clearTimeout(soon);
      stopListening();
    },
  };
}
