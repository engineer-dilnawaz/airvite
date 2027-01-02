"use client";

import {
  MAX_TEXT_LENGTH,
  SHARE_EXPIRY_MS,
  SHARE_MAX_FILES,
  routes,
  type ServerEvent,
  type SharedClip,
  type ShareDetail,
  type ShareFile,
  type ShareRequest,
  type ShareSummary,
} from "@landrop/protocol";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatListTime } from "./chat-list";
import { EmptyState } from "./empty-state";
import { useQr } from "./join-dialog";
import { ago } from "./clipboard";
import { extension, typeColour } from "./bubble";
import { ClipboardPicker, hasClipboard, type ClipPick } from "./clipboard-picker";
import { MediaViewer } from "./media-viewer";
import { AudioPage } from "./audio-card";
import { FileViewer } from "./file-viewer";
import { isPdf } from "./pdf-viewer";
import { isZip } from "./zip-viewer";
import { isTableName } from "./table";
import { isTextName } from "./text-viewer";
import { noteFile } from "./note-file";
import { filesIn, folderOf, shownInFolder } from "./folder-files";
import {
  ChevronIcon,
  ClipboardIcon,
  PlayIcon,
  ClockIcon,
  GridViewIcon,
  ListViewIcon,
  LockIcon,
  Avatar,
  BackIcon,
  BottomSheet,
  CloseIcon,
  EditIcon,
  FILLED_BUTTON,
  FileIcon,
  FolderIcon,
  ICON_BUTTON,
  ImageIcon,
  LinkIcon,
  LinkOffIcon,
  MenuIcon,
  PlusIcon,
  QrIcon,
  RestartIcon,
  SaveIcon,
  ShareIcon,
  Sheet,
  Spinner,
  TEXT_BUTTON,
  TickIcon,
  TrashIcon,
  VideoIcon,
  WifiIcon,
  copyText,
  formatBytes,
} from "./ui";

/**
 * Share links, the sender's side (guest contract, "Share links"): a read-only bundle of words and files anyone on this
 * Wi-Fi opens from a link or QR, read from where the files are on this computer (never copied) while AirVite runs here.
 * Only this computer's own window has it. Its list, a new link, and one link's QR, contents and requests.
 */

/** Which of the Share links screens is open. */
export type SharesView = { kind: "list" } | { kind: "new"; files?: Picked[] } | { kind: "detail"; id: string };

/** A file picked for a new link: where it is on this computer, and what's shown of it. */
export interface Picked {
  key: string;
  name: string;
  size: number;
  path: string;
  mime?: string;
  /** A photo's or video's own picture (a blob: address), revoked when it's taken out. */
  preview?: string;
  /** Any file picked in the window (a blob: address), to preview it before the link goes live. */
  src?: string;
  /** The folder it came in and where inside it ("Trip/Day 1"). */
  folder?: string;
}
/** A picked file as the link's routes take it. */
const asPicked = (f: Picked) => ({ path: f.path, ...(f.mime && { mime: f.mime }), ...(f.folder && { folder: f.folder }) });
/** A folder with more files than a link holds: said, rather than a part of it shared. */
const TOO_BIG_FOLDER = `That folder has more than ${SHARE_MAX_FILES.toLocaleString()} files, the most a link holds`;
const tooBigFolder = (files: File[]) => files.length > SHARE_MAX_FILES && files.some(folderOf);

