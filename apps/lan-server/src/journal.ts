import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The connection journal: a small rolling record of how this computer found (or lost) the others, its own network
 * and address changes, failed deliveries, guests coming and going, and Restore connection runs. During the beta every
 * install uploads it (apps/desktop connection-journal.ts) so "two devices lost each other" can be read from both
 * sides; before the store launch this becomes consent-based. Kept on disk under the data folder's root (not one
 * network's), bounded, written in the background; nothing here ever throws into the app.
 */

/** Lines already uploaded (and local ones) kept at most: the newest this many, and none older than a week. */
export const JOURNAL_MAX_LINES = 20_000;
export const JOURNAL_MAX_AGE_MS = 7 * 86_400_000;
/**
 * Lines not uploaded yet are never trimmed by age or count: only past this many (days offline in a runaway loop),
 * when the oldest go so memory and disk stay safe, and the journal says how many.
 */
export const JOURNAL_MAX_UNSENT = 50_000;
/** Trimmed only once it has grown this much past the last trim, so trimming is rare. */
const TRIM_EVERY = 2_000;
/** One line's text at most: the website takes 2,100 characters a line, time included. */
const MAX_TEXT = 2_000;

export interface JournalEntry {
  seq: number;
  at: number;
  text: string;
  /** Kept on this computer only (screens opened, Developer mode's notes), never uploaded. */
  local?: true;
}

const lineOf = (e: JournalEntry) => `${e.seq}\t${e.at}\t${e.local ? "l" : "u"}\t${e.text}\n`;

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** The day a line belongs to, in this computer's local time: YYYY-MM-DD. */
export const dayOf = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** A line as uploaded: `HH:mm:ss.SSS · text`, in local time. */
export const formatLine = ({ at, text }: { at: number; text: string }) => {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)} · ${text}`;
};

/** Who has been named with their id today (day|id), so each is only the first time each day. */
const named = new Set<string>();
/**
 * How a device is named in the journal, as the phones' who(): its display name, with the start of its id the first
 * time it appears each day, so two of the same name stay apart without every line carrying it.
 */
export const peerRef = (name: string | undefined, id: string, now = Date.now()) => {
  const shown = name?.trim() || id.slice(0, 6);
  const key = `${dayOf(now)}|${id}`;
  if (named.has(key)) return shown;
  named.add(key);
  return `${shown} (${id.slice(0, 6)})`;
};

/**
 * Another device's mode (its health's `mode`, a full journal line from a phone or a computer) in the doc's short form:
 * `Wi-Fi "Home", no VPN, data on`. Its address and whatever is off are left out; full modes only go in "mode:" lines.
 */
export function shortMode(full: string): string {
  const out: string[] = [];
  for (const part of full.split(" · ").map((p) => p.trim())) {
    if (/^Wi-Fi/.test(part) && part !== "Wi-Fi off") out.push(part);
    else if (part === "Ethernet" || part === "Ethernet on") out.push("Ethernet");
    else if (part === "VPN off") out.push("no VPN");
    else if (/^VPN on/i.test(part)) out.push("VPN on");
    else if (part === "data on" || part === "data in use") out.push(part);
    else if (part === "hotspot on") out.push("sharing hotspot");
  }
  return out.join(", ") || full;
}

/** A time of day as the journal writes it in a line's text ("last seen 20:21:40"), local time. */
export const clock = (at: number) => formatLine({ at, text: "" }).slice(0, 8);

/** An address as the journal writes it: `192.168.100.5:4545`, without the scheme. */
export const hostPort = (url: string | undefined) => (url ? url.replace(/^https?:\/\//, "").replace(/\/$/, "") : "no address");

/** "41 s", or "2.0 s" under ten seconds. */
export const seconds = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`);

