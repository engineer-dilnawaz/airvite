import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { GUEST_SITE, SHARE_MAX_PENDING, type ShareFile, type ShareRequest, type ShareState, type ShareSummary, type ShareViewer } from "@landrop/protocol";

/**
 * Share links (guest contract, "Share links"): a read-only bundle of words and files this computer hands anyone on the
 * Wi-Fi from a link or QR. They ride the guest channel (guests.ts): the same handshake, sealing and file reads. Kept with
 * this Wi-Fi's history, so they survive restarts; files are read from where they are on this computer, never copied.
 *
 * NOTHING HERE IS SIGNED. The share key (in the link after `#`, never sent back here) is what a viewer's hello box is
 * sealed with; "sealed" = encrypted + authenticated (ChaCha20-Poly1305), which only proves the box was made by someone
 * holding the key.
 */

/** A file in a share as kept: what the viewer sees, plus where it is on this computer and when it was last changed there. */
export interface KeptShareFile extends ShareFile {
  path: string;
  changedAt: number;
}

export interface Share {
  id: string;
  /** 32 random bytes, base64url: only in the link after `#`. */
  key: string;
  text: string;
  files: KeptShareFile[];
  private: boolean;
  until: number | null;
  /** How long it was given when made or last changed (one of SHARE_EXPIRY_MS); null = until stopped. */
  lasts: number | null;
  createdAt: number;
  stoppedAt?: number;
}

