import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { clipboard, powerMonitor } from "electron";

/** One thing copied on this computer. Kept on this computer only; nothing here is sent anywhere. */
export interface Copied {
  id: string;
  text: string;
  at: number;
  /** Matched one of the user's "share automatically" rules; the chat window shares it, then clears this. */
  autoShare?: true;
}

/** Kinds of text the user can choose to share as soon as it's copied. All off unless turned on. */
export interface AutoShare {
  links: boolean;
  emails: boolean;
  phones: boolean;
  colors: boolean;
  /** Text containing any of these words or phrases. */
  words: string[];
}

export interface ClipboardSettings {
  on: boolean;
  /** History is limited by age or by number of entries: one at a time, whichever the user picked. */
  keepBy: "days" | "count";
  keepDays: 7 | 15 | 30;
  keepItems: 200 | 500 | 1000;
  autoShare: AutoShare;
}

export interface ClipboardState {
  on: boolean;
  items: Copied[];
  settings: ClipboardSettings;
}

export const DEFAULT_CLIPBOARD_SETTINGS: ClipboardSettings = {
  on: true,
  keepBy: "days",
  keepDays: 7,
  keepItems: 200,
  autoShare: { links: false, emails: false, phones: false, colors: false, words: [] },
};

const KEEP_DAYS = [7, 15, 30] as const;
const KEEP_ITEMS = [200, 500, 1000] as const;
const MAX_WORDS = 20;
const MAX_WORD_LENGTH = 40;

/**
 * What each plain-English choice means. Each matches the whole copied text, so copying a paragraph that mentions
 * a link doesn't share the paragraph; only copying the link itself does.
 */