/** "129 MB", "340 KB": a transfer's size in a journal line. */
export function sizeOf(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1_000)} KB`;
  if (bytes < 1_000_000_000) return `${bytes < 10_000_000 ? (bytes / 1_000_000).toFixed(1) : Math.round(bytes / 1_000_000)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

/** How long ago, for "seen 1 min ago". */
export const ago = (ms: number) => (ms < 60_000 ? `${Math.max(0, Math.round(ms / 1000))} s ago` : `${Math.round(ms / 60_000)} min ago`);

/**
 * Restore's line for a device it didn't find, with how each way of finding it went during the run:
 * `restore: Infinix not found (Bonjour ✗, broadcast ✗, bluetooth ✓ seen 1 min ago)`. `bluetooth` only where there is
 * one (the phones); `agoMs` when it was last heard over it.
 */
export function restoreMissLine(name: string, ways: { bonjour: boolean; broadcast: boolean; bluetooth?: { seen: boolean; agoMs?: number } }): string {
  const mark = (ok: boolean) => (ok ? "✓" : "✗");
  const parts = [`Bonjour ${mark(ways.bonjour)}`, `broadcast ${mark(ways.broadcast)}`];
  if (ways.bluetooth) parts.push(`bluetooth ${mark(ways.bluetooth.seen)}${ways.bluetooth.agoMs !== undefined ? ` seen ${ago(ways.bluetooth.agoMs)}` : ""}`);
  return `restore: ${name} not found (${parts.join(", ")})`;
}

/**
 * Counts a transfer (one file, or an album's files) as each file finishes, for one journal line when it's all done,
 * or when the files going have all stopped short: never a line per file or chunk. `key` names one transfer (direction,
 * device, album or file); `short` is the id shown, `label` "to Infinix" / "from Infinix" (asked only when a line is
 * written, so a peer's first-of-the-day id goes on that line).
 */
export class TransferTally {
  private readonly open = new Map<string, { started: number; done: number; bytes: number; retries: number; going: number; failed?: string }>();
  constructor(
    private readonly note: (text: string) => void = (text) => journal(text),
    private readonly now: () => number = Date.now,
  ) {}

  /** A file of it starts going. */
  start(key: string): void {
    const t = this.open.get(key) ?? { started: this.now(), done: 0, bytes: 0, retries: 0, going: 0 };
    t.going++;
    this.open.set(key, t);
  }

  /** A file of it finished (`error` undefined) or stopped short; `total` files in the whole transfer. */
  end(key: string, short: string, label: () => string, total: number, bytes: number, error?: string): void {
    const t = this.open.get(key);
    if (!t) return;
    t.going = Math.max(0, t.going - 1);
    if (error === undefined) {
      t.done++;
      t.bytes += bytes;
    } else {
      t.retries++;
      t.failed = error;
    }
    const took = seconds(this.now() - t.started);
    if (t.done >= total) {
      const retries = t.retries ? ` · ${t.retries} ${t.retries === 1 ? "retry" : "retries"}` : "";
      this.note(`transfer ${short} ${label()}: ${t.done} ${t.done === 1 ? "file" : "files"} · ${sizeOf(t.bytes)}${retries} · ${took}`);
      this.open.delete(key);
    } else if (t.going === 0 && t.failed !== undefined) {
      this.note(`transfer ${short} ${label()} failed after ${t.done}/${total} files · ${took}: ${t.failed}`);
      // Kept: tried again, it carries on counting from here.
      t.failed = undefined;
    }
  }
}

const clean = (text: string) => text.replace(/[\r\n\t]+/g, " ").trim().slice(0, MAX_TEXT);

/**
 * What survives the bounds: every line still waiting to upload (past `sent`, not local), up to JOURNAL_MAX_UNSENT
 * newest; of the rest, the newest JOURNAL_MAX_LINES none older than JOURNAL_MAX_AGE_MS. `dropped`: waiting lines
 * that had to go.
 */
export function bounded(entries: JournalEntry[], now: number, sent: number): { kept: JournalEntry[]; dropped: number } {
  const waits = (e: JournalEntry) => !e.local && e.seq > sent;
  const waiting = entries.filter(waits).length;
  let drop = Math.max(0, waiting - JOURNAL_MAX_UNSENT);
  const dropped = drop;
  let others = entries.length - waiting;
  const kept: JournalEntry[] = [];
  for (const e of entries) {
    if (waits(e)) {
      if (drop > 0) drop--;
      else kept.push(e);
    } else {
      if (others <= JOURNAL_MAX_LINES && now - e.at <= JOURNAL_MAX_AGE_MS) kept.push(e);
      others--;
    }
  }
  return { kept, dropped };
}

export class Journal {
  private entries: JournalEntry[] = [];
  private seq = 0;
  private sent = 0;
  /** Trimmed again once it has this many lines. */
  private trimAt = JOURNAL_MAX_LINES + TRIM_EVERY;
  private dir: string | undefined;
  /** Writes go one after another, in the background. */
  private chain: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<(urgent: boolean) => void>();

  constructor(private readonly now: () => number = Date.now) {}

  private get file() {
    return join(this.dir!, "journal.log");
  }

  /**
   * Starts keeping it under `root`/journal: what's there from before is read back (bounded), and anything noted
   * before this goes after it. Safe to call again with the same folder.
   */
  async open(root: string): Promise<void> {
    const dir = join(root, "journal");
    if (this.dir === dir) return;
    // Noted before it was first opened: kept. Another folder's lines stay with that folder.
    const early = this.dir ? [] : this.entries;
    try {
      await mkdir(dir, { recursive: true });
      const text = await readFile(join(dir, "journal.log"), "utf8").catch(() => "");
      const kept: JournalEntry[] = [];
      for (const line of text.split("\n")) {
        const [seq, at, flag, ...rest] = line.split("\t");
        const entry: JournalEntry = { seq: Number(seq), at: Number(at), text: rest.join(" "), ...(flag === "l" && { local: true as const }) };
        if (Number.isInteger(entry.seq) && entry.seq > 0 && Number.isFinite(entry.at) && entry.text) kept.push(entry);
      }
      this.sent = Number((await readFile(join(dir, "sent"), "utf8").catch(() => "0")).trim()) || 0;
      this.seq = Math.max(this.sent, ...kept.map((e) => e.seq), 0);
      // Noted before it was open: numbered after what was kept.
      const renumbered = early.map((e) => ({ ...e, seq: ++this.seq }));
      this.dir = dir;
      this.entries = [...kept, ...renumbered];
      this.trim();
      this.rewrite();
    } catch {
      // A folder it can't write: it goes on in memory alone.
      this.dir = undefined;
    }
  }

  /**
   * Notes one event. `urgent` (a drop, a failed delivery, a Restore) asks the uploader to send soon; `local` keeps it
   * on this computer only (for issues' logs). Never throws.
   */
  note(text: string, { urgent = false, local = false }: { urgent?: boolean; local?: boolean } = {}): void {
    try {
      const line = clean(text);
      if (!line) return;
      const entry: JournalEntry = { seq: ++this.seq, at: this.now(), text: line, ...(local && { local: true as const }) };
      this.entries.push(entry);
      if (this.entries.length > this.trimAt) {
        this.trim();
        this.rewrite();
      } else if (this.dir) {
        const file = this.file;
        this.chain = this.chain.then(() => appendFile(file, lineOf(entry))).catch(() => {});
      }
      if (!local) for (const listener of this.listeners) listener(urgent);
    } catch {
      // Never into the app.
    }
  }

  /** Called on each line noted, with whether it's urgent; returns how to stop. */
  onNote(listener: (urgent: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Connection lines not uploaded yet, oldest first (old ones past the bounds already gone); local lines never are. */
  pending(): JournalEntry[] {
    return this.entries.filter((e) => e.seq > this.sent && !e.local);
  }

  /** Every line kept, connection and local, as `YYYY-MM-DD HH:mm:ss.SSS · text`: for a Developer mode issue's log. */
  text(): string {
    return this.entries.map((e) => `${dayOf(e.at)} ${formatLine(e)}`).join("\n");
  }

  /** Everything up to `seq` has been uploaded (or given up on): not sent again, after a restart either. */
  markSent(seq: number): void {
    if (seq <= this.sent) return;
    this.sent = seq;
    if (!this.dir) return;
    const file = join(this.dir, "sent");
    this.chain = this.chain.then(() => writeFile(file, String(seq))).catch(() => {});
  }

  /** Waits for what's being written: for tests, and before quitting. */
  flushed(): Promise<unknown> {
    return this.chain;
  }

  /** Applies the bounds; a line says how many waiting lines had to go, if any did. */
  private trim(): void {
    const { kept, dropped } = bounded(this.entries, this.now(), this.sent);
    if (dropped) kept.push({ seq: ++this.seq, at: this.now(), text: `journal: ${dropped} oldest lines dropped unsent (over ${JOURNAL_MAX_UNSENT} waiting)` });
    this.entries = kept;
    this.trimAt = Math.max(JOURNAL_MAX_LINES, kept.length) + TRIM_EVERY;
  }

  private rewrite(): void {
    if (!this.dir) return;
    const file = this.file;
    const text = this.entries.map(lineOf).join("");
    this.chain = this.chain.then(() => writeFile(file, text)).catch(() => {});
  }
}

/** This computer's journal, opened by startHost. */
export const connectionJournal = new Journal();

/** Notes a connection event in this computer's journal (uploaded); `urgent` sends it soon. Never throws. */
export const journal = (text: string, urgent = false) => connectionJournal.note(text, { urgent });

/** Notes a diagnostic line kept on this computer only, for issues' logs (always on, whether or not Developer mode is). */
export const journalLocal = (text: string) => connectionJournal.note(text, { local: true });