/** The share tables, made where missing (chat.ts's setUpSchema): one more set of tables, nothing else changes. */
export function setUpShares(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS shares (
      id TEXT PRIMARY KEY, key TEXT NOT NULL, text TEXT NOT NULL, files TEXT NOT NULL, private INTEGER NOT NULL,
      until INTEGER, created_at INTEGER NOT NULL, stopped_at INTEGER, lasts INTEGER
    );
    -- Who asked to open a private share: by their guest pass hash, or a per-connection id when they came without one.
    CREATE TABLE IF NOT EXISTS share_requests (
      share_id TEXT NOT NULL, who TEXT NOT NULL, name TEXT NOT NULL, ua TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY (share_id, who)
    );
    -- Each browser that was shown a share, once: its views.
    CREATE TABLE IF NOT EXISTS share_views (share_id TEXT NOT NULL, who TEXT NOT NULL, name TEXT, ua TEXT, at INTEGER, PRIMARY KEY (share_id, who));
  `);
  // Share links made editable ("Share link editing"): links from before last as long as they were given; their viewers
  // from before have no name (shown as their device).
  const columns = (table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  if (!columns("shares").includes("lasts")) {
    db.exec("ALTER TABLE shares ADD COLUMN lasts INTEGER");
    db.exec("UPDATE shares SET lasts = until - created_at WHERE until IS NOT NULL");
  }
  const views = columns("share_views");
  if (!views.includes("name")) db.exec("ALTER TABLE share_views ADD COLUMN name TEXT");
  if (!views.includes("ua")) db.exec("ALTER TABLE share_views ADD COLUMN ua TEXT");
  if (!views.includes("at")) db.exec("ALTER TABLE share_views ADD COLUMN at INTEGER");
}

type Db = { prepare: (sql: string) => { get: (...args: SQLInputValue[]) => unknown; all: (...args: SQLInputValue[]) => unknown[]; run: (...args: SQLInputValue[]) => unknown } };

interface Row {
  id: string;
  key: string;
  text: string;
  files: string;
  private: number;
  until: number | null;
  created_at: number;
  stopped_at: number | null;
  lasts: number | null;
}

const toShare = (r: Row): Share => ({
  id: r.id,
  key: r.key,
  text: r.text,
  files: JSON.parse(r.files) as KeptShareFile[],
  private: !!r.private,
  until: r.until,
  lasts: r.lasts,
  createdAt: r.created_at,
  ...(r.stopped_at !== null && { stoppedAt: r.stopped_at }),
});

/** Where a share is at `now`. */
export function shareState(s: Pick<Share, "until" | "stoppedAt">, now: number): ShareState {
  if (s.stoppedAt !== undefined) return "stopped";
  return s.until !== null && s.until <= now ? "expired" : "open";
}

/** A file as a viewer and the owner's window see it: never where it is on this computer. */
export const shownFile = ({ path: _path, changedAt: _changed, ...f }: KeptShareFile): ShareFile => f;

/**
 * How a viewer's hello is answered once its box opened and the share is open: shown it (`shared`), told no (`rejected`
 * by the owner, `noName` for a private link asked without a name, `full` past SHARE_MAX_PENDING waiting), or asked about
 * (`waiting`). `request`: this browser's own request for this share, if any; `pending`: how many wait for it now.
 */
export function shareDecision(priv: boolean, request: Pick<ShareRequest, "state"> | undefined, hasName: boolean, pending: number): "shared" | "rejected" | "noName" | "full" | "waiting" {
  if (!priv || request?.state === "allowed") return "shared";
  if (request?.state === "rejected") return "rejected";
  // Already asked (a viewer moved to waiting when the link went private, reloading its old public link with no name):
  // its request answers it, rather than being asked for a name again.
  if (request?.state === "pending") return "waiting";
  if (!hasName) return "noName";
  return pending >= SHARE_MAX_PENDING ? "full" : "waiting";
}

/** A new link's own: a new id and key, its end counted from `now`. */
export function freshShare(text: string, files: KeptShareFile[], priv: boolean, lasts: number | null, now: number): Share {
  return { id: b64u(randomBytes(16)), key: b64u(randomBytes(32)), text, files, private: priv, until: lasts === null ? null : now + lasts, lasts, createdAt: now };
}

/** A link given a new length: its end counts from `now`, not from when it was made. */
export const relast = (share: Share, lasts: number | null, now: number): Share => ({ ...share, until: lasts === null ? null : now + lasts, lasts });

/** Public → private: which of the viewers shown it (by who) must ask now: everyone not already allowed. */
export const mustAsk = (shown: Iterable<string>, allowed: (who: string) => boolean): Set<string> => new Set([...shown].filter((who) => !allowed(who)));

/** Whether a file may be taken out of a link: a link keeps its text or at least one file. */
export const canRemove = (share: Pick<Share, "text" | "files">): boolean => share.text.trim().length > 0 || share.files.length > 1;

const b64u = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

/**
 * A share's links from this computer's address (http://<ip:port>) and its identity public key (b64u point, which the
 * site seals the viewer's pass to): `url` through GUEST_SITE for the pass, `direct` straight here. `&m=p` only tells the
 * page to ask the name first; the host decides.
 */
export function shareLinks(address: string, share: Pick<Share, "id" | "key" | "private">, hostKey: string): { url: string; direct: string } {
  const at = address.replace(/^http:\/\//, "");
  const m = share.private ? "&m=p" : "";
  return {
    url: `${GUEST_SITE}/s#h=${at}&s=${share.id}&k=${share.key}&g=${hostKey}${m}`,
    direct: `http://${at}/g#s=${share.id}&k=${share.key}${m}`,
  };
}

/** What a browser's user agent says it runs on, as the owner's requests list shows it. */
export function deviceOf(ua: string): string {
  if (ua.includes("iPad")) return "iPad";
  if (ua.includes("iPhone")) return "iPhone";
  if (ua.includes("Android")) return "Android";
  if (ua.includes("Macintosh") || ua.includes("Mac OS")) return "Mac";
  if (ua.includes("Windows")) return "Windows";
  if (ua.includes("Linux")) return "Linux";
  return "Browser";
}

/**
 * A browser by what it is and runs on, from its user agent, for someone shown a link who gave no name: "Chrome on
 * Android", "Safari on iPhone"; just one of them when only one is known; else "Browser". As the phones' Shares.browserName.
 */