/** The share events from the window's socket, for whichever Share links screen is open (pushed, never polled). */
type ShareEvent = Extract<ServerEvent, { type: "share:updated" | "share:request" | "share:deleted" | "share:viewer" }>;
const listeners = new Set<(e: ShareEvent) => void>();
/** The window's socket hands each share event here. */
export function shareEvent(e: ShareEvent) {
  for (const l of listeners) l(e);
}
function useShareEvents(on: (e: ShareEvent) => void) {
  const latest = useRef(on);
  useEffect(() => {
    latest.current = on;
  });
  useEffect(() => {
    const l = (e: ShareEvent) => latest.current(e);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
}

/** An address for a Share links screen, as the desktop's menu and notifications open it. */
export function sharesViewFromHash(hash: string): SharesView | undefined {
  if (hash === "#/shares") return { kind: "list" };
  if (hash === "#/shares/new") return { kind: "new" };
  const id = /^#\/shares\/([A-Za-z0-9_-]+)$/.exec(hash)?.[1];
  return id ? { kind: "detail", id } : undefined;
}

let keys = 0;
/** Files picked or dropped in the window, as picked files: a few hundred at a time, so a big pick never holds the window. */
export async function pickedFromFiles(files: File[], onProgress?: (done: number) => void): Promise<{ picked: Picked[]; unreadable: number }> {
  const picked: Picked[] = [];
  let unreadable = 0;
  const SLICE = 200;
  for (let at = 0; at < files.length; at += SLICE) {
    for (const file of files.slice(at, at + SLICE)) {
      // Only the desktop app can say where a file is; a file it can't place can't be shared from where it is.
      const path = window.landrop?.files?.path(file);
      if (!path) {
        unreadable++;
        continue;
      }
      picked.push({ key: `p${keys++}`, name: file.name, size: file.size, path, ...(file.type && { mime: file.type }), ...(folderOf(file) && { folder: folderOf(file) }), ...(() => {
        const url = URL.createObjectURL(file);
        return isPicture(file.type) ? { preview: url, src: url } : { src: url };
      })() });
    }
    onProgress?.(Math.min(files.length, at + SLICE));
    if (at + SLICE < files.length) await new Promise((r) => setTimeout(r, 0));
  }
  return { picked, unreadable };
}

/** Files sent to AirVite from Finder or Send to, by where they are. */
export function pickedFromPaths(files: { name: string; size: number; path: string }[]): Picked[] {
  return files.map((f) => ({ key: `p${keys++}`, name: f.name, size: f.size, path: f.path }));
}

/** "ends in 23 h", "ends in 40 min", "ends in 3 days", or "until you stop it". */
export function endsIn(until: number | null, now: number): string {
  if (until === null) return "until you stop it";
  const ms = Math.max(0, until - now);
  if (ms < 3_600_000) return `ends in ${Math.max(1, Math.ceil(ms / 60_000))} min`;
  if (ms < 48 * 3_600_000) return `ends in ${Math.round(ms / 3_600_000)} h`;
  return `ends in ${Math.round(ms / 86_400_000)} days`;
}

const views = (n: number) => `${n.toLocaleString()} ${n === 1 ? "view" : "views"}`;

/** A link's row title: its first file "+N more", or the start of its words. */
export function shareTitle(s: Pick<ShareSummary, "first" | "files" | "text">): string {
  if (s.first) return s.files > 1 ? `${s.first.name} +${(s.files - 1).toLocaleString()} more` : s.first.name;
  return s.text.trim().split("\n")[0]!.slice(0, 80) || "Message";
}

/** "Public · 3 views · ends in 23 h", "Private · 2 waiting", "Stopped", "Expired". */
export function shareSubtitle(s: Pick<ShareSummary, "state" | "private" | "pending" | "views" | "until">, now: number): string {
  if (s.state === "stopped") return "Stopped";
  if (s.state === "expired") return "Expired";
  if (s.private && s.pending > 0) return `Private · ${s.pending.toLocaleString()} waiting`;
  return `${s.private ? "Private" : "Public"} · ${views(s.views)} · ${endsIn(s.until, now)}`;
}

/** What a request's browser runs on, from its user agent (or as the host already said it). */
export function deviceOf(ua: string): string {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh|Mac OS/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  if (/Linux|CrOS/.test(ua)) return "Computer";
  return ua && ua.length <= 24 ? ua : "Browser";
}

/** The time on screen, a minute at a time, for "ends in". Only the clock ticks: nothing is asked of the host. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const isPicture = (mime: string) => mime.startsWith("image/") || mime.startsWith("video/");

// The three screens below are the phones' ShareLinks.kt, by its numbers: flat, no borders or shadows.

/** A link's state in its pill: "Live · Public", "Live · Private", "Stopped" or "Expired". */
function statusOf(s: Pick<ShareSummary, "state" | "private">): string {
  if (s.state === "stopped") return "Stopped";
  if (s.state === "expired") return "Expired";
  return s.private ? "Live · Private" : "Live · Public";
}

/** A link's state as a small pill: live in the accent's soft tint, ended in quiet grey. Both inks 4.5:1 or more. */
function StatusPill({ s }: { s: Pick<ShareSummary, "state" | "private"> }) {
  const live = s.state === "open";
  return (
    <span className={`inline-flex shrink-0 items-center whitespace-nowrap pill px-2 py-0.5 text-[11.5px] font-semibold ${live ? "bg-chip-on text-chip-on-ink" : "bg-field text-muted"}`}>{statusOf(s)}</span>
  );
}

/** A file's type as a small tile in its colour, its extension across it (black ink where white wouldn't reach 4.5:1). */
function ExtTile({ name, className }: { name: string; className: string }) {
  const raw = extension(name).toUpperCase();
  const ext = /^[A-Z0-9]{1,4}$/.test(raw) ? raw : "FILE";
  const [page, ink] = typeColour(ext);
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center text-[10.5px] font-bold ${className}`} style={{ background: page, color: ink }}>
      {ext}
    </span>
  );
}

/** Time left on a link, 0…1 of the time it was given; null for one that lasts until stopped. */
function timeLeft(s: Pick<ShareSummary, "until" | "createdAt">, now: number): number | null {
  if (s.until === null) return null;
  return Math.min(1, Math.max(0, (s.until - now) / Math.max(1, s.until - s.createdAt)));
}

/** Time left's colour: green with more than half, orange under half, red under a quarter (as the phones'). */
const timeColour = (left: number) => (left > 0.5 ? "var(--accent-fill)" : left > 0.25 ? "#f59e0b" : "#ef4444");

/** What a link holds, for its line: "Note", a lone file's size, or "12 items". */
function holds(s: ShareSummary): string {
  if (s.files === 0) return "Note";
  if (s.files === 1) return s.first ? formatBytes(s.first.size) : "1 item";
  return `${s.files.toLocaleString()} items`;
}

/** One of a mosaic's tiles: a photo's or video's small picture, or another file's type; "+N" on the last. */
function MosaicTile({ file, src, more }: { file: ShareFile; src?: string; more: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="relative flex min-h-0 min-w-0 overflow-hidden bg-field">
      {src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small picture from this computer's own server
        <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <ExtTile name={file.name} className="size-full" />
      )}
      {more > 0 && <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-[13px] font-bold text-white">+{more.toLocaleString()}</span>}
    </span>
  );
}

/**
 * What a link holds, at a glance: up to four of its files, one filling it, two side by side, three as one big and two
 * small, four in a square; "+N" on the last when there are more. A link that's only a note shows "Aa". As the phones'.
 */
function ShareMosaic({ s, base, token, className }: { s: ShareSummary; base: string; token?: string; className: string }) {
  const files = (s.shown ?? (s.first ? [s.first] : [])).slice(0, 4);
  const more = s.files - files.length;
  const tile = (i: number) => <MosaicTile key={files[i]!.id} file={files[i]!} src={thumbOf(base, token, s.id, files[i]!)} more={i === files.length - 1 ? more : 0} />;
  if (files.length === 0)
    return (
      <span className={`flex items-center justify-center bg-chip-on ${className}`}>
        <span className="text-[20px] font-bold text-chip-on-ink">Aa</span>
      </span>
    );
  const layout = ["grid-cols-1", "grid-cols-2", "grid-cols-2 grid-rows-2", "grid-cols-2 grid-rows-2"][files.length - 1];
  return (
    <span className={`grid gap-0.5 overflow-hidden bg-chip-on ${layout} ${className}`}>
      {files.length === 3 ? (
        <>
          <span className="row-span-2 grid">{tile(0)}</span>
          {tile(1)}
          {tile(2)}
        </>
      ) : (
        files.map((_, i) => tile(i))
      )}
    </span>
  );
}

/** A link's time left as a small ring that empties, coloured by how much is left; ∞ for one that lasts until stopped. */
function TimeRing({ left }: { left: number | null }) {
  if (left === null) return <span className="text-[18px] text-muted">∞</span>;
  return (
    <svg width={30} height={30} viewBox="0 0 30 30" aria-hidden className="-rotate-90">
      <circle cx={15} cy={15} r={13} fill="none" strokeWidth={4} className="stroke-field" />
      <circle cx={15} cy={15} r={13} fill="none" strokeWidth={4} strokeLinecap="round" stroke={timeColour(left)} strokeDasharray={`${2 * Math.PI * 13 * left} 999`} />
    </svg>
  );
}

/** Anyone waiting at a private link, in one banner at the top: Review opens the (first) link they wait at. */
function WaitingBanner({ waiting, onReview }: { waiting: ShareSummary[]; onReview: () => void }) {
  const people = waiting.reduce((n, s) => n + s.pending, 0);
  const text = `${people === 1 ? "1 person waiting" : `${people.toLocaleString()} people waiting`}${waiting.length === 1 ? ` on “${shareTitle(waiting[0]!)}”` : ` on ${waiting.length.toLocaleString()} links`}`;
  return (
    <button onClick={onReview} className="mb-1 mt-1.5 flex w-full items-center gap-2.5 bg-banner px-3.5 py-3 text-left text-banner-ink sq-18 transition-[filter] hover:brightness-[0.97]">
      <ClockIcon size={18} />
      <span className="line-clamp-2 min-w-0 flex-1 text-[13.5px] font-semibold">{text}</span>
      <span className="text-[13.5px] font-bold">Review</span>
    </button>
  );
}

const VIEW_KEY = "landrop.shares.view";

/** List or grid, remembered on this device (as the Clipboard's). */
function useView(): ["list" | "grid", (view: "list" | "grid") => void] {
  const [view, setView] = useState<"list" | "grid">(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });
  return [
    view,
    (next) => {
      setView(next);
      try {
        localStorage.setItem(VIEW_KEY, next);
      } catch {
        // Private browsing: the choice lasts until reload.
      }
    },
  ];
}

/** "0:42", and from an hour "1:02:05". */
function clock(seconds: number): string {
  const s = Math.round(seconds);
  const mm = `${Math.floor(s / 60) % 60}`;
  const ss = `${s % 60}`.padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

/** A video's length on its tile: white on a dark wash, 4.5:1 over even a white picture. */
function LengthBadge({ seconds }: { seconds?: number }) {
  return (
    <span className="absolute bottom-[5px] left-[5px] flex items-center gap-[3px] pill bg-black/55 px-1.5 py-0.5 text-[11px] font-semibold text-white">
      <svg width={9} height={9} viewBox="0 0 10 10" aria-hidden>
        <path d="M2 1.2v7.6a.6.6 0 0 0 .9.5l6.2-3.8a.6.6 0 0 0 0-1L2.9.7a.6.6 0 0 0-.9.5Z" fill="currentColor" />
      </svg>
      {seconds ? clock(seconds) : null}
    </span>
  );
}

/** Take one out: white on a dark disc, readable over any picture. */
function RemoveDisc({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={`Remove ${name}`} title="Remove" className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80">
      <CloseIcon size={13} />
    </button>
  );
}

/** A picked video's first frame and length, read by the browser itself once its tile scrolls into view. */
function PickedVideo({ src }: { src: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [seconds, setSeconds] = useState<number>();
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new IntersectionObserver(([seen]) => {
      if (!seen?.isIntersecting) return;
      setNear(true);
      observer.disconnect();
    }, { rootMargin: "200px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={box} className="absolute inset-0">
      {near && <video src={`${src}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" onLoadedMetadata={(e) => setSeconds(e.currentTarget.duration)} />}
      <LengthBadge seconds={Number.isFinite(seconds) ? seconds : undefined} />
    </span>
  );
}

/** Drop files anywhere on a Share links screen: they start a new link. Kept from the chat's own drop. */
function dropZone(onFiles: (files: File[]) => void, setOver?: (over: boolean) => void) {
  const isFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  return {
    onDragEnter: (e: React.DragEvent) => {
      if (!isFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver?.(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!isFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!isFiles(e) || (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) return;
      e.stopPropagation();
      setOver?.(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!isFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver?.(false);
      const items = [...e.dataTransfer.items].filter((item) => item.kind === "file");
      const entries = items.map((item) => item.webkitGetAsEntry());
      // Files alone stay as they were dropped; with a folder among them, each is read through its entry (both only here,
      // before the drop is over).
      if (!entries.some((entry) => entry?.isDirectory)) return onFiles(items.map((item) => item.getAsFile()).filter((f): f is File => !!f));
      void filesIn(entries.filter((entry): entry is FileSystemEntry => !!entry), SHARE_MAX_FILES).then(onFiles);
    },
  };
}

export interface SharesPaneProps {
  view: SharesView;
  onView: (view: SharesView) => void;
  onClose: () => void;
  api: <T>(path: string, method: string, body?: unknown) => Promise<T>;
  /** This window's address of its server and its session token, for the files' pictures. */
  base: string;
  token?: string;
  /** The app's one toast. */
  notify: (text: string, done?: boolean) => void;
  /** The Clipboard, for the note's paste button. */
  clipboard?: ShareClipboard;
  /** This device's name: a note added as a file is called it when not named. */
  selfName?: string;
}

/** The Share links screen: whichever of its views is open, and files dropped on any of them start a new link. */
export function SharesPane(props: SharesPaneProps) {
  const { view, onView, notify } = props;
  const [adding, setAdding] = useState<{ done: number; of: number }>();
  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    if (tooBigFolder(files)) return notify(TOO_BIG_FOLDER);
    setAdding({ done: 0, of: files.length });
    const { picked, unreadable } = await pickedFromFiles(files, (done) => setAdding({ done, of: files.length }));
    setAdding(undefined);
    if (unreadable) notify(unreadable === files.length ? "Only files on this computer can be shared" : `Left out ${unreadable.toLocaleString()} that aren't on this computer`);
    if (!picked.length) return;
    onView({ kind: "new", files: [...(view.kind === "new" ? (view.files ?? []) : []), ...picked] });
  };
  const [over, setOver] = useState(false);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-panel" {...dropZone((f) => void addFiles(f), setOver)}>
      {view.kind === "list" ? (
        <ShareList {...props} />
      ) : view.kind === "new" ? (
        <NewShare {...props} files={view.files ?? []} onFiles={(files) => onView({ kind: "new", files })} onAdd={(f) => void addFiles(f)} adding={adding} />
      ) : (
        <ShareDetailView {...props} id={view.id} />
      )}
      {/* Files held over the screen: a soft tinted area says where they go, fading in and out. */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-3 z-10 flex flex-col items-center justify-center gap-3 sq-22 bg-chip-on transition-[opacity,transform] duration-200 motion-reduce:transition-none ${
          over ? "scale-100 opacity-100" : "scale-[0.98] opacity-0"
        }`}
      >
        <span className="flex size-14 items-center justify-center sq-18 bg-accent-fill text-white">
          <PlusIcon size={28} />
        </span>
        <p className="text-[18px] font-semibold text-chip-on-ink">{view.kind === "new" ? "Drop to add them" : "Drop to make a share link"}</p>
      </div>
    </div>
  );
}

function Header({ title, subtitle, onBack, backAlways, children }: { title: string; subtitle?: string; onBack: () => void; backAlways?: boolean; children?: ReactNode }) {
  return (
    <header className="flex h-16 shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:px-6 md:pt-0">
      <button onClick={onBack} className={`${ICON_BUTTON} text-foreground ${backAlways ? "" : "md:hidden"}`} aria-label="Back">
        <BackIcon />
      </button>
      <span className="min-w-0 flex-1 pl-2">
        <h2 className="truncate text-[22px] font-bold leading-[28px]">{title}</h2>
        {subtitle && <p className="truncate text-[13px] text-muted">{subtitle}</p>}
      </span>
      {children}
    </header>
  );
}

const thumbOf = (base: string, token: string | undefined, shareId: string, f: ShareFile) =>
  token && isPicture(f.mime) ? `${base}${routes.shareThumb(shareId, f.id, 480)}?token=${encodeURIComponent(token)}` : undefined;

/** The width every Share links screen keeps to, as a phone's. */
const COLUMN = "mx-auto w-full max-w-xl";

// ── List ────────────────────────────────────────────────────────────────────────────────────────────────────────────

function ShareList({ api, base, token, onView, onClose, notify }: SharesPaneProps) {
  const [shares, setShares] = useState<ShareSummary[]>();
  const now = useMinute();
  useEffect(() => {
    let cancelled = false;
    api<{ shares: ShareSummary[] }>(routes.shares, "GET").then(
      (r) => !cancelled && setShares(r.shares),
      (err: Error) => {
        if (cancelled) return;
        setShares([]);
        notify(err.message);
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once as the list opens; changes are pushed
  }, []);
  useShareEvents((e) => {
    if (e.type === "share:updated") setShares((all) => (all ? (all.some((s) => s.id === e.share.id) ? all.map((s) => (s.id === e.share.id ? e.share : s)) : [e.share, ...all]) : all));
    else if (e.type === "share:deleted") setShares((all) => all?.filter((s) => s.id !== e.id));
  });
  const [view, setView] = useView();
  const live = shares?.filter((s) => s.state === "open") ?? [];
  const ended = shares?.filter((s) => s.state !== "open") ?? [];
  const waiting = live.filter((s) => s.private && s.pending > 0);
  const open = (s: ShareSummary) => () => onView({ kind: "detail", id: s.id });
  const section = (title: string, rows: ShareSummary[]) =>
    rows.length > 0 && (
      <>
        {/* On the rows' own left edge and close above them, its count beside it (as the phones'). */}
        <h3 className={`flex items-center gap-2 pb-1.5 pt-4 text-[15px] font-semibold ${view === "grid" ? "px-3.5" : "px-4"}`}>
          {title}
          <span className="pill bg-field px-2 py-px text-[12px] text-muted">{rows.length.toLocaleString()}</span>
        </h3>
        {view === "grid" ? (
          <div className="grid grid-cols-2 gap-3 px-3.5">
            {rows.map((s) => (
              <ShareCard key={s.id} s={s} now={now} base={base} token={token} onOpen={open(s)} />
            ))}
          </div>
        ) : (
          rows.map((s) => <ShareRow key={s.id} s={s} now={now} base={base} token={token} onOpen={open(s)} />)
        )}
      </>
    );
  return (
    <>
      <Header title="Share links" onBack={onClose}>
        {!!shares?.length && (
          <div className="mr-1 flex shrink-0 rounded-xl bg-field p-0.5" role="group" aria-label="Show as">
            {(
              [
                ["list", "List view", <ListViewIcon key="l" />],
                ["grid", "Grid view", <GridViewIcon key="g" />],
              ] as const
            ).map(([id, label, glyph]) => (
              <button
                key={id}
                onClick={() => setView(id)}
                aria-pressed={view === id}
                aria-label={label}
                title={label}
                className={`flex size-8 items-center justify-center rounded-lg transition-colors active:scale-95 ${view === id ? "bg-panel text-foreground" : "text-muted hover:text-foreground"}`}
              >
                {glyph}
              </button>
            ))}
          </div>
        )}
      </Header>
      <div className="min-h-0 flex-1 overflow-y-auto pb-24">
        <div className={`page-in ${COLUMN}`}>
          {!shares ? (
            <div className="flex justify-center py-10 text-muted">
              <Spinner size={20} />
            </div>
          ) : shares.length === 0 ? (
            <SharesEmpty />
          ) : (
            <>
              {waiting.length > 0 && (
                <div className="px-3.5">
                  <WaitingBanner waiting={waiting} onReview={open(waiting[0]!)} />
                </div>
              )}
              {section("Live", live)}
              {section("Ended", ended)}
            </>
          )}
        </div>
      </div>
      {/* The way in, always: the whole width at the foot, named for what it does. */}
      {shares && (
        <div className={`pointer-events-none absolute inset-x-0 bottom-4 px-3.5 ${COLUMN}`}>
          <button
            onClick={() => onView({ kind: "new" })}
            className="pointer-events-auto flex h-[52px] w-full items-center justify-center gap-2 bg-accent-fill text-[15px] font-semibold text-white sq-18 transition-all hover:brightness-95 active:scale-[0.99]"
          >
            <ShareIcon size={22} />
            Share files &amp; text
          </button>
        </div>
      )}
    </>
  );
}

/** No links yet: a note and a photo turning into a link, what it is in a line, and the three things people ask first. */
function SharesEmpty() {
  const line = (w: string) => <i className="mb-[7px] block h-[7px] rounded-full bg-divider" style={{ width: w }} />;
  return (
    <div className="flex flex-col items-center px-6 pb-6 pt-8 text-center">
      <div aria-hidden className="relative h-[170px] w-[220px]">
        <div className="absolute left-[22px] top-[22px] h-[116px] w-[92px] -rotate-[9deg] bg-field p-3 sq-18">
          {line("100%")}
          {line("80%")}
          {line("100%")}
          {line("60%")}
          {line("70%")}
        </div>
        <div className="absolute right-[22px] top-4 h-[116px] w-[92px] rotate-[8deg] bg-field p-3 sq-18">
          <div className="mb-[9px] h-[52px] bg-linear-135 from-[#9fe3c8] to-[#4cc39a] sq-10" />
          {line("100%")}
          {line("65%")}
        </div>
        <div className="absolute bottom-1.5 left-1/2 flex h-[46px] -translate-x-1/2 items-center gap-2 whitespace-nowrap pill bg-accent-fill px-[18px] text-[13.5px] font-semibold text-white">
          <LinkIcon size={18} />
          airvite.vercel.app/s
        </div>
      </div>
      <p className="mt-[22px] text-[19px] font-semibold">Share files and text by link</p>
      <p className="mt-2 max-w-[300px] text-[13.5px] leading-normal text-muted">Pick files, write a note, and get a link and QR code anyone on this Wi-Fi can open. Or drop files here.</p>
      <div className="mt-[22px] flex w-full max-w-[340px] flex-col gap-3.5 text-left">
        {(
          [
            [WifiIcon, "No app needed", "It opens in any browser on this Wi-Fi, straight from this computer"],
            [LockIcon, "Public or private", "Private links ask you before anyone sees a thing"],
            [ClockIcon, "Ends on its own", "After 1 hour, 24 hours or 7 days, or when you stop it"],
          ] as const
        ).map(([Icon, title, body]) => (
          <div key={title} className="flex gap-3">
            <span className="flex size-[34px] shrink-0 items-center justify-center bg-chip-on text-chip-on-ink sq-12">
              <Icon size={18} />
            </span>
            <span>
              <span className="block text-[14px] font-semibold">{title}</span>
              <span className="block text-[12.5px] text-muted">{body}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** One link in the list: its mosaic, title and one line, and its time left as a ring. Ended ones sit back, faded. */
function ShareRow({ s, now, base, token, onOpen }: { s: ShareSummary; now: number; base: string; token?: string; onOpen: () => void }) {
  const live = s.state === "open";
  return (
    <button onClick={onOpen} className={`flex w-full items-center px-4 py-2.5 text-left transition-colors hover:bg-hover ${live ? "" : "opacity-[0.62]"}`}>
      <ShareMosaic s={s} base={base} token={token} className="size-[52px] shrink-0 sq-14" />
      <span className="ml-3.5 min-w-0 flex-1">
        <span className="block truncate text-[16px] font-semibold">{shareTitle(s)}</span>
        <span className="mt-0.5 block truncate text-[13px] text-muted">{live ? `${s.private ? "Private" : "Public"} · ${holds(s)} · ${views(s.views)}` : `${statusOf(s)} · ${views(s.views)}`}</span>
      </span>
      {live && (
        <span className="ml-3 shrink-0">
          <TimeRing left={timeLeft(s, now)} />
        </span>
      )}
    </button>
  );
}

/** One link in the grid: a big mosaic, who's waiting on it, its title, time left and a bar that empties. */
function ShareCard({ s, now, base, token, onOpen }: { s: ShareSummary; now: number; base: string; token?: string; onOpen: () => void }) {
  const live = s.state === "open";
  const left = live ? timeLeft(s, now) : null;
  return (
    <button onClick={onOpen} className={`flex min-w-0 flex-col overflow-hidden bg-field text-left sq-22 transition-[filter] hover:brightness-[0.98] ${live ? "" : "opacity-[0.62]"}`}>
      <span className="relative block">
        <ShareMosaic s={s} base={base} token={token} className="h-[150px] w-full" />
        {live && s.private && s.pending > 0 && <span className="absolute right-2.5 top-2.5 pill bg-banner-ink px-2 py-0.5 text-[12px] font-bold text-banner">{s.pending.toLocaleString()}</span>}
      </span>
      <span className="block px-3 pb-3 pt-2.5">
        <span className="block truncate text-[14px] font-semibold">{shareTitle(s)}</span>
        <span className="mt-0.5 block truncate text-[12px] text-muted">{live ? `${s.until === null ? "until you stop it" : endsIn(s.until, now)} · ${s.private ? "Private" : "Public"}` : statusOf(s)}</span>
        {left !== null && (
          <span className="mt-[9px] block h-1 overflow-hidden rounded-full bg-panel">
            <span className="block h-full rounded-full" style={{ width: `${left * 100}%`, background: timeColour(left) }} />
          </span>
        )}
      </span>
    </button>
  );
}

// ── New link ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** How long a link lasts, shortest first; 24 hours is the default. */
const LASTS: [id: string, label: string][] = [
  ["1h", "1 hour"],
  ["24h", "24 hours"],
  ["7d", "7 days"],
  ["never", "Until stopped"],
];
const EXPIRY_MS: Record<string, number | null> = { "24h": SHARE_EXPIRY_MS[0]!, "1h": SHARE_EXPIRY_MS[1]!, "7d": SHARE_EXPIRY_MS[2]!, never: null };
/** Tiles drawn at once; the rest are counted, so a pick of hundreds stays quick to draw. */
const TILES_SHOWN = 120;

/** "ends at 11:13 PM" today, "ends tomorrow at 10:13 PM", "ends Mon at …" this week, else "ends Jan 5 at …". */
export function endsAt(at: number, now: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  const day = days <= 0 ? "" : days === 1 ? "tomorrow " : days < 7 ? `${d.toLocaleDateString([], { weekday: "short" })} ` : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} `;
  return `ends ${day}at ${time}`;
}

/**
 * A menu here is deep graphite with light words in both themes, as on the phone: flat, so its fill alone sets it
 * apart from the page and the boxes under it; a lighter graphite in the dark theme, so it still stands off a dark page.
 * White on it is 10:1 or more, its grey hints 5:1, the mint tick 7:1.
 */
const MENU = "absolute left-0 top-full z-30 mt-1.5 min-w-full w-max max-w-[320px] overflow-hidden sq-20 bg-[#1e272d] dark:bg-[#34414a] py-1.5 text-[#f4f7f8] page-in";

/** Closes an open menu on a press outside `box` or Escape. */
function useMenuDismiss(open: boolean, box: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [open, box, close]);
}

/** One row of a menu here: an icon on a soft square, words and a line under them, a mint tick when it's the one chosen. */
function MenuRow({ icon, title, hint, chosen, onClick }: { icon?: ReactNode; title: string; hint?: string; chosen?: boolean; onClick: () => void }) {
  return (
    <button role="menuitemradio" aria-checked={!!chosen} onClick={onClick} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.06]">
      {icon && <span className="flex size-8 shrink-0 items-center justify-center sq-10 bg-white/[0.08] text-[#5eeab0]">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className={`block text-[14.5px] ${chosen ? "font-semibold" : ""}`}>{title}</span>
        {hint && <span className="block text-[12px] text-[#a9b4bb]">{hint}</span>}
      </span>
      {chosen && (
        <span className="text-[#5eeab0]">
          <TickIcon />
        </span>
      )}
    </button>
  );
}

/** A choice as a pill ("Anyone ▾", "24 hours ▾"), half the row, that drops its options below it. */
function MenuPill({ icon, label, options, onPick }: { icon: ReactNode; label: string; options: { title: string; hint?: string; chosen: boolean }[]; onPick: (i: number) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useMenuDismiss(open, box, () => setOpen(false));
  return (
    <div ref={box} className="relative min-w-0 flex-1">
      <button
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 w-full items-center gap-[7px] pill bg-field pl-3 pr-2.5 text-[13.5px] font-semibold transition-all hover:brightness-95 active:scale-[0.98]"
      >
        <span className="shrink-0 text-accent">{icon}</span>
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        <span className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}>
          <ChevronIcon size={14} />
        </span>
      </button>
      {open && (
        <div role="menu" className={MENU}>
          {options.map((o, i) => (
            <MenuRow
              key={o.title}
              title={o.title}
              hint={o.hint}
              chosen={o.chosen}
              onClick={() => {
                setOpen(false);
                onPick(i);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Notes' way to add: a note typed here, not a file picked. */
const NOTE = "note";
const FOLDER = "folder";
/** The ways to add on a computer: the big box's choices before anything's picked, and the + tile's menu. */
const ADD_WAYS: [title: string, hint: string, accept: string][] = [
  ["Photos & videos", "From this computer", "image/*,video/*"],
  ["Files", "Any kind of file", ""],
  ["Folder", "Everything inside it", FOLDER],
  ["Notes", "Text, JSON or code", NOTE],
];
const addIcon = (i: number, size: number) => (i === 0 ? <ImageIcon size={size} /> : i === 1 ? <FileIcon size={size} /> : i === 2 ? <FolderIcon size={size} /> : <EditIcon size={size} />);
/** Opens the computer's picker: for files of a kind, or for one whole folder. */
function openPicker(input: HTMLInputElement | null, accept: string) {
  if (!input) return;
  input.webkitdirectory = accept === FOLDER;
  input.accept = accept === FOLDER ? "" : accept;
  input.click();
}

const isAudio = (f: Picked) => !!f.mime?.startsWith("audio/") || /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i.test(f.name);

/** One picked thing in the big box: a photo or video fills it; a song or voice note shows play and a wave; any other file its type. */
function PickedTile({ f, leaving, onOpen, onRemove }: { f: Picked; leaving: boolean; onOpen?: () => void; onRemove: () => void }) {
  const raw = extension(f.name).toUpperCase();
  const [page] = typeColour(/^[A-Z0-9]{1,4}$/.test(raw) ? raw : "FILE");
  return (
    <div className={`message-in relative aspect-square overflow-hidden sq-16 transition-[opacity,transform] duration-150 motion-reduce:transition-none ${leaving ? "scale-[0.86] opacity-0" : ""}`}>
      <button onClick={onOpen} disabled={!onOpen} title={f.name} aria-label={onOpen ? `Open ${f.name}` : f.name} className="absolute inset-0 flex items-center justify-center bg-panel enabled:cursor-pointer">
        {f.preview ? (
          f.mime?.startsWith("video/") ? (
            <PickedVideo src={f.preview} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- the picked photo itself, from memory
            <img src={f.preview} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
          )
        ) : isAudio(f) ? (
          <span className="flex size-full flex-col items-center justify-center gap-1.5 bg-chip-on">
            <span className="flex size-8 items-center justify-center rounded-full bg-accent-fill text-white">
              <PlayIcon size={14} />
            </span>
            <span className="flex h-4 items-center gap-[2.5px]" aria-hidden>
              {[0.35, 0.7, 1, 0.55, 0.85, 0.45, 0.75, 0.4].map((h, i) => (
                <span key={i} className="w-[2.5px] rounded-full bg-chip-on-ink/60" style={{ height: `${h * 100}%` }} />
              ))}
            </span>
          </span>
        ) : (
          <span className="flex size-full items-center justify-center" style={{ background: `color-mix(in srgb, ${page} 14%, transparent)` }}>
            <ExtTile name={f.name} className="size-14 sq-16 text-[12px]" />
          </span>
        )}
      </button>
      <RemoveDisc name={f.name} onClick={onRemove} />
    </div>
  );
}

/** A note to add to a new link as a file: an optional name (this device's when left empty) and its text. */
function NoteSheet({ placeholder, onAdd, onClose }: { placeholder: string; onAdd: (text: string, name: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const ok = !!text.trim();
  return (
    <Sheet labelledBy="note-title" onClose={onClose}>
      <form
        className="px-6 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok) return;
          onAdd(text, name);
          onClose();
        }}
      >
        <h2 id="note-title" className="text-[20px] font-medium">
          Add a note
        </h2>
        <p className="mt-2 text-[14px] text-muted">Shared as a file in the link: JSON, Markdown and code keep their type.</p>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          placeholder={placeholder}
          aria-label="Name"
          className="mt-5 w-full rounded-lg bg-field px-3 py-2 text-[16px] outline-none placeholder:text-muted"
        />
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_TEXT_LENGTH}
          autoFocus
          placeholder="Write or paste text, JSON or code"
          aria-label="Note"
          className="mt-3 block h-[240px] w-full resize-none rounded-lg bg-field px-3 py-2.5 text-[15px] leading-[21px] outline-none placeholder:text-muted"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={TEXT_BUTTON}>
            Cancel
          </button>
          <button type="submit" disabled={!ok} className={FILLED_BUTTON}>
            Add note
          </button>
        </div>
      </form>
    </Sheet>
  );
}

/** The Clipboard to paste from, as in a chat: who and where its pictures come from. */
export interface ShareClipboard {
  clips: SharedClip[];
  selfId?: string;
  nameOf: (deviceId: string) => string;
  pictureUrl: (id: string) => string;
}

/**
 * New link, as on the phone: the note in its own box (the Clipboard a click away at its corner: words go in the note,
 * pictures join what's shared), who can open it and how long it lasts as two half-width menus, then one big box for
 * what's shared: Photos & videos and Files side by side until something's picked, then everything as tiles (a click
 * previews one before the link goes live) with a + tile to add more. Create link is pinned at the foot. Files dropped
 * anywhere on the screen are added.
 */
function NewShare({ api, onView, notify, clipboard, selfName, files, onFiles, onAdd, adding }: SharesPaneProps & { files: Picked[]; onFiles: (files: Picked[]) => void; onAdd: (files: File[]) => void; adding?: { done: number; of: number } }) {
  const [text, setText] = useState("");
  const [who, setWho] = useState<"anyone" | "asked">("anyone");
  const [lasts, setLasts] = useState("24h");
  const [creating, setCreating] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [noting, setNoting] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const more = useRef<HTMLDivElement>(null);
  useMenuDismiss(moreOpen, more, () => setMoreOpen(false));
  /** A picked one open before the link goes live. */
  const [viewing, setViewing] = useState<Picked>();
  /** Tiles shrinking away before they're taken out. */
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);
  const now = useMinute();
  const tooMany = files.length > SHARE_MAX_FILES;
  // Addresses made for the tiles and previews go when their files do, or when this screen closes.
  const shown = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set(files.flatMap((f) => [f.preview, f.src].filter((u): u is string => !!u)));
    for (const url of shown.current) if (!now.has(url)) URL.revokeObjectURL(url);
    shown.current = now;
  }, [files]);
  useEffect(() => () => shown.current.forEach((url) => URL.revokeObjectURL(url)), []);
  const latest = useRef(files);
  useEffect(() => {
    latest.current = files;
  });
  // Notes are files AirVite wrote for this link: one taken out, or left behind when the screen closes without a link, is
  // deleted. Once in a link, deleting the link deletes it (the server's own-file cleanup).
  const notes = useRef(new Set<string>());
  const created = useRef(false);
  const forget = (path: string) => {
    if (notes.current.delete(path)) void window.landrop?.files?.forget?.(path).catch(() => undefined);
  };
  useEffect(
    () => () => {
      if (!created.current) [...notes.current].forEach(forget);
    },
    [],
  );

  const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const remove = (key: string) => {
    const gone = files.find((x) => x.key === key);
    if (gone) forget(gone.path);
    if (reduce) return onFiles(files.filter((x) => x.key !== key));
    setLeaving((l) => new Set(l).add(key));
    setTimeout(() => {
      onFiles(latest.current.filter((x) => x.key !== key));
      setLeaving((l) => {
        const next = new Set(l);
        next.delete(key);
        return next;
      });
    }, 140);
  };
  const pick = (accept: string) => {
    if (accept === NOTE) return setNoting(true);
    openPicker(input.current, accept);
  };
  function pickClip(p: ClipPick) {
    if ("text" in p) return setText((t) => (t.trim() ? `${t.trimEnd()}\n${p.text}` : p.text).slice(0, MAX_TEXT_LENGTH));
    void (async () => {
      const file = await p.picture();
      if (!file) return notify("That picture is no longer available");
      // A link reads its files from this computer: the picture is written into AirVite's folder first.
      const path = await window.landrop?.files?.keep?.(new Uint8Array(await file.arrayBuffer()), file.name).catch(() => undefined);
      if (!path) return notify("Couldn't add that picture");
      const url = URL.createObjectURL(file);
      onFiles([...latest.current, { key: `p${keys++}`, name: file.name, size: file.size, path, mime: file.type, preview: url, src: url }]);
    })();
  }
  async function addNote(text: string, name: string) {
    const { fileName, content, mime } = noteFile(text, name, selfName ?? "", new Set(latest.current.map((f) => f.name)));
    const blob = new Blob([content], { type: mime });
    // A link reads its files from this computer: the note is written into AirVite's folder first.
    const path = await window.landrop?.files?.keep?.(new Uint8Array(await blob.arrayBuffer()), fileName).catch(() => undefined);
    if (!path) return notify("Couldn't add that note");
    notes.current.add(path);
    onFiles([...latest.current, { key: `p${keys++}`, name: fileName, size: blob.size, path, mime, src: URL.createObjectURL(blob) }]);
  }
  function open(f: Picked) {
    if (f.preview || (f.src && (isAudio(f) || isPdf(f.name, f.mime ?? "") || isZip(f.name, f.mime ?? "") || isTableName(f.name) || isTextName(f.name)))) setViewing(f);
  }

  async function create() {
    setCreating(true);
    try {
      const made = await api<ShareDetail>(routes.shares, "POST", {
        files: files.map(asPicked),
        text,
        private: who === "asked",
        expiry: EXPIRY_MS[lasts],
      });
      created.current = true;
      onView({ kind: "detail", id: made.id });
    } catch (err) {
      notify((err as Error).message);
      setCreating(false);
    }
  }

  const ready = files.length > 0 || !!text.trim();
  const until = EXPIRY_MS[lasts];
  const line = adding
    ? "Reading the files…"
    : tooMany
      ? `A link holds at most ${SHARE_MAX_FILES.toLocaleString()} files. Take some out.`
      : !ready
        ? "Add a note or something to share"
        : until == null
          ? "Lasts until you stop it"
          : endsAt(now + until, now).replace(/^e/, "E");
  const canPaste = !!clipboard && hasClipboard(clipboard.clips, clipboard.selfId);
  const media = files.filter((f) => f.preview);
  const tiles = files.slice(0, TILES_SHOWN);

  return (
    <>
      {/* Who can open it, under the title; when it ends, over Create link. */}
      <Header title="New link" subtitle={who === "asked" ? "Only people you let in" : "Anyone on this Wi-Fi with the link"} onBack={() => onView({ kind: "list" })} backAlways />
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onAdd(shownInFolder([...(e.target.files ?? [])]));
          e.target.value = "";
        }}
      />
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        <div className={`page-in px-4 ${COLUMN}`}>
          <div className="relative mt-1 sq-22 bg-field">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={MAX_TEXT_LENGTH}
              placeholder="Write a note… (optional)"
              aria-label="Note (optional)"
              className={`block max-h-[200px] min-h-[112px] w-full resize-none bg-transparent py-3.5 pl-4 text-[15px] leading-[21px] outline-none [field-sizing:content] placeholder:text-muted ${canPaste ? "pr-14" : "pr-4"}`}
            />
            {canPaste && (
              <button onClick={() => setPasting(true)} aria-label="Paste from Clipboard" title="Paste from Clipboard" className="absolute right-1.5 top-1.5 flex size-10 items-center justify-center rounded-full text-accent transition-colors hover:bg-hover">
                <ClipboardIcon size={21} />
              </button>
            )}
          </div>
          <div className="flex gap-2 py-3">
            <MenuPill
              icon={who === "asked" ? <LockIcon size={17} /> : <WifiIcon size={17} />}
              label={who === "asked" ? "Only people I let in" : "Anyone"}
              options={[
                { title: "Anyone", hint: "with the link on this Wi-Fi", chosen: who === "anyone" },
                { title: "Only people I let in", hint: "you allow each one", chosen: who === "asked" },
              ]}
              onPick={(i) => setWho(i === 1 ? "asked" : "anyone")}
            />
            <MenuPill icon={<ClockIcon size={17} />} label={LASTS.find(([id]) => id === lasts)![1]} options={LASTS.map(([id, label]) => ({ title: label, chosen: lasts === id }))} onPick={(i) => setLasts(LASTS[i]![0])} />
          </div>
          <div className="sq-22 bg-field p-2.5">
            {files.length === 0 && !adding ? (
              <>
                <div className="flex flex-wrap gap-2.5">
                  {ADD_WAYS.map(([title, hint, accept], i) => (
                    <button key={title} onClick={() => pick(accept)} className="flex h-[148px] min-w-[136px] flex-1 basis-[136px] flex-col items-center justify-center sq-18 bg-panel transition-all hover:brightness-[0.98] active:scale-[0.98]">
                      <span className="flex size-[52px] items-center justify-center sq-16 bg-chip-on text-chip-on-ink">{addIcon(i, 26)}</span>
                      <span className="mt-2.5 text-[14px] font-semibold">{title}</span>
                      <span className="text-[12px] text-muted">{hint}</span>
                    </button>
                  ))}
                </div>
                <p className="px-2 pb-1 pt-2.5 text-center text-[12.5px] text-muted">Or drop them here. Nothing is copied: they&apos;re read from this computer while the link is on.</p>
              </>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  {tiles.map((f) => (
                    <PickedTile key={f.key} f={f} leaving={leaving.has(f.key)} onOpen={f.preview || f.src ? () => open(f) : undefined} onRemove={() => remove(f.key)} />
                  ))}
                  {adding && (
                    <div className="flex aspect-square items-center justify-center sq-16 bg-panel">
                      <Spinner />
                    </div>
                  )}
                  <div ref={more} className="relative">
                    <button onClick={() => setMoreOpen((o) => !o)} aria-label="Add more" aria-haspopup="menu" aria-expanded={moreOpen} className="flex aspect-square w-full items-center justify-center sq-16 bg-panel text-accent transition-all hover:brightness-[0.98] active:scale-[0.97]">
                      <PlusIcon size={28} />
                    </button>
                    {moreOpen && (
                      <div role="menu" className={`${MENU} min-w-[240px]`}>
                        {ADD_WAYS.map(([title, hint, accept], i) => (
                          <MenuRow
                            key={title}
                            icon={addIcon(i, 17)}
                            title={title}
                            hint={hint}
                            onClick={() => {
                              setMoreOpen(false);
                              pick(accept);
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <p className="px-1 pt-2 text-[12.5px] text-muted" aria-live="polite">
                  {adding
                    ? `Reading ${adding.done.toLocaleString()} of ${adding.of.toLocaleString()}…`
                    : `${files.length === 1 ? "1 item" : `${files.length.toLocaleString()} items`} · ${formatBytes(files.reduce((n, f) => n + f.size, 0))}${files.length > TILES_SHOWN ? ` · ${(files.length - TILES_SHOWN).toLocaleString()} more not shown` : ""}`}
                </p>
              </>
            )}
          </div>
        </div>
      </div>
      <div className={`shrink-0 px-4 pb-3 pt-2 ${COLUMN}`}>
        <p key={line} className={`page-in mb-2.5 truncate text-center text-[13px] ${tooMany ? "font-medium text-danger" : "text-muted"}`} aria-live="polite">
          {line}
        </p>
        <button
          onClick={() => void create()}
          disabled={creating || !!adding || tooMany || !ready}
          className="flex h-14 w-full items-center justify-center gap-2 sq-18 bg-accent-fill text-[16px] font-semibold text-white transition-all hover:brightness-95 active:scale-[0.99] disabled:opacity-40 disabled:hover:brightness-100 disabled:active:scale-100"
        >
          <LinkIcon size={20} />
          {creating ? "Making the link…" : files.length === 0 ? "Create link" : `Create link · ${files.length === 1 ? "1 item" : `${files.length.toLocaleString()} items`}`}
        </button>
      </div>
      {noting && <NoteSheet placeholder={selfName || "Note"} onAdd={(text, name) => void addNote(text, name)} onClose={() => setNoting(false)} />}
      {pasting && clipboard && (
        <ClipboardPicker clips={clipboard.clips} selfId={clipboard.selfId} nameOf={clipboard.nameOf} pictureUrl={clipboard.pictureUrl} onPick={pickClip} onClose={() => setPasting(false)} />
      )}
      {viewing?.preview ? (
        <MediaViewer
          items={media.map((f) => ({ id: f.key, name: f.name, kind: f.mime?.startsWith("video/") ? "video" : "image", src: f.preview!, title: "You", size: f.size }))}
          startId={viewing.key}
          canCopy={false}
          onClose={() => setViewing(undefined)}
        />
      ) : viewing && isAudio(viewing) ? (
        <AudioPage id={`pick:${viewing.key}`} name={viewing.name} src={viewing.src!} size={viewing.size} from="You" when="Not shared yet" onClose={() => setViewing(undefined)} onError={() => { setViewing(undefined); notify("Couldn't play that"); }} />
      ) : viewing ? (
        <FileViewer name={viewing.name} mimeType={viewing.mime ?? ""} title="You" size={viewing.size} src={viewing.src!} onClose={() => setViewing(undefined)} />
      ) : null}
    </>
  );
}

// ── A link's page ──────────────────────────────────────────────────────────────────────────────────────────────────

/** A link's title on its page: its note's first line, else what it holds ("43 files"); never one file's name. */
export function pageTitle(s: Pick<ShareDetail, "text" | "fileList">): string {
  const line = s.text.split("\n").find((l) => l.trim())?.trim().slice(0, 120);
  return line || (s.fileList.length === 1 ? "1 file" : `${s.fileList.length.toLocaleString()} files`);
}

/** What a link holds, by kind: "20 photos, 2 videos, 21 files". */
export function kinds(files: ShareFile[]): string {
  const photos = files.filter((f) => f.mime.startsWith("image/")).length;
  const videos = files.filter((f) => f.mime.startsWith("video/")).length;
  return ([[photos, "photo"], [videos, "video"], [files.length - photos - videos, "file"]] as const)
    .filter(([n]) => n > 0)
    .map(([n, w]) => (n === 1 ? `1 ${w}` : `${n.toLocaleString()} ${w}s`))
    .join(", ");
}

const isSound = (f: ShareFile) => f.mime.startsWith("audio/") || /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i.test(f.name);
/** One AirVite's own viewers can show: a photo or video, a sound, a PDF, a zip, a table or text. */
const canShow = (f: ShareFile) => isPicture(f.mime) || isSound(f) || isPdf(f.name, f.mime) || isZip(f.name, f.mime) || isTableName(f.name) || isTextName(f.name);

/** The page's filter: everything, photos and videos, or the other files. */
type LinkFilter = "all" | "media" | "files";
const FILTERS: [LinkFilter, string][] = [
  ["all", "All"],
  ["media", "Photos & videos"],
  ["files", "Files"],
];

const ITEMS_KEY = "landrop.shares.items";
/** Grid or list for a link's files, kept for every link once picked (as the phones' share_items_view); none until then. */
function useItemsView(): ["grid" | "list" | undefined, (view: "grid" | "list") => void] {
  const [view, setView] = useState<"grid" | "list" | undefined>(() => {
    try {
      const kept = localStorage.getItem(ITEMS_KEY);
      return kept === "grid" || kept === "list" ? kept : undefined;
    } catch {
      return undefined;
    }
  });
  return [
    view,
    (next) => {
      setView(next);
      try {
        localStorage.setItem(ITEMS_KEY, next);
      } catch {
        // Private browsing: the choice lasts until reload.
      }
    },
  ];
}

/** The side panel's place: beside the files once the screen is wide enough for both, as the mockup's; else under the head. */
const WIDE_PX = 860;
function useWide(el: HTMLElement | null): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWide((entry?.contentRect.width ?? 0) >= WIDE_PX));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return wide;
}

/** Whether a file may be taken out of a link: a link keeps its text or at least one file (as the host decides). */
const canRemove = (s: Pick<ShareDetail, "text" | "fileList">) => s.text.trim().length > 0 || s.fileList.length > 1;

/** A menu dropping from the right edge of what opens it (Change ▾, ⋯), so it stays on the screen. */
const MENU_RIGHT = MENU.replace("left-0", "right-0").replace("min-w-full", "min-w-[220px]");
const MENU_LEFT = MENU.replace("min-w-full", "min-w-[220px]");

/**
 * A link's page, as the viewer's page but with the owner's controls (as the phones' ShareDetailScreen): its state and
 * end, its title (the note's first line) and what it holds; the link with Copy link, Share and the QR code (in a sheet);
 * who can open it and how long it lasts, changed in place; anyone waiting (Allow / Reject) and who opened it; Stop link.
 * Then its files, filtered and as a grid or a list, each opening in the app's own viewers, each removable from the
 * list's ⋯ or the tile's (on hover), and on a live link an Add tile (or Add files row) to put more in. An ended link offers Use again (a new link) and Delete in place of the controls. On a wide window the link
 * and its controls sit in a column on the right.
 */
function ShareDetailView({ api, base, token, id, onView, notify }: SharesPaneProps & { id: string }) {
  const [share, setShare] = useState<ShareDetail | null>();
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"stop" | "delete">();
  const [removing, setRemoving] = useState<ShareFile>();
  const [showQr, setShowQr] = useState(false);
  const [filter, setFilter] = useState<LinkFilter>("all");
  const [everyone, setEveryone] = useState(false);
  const [viewing, setViewing] = useState<ShareFile>();
  const [kept, keepView] = useItemsView();
  /** Adding to a live link: its menu open, and how many are being read and put in (the Add tile spins). */
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState<number>();
  const addInput = useRef<HTMLInputElement>(null);
  /** Requests answered just now, sliding away before they leave Waiting. */
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const wide = useWide(box);
  const now = useMinute();
  useEffect(() => {
    let cancelled = false;
    api<ShareDetail>(routes.share(id), "GET").then(
      (s) => !cancelled && setShare(s),
      () => !cancelled && setShare(null),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per link; changes are pushed
  }, [id]);
  useShareEvents((e) => {
    if (e.type === "share:updated" && e.share.id === id) setShare((s) => s && { ...s, ...e.share });
    else if (e.type === "share:request" && e.shareId === id) setShare((s) => s && { ...s, requests: [e.request, ...s.requests.filter((r) => r.who !== e.request.who)] });
    else if (e.type === "share:viewer" && e.shareId === id) setShare((s) => s && { ...s, viewers: [e.viewer, ...s.viewers.filter((v) => v.who !== e.viewer.who)] });
    else if (e.type === "share:deleted" && e.id === id) onView({ kind: "list" });
  });
  const url = share ? (offline ? share.direct : share.url) : undefined;
  const live = share?.state === "open";
  const { svg, png } = useQr(live && showQr ? url : undefined);

  /** A change to the link: the host answers with it as it is now. */
  const change = async (path: string, body?: unknown): Promise<boolean> => {
    setBusy(true);
    try {
      setShare(await api<ShareDetail>(path, "POST", body));
      return true;
    } catch (err) {
      notify((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const act = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      await api(path, "POST", body);
      return true;
    } catch (err) {
      notify((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const answer = async (r: ShareRequest, allow: boolean) => {
    if (!(await act(routes.shareAnswer(id), { who: r.who, allow }))) return;
    const settle = () => setShare((s) => s && { ...s, requests: s.requests.map((x) => (x.who === r.who ? { ...x, state: allow ? "allowed" : "rejected" } : x)) });
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return settle();
    setAnswered((a) => new Set(a).add(r.who));
    setTimeout(() => {
      settle();
      setAnswered((a) => {
        const next = new Set(a);
        next.delete(r.who);
        return next;
      });
    }, 180);
  };
  const copy = () => {
    if (url && copyText(url)) notify("Link copied", true);
  };
  const shareLink = () => {
    if (!url) return;
    const text = `Open my AirVite link on our Wi-Fi: ${url}`;
    if (navigator.share) navigator.share({ title: "Open my AirVite link", text }).catch(() => {});
    else window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };
  const reuse = async () => {
    setBusy(true);
    try {
      const made = await api<ShareDetail>(routes.shareAgain(id), "POST");
      onView({ kind: "detail", id: made.id });
    } catch (err) {
      notify((err as Error).message || "Couldn't make the link");
    } finally {
      setBusy(false);
    }
  };

  const pickToAdd = (accept: string) => {
    setAddOpen(false);
    openPicker(addInput.current, accept);
  };
  /** Picked for this live link: put in where they are on this computer, never copied, as at creation. */
  const addFiles = async (got: File[]) => {
    if (!got.length) return;
    if (tooBigFolder(got)) return notify(TOO_BIG_FOLDER);
    setAdding(got.length);
    try {
      const { picked, unreadable } = await pickedFromFiles(got);
      // Only where they are matters here: the tiles' own pictures come from the host.
      for (const f of picked) [f.preview, f.src].forEach((u) => u && URL.revokeObjectURL(u));
      if (unreadable) notify(unreadable === got.length ? "Only files on this computer can be shared" : `Left out ${unreadable.toLocaleString()} that aren't on this computer`);
      if (!picked.length) return;
      const made = await api<ShareDetail>(routes.shareAddFiles(id), "POST", { files: picked.map(asPicked) });
      setShare(made);
      notify(picked.length === 1 ? "Added to the link" : `${picked.length.toLocaleString()} added to the link`, true);
    } catch (err) {
      notify((err as Error).message || "Couldn't add them");
    } finally {
      setAdding(undefined);
    }
  };

  if (share === null)
    return (
      <>
        <Header title="Share link" onBack={() => onView({ kind: "list" })} backAlways />
        <EmptyState kind="shared" title="This link is gone">
          It was deleted, or made on another Wi-Fi.
        </EmptyState>
      </>
    );
  if (!share)
    return (
      <>
        <Header title="" onBack={() => onView({ kind: "list" })} backAlways />
        <div className="flex justify-center py-10 text-muted">
          <Spinner size={20} />
        </div>
      </>
    );

  const files = share.fileList;
  const waiting = share.private ? share.requests.filter((r) => r.state === "pending") : [];
  const mediaCount = files.filter((f) => isPicture(f.mime)).length;
  const filesCount = files.length - mediaCount;
  // Both kinds there: the chips; one kind only: All is all there is.
  const chips = mediaCount > 0 && filesCount > 0;
  const chosen = chips ? filter : "all";
  const shown = chosen === "all" ? files : files.filter((f) => isPicture(f.mime) === (chosen === "media"));
  // Grid when it's mostly photos and videos, until the owner picks; the pick is kept for every link.
  const grid = kept ? kept === "grid" : mediaCount * 2 >= files.length;
  const removable = live && canRemove(share);
  const title = pageTitle(share);
  const fileSrc = (f: ShareFile) => `${base}${routes.shareFile(share.id, f.id)}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
  const open = (f: ShareFile) => {
    if (canShow(f)) setViewing(f);
    else notify(`AirVite can’t show “${f.name}”`);
  };
  const counts: Record<LinkFilter, number> = { all: files.length, media: mediaCount, files: filesCount };
  const media = shown.filter((f) => isPicture(f.mime));
  const few = everyone ? share.viewers : share.viewers.slice(0, 5);

  const side = (
    <div className="flex flex-col">
      {!live ? (
        <>
          <p className="pb-3 text-[14px] text-muted">{share.state === "stopped" ? "This link was stopped. Nobody can open it any more." : "This link has expired. Nobody can open it any more."}</p>
          <div className="flex gap-2">
            <button
              disabled={busy}
              onClick={() => void reuse()}
              className="flex h-12 flex-1 items-center justify-center gap-2 pill bg-accent-fill text-[15px] font-semibold text-white transition-all hover:brightness-95 active:scale-[0.98] disabled:opacity-50"
            >
              <RestartIcon size={18} />
              {busy ? "Making the link…" : "Use again"}
            </button>
            <button onClick={() => setConfirm("delete")} className="flex h-12 items-center justify-center gap-2 pill bg-field px-5 text-[15px] font-semibold text-danger transition-colors hover:bg-hover">
              <TrashIcon size={18} />
              Delete
            </button>
          </div>
        </>
      ) : !url ? (
        <p className="text-[14px] text-muted">Join a Wi-Fi first: people open the link over it.</p>
      ) : (
        <>
          {/* The link on one line, Copy link filled at its end: the main thing to do here. */}
          <div className="flex h-12 items-center pill bg-field pl-4 pr-[5px]">
            <button onClick={copy} className="min-w-0 flex-1 truncate text-left text-[13.5px] text-muted" aria-label="Copy the link">
              {url.replace(/^[a-z]+:\/\//, "")}
            </button>
            <button onClick={copy} className="ml-2 shrink-0 pill bg-accent-fill px-3.5 py-[9px] text-[14px] font-semibold text-white transition-all hover:brightness-95 active:scale-[0.97]">
              Copy link
            </button>
          </div>
          <div className="mt-2.5 flex gap-2">
            <CodeAction icon={<ShareIcon size={18} />} label="Share" onClick={shareLink} />
            <CodeAction icon={<QrIcon size={18} />} label="QR code" onClick={() => setShowQr(true)} />
          </div>
        </>
      )}
      {live && (
        <LinkCard title="General access">
          <AccessRow
            wrap={wide}
            icon={share.private ? <LockIcon size={19} /> : <WifiIcon size={19} />}
            title={share.private ? "Only people you let in" : "Anyone on this Wi-Fi"}
            hint={share.private ? "You allow each person who asks" : "Anyone with the link can open it"}
            options={[
              { title: "Anyone", hint: "with the link on this Wi-Fi", chosen: !share.private },
              { title: "Only people I let in", hint: "you allow each one", chosen: share.private },
            ]}
            onPick={async (i) => {
              const priv = i === 1;
              if (priv === share.private) return;
              if (await change(routes.shareAccess(id), { private: priv })) notify(priv ? "Only people you let in can open it now" : "Anyone with the link can open it now", true);
            }}
          />
          <AccessRow
            wrap={wide}
            icon={<ClockIcon size={19} />}
            title={share.until === null ? "Lasts until you stop it" : endsIn(share.until, now).replace(/^./, (c) => c.toUpperCase())}
            hint={share.until === null ? "No end time" : endsAt(share.until, now).replace(/^./, (c) => c.toUpperCase())}
            options={LASTS.map(([key, label]) => ({ title: label, hint: EXPIRY_MS[key] === null ? undefined : "from now", chosen: share.lasts === EXPIRY_MS[key] }))}
            onPick={async (i) => {
              const lasts = EXPIRY_MS[LASTS[i]![0]]!;
              if (await change(routes.shareLasts(id), { expiry: lasts })) notify(lasts === null ? "Lasts until you stop it" : endsAt(Date.now() + lasts, Date.now()).replace(/^./, (c) => c.toUpperCase()), true);
            }}
          />
        </LinkCard>
      )}
      {waiting.length > 0 && (
        <LinkCard title={`Waiting · ${waiting.length.toLocaleString()}`}>
          {waiting.map((r) => (
            <div key={r.who} className={`message-in transition-[opacity,transform] duration-150 motion-reduce:transition-none ${answered.has(r.who) ? "translate-x-4 opacity-0" : ""}`}>
              <PersonRow name={r.name} seed={r.who} line={`${deviceOf(r.ua)} · ${formatListTime(r.at)}`} strong>
                <button disabled={busy} onClick={() => void answer(r, false)} className="sq-16 bg-danger/10 px-3.5 py-[7px] text-[13px] font-medium text-danger transition-all active:scale-[0.97] disabled:opacity-40">
                  Reject
                </button>
                {live && (
                  <button disabled={busy} onClick={() => void answer(r, true)} className="ml-1.5 sq-12 bg-accent-fill px-5 py-2.5 text-[14px] font-medium text-white transition-all hover:brightness-90 active:scale-[0.97] disabled:opacity-40">
                    Allow
                  </button>
                )}
              </PersonRow>
            </div>
          ))}
        </LinkCard>
      )}
      {share.viewers.length > 0 && (
        <LinkCard title={`Opened by · ${share.viewers.length.toLocaleString()}`}>
          {/* Named as they gave it, else by their browser ("Chrome on Android"; the host decides), and when they opened it. */}
          {few.map((v) => (
            <PersonRow key={v.who} name={v.name ?? v.ua} seed={v.who} line={v.at !== undefined ? opened(ago(v.at, now)) : ""} />
          ))}
          {share.viewers.length > 5 && (
            <button onClick={() => setEveryone((e) => !e)} className="mt-1 self-start pill px-2 py-2 text-[14px] font-semibold text-chip-on-ink transition-colors hover:bg-hover">
              {everyone ? "Show fewer" : `Show all ${share.viewers.length.toLocaleString()}`}
            </button>
          )}
        </LinkCard>
      )}
      {live && (
        <button
          onClick={() => setConfirm("stop")}
          className="my-1 flex h-12 w-full items-center justify-center gap-2 pill bg-field text-[15px] font-semibold text-danger transition-colors hover:bg-hover"
        >
          <LinkOffIcon size={18} />
          Stop link
        </button>
      )}
    </div>
  );

  // The files' column: on a wide window the page's own shade, the side panel's lighter one beside it (as the mockup's).
  const page = wide ? "bg-bar dark:bg-app" : "bg-panel";
  const gutter = wide ? "px-7" : "px-4";
  const main = (
    <>
      <div className={`${gutter} ${wide ? "pb-[18px] pt-1" : "pb-3"}`}>
        <div className="flex items-center gap-2.5">
          <StatusPill s={share} />
          {live && <span className="truncate text-[13.5px] text-muted">{endsIn(share.until, now).replace(/^./, (c) => c.toUpperCase())}</span>}
        </div>
        <h1 className={`mt-2 line-clamp-3 font-semibold text-foreground select-text [overflow-wrap:anywhere] ${wide ? "text-[26px] leading-[1.2] tracking-[-0.01em]" : "text-[19px] leading-6"}`}>{title}</h1>
        <p className={`mt-1 line-clamp-2 text-muted ${wide ? "text-[14px]" : "text-[13.5px]"}`}>
          {[kinds(files) || undefined, files.length ? formatBytes(files.reduce((n, f) => n + f.size, 0)) : undefined, views(share.viewers.length)].filter(Boolean).join(" · ")}
        </p>
        {/* The note in full, when there's more of it than the title. */}
        {share.text.trim() && share.text.trim() !== title && (
          <p className="mt-3 line-clamp-[8] whitespace-pre-wrap sq-18 bg-field px-4 py-3 text-[15px] leading-[21px] select-text [overflow-wrap:anywhere]">{share.text.trim()}</p>
        )}
      </div>
      {!wide && <div className="px-4 pb-1">{side}</div>}
      {files.length > 0 && (
        <div className={`sticky top-0 z-10 flex items-center gap-2 ${page} ${gutter} ${wide ? "pb-3.5 pt-1.5" : "pb-2.5 pt-4"}`}>
          <div role={chips ? "tablist" : undefined} aria-label="Show" className="flex min-w-0 flex-1 gap-2 overflow-x-auto [scrollbar-width:none]">
            {chips ? (
              FILTERS.map(([key, label]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={chosen === key}
                  onClick={() => setFilter(key)}
                  className={`flex h-[34px] shrink-0 items-center whitespace-nowrap pill px-3.5 text-[13.5px] transition-colors ${chosen === key ? "bg-chip-on font-semibold text-chip-on-ink" : "bg-field font-medium text-muted hover:text-foreground"}`}
                >
                  {chosen === key && (
                    <span className="mr-1.5 flex [&>svg]:size-[15px]">
                      <TickIcon />
                    </span>
                  )}
                  {label} {counts[key].toLocaleString()}
                </button>
              ))
            ) : (
              <span className="text-[15px] font-semibold">{mediaCount > 0 ? "Photos & videos" : "Files"}</span>
            )}
          </div>
          <div role="group" aria-label="Show as" className="mr-1 flex shrink-0 pill bg-field p-[3px]">
            {(
              [
                ["list", "List", <ListViewIcon key="l" size={18} />],
                ["grid", "Grid", <GridViewIcon key="g" size={18} />],
              ] as const
            ).map(([key, label, glyph]) => (
              <button
                key={key}
                onClick={() => keepView(key)}
                aria-pressed={(key === "grid") === grid}
                aria-label={label}
                title={label}
                className={`flex size-[34px] items-center justify-center pill transition-colors ${(key === "grid") === grid ? "bg-panel text-foreground" : "text-muted hover:text-foreground"}`}
              >
                {glyph}
              </button>
            ))}
          </div>
        </div>
      )}
      {grid ? (
        <div className={`grid ${wide ? "grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2 px-7 pb-7" : "grid-cols-3 gap-1 px-4 pb-6"}`}>
          {shown.map((f) => (
            <LinkTile key={f.id} f={f} src={thumbOf(base, token, share.id, f)} live={live} removable={removable} onOpen={() => open(f)} onRemove={() => setRemoving(f)} />
          ))}
          {live && (
            <AddMenu open={addOpen} setOpen={setAddOpen} onPick={pickToAdd}>
              <button
                onClick={() => setAddOpen((o) => !o)}
                disabled={adding !== undefined}
                aria-label="Add files"
                aria-haspopup="menu"
                aria-expanded={addOpen}
                className="flex aspect-square w-full flex-col items-center justify-center gap-1 sq-14 bg-field text-accent transition-all hover:bg-hover active:scale-[0.97] disabled:hover:bg-field"
              >
                {adding !== undefined ? (
                  <Spinner />
                ) : (
                  <>
                    <PlusIcon size={28} />
                    <span className="text-[12.5px] font-semibold text-chip-on-ink">Add</span>
                  </>
                )}
              </button>
            </AddMenu>
          )}
        </div>
      ) : (
        <div className={wide ? "px-5 pb-7" : "pb-6"}>
          {shown.map((f) => (
            <LinkFileRow key={f.id} f={f} src={thumbOf(base, token, share.id, f)} live={live} removable={removable} onOpen={() => open(f)} onRemove={() => setRemoving(f)} />
          ))}
          {live && (
            <AddMenu open={addOpen} setOpen={setAddOpen} onPick={pickToAdd} left>
              <button
                onClick={() => setAddOpen((o) => !o)}
                disabled={adding !== undefined}
                aria-haspopup="menu"
                aria-expanded={addOpen}
                className="flex w-full items-center rounded-xl py-1.5 pl-4 pr-2 text-left transition-colors hover:bg-hover disabled:hover:bg-transparent"
              >
                <span className="flex size-12 shrink-0 items-center justify-center sq-12 bg-chip-on text-chip-on-ink">{adding !== undefined ? <Spinner /> : <PlusIcon size={24} />}</span>
                <span className="ml-3.5 min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-chip-on-ink">{adding !== undefined ? "Adding…" : "Add files"}</span>
                  <span className="block truncate text-[13px] text-muted">{adding !== undefined ? (adding === 1 ? "1 item" : `${adding.toLocaleString()} items`) : "Photos, videos and files"}</span>
                </span>
              </button>
            </AddMenu>
          )}
        </div>
      )}
      <input
        ref={addInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(shownInFolder([...(e.target.files ?? [])]));
          e.target.value = "";
        }}
      />
    </>
  );

  return (
    <>
      <div ref={setBox} className="flex min-h-0 flex-1">
        <div className={`flex min-w-0 flex-1 flex-col ${page}`}>
          <Header title="" onBack={() => onView({ kind: "list" })} backAlways />
          <div className="page-in min-h-0 flex-1 overflow-y-auto">{main}</div>
        </div>
        {wide && <aside className="page-in min-h-0 w-[380px] shrink-0 overflow-y-auto bg-panel p-5">{side}</aside>}
      </div>
      {showQr && url && (
        <BottomSheet label="QR code" onClose={() => setShowQr(false)}>
          <div className="flex flex-col items-center px-6 pb-3">
            {/* Always dark on white, the way every camera reads a code best, in either theme. */}
            <div className="flex size-[240px] items-center justify-center sq-28 bg-white p-3.5">
              {svg ? <div key={url} role="img" aria-label="QR code to open this share link" className="qr-code page-in size-full" dangerouslySetInnerHTML={{ __html: svg }} /> : <Spinner size={20} className="text-neutral-500" />}
            </div>
            <p className="mt-3.5 text-[16px] font-semibold">Scan to open</p>
            <p key={String(offline)} className="page-in mt-1 text-center text-[13.5px] text-muted">
              {offline ? "The offline code opens straight from this computer, for a phone with no internet." : "Works on this Wi-Fi while AirVite is on here. Files stay on this computer and travel sealed end to end."}
            </p>
            <div className="mt-4 flex w-full gap-2">
              {png ? (
                <a href={png} download="Open my AirVite link.png" className="flex h-11 min-w-0 flex-1 items-center justify-center gap-2 pill bg-field px-3 text-[14px] font-medium transition-colors hover:bg-hover">
                  <SaveIcon size={18} />
                  <span className="truncate">Save as picture</span>
                </a>
              ) : (
                <CodeAction icon={<SaveIcon size={18} />} label="Save as picture" onClick={() => {}} />
              )}
              {share.url && <CodeAction icon={<WifiIcon size={18} />} label={offline ? "Usual code" : "Offline code"} onClick={() => setOffline((o) => !o)} />}
            </div>
          </div>
        </BottomSheet>
      )}
      {confirm && (
        <BottomSheet label={confirm === "stop" ? "Stop this link?" : "Delete this link?"} onClose={() => setConfirm(undefined)}>
          <h2 className="px-6 text-[20px] font-medium">{confirm === "stop" ? "Stop this link?" : "Delete this link?"}</h2>
          <p className="px-6 py-1.5 text-[14px] text-muted">
            {confirm === "stop"
              ? "Anyone who has it open sees it stopped, and nobody can open it again. You can use it again as a new link, or delete it after."
              : "It leaves your list. The files stay where they are on this computer."}
          </p>
          <div className="flex justify-end gap-2 px-6 py-3">
            <button onClick={() => setConfirm(undefined)} className={TEXT_BUTTON}>
              Cancel
            </button>
            <button
              disabled={busy}
              onClick={async () => {
                const stop = confirm === "stop";
                setConfirm(undefined);
                if (stop) await act(routes.shareStop(id));
                else if (await act(routes.shareDelete(id))) {
                  notify("Link deleted", true);
                  onView({ kind: "list" });
                }
              }}
              className="rounded-lg bg-danger px-5 py-2.5 text-[14px] font-medium text-panel transition-all hover:brightness-90 active:scale-[0.97] disabled:opacity-40"
            >
              {confirm === "stop" ? "Stop link" : "Delete"}
            </button>
          </div>
        </BottomSheet>
      )}
      {removing && (
        <BottomSheet label="Remove from link?" onClose={() => setRemoving(undefined)}>
          <h2 className="px-6 text-[20px] font-medium">Remove from link?</h2>
          <p className="px-6 py-1.5 text-[14px] text-muted [overflow-wrap:anywhere]">“{removing.name}” stops showing for anyone with the link, at once. The file stays on this computer.</p>
          <div className="flex justify-end gap-2 px-6 py-3">
            <button onClick={() => setRemoving(undefined)} className={TEXT_BUTTON}>
              Cancel
            </button>
            <button
              disabled={busy}
              onClick={async () => {
                const f = removing;
                setRemoving(undefined);
                if (await change(routes.shareRemoveFile(id, f.id))) notify("Removed from the link", true);
              }}
              className="rounded-lg bg-danger px-5 py-2.5 text-[14px] font-medium text-panel transition-all hover:brightness-90 active:scale-[0.97] disabled:opacity-40"
            >
              Remove
            </button>
          </div>
        </BottomSheet>
      )}
      {viewing && isPicture(viewing.mime) ? (
        <MediaViewer
          items={media.map((f) => ({ id: f.id, name: f.name, kind: f.mime.startsWith("video/") ? "video" : "image", src: fileSrc(f), thumb: thumbOf(base, token, share.id, f), title: "You", size: f.size }))}
          startId={viewing.id}
          onClose={() => setViewing(undefined)}
        />
      ) : viewing && isSound(viewing) ? (
        <AudioPage
          id={`share:${viewing.id}`}
          name={viewing.name}
          src={fileSrc(viewing)}
          seconds={viewing.seconds}
          size={viewing.size}
          from="You"
          when="In this link"
          onClose={() => setViewing(undefined)}
          onError={() => {
            setViewing(undefined);
            notify("Couldn't play that");
          }}
        />
      ) : viewing ? (
        <FileViewer name={viewing.name} mimeType={viewing.mime} title="You" size={viewing.size} src={fileSrc(viewing)} onClose={() => setViewing(undefined)} />
      ) : null}
    </>
  );
}

/** A small action under the link: its icon and words on a field pill. */
function CodeAction({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex h-11 min-w-0 flex-1 items-center justify-center gap-2 pill bg-field px-3 text-[14px] font-medium text-foreground transition-colors hover:bg-hover active:scale-[0.98]">
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}

/** A card on a link's page: its heading in small capitals, then its rows. */
function LinkCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="my-1.5 flex flex-col sq-20 bg-field pb-2 pl-4 pr-3 pt-3.5">
      <h3 className="mb-1 text-[12px] font-semibold uppercase tracking-[0.8px] text-muted">{title}</h3>
      {children}
    </section>
  );
}

/** One of General access's choices: its icon, what it is now and a line under it, and Change ▾ dropping the graphite menu. */
function AccessRow({ icon, title, hint, options, wrap, onPick }: { icon: ReactNode; title: string; hint: string; options: { title: string; hint?: string; chosen: boolean }[]; wrap?: boolean; onPick: (i: number) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useMenuDismiss(open, box, () => setOpen(false));
  return (
    <div className="flex items-center py-2">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-panel text-accent">{icon}</span>
      <span className="ml-3 min-w-0 flex-1">
        {/* One line each on a phone's width, as the phones'; the side panel's narrower column lets them wrap once. */}
        <span className={`text-[15px] leading-5 ${wrap ? "line-clamp-2" : "block truncate"}`}>{title}</span>
        <span className={`text-[13px] leading-[18px] text-muted ${wrap ? "line-clamp-2" : "block truncate"}`}>{hint}</span>
      </span>
      <div ref={box} className="relative ml-2 shrink-0">
        <button
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-[3px] pill px-2 py-2 text-[14px] font-semibold text-chip-on-ink transition-colors hover:bg-hover"
        >
          Change
          <span className={`transition-transform ${open ? "rotate-180" : ""}`}>
            <ChevronIcon size={14} />
          </span>
        </button>
        {open && (
          <div role="menu" className={MENU_RIGHT}>
            {options.map((o, i) => (
              <MenuRow
                key={o.title}
                title={o.title}
                hint={o.hint}
                chosen={o.chosen}
                onClick={() => {
                  setOpen(false);
                  onPick(i);
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Someone on a link's page (asking, or who opened it): their face, name, a line under it, and what can be done. */
function PersonRow({ name, seed, line, strong, children }: { name: string; seed: string; line: string; strong?: boolean; children?: ReactNode }) {
  return (
    <div className="flex items-center py-2">
      <Avatar name={name} seed={seed} size="header" />
      <span className="ml-3 min-w-0 flex-1">
        <span className={`block truncate text-[15px] ${strong ? "font-semibold" : ""}`}>{name}</span>
        <span className="block truncate text-[13px] text-muted">{line}</span>
      </span>
      {children}
    </div>
  );
}

/**
 * One of a link's files in the grid, a square, and on a live link a small ⋯ at its corner (shown on hover or keyboard
 * focus, as the phones' long press) opening the list row's menu: Remove from link.
 */
function LinkTile({ f, src, live, removable, onOpen, onRemove }: { f: ShareFile; src?: string; live: boolean; removable: boolean; onOpen: () => void; onRemove: () => void }) {
  const [menu, setMenu] = useState(false);
  // A tile near the left edge (the first column in a narrow window) opens its menu rightward, so it never runs off.
  const [rightward, setRightward] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useMenuDismiss(menu, box, () => setMenu(false));
  return (
    <div className="group relative">
      <LinkTileFace f={f} src={src} onOpen={onOpen} />
      {live && (
        <div ref={box} className="absolute right-1 top-1">
          {/* White on a dark disc: readable over any picture. */}
          <button
            onClick={() => {
              setRightward((box.current?.getBoundingClientRect().right ?? Infinity) < 300);
              setMenu((m) => !m);
            }}
            aria-haspopup="menu"
            aria-expanded={menu}
            aria-label={`More for ${f.name}`}
            title="More"
            className={`flex size-7 items-center justify-center rounded-full bg-black/60 text-white transition-[opacity,background-color] hover:bg-black/80 focus-visible:opacity-100 group-hover:opacity-100 ${menu ? "opacity-100" : "opacity-0"}`}
          >
            <MenuIcon size={16} />
          </button>
          {menu && (
            <div role="menu" className={rightward ? MENU_LEFT : MENU_RIGHT}>
              <RemoveRow
                removable={removable}
                onClick={() => {
                  setMenu(false);
                  if (removable) onRemove();
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Remove from link in a file's menu. The last file of a link without a note stays: a link keeps something to show. */
function RemoveRow({ removable, onClick }: { removable: boolean; onClick: () => void }) {
  return <MenuRow icon={<TrashIcon size={18} />} title="Remove from link" hint={removable ? "It stops showing at once" : "A link keeps its last file without a note"} onClick={onClick} />;
}

/** A live link's Add tile or Add files row, and the menu of ways to add it opens (as the new link's + tile's). */
function AddMenu({ open, setOpen, onPick, left, children }: { open: boolean; setOpen: (open: boolean) => void; onPick: (accept: string) => void; left?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useMenuDismiss(open, box, () => setOpen(false));
  return (
    <div ref={box} className="relative">
      {children}
      {open && (
        // Upward: the Add tile and row are the last thing on the page, with nothing below to drop into.
        <div role="menu" className={`${(left ? MENU.replace("left-0", "left-4") : MENU).replace("top-full", "bottom-full").replace("mt-1.5", "mb-1.5").replace("min-w-full ", "")} min-w-[240px]`}>
          {ADD_WAYS.map(([title, hint, accept], i) => (
            <MenuRow key={title} icon={addIcon(i, 17)} title={title} hint={hint} onClick={() => onPick(accept)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** "Opened 2 min ago", "Opened just now", "Opened yesterday, 9:06 pm" from ago's words. */
export const opened = (ago: string): string => `Opened ${/^(Just|Today|Yesterday)/.test(ago) ? ago.replace(/^./, (c) => c.toLowerCase()) : ago}`;

/** A grid tile's face: a photo's or video's picture, a sound's play, another file's type and name. */
function LinkTileFace({ f, src, onOpen }: { f: ShareFile; src?: string; onOpen: () => void }) {
  const [failed, setFailed] = useState(false);
  if (isPicture(f.mime))
    return (
      <button onClick={onOpen} title={f.name} aria-label={`Open ${f.name}`} className="relative block aspect-square w-full overflow-hidden sq-14 bg-field">
        {src && !failed ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small picture from this computer's own server
          <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(true)} />
        ) : (
          <span className="flex size-full items-center justify-center text-muted">{f.mime.startsWith("video/") ? <VideoIcon size={24} /> : <ImageIcon size={24} />}</span>
        )}
        {f.mime.startsWith("video/") && <LengthBadge seconds={f.seconds} />}
      </button>
    );
  const raw = extension(f.name).toUpperCase();
  const [page] = typeColour(/^[A-Z0-9]{1,4}$/.test(raw) ? raw : "FILE");
  return (
    <button onClick={onOpen} title={f.name} aria-label={`Open ${f.name}`} className="relative flex aspect-square w-full items-center justify-center overflow-hidden sq-14 bg-field">
      <span aria-hidden className="absolute inset-0 opacity-[0.12] dark:opacity-[0.18]" style={{ background: page }} />
      <span className="relative flex w-full min-w-0 flex-col items-center p-2">
        {isSound(f) ? (
          <span className="flex size-10 items-center justify-center rounded-full bg-accent-fill text-white">
            <PlayIcon size={16} />
          </span>
        ) : (
          <ExtTile name={f.name} className="h-[46px] w-[38px] sq-8" />
        )}
        <span className="mt-1.5 block w-full truncate text-center text-[11.5px] text-foreground">{f.name}</span>
      </span>
      {isSound(f) && !!f.seconds && <span className="absolute bottom-[5px] left-[5px] pill bg-black/55 px-1.5 py-px text-[11px] font-semibold text-white">{clock(f.seconds)}</span>}
    </button>
  );
}

/** One of a link's files in the list: its picture or type, name and what it is, and ⋯ with Remove from link. */
function LinkFileRow({ f, src, live, removable, onOpen, onRemove }: { f: ShareFile; src?: string; live: boolean; removable: boolean; onOpen: () => void; onRemove: () => void }) {
  const [menu, setMenu] = useState(false);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useMenuDismiss(menu, box, () => setMenu(false));
  const kind = f.mime.startsWith("video/")
    ? ["Video", f.seconds ? clock(f.seconds) : undefined]
    : f.mime.startsWith("image/")
      ? ["Photo"]
      : isSound(f)
        ? ["Audio", f.seconds ? clock(f.seconds) : undefined]
        : [];
  return (
    <div className="flex items-center rounded-xl pl-4 pr-2 transition-colors hover:bg-hover">
      <button onClick={onOpen} className="flex min-w-0 flex-1 items-center py-1.5 text-left" title={f.name}>
        <span className="relative size-12 shrink-0 overflow-hidden sq-12 bg-field">
          {isPicture(f.mime) && src && !failed ? (
            // eslint-disable-next-line @next/next/no-img-element -- a small picture from this computer's own server
            <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(true)} />
          ) : (
            <ExtTile name={f.name} className="size-full" />
          )}
        </span>
        <span className="ml-3.5 min-w-0 flex-1">
          <span className="block truncate text-[15px]">{f.name}</span>
          <span className="block truncate text-[13px] text-muted">{[...kind, formatBytes(f.size)].filter(Boolean).join(" · ")}</span>
        </span>
      </button>
      {live && (
        <div ref={box} className="relative shrink-0">
          <button onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu} aria-label={`More for ${f.name}`} className="flex size-11 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover">
            <MenuIcon size={20} />
          </button>
          {menu && (
            <div role="menu" className={MENU_RIGHT}>
              <RemoveRow
                removable={removable}
                onClick={() => {
                  setMenu(false);
                  if (removable) onRemove();
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
