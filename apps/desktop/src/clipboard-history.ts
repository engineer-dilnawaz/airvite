import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MAX_CLIP_PICTURE_BYTES } from "@landrop/protocol";
import { ClipboardItem, clipboard, nativeImage, powerMonitor } from "electron";

/** One thing copied on this computer. Kept on this computer only; nothing here is sent anywhere. */
export interface Copied {
  id: string;
  /** Empty for a picture. */
  text: string;
  at: number;
  /** Matched one of the user's "share automatically" rules; the chat window shares it, then clears this. */
  autoShare?: true;
  /** A copied picture: its file in the pictures folder, PNG or JPEG, and that file's checksum. */
  image?: string;
  sha256?: string;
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

/**
 * A copied picture is kept, and shared, as a PNG or JPEG of at most this much. A bigger one is made smaller (no side
 * over MAX_PICTURE_SIDE, then JPEG); one that still doesn't fit isn't kept.
 */
const MAX_PICTURE_BYTES = MAX_CLIP_PICTURE_BYTES;
const MAX_PICTURE_SIDE = 4096;
/**
 * A picture the system keeps only as a bitmap is turned into a PNG each time it's read (off the main thread), so while
 * one stays on the clipboard it's looked at again this often at most rather than every second.
 */
const PICTURE_LOOK_MS = 3000;

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
/** PNG or JPEG, from its first bytes. */
const pictureType = (data: Buffer): "png" | "jpg" | undefined =>
  data.length > 8 && data[0] === 0x89 && data.toString("latin1", 1, 4) === "PNG" ? "png" : data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff ? "jpg" : undefined;

/** The picture on the clipboard now, as a PNG, if there is one; read without blocking. Never throws. */
async function pictureOnClipboard(): Promise<Buffer | undefined> {
  try {
    if (!(await clipboard.has("image/png"))) return undefined;
    for (const item of await clipboard.read()) {
      if (!item.types.includes("image/png")) continue;
      const blob = await item.getType("image/png");
      const data = Buffer.from(await blob.arrayBuffer());
      return pictureType(data) ? data : undefined;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * A picture as it's kept: as it is when it's small enough, else made smaller (no side over MAX_PICTURE_SIDE), as a PNG
 * or, failing that, a JPEG. Undefined when even that doesn't fit. Only a huge copy is decoded, once.
 */
function keepable(copied: Buffer): { data: Buffer; ext: "png" | "jpg" } | undefined {
  try {
    if (copied.length <= MAX_PICTURE_BYTES) return { data: copied, ext: "png" };
    let image = nativeImage.createFromBuffer(copied);
    if (image.isEmpty()) return undefined;
    const { width, height } = image.getSize();
    if (Math.max(width, height) > MAX_PICTURE_SIDE) image = image.resize(width >= height ? { width: MAX_PICTURE_SIDE, quality: "good" } : { height: MAX_PICTURE_SIDE, quality: "good" });
    const png = image.toPNG();
    if (png.length <= MAX_PICTURE_BYTES) return { data: png, ext: "png" };
    for (const quality of [85, 60]) {
      const jpeg = image.toJPEG(quality);
      if (jpeg.length <= MAX_PICTURE_BYTES) return { data: jpeg, ext: "jpg" };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Electron's way to ask about a raw system format rather than a web MIME type. */
const raw = (format: string) => `electron application/osclipboard;format="${format}"`;
const isSecret = async () => (await Promise.all(SECRET_FORMATS.map((format) => clipboard.has(raw(format)).catch(() => false)))).some(Boolean);

/**
 * Remembers text copied on this computer, newest first. Only the host's own chat window can read it. Entries reach
 * other devices only when the user shares one, or turned on a "share automatically" rule it matches.
 */
export function clipboardHistory(file: string, picturesDir: string, initial: ClipboardSettings, onChange: (state: ClipboardState) => void) {
  let settings = initial;
  let items: Copied[] = [];
  try {
    mkdirSync(picturesDir, { recursive: true, mode: 0o700 });
  } catch {
    // Pictures can't be kept, then; text still is.
  }
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Copied[];
    if (Array.isArray(saved))
      items = saved.filter((c) => typeof c?.id === "string" && typeof c.text === "string" && typeof c.at === "number" && (c.image === undefined || /^[\w-]+\.(png|jpg)$/.test(c.image)));
  } catch {
    // No history yet, or an unreadable file: start empty.
  }
  /**
   * What was on the clipboard at the last look: its text, or a picture's checksum; what was there before recording
   * started isn't recorded.
   */
  let last: string | undefined;
  let lastPictureLook = 0;
  /** The picture the chat window last put on the clipboard, as it gave it: recorded as is, it matches the entry it came from. */
  let written: Buffer | undefined;
  let timer: NodeJS.Timeout | undefined;
  let reading = false;
  let locked = false;

  const state = (): ClipboardState => ({ on: settings.on, items, settings });
  const forget = (gone: Copied[]) => {
    for (const c of gone) if (c.image) void rm(join(picturesDir, c.image), { force: true }).catch(() => undefined);
  };
  const changed = () => {
    const now = Date.now();
    const before = items;
    items =
      settings.keepBy === "days" ? items.filter((c) => now - c.at < settings.keepDays * DAY_MS).slice(0, MAX_ENTRIES) : items.slice(0, settings.keepItems);
    if (items.length < before.length) forget(before.filter((c) => !items.includes(c)));
    try {
      writeFileSync(file, JSON.stringify(items), { mode: 0o600 });
    } catch {
      // The history still works until LANDrop quits.
    }
    onChange(state());
  };

  /**
   * What's on the clipboard now, as compared with the last look: text, or a picture when there's no text. "same" when
   * a picture that can only be told apart by decoding it was looked at too recently to look again.
   */
  const look = async (): Promise<{ key: string; text: string; picture?: Buffer } | "same"> => {
    const text = await clipboard.readText().catch(() => "");
    if (text.trim()) return { key: text, text };
    if (last?.startsWith("picture:") && Date.now() - lastPictureLook < PICTURE_LOOK_MS) return "same";
    lastPictureLook = Date.now();
    const picture = await pictureOnClipboard();
    return picture ? { key: `picture:${sha256(picture)}`, text: "", picture } : { key: text, text };
  };

  const poll = async () => {
    if (reading || powerMonitor.getSystemIdleTime() >= IDLE_SECONDS) return;
    reading = true;
    try {
      const now = await look();
      if (now === "same" || now.key === last) return;
      const first = last === undefined;
      last = now.key;
      if (first || (await isSecret())) return;
      if (now.picture) return await recordPicture(now.picture);
      if (!now.text.trim() || now.text.length > MAX_CHARS) return;
      record(now.text);
    } catch {
      // Something the clipboard couldn't give: the next look tries again.
    } finally {
      reading = false;
    }
  };

  const recordPicture = async (picture: Buffer) => {
    const kept = keepable(picture);
    if (!kept) return;
    const sha = sha256(kept.data);
    const same = items.find((c) => c.sha256 === sha);
    // Copying the same picture again moves it to the top, as text does.
    if (same) {
      items = [{ ...same, at: Date.now() }, ...items.filter((c) => c !== same)];
      return changed();
    }
    const id = randomUUID();
    const name = `${id}.${kept.ext}`;
    try {
      await writeFile(join(picturesDir, name), kept.data, { mode: 0o600 });
    } catch {
      return;
    }
    items = [{ id, text: "", at: Date.now(), image: name, sha256: sha }, ...items];
    changed();
  };

  const record = (text: string) => {
    // Copying something again moves it to the top rather than listing it twice.
    // Only a trailing newline or space apart is the same thing copied again.
    const same = (c: Copied) => !c.image && c.text.trim() === text.trim();
    const entry: Copied = { id: items.find(same)?.id ?? randomUUID(), text, at: Date.now() };
    if (shouldAutoShare(text, settings.autoShare)) entry.autoShare = true;
    items = [entry, ...items.filter((c) => !same(c))];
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
      forget(items.filter((c) => c.id === id));
      items = items.filter((c) => c.id !== id);
      changed();
    },
    clear() {
      forget(items);
      items = [];
      changed();
    },
    /** A copied picture's bytes, for the chat window to show or share. */
    async picture(id: string): Promise<Buffer | undefined> {
      const entry = items.find((c) => c.id === id);
      return entry?.image ? readFile(join(picturesDir, entry.image)).catch(() => undefined) : undefined;
    },
    /**
     * Puts a picture on this computer's clipboard. It's what was just looked at, so it isn't recorded again as a new
     * copy. False when it isn't a picture.
     */
    async writePicture(data: Buffer): Promise<boolean> {
      try {
        const type = pictureType(data);
        if (!type) return false;
        // The clipboard takes PNG; a JPEG is turned into one.
        const png = type === "png" ? data : nativeImage.createFromBuffer(data).toPNG();
        if (!png.length) return false;
        await clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(png)], { type: "image/png" }) })]);
        written = png;
        lastPictureLook = 0;
        const now = await look();
        if (now !== "same") last = now.key;
        return true;
      } catch {
        return false;
      }
    },
    /**
     * The chat window just copied a shared entry: what's on the clipboard now is recorded at once, as a copy made here,
     * even when it's what was there already, which polling alone skips (and a picture the window puts there it skips
     * on purpose). Already in the history, it moves to the top. Nothing while the history is paused. Never throws.
     */
    async copied() {
      if (!settings.on) return;
      // One look at a time: a poll halfway through would record the same thing twice.
      while (reading) await new Promise((resolve) => setTimeout(resolve, 50));
      reading = true;
      try {
        lastPictureLook = 0;
        const now = await look();
        if (now === "same") return;
        last = now.key;
        if (now.picture) return await recordPicture(written ?? now.picture);
        if (now.text.trim() && now.text.length <= MAX_CHARS) record(now.text);
      } catch {
        // Not recorded; nothing else is affected.
      } finally {
        reading = false;
      }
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