export function browserName(ua: string): string {
  const device = ua.includes("iPad")
    ? "iPad"
    : ua.includes("iPhone")
      ? "iPhone"
      : ua.includes("Android")
        ? "Android"
        : ua.includes("Macintosh") || ua.includes("Mac OS")
          ? "Mac"
          : ua.includes("Windows")
            ? "Windows"
            : ua.includes("CrOS")
              ? "Chromebook"
              : ua.includes("Linux")
                ? "Linux"
                : undefined;
  // Order matters: Edge, Opera and Samsung Internet also claim to be Chrome, and Chrome claims Safari.
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? "Edge"
    : ua.includes("OPR/") || ua.includes("OPT/")
      ? "Opera"
      : ua.includes("SamsungBrowser/")
        ? "Samsung Internet"
        : ua.includes("Firefox/") || ua.includes("FxiOS")
          ? "Firefox"
          : ua.includes("Chrome/") || ua.includes("CriOS")
            ? "Chrome"
            : ua.includes("Safari/")
              ? "Safari"
              : undefined;
  return browser && device ? `${browser} on ${device}` : (browser ?? device ?? "Browser");
}

/** What older versions kept as the name of someone who gave none: shown by their browser instead now. */
const OLD_FALLBACKS = new Set(["Browser", "iPhone", "iPad", "Android", "Mac", "Windows", "Linux", "Computer"]);

/** Who opened a link, as "Opened by" names them: the name they gave, else their browser (browserName). */
export const viewerTitle = (name: string | null | undefined, ua: string): string => (name?.trim() && !OLD_FALLBACKS.has(name) ? name : browserName(ua));

/** A view as the owner's window shows it: named (viewerTitle), its browser (browserName), never its whole user agent. */
export const viewerShown = (r: { who: string; name: string | null; ua: string | null; at: number | null }): ShareViewer => ({
  who: r.who,
  name: viewerTitle(r.name, r.ua ?? ""),
  ua: browserName(r.ua ?? ""),
  ...(r.at !== null && { at: r.at }),
});

/** Share links kept with this Wi-Fi's history (StoreDatabase or a bare DatabaseSync). */
export class ShareStore {
  constructor(private readonly db: Db) {}