const PATTERNS: Record<Exclude<keyof AutoShare, "words">, RegExp> = {
  links: /^(?:https?:\/\/|www\.)\S+$/i,
  emails: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
  // With a country code (+), 7 to 15 digits; without, 10 to 15, so dates and short codes don't count. Spaces,
  // dashes, dots and brackets are allowed between them.
  phones: /^(?:\+(?:[\s().-]*\d){7,15}|(?:[\s().-]*\d){10,15})[\s().-]*$/,
  colors: /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\([^)]{3,40}\))$/i,
};

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether the user asked for this text to be shared as soon as it's copied. */
export function shouldAutoShare(text: string, rules: AutoShare): boolean {
  const trimmed = text.trim();
  for (const kind of Object.keys(PATTERNS) as (keyof typeof PATTERNS)[]) if (rules[kind] && PATTERNS[kind].test(trimmed)) return true;
  if (!rules.words.length) return false;
  // Whole words, any case: "invoice" matches "Invoice #42" but not "invoices-old".
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${rules.words.map(escape).join("|")})(?:$|[^\\p{L}\\p{N}])`, "iu").test(trimmed);
}

/**
 * Settings from the chat window, checked like anything from outside: unknown or bad values keep what was there.
 * Exported for main.ts, which also reads saved settings through it.
 */
export function cleanSettings(change: unknown, current: ClipboardSettings): ClipboardSettings {
  const c = (typeof change === "object" && change ? change : {}) as Record<string, unknown>;
  const a = (typeof c.autoShare === "object" && c.autoShare ? c.autoShare : {}) as Record<string, unknown>;
  const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  const words = Array.isArray(a.words)
    ? [...new Set(a.words.filter((w): w is string => typeof w === "string").map((w) => w.trim().slice(0, MAX_WORD_LENGTH)).filter(Boolean))].slice(0, MAX_WORDS)
    : current.autoShare.words;
  return {
    on: bool(c.on, current.on),
    keepBy: c.keepBy === "days" || c.keepBy === "count" ? c.keepBy : current.keepBy,
    keepDays: KEEP_DAYS.find((d) => d === c.keepDays) ?? current.keepDays,
    keepItems: KEEP_ITEMS.find((n) => n === c.keepItems) ?? current.keepItems,
    autoShare: {
      links: bool(a.links, current.autoShare.links),
      emails: bool(a.emails, current.autoShare.emails),
      phones: bool(a.phones, current.autoShare.phones),
      colors: bool(a.colors, current.autoShare.colors),
      words,
    },
  };
}

/** Electron can't tell when the clipboard changes, so it's read this often. Reading text is cheap. */
const POLL_MS = 1000;
/**
 * Copying takes a key press or a click, so with no input for this long nothing new was copied here and the
 * clipboard isn't read: a computer left on all day does no work for it. Something copied without input (from
 * an iPhone, by a script) is recorded once the user is back.
 */
const IDLE_SECONDS = 5;
/**
 * While idle, how often it looks whether the user is back: the timer would otherwise wake the computer every second
 * all day just to find nothing to do. Locked, it doesn't look at all until the screen is unlocked.
 */
const IDLE_POLL_MS = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Kept by days, a busy month of copying could grow without end; this quiet cap keeps the file and list fast. */
const MAX_ENTRIES = 5000;
/** Longer copies are skipped: a history row isn't the place for a whole file. Matches a chat message's limit. */
const MAX_CHARS = 64 * 1024;
/**
 * Formats that mean "don't record this". Password managers (1Password, Bitwarden, KeePassXC, Apple Passwords) add
 * them when copying a password: the nspasteboard.org markers on macOS, Microsoft's exclusion format on Windows.
 */
const SECRET_FORMATS = [
  "org.nspasteboard.ConcealedType",
  "org.nspasteboard.TransientType",
  "org.nspasteboard.AutoGeneratedType",
  "ExcludeClipboardContentFromMonitorProcessing",
];

/** Electron's way to ask about a raw system format rather than a web MIME type. */
const raw = (format: string) => `electron application/osclipboard;format="${format}"`;
const isSecret = async () => (await Promise.all(SECRET_FORMATS.map((format) => clipboard.has(raw(format)).catch(() => false)))).some(Boolean);

/**
 * Remembers text copied on this computer, newest first. Only the host's own chat window can read it. Entries reach
 * other devices only when the user shares one, or turned on a "share automatically" rule it matches.
 */
export function clipboardHistory(file: string, initial: ClipboardSettings, onChange: (state: ClipboardState) => void) {
  let settings = initial;
  let items: Copied[] = [];
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Copied[];
    if (Array.isArray(saved)) items = saved.filter((c) => typeof c?.id === "string" && typeof c.text === "string" && typeof c.at === "number");
  } catch {
    // No history yet, or an unreadable file: start empty.
  }
  /** The clipboard's text at the last look; what was there before recording started isn't recorded. */
  let last: string | undefined;
  let timer: NodeJS.Timeout | undefined;
  let reading = false;
  let locked = false;

  const state = (): ClipboardState => ({ on: settings.on, items, settings });
  const changed = () => {
    const now = Date.now();
    items =
      settings.keepBy === "days" ? items.filter((c) => now - c.at < settings.keepDays * DAY_MS).slice(0, MAX_ENTRIES) : items.slice(0, settings.keepItems);
    try {
      writeFileSync(file, JSON.stringify(items), { mode: 0o600 });
    } catch {
      // The history still works until LANDrop quits.
    }
    onChange(state());
  };

  const poll = async () => {
    if (reading || powerMonitor.getSystemIdleTime() >= IDLE_SECONDS) return;
    reading = true;
    try {
      const text = await clipboard.readText().catch(() => "");
      if (text === last) return;
      const first = last === undefined;
      last = text;
      if (first || !text.trim() || text.length > MAX_CHARS || (await isSecret())) return;
      record(text);
    } finally {
      reading = false;
    }
  };

  const record = (text: string) => {
    // Copying something again moves it to the top rather than listing it twice.
    const entry: Copied = { id: items.find((c) => c.text === text)?.id ?? randomUUID(), text, at: Date.now() };
    if (shouldAutoShare(text, settings.autoShare)) entry.autoShare = true;
    items = [entry, ...items.filter((c) => c.text !== text)];
    changed();
  };

  /** The next look: soon while the user is active, less often while idle, none while locked or turned off. */
  const next = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!settings.on || locked) return;
    const idle = powerMonitor.getSystemIdleTime() >= IDLE_SECONDS;
    timer = setTimeout(() => void poll().finally(next), idle ? IDLE_POLL_MS : POLL_MS);
  };
  const listen = () => {
    if (settings.on) last = undefined;
    if (settings.on) void poll();
    next();
  };
  powerMonitor.on("lock-screen", () => {
    locked = true;
    next();
  });
  powerMonitor.on("unlock-screen", () => {
    locked = false;
    next();
  });
  listen();

  return {
    state,
    /** Applies checked settings; shorter limits trim the history at once. */
    configure(next: ClipboardSettings) {
      const wasOn = settings.on;
      settings = next;
      if (settings.on !== wasOn) listen();
      changed();
    },
    remove(id: string) {
      items = items.filter((c) => c.id !== id);
      changed();
    },
    clear() {
      items = [];
      changed();
    },
    /** The chat window shared an auto-share entry; don't share it again. */
    shared(id: string) {
      const entry = items.find((c) => c.id === id);
      if (!entry?.autoShare) return;
      delete entry.autoShare;
      changed();
    },
  };
}