  add(share: Share): void {
    this.db
      .prepare("INSERT INTO shares (id, key, text, files, private, until, created_at, stopped_at, lasts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(share.id, share.key, share.text, JSON.stringify(share.files), share.private ? 1 : 0, share.until, share.createdAt, share.stoppedAt ?? null, share.lasts);
  }

  get(id: string): Share | undefined {
    const row = this.db.prepare("SELECT * FROM shares WHERE id = ?").get(id) as Row | undefined;
    return row && toShare(row);
  }

  /** Every share, newest first, with its views and waiting requests counted. */
  list(now: number): ShareSummary[] {
    const rows = this.db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM share_views v WHERE v.share_id = s.id) AS views,
           (SELECT COUNT(*) FROM share_requests r WHERE r.share_id = s.id AND r.state = 'pending') AS pending
         FROM shares s ORDER BY s.created_at DESC`,
      )
      .all() as (Row & { views: number; pending: number })[];
    return rows.map((r) => this.summary(toShare(r), now, r.views, r.pending));
  }

  /** One share as the owner's list shows it. */
  summary(share: Share, now: number, views = this.views(share.id), pending = this.pending(share.id)): ShareSummary {
    return {
      id: share.id,
      text: share.text,
      ...(share.files[0] && { first: shownFile(share.files[0]), shown: share.files.slice(0, 4).map(shownFile) }),
      files: share.files.length,
      private: share.private,
      until: share.until,
      createdAt: share.createdAt,
      ...(share.stoppedAt !== undefined && { stoppedAt: share.stoppedAt }),
      state: shareState(share, now),
      views,
      pending,
    };
  }

  /** Who can open a live link changed. False when there's no such live link. */
  setPrivate(id: string, priv: boolean): boolean {
    return (this.db.prepare("UPDATE shares SET private = ? WHERE id = ? AND stopped_at IS NULL").run(priv ? 1 : 0, id) as { changes: number | bigint }).changes > 0;
  }

  /** How long a live link lasts changed: its new end and the length it was given. False when there's no such live link. */
  setUntil(id: string, until: number | null, lasts: number | null): boolean {
    return (this.db.prepare("UPDATE shares SET until = ?, lasts = ? WHERE id = ? AND stopped_at IS NULL").run(until, lasts, id) as { changes: number | bigint }).changes > 0;
  }

  /** A link's files now (one taken out, or more put in). */
  setFiles(id: string, files: KeptShareFile[]): void {
    this.db.prepare("UPDATE shares SET files = ? WHERE id = ?").run(JSON.stringify(files), id);
  }

  /** Private → public: everyone waiting at a link is let in. Who they were. */
  allowPending(id: string): string[] {
    const whos = (this.db.prepare("SELECT who FROM share_requests WHERE share_id = ? AND state = 'pending'").all(id) as { who: string }[]).map((r) => r.who);
    if (whos.length) this.db.prepare("UPDATE share_requests SET state = 'allowed' WHERE share_id = ? AND state = 'pending'").run(id);
    return whos;
  }

  /** Whether any share still has a file at `path` (an app-made file is deleted only once none does). */
  pathUsed(path: string): boolean {
    return (this.db.prepare("SELECT files FROM shares").all() as { files: string }[]).some((r) => (JSON.parse(r.files) as KeptShareFile[]).some((f) => f.path === path));
  }

  stop(id: string, at: number): void {
    this.db.prepare("UPDATE shares SET stopped_at = ? WHERE id = ? AND stopped_at IS NULL").run(at, id);
  }

  delete(id: string): void {
    this.db.prepare("DELETE FROM share_views WHERE share_id = ?").run(id);
    this.db.prepare("DELETE FROM share_requests WHERE share_id = ?").run(id);
    this.db.prepare("DELETE FROM shares WHERE id = ?").run(id);
  }

  /** Counted once per browser, with the name and browser it was first shown it under. Whether it's a new view. */
  view(id: string, who: string, name: string, ua: string, at: number): boolean {
    const r = this.db.prepare("INSERT OR IGNORE INTO share_views (share_id, who, name, ua, at) VALUES (?, ?, ?, ?, ?)").run(id, who, name, ua, at) as { changes: number | bigint };
    return r.changes > 0;
  }

  /** Who was shown a link, newest first: "Opened by". Views from before names were kept have none. */
  viewers(id: string): ShareViewer[] {
    return (this.db.prepare("SELECT who, name, ua, at FROM share_views WHERE share_id = ? ORDER BY at DESC").all(id) as { who: string; name: string | null; ua: string | null; at: number | null }[]).map(viewerShown);
  }

  views(id: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM share_views WHERE share_id = ?").get(id) as { n: number }).n;
  }

  pending(id: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM share_requests WHERE share_id = ? AND state = 'pending'").get(id) as { n: number }).n;
  }

  request(id: string, who: string): ShareRequest | undefined {
    const r = this.db.prepare("SELECT who, name, ua, state, at FROM share_requests WHERE share_id = ? AND who = ?").get(id, who) as ShareRequest | undefined;
    return r && { ...r };
  }

  /** A share's requests, newest first. */
  requests(id: string): ShareRequest[] {
    return (this.db.prepare("SELECT who, name, ua, state, at FROM share_requests WHERE share_id = ? ORDER BY at DESC").all(id) as ShareRequest[]).map((r) => ({ ...r }));
  }

  /** Kept or changed: one per browser per share. */
  setRequest(id: string, r: ShareRequest): void {
    this.db
      .prepare("INSERT INTO share_requests (share_id, who, name, ua, state, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (share_id, who) DO UPDATE SET name = excluded.name, ua = excluded.ua, state = excluded.state, at = excluded.at")
      .run(id, r.who, r.name, r.ua, r.state, r.at);
  }

  dropRequest(id: string, who: string): void {
    this.db.prepare("DELETE FROM share_requests WHERE share_id = ? AND who = ?").run(id, who);
  }

  /** The soonest `until` still ahead among open shares, for the expiry timer. */
  nextExpiry(now: number): number | undefined {
    const row = this.db.prepare("SELECT MIN(until) AS at FROM shares WHERE stopped_at IS NULL AND until IS NOT NULL AND until > ?").get(now) as { at: number | null };
    return row.at ?? undefined;
  }

  /** Open shares whose `until` fell in (since, now]: the window hears they've expired. */
  expiredBetween(since: number, now: number): Share[] {
    return (this.db.prepare("SELECT * FROM shares WHERE stopped_at IS NULL AND until IS NOT NULL AND until > ? AND until <= ?").all(since, now) as Row[]).map(toShare);
  }
}
