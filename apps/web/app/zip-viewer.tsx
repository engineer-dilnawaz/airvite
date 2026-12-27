"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DocPage } from "./bubble";
import { CantShowSheet } from "./file-viewer";
import { MediaViewer } from "./media-viewer";
import { PdfViewer, isPdf } from "./pdf-viewer";
import { TextViewer, isTextName } from "./text-viewer";
import { VoicePlayer, nowPlayingId, stopNow } from "./voice";
import { ArrowRightIcon, BackIcon, EyeIcon, FileIcon, FolderIcon, ImageIcon, MusicIcon, PlayIcon, SaveIcon, Sheet, SortIcon, Toast, VideoIcon, formatBytes, useEscape, type ToastNotice } from "./ui";
import { rangeReader, readZip, unzipEntry, type ZipEntry } from "./zip";

/** Whether a file is a zip this viewer opens. A shared folder travels as a zip too, but opens in the folder browser. */
export const isZip = (name: string, mimeType?: string) => /\.zip$/i.test(name) || mimeType === "application/zip";

/** What kind of file a name is, as a zip's contents are counted and labelled, as on the Android app. */
const KINDS = [
  ["Photo", "Photos", "jpg jpeg png gif webp heic bmp avif svg"],
  ["Video", "Videos", "mp4 mov mkv webm avi 3gp m4v"],
  ["Audio", "Audio", "mp3 m4a aac wav flac ogg opus"],
  ["Document", "Documents", "pdf doc docx xls xlsx ppt pptx csv tsv txt md rtf pages numbers key"],
  ["Code", "Code", ""],
  ["Archive", "Archives", "zip rar 7z tar gz"],
  ["File", "Other", ""],
] as const;
type Kind = (typeof KINDS)[number][0];
const kindOf = (name: string): Kind => {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return KINDS.find(([, , exts]) => exts.split(" ").includes(ext))?.[0] ?? (isTextName(name) ? "Code" : "File");
};
const ICONS: Partial<Record<Kind, ReactNode>> = { Photo: <ImageIcon size={15} />, Video: <VideoIcon size={15} />, Audio: <MusicIcon size={15} />, Archive: <FolderIcon size={15} /> };
/** How a zip's files are ordered: by name, kind or size, each either way (named as the Sort sheet says it). */
const SORTS = [
  ["name", "Name", "A to Z", "Z to A"],
  ["kind", "Kind", "Photos first", "Other first"],
  ["size", "Size", "Smallest first", "Largest first"],
] as const;
type SortBy = (typeof SORTS)[number][0];
/** A song from a zip plays under this id, so leaving the zip stops it and nothing else. */
const SOUND = "zip:";
/** Whether a file inside opens here: a picture, a video, audio, a PDF, text, code or a table. */
const opensHere = (name: string) => ["Photo", "Video", "Audio"].includes(kindOf(name)) || isPdf(name) || isTextName(name);
const junk = (path: string) => path.startsWith("__MACOSX") || path.endsWith(".DS_Store");
/** Bigger than this, a file inside is saved with the zip rather than unpacked into the page. */
const MAX_OPEN_BYTES = 512 * 1024 * 1024;
const ROWS_PER_PAGE = 200;
const leaf = (path: string) => path.split("/").pop()!;

/**
 * What's inside a zip on the laptop, like a folder, as on the Android app: at its top, what it holds at a glance (how
 * many files and folders, how big, and of what kinds); then its folders, then its files, photos shown as themselves.
 * A folder opens in place (Back comes out of it); a photo, video, audio, PDF, text, code or table inside opens here,
 * read from the zip by itself without downloading the rest.
 */
export function ZipViewer({ name, size, src, download, onClose }: {
  name: string;
  /** Who sent it and when. */
  title: string;
  size: number;
  src: string;
  download?: string;
  onClose: () => void;
}) {
  const read = useMemo(() => rangeReader(src), [src]);
  const [entries, setEntries] = useState<ZipEntry[] | { error: string }>();
  const [path, setPath] = useState<string>();
  const [open, setOpen] = useState<{ entry: ZipEntry; url: string }>();
  const [busy, setBusy] = useState<string>();
  const [toast, setToast] = useState<ToastNotice>();
  /** A file inside AirVite can't show, tapped: it asks before saving. */
  const [asking, setAsking] = useState<ZipEntry>();
  // A kind's chip tapped: every file of that kind in the whole zip, folders aside.
  const [only, setOnly] = useState<Kind>();
  const [order, setOrder] = useState<{ by: SortBy; descending: boolean }>({ by: "name", descending: false });
  const [sorting, setSorting] = useState(false);
  // A song from the zip stops when the zip is left, as on the phones.
  useEffect(() => () => void (nowPlayingId()?.startsWith(SOUND) && stopNow()), []);

  useEffect(() => {
    let cancelled = false;
    readZip(read, size)
      .then((list) => !cancelled && setEntries(list))
      .catch((err: Error) => !cancelled && setEntries({ error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [read, size]);
  useEffect(() => () => void (open && URL.revokeObjectURL(open.url)), [open]);

  const list = Array.isArray(entries) ? entries : undefined;
  const files = useMemo(() => list?.filter((e) => !e.folder && !junk(e.path)) ?? [], [list]);
  // A zip that's one folder (most are) opens straight into it.
  const root = useMemo(() => {
    if (!list) return "";
    const tops = new Set(list.filter((e) => !junk(e.path)).map((e) => e.path.split("/")[0]));
    const [top] = tops;
    return tops.size === 1 && list.some((e) => e.path.startsWith(`${top}/`)) ? top! : "";
  }, [list]);
  const at = path ?? root;
  // Zips often list only files; their folders come from the paths.
  const here = useMemo(() => {
    const prefix = at ? `${at}/` : "";
    const folders = new Map<string, number>();
    const shown: ZipEntry[] = [];
    for (const e of files) {
      if (!e.path.startsWith(prefix)) continue;
      const rest = e.path.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash < 0) shown.push(e);
      else folders.set(rest.slice(0, slash), (folders.get(rest.slice(0, slash)) ?? 0) + 1);
    }
    for (const e of list ?? []) {
      const rest = e.folder && e.path.startsWith(prefix) ? e.path.slice(prefix.length) : "";
      if (rest && !rest.includes("/") && !junk(e.path) && !folders.has(rest)) folders.set(rest, 0);
    }
    const byName = (a: ZipEntry, b: ZipEntry) => leaf(a.path).toLowerCase().localeCompare(leaf(b.path).toLowerCase());
    const by =
      order.by === "kind"
        ? (a: ZipEntry, b: ZipEntry) => KIND_ORDER.indexOf(kindOf(leaf(a.path))) - KIND_ORDER.indexOf(kindOf(leaf(b.path))) || byName(a, b)
        : order.by === "size"
          ? (a: ZipEntry, b: ZipEntry) => a.size - b.size || byName(a, b)
          : byName;
    const sorted = (es: ZipEntry[]) => es.sort((a, b) => (order.descending ? -by(a, b) : by(a, b)));
    if (only) return { folders: [], files: sorted(files.filter((e) => kindOf(leaf(e.path)) === only)) };
    // Folders first, by name (Z to A too when names are), then its files in the order picked.
    const named = [...folders].sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()));
    return { folders: order.descending && order.by === "name" ? named.reverse() : named, files: sorted(shown) };
  }, [files, list, at, only, order]);
  const [rows, setRows] = useState({ at, count: ROWS_PER_PAGE });
  const count = rows.at === at ? rows.count : ROWS_PER_PAGE;

  // Back leaves a kind first, then climbs out of folders, and closes the zip from where it opened.
  const up = () => (only ? setOnly(undefined) : at.length > root.length ? setPath(at.split("/").slice(0, -1).join("/")) : onClose());

  // Another kind or order picked while scrolled down: its first is right under the chips (in a folder, at the top).
  const scroller = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLElement>(null);
  const picked = `${only} ${order.by} ${order.descending}`;
  const lastPicked = useRef(picked);
  useEffect(() => {
    if (lastPicked.current === picked) return;
    lastPicked.current = picked;
    const box = scroller.current;
    const under = summary.current ? summary.current.offsetTop + summary.current.offsetHeight + 8 : 0;
    if (box && box.scrollTop > under) box.scrollTop = under;
  }, [picked]);
  useEscape(() => (open ? undefined : up()));

  const said = useRef(0);
  const say = (text: string) => setToast({ text, n: ++said.current });
  async function openEntry(e: ZipEntry) {
    const short = leaf(e.path);
    if (e.size > MAX_OPEN_BYTES) return say(`${short} is too big to open inside the zip. Save the zip to open it.`);
    setBusy(e.path);
    try {
      const kind = kindOf(short);
      const type = kind === "Photo" && /\.svg$/i.test(short) ? "image/svg+xml" : isPdf(short) ? "application/pdf" : "";
      const blob = await unzipEntry(read, e, type);
      setOpen({ entry: e, url: URL.createObjectURL(blob) });
    } catch (err) {
      say(`Couldn't open ${short}. ${(err as Error).message}`);
    } finally {
      setBusy(undefined);
    }
  }

  /** Saves one file from inside the zip, got out on its own as when it opens here. */
  async function saveEntry(e: ZipEntry) {
    const short = leaf(e.path);
    if (e.size > MAX_OPEN_BYTES) return say(`${short} is too big to save on its own. Save the zip instead.`);
    try {
      const url = URL.createObjectURL(await unzipEntry(read, e, ""));
      const link = Object.assign(document.createElement("a"), { href: url, download: short });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      say(`Couldn't save ${short}. ${(err as Error).message}`);
    }
  }

  // Inside a folder: the folders above it, from the zip, each going straight back there.
  const inside = at === root ? [] : at.slice(root ? root.length + 1 : 0).split("/");
  const trailBar = useRef<HTMLElement>(null);
  // A long path shows its end, with the folders above a sideways scroll away.
  useEffect(() => {
    if (trailBar.current) trailBar.current.scrollLeft = trailBar.current.scrollWidth;
  }, [at]);
  const opened = open && leaf(open.entry.path);
  const where = `In ${name}`;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={name} className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      <header className="flex items-center gap-1 bg-panel px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6 md:pb-3 md:pt-3">
        <button onClick={up} className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-hover" aria-label={at === root ? "Back to the chat" : "Up one folder"} title="Back">
          <BackIcon />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate text-[22px] font-bold">{at === root ? name : leaf(at)}</p>
          {at === root ? (
            <p className="truncate text-[13px] text-muted">Zip file</p>
          ) : (
            <nav ref={trailBar} aria-label="Folder path" className="flex min-w-0 items-center overflow-x-auto whitespace-nowrap text-[13px] text-muted [scrollbar-width:none]">
              {[name, ...inside.slice(0, -1)].map((part, i) => (
                <span key={i} className="flex shrink-0 items-center">
                  {i > 0 && (
                    <span aria-hidden className="whitespace-pre">
                      {"  ›  "}
                    </span>
                  )}
                  <button
                    onClick={() => setPath([root, ...inside.slice(0, i)].filter(Boolean).join("/"))}
                    className="rounded hover:text-foreground hover:underline active:opacity-60"
                  >
                    {part}
                  </button>
                </span>
              ))}
            </nav>
          )}
        </div>
        {download && (
          <a href={download} download={name} className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover" aria-label={`Save ${name} to Downloads`} title="Save to Downloads">
            <SaveIcon size={22} />
          </a>
        )}
      </header>

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto pb-[calc(88px+env(safe-area-inset-bottom))]">
        {!entries ? (
          <p className="px-6 py-12 text-center text-[14px] text-muted">Reading “{name}”…</p>
        ) : !list ? (
          <p className="px-6 py-12 text-center text-[14px] text-muted">
            Couldn’t open this zip. {"error" in entries && entries.error} Save it to try another app.
          </p>
        ) : (
          <div className="mx-auto max-w-4xl md:py-2">
            {at === root && (
              <>
                <Summary ref={summary} files={files} />
                {/* Its kinds stay under the top bar as it all scrolls, as a chat's Media and Files tabs do. */}
                <KindChips files={files} only={only} onKind={(kind) => setOnly(only === kind ? undefined : kind)} />
              </>
            )}
            {here.folders.length + here.files.length === 0 && <p className="px-6 pt-20 text-center text-[15px] text-muted">Nothing in here</p>}
            <ul aria-label={`In ${at ? leaf(at) : name}`}>
              {here.folders.slice(0, count).map(([folder, inside]) => (
                <li key={folder}>
                  <button onClick={() => setPath(at ? `${at}/${folder}` : folder)} className="flex w-full items-center gap-3.5 px-4 py-[9px] text-left hover:bg-hover md:px-5">
                    <span className="flex size-[46px] shrink-0 items-center justify-center sq-13 bg-[#f59e0b]/16 text-[#b45309] dark:text-[#fbbf24]">
                      <FolderIcon />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">{folder}</span>
                      <span className="block text-[12.5px] text-muted">
                        {inside.toLocaleString()} {inside === 1 ? "file" : "files"}
                      </span>
                    </span>
                    <span aria-hidden className="pr-1 text-muted">
                      <ArrowRightIcon />
                    </span>
                  </button>
                </li>
              ))}
              {here.files.slice(0, Math.max(0, count - here.folders.length)).map((e) => {
                const short = leaf(e.path);
                const opens = opensHere(short);
                return (
                  <li key={e.path}>
                    <button
                      // One AirVite can't show asks first, where the zip may be saved; nothing comes out of it until then.
                      onClick={() => (opens ? void openEntry(e) : download ? setAsking(e) : say(`Save the zip to open ${short}`))}
                      aria-busy={busy === e.path}
                      className="flex w-full items-center gap-3.5 px-4 py-[9px] text-left hover:bg-hover md:px-5"
                    >
                      <span className="flex size-12 shrink-0 items-center justify-center">
                        {kindOf(short) === "Photo" || kindOf(short) === "Video" ? (
                          <Thumb read={read} src={src} entry={e} video={kindOf(short) === "Video"} />
                        ) : (
                          <DocPage name={short} className="h-[47.5px] w-[38px]" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium">{short}</span>
                        <span className="block truncate text-[12.5px] text-muted">
                          {kindOf(short)} · {formatBytes(e.size)}
                          {/* One kind from all over the zip: which folder each is in. */}
                          {only && e.path.includes("/") && e.path.slice(0, e.path.lastIndexOf("/")) !== root && ` · ${e.path.slice(root ? root.length + 1 : 0, e.path.lastIndexOf("/"))}`}
                          {busy === e.path && " · opening…"}
                        </span>
                      </span>
                      {opens && (
                        <span className="pr-1 text-muted" aria-label="Opens here">
                          <EyeIcon size={20} />
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
            {here.folders.length + here.files.length > count && <More onSeen={() => setRows({ at, count: count + ROWS_PER_PAGE })} />}
          </div>
        )}
      </div>
      {/* The order, floating at the foot as an album's filter does: what it's sorted by named once it isn't by name. */}
      {list && (
        <button
          onClick={() => setSorting(true)}
          className="fixed bottom-[calc(16px+env(safe-area-inset-bottom))] left-1/2 flex -translate-x-1/2 items-center gap-2 pill bg-accent-fill px-[22px] py-[13px] text-[15px] font-semibold text-white"
        >
          <SortIcon size={20} />
          {order.by === "name" && !order.descending ? "Sort" : `Sort · ${SORTS.find(([id]) => id === order.by)![1]}`}
        </button>
      )}
      {sorting && (
        // Any pick applies and closes, as the phones' sheet.
        <Sheet label="Sort by" onClose={() => setSorting(false)}>
          <h2 className="px-6 pb-2 pt-2 text-[17px] font-medium">Sort by</h2>
          <div role="radiogroup" aria-label="Sort by">
            {SORTS.map(([id, label]) => (
              <RadioRow key={id} label={label} on={order.by === id} onPick={() => (setOrder({ ...order, by: id }), setSorting(false))} />
            ))}
          </div>
          <p className="pb-1 pl-5 pt-3 text-[13px] font-semibold text-muted">Order</p>
          <div role="radiogroup" aria-label="Order">
            {[false, true].map((descending) => {
              const [, , upLabel, downLabel] = SORTS.find(([id]) => id === order.by)!;
              return (
                <RadioRow
                  key={String(descending)}
                  label={descending ? downLabel : upLabel}
                  on={order.descending === descending}
                  onPick={() => (setOrder({ ...order, descending }), setSorting(false))}
                />
              );
            })}
          </div>
        </Sheet>
      )}

      {open && opened && (kindOf(opened) === "Photo" || kindOf(opened) === "Video") && (
        <MediaViewer
          items={[{ id: open.entry.path, name: opened, kind: kindOf(opened) === "Photo" ? "image" : "video", src: open.url, title: opened, when: where, size: open.entry.size }]}
          startId={open.entry.path}
          canCopy={false}
          onClose={() => setOpen(undefined)}
        />
      )}
      {open && opened && kindOf(opened) === "Audio" && (
        <Sheet
          label={opened}
          onClose={() => {
            // Leaving a song stops it, as on the phones.
            if (nowPlayingId()?.startsWith(SOUND)) stopNow();
            setOpen(undefined);
          }}
        >
          <div className="px-6 pb-4 pt-3">
            <p className="truncate text-[16px] font-semibold">{opened}</p>
            <p className="mb-3 truncate text-[13px] text-muted">{where}</p>
            <VoicePlayer id={SOUND + open.entry.path} src={open.url} size={open.entry.size} own={false} onError={() => say(`Couldn't play ${opened}`)} />
          </div>
        </Sheet>
      )}
      {open && opened && isPdf(opened) && <PdfViewer name={opened} title={where} size={open.entry.size} src={open.url} onClose={() => setOpen(undefined)} />}
      {open && opened && !isPdf(opened) && isTextName(opened) && kindOf(opened) !== "Photo" && (
        <TextViewer name={opened} path={opened} title={where} size={open.entry.size} src={open.url} fileUrl={() => ""} onClose={() => setOpen(undefined)} backLabel="Back to the zip" />
      )}
      {asking && <CantShowSheet name={leaf(asking.path)} onSave={() => void saveEntry(asking)} onClose={() => setAsking(undefined)} />}
      <Toast notice={toast} onGone={() => setToast(undefined)} />
    </div>,
    document.body,
  );
}

/** A zip's contents at a glance: how many files and folders, and how big unpacked and zipped (its kinds are KindChips). */
function Summary({ files, ref }: { files: ZipEntry[]; ref: React.Ref<HTMLElement> }) {
  const folders = new Set(files.flatMap((f) => f.path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/")))).size;
  const sum = (key: "size" | "packed") => files.reduce((total, f) => total + f[key], 0);
  return (
    <section ref={ref} aria-label="What's in it" className="mx-4 my-2 sq-20 bg-field py-4">
      <div className="flex items-center gap-4 px-4">
        <DocPage name="a.zip" className="h-[57.5px] w-[46px]" />
        <div className="min-w-0">
          <p className="text-[16px] font-semibold">
            {files.length.toLocaleString()} {files.length === 1 ? "file" : "files"}
            {folders > 0 && ` · ${folders.toLocaleString()} ${folders === 1 ? "folder" : "folders"}`}
          </p>
          <p className="mt-0.5 text-[13px] text-muted">
            {formatBytes(sum("size"))} unpacked · {formatBytes(sum("packed"))} zipped
          </p>
        </div>
      </div>
    </section>
  );
}

const KIND_ORDER: Kind[] = KINDS.map(([kind]) => kind);

/** How many of each kind a zip holds, a chip each; a tap shows only that kind, from all over the zip, and again everything. */
function KindChips({ files, only, onKind }: { files: ZipEntry[]; only?: Kind; onKind: (kind: Kind) => void }) {
  const counts = new Map<Kind, number>();
  for (const f of files) counts.set(kindOf(leaf(f.path)), (counts.get(kindOf(leaf(f.path))) ?? 0) + 1);
  const kinds = KINDS.filter(([kind]) => counts.has(kind));
  const row = useRef<HTMLDivElement>(null);
  // The one on, wholly in sight: a chip half off the edge, tapped, comes all the way in.
  useEffect(() => {
    row.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [only]);
  if (!kinds.length) return null;
  return (
    <div ref={row} className="sticky top-0 z-10 flex gap-2 overflow-x-auto bg-panel px-4 py-2 [scrollbar-width:none]">
      {kinds.map(([kind, many]) => {
        const n = counts.get(kind)!;
        const on = only === kind;
        return (
          <button
            key={kind}
            aria-pressed={on}
            onClick={() => onKind(kind)}
            className={`flex shrink-0 items-center gap-1.5 pill px-3 py-[7px] text-[13px] font-medium ${on ? "bg-accent-fill text-white" : "bg-field text-foreground"}`}
          >
            <span className={`flex size-[15px] items-center justify-center [&_svg]:size-[15px] ${on ? "text-white" : "text-muted"}`}>{ICONS[kind] ?? <FileIcon size={15} />}</span>
            {n.toLocaleString()} {n === 1 ? kind : many}
          </button>
        );
      })}
    </div>
  );
}

/** One choice in a sheet, as the phones' RadioRow: its name, and a disc that's filled while it's the one. */
function RadioRow({ label, on, onPick }: { label: string; on: boolean; onPick: () => void }) {
  return (
    <button role="radio" aria-checked={on} onClick={onPick} className="flex w-full items-center gap-3.5 px-5 py-3 text-left text-[16px] hover:bg-hover">
      <span className={`flex size-[22px] shrink-0 items-center justify-center rounded-full ${on ? "bg-accent-fill" : "bg-muted/35"}`}>
        {on && <span className="size-2 rounded-full bg-white" />}
      </span>
      {label}
    </button>
  );
}

/** Photos unpacked for their thumbnails at once, at most; the rest wait their turn. */
const THUMBS_AT_ONCE = 3;
let thumbsBusy = 0;
const thumbQueue: (() => void)[] = [];
async function inTurn<T>(job: () => Promise<T>): Promise<T> {
  if (thumbsBusy >= THUMBS_AT_ONCE) await new Promise<void>((go) => thumbQueue.push(go));
  thumbsBusy++;
  try {
    return await job();
  } finally {
    thumbsBusy--;
    thumbQueue.shift()?.();
  }
}
/** Bigger photos and videos than this show their kind instead: a thumbnail isn't worth reading that much. */
const MAX_THUMB_BYTES = 15 * 1024 * 1024;
/** The side a thumbnail is drawn at, as the phones' (twice its 46-point tile, and some). */
const THUMB_PX = 160;
/**
 * Thumbnails made from zips, kept while the app is open so a list filtered, sorted or left and come back to shows them at
 * once: only the small picture, never the photo or video itself. The oldest go past a few hundred.
 */
const made = new Map<string, string>();
const MAX_KEPT_THUMBS = 400;
function keep(key: string, url: string) {
  made.set(key, url);
  for (const [old, oldUrl] of made) {
    if (made.size <= MAX_KEPT_THUMBS) break;
    made.delete(old);
    URL.revokeObjectURL(oldUrl);
  }
}

/** A picture drawn small, cropped to a square as its tile shows it. */
async function small(source: CanvasImageSource, width: number, height: number): Promise<Blob | undefined> {
  const side = Math.min(width, height);
  if (!side) return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(THUMB_PX, side);
  canvas.getContext("2d")?.drawImage(source, (width - side) / 2, (height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob((b) => done(b ?? undefined), "image/jpeg", 0.82));
}

/** Whether a frame is all but black (a fade-in): the next try is further in. */
function dark(video: HTMLVideoElement): boolean {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return false;
  g.drawImage(video, 0, 0, 16, 16);
  const px = g.getImageData(0, 0, 16, 16).data;
  let light = 0;
  for (let i = 0; i < px.length; i += 4) light += px[i]! + px[i + 1]! + px[i + 2]!;
  return light / (px.length / 4) / 3 < 16;
}

/** A video's frame, half a second in (or halfway, if shorter); past a dark one, 3 s and then 10 s in. */
async function videoFrame(blob: Blob): Promise<Blob | undefined> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  try {
    video.src = url;
    await new Promise<void>((ok, fail) => {
      video.onloadedmetadata = () => ok();
      video.onerror = () => fail(new Error("unreadable"));
    });
    const at = (t: number) =>
      new Promise<void>((ok, fail) => {
        video.onseeked = () => ok();
        video.onerror = () => fail(new Error("unreadable"));
        video.currentTime = Math.min(t, video.duration || t);
      });
    await at(Math.min(0.5, (video.duration || 1) / 2));
    for (const later of [3, 10]) {
      if (!dark(video) || later >= video.duration) break;
      await at(later);
    }
    return await small(video, video.videoWidth, video.videoHeight);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** A photo, drawing or video inside the zip, drawn small from the zip itself once its row scrolls into view. */
function Thumb({ read, src, entry, video }: { read: ReturnType<typeof rangeReader>; src: string; entry: ZipEntry; video: boolean }) {
  const key = `${src} ${entry.path}`;
  const box = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState(() => made.get(key));
  useEffect(() => {
    if (made.has(key) || entry.size > MAX_THUMB_BYTES || !box.current) return;
    let cancelled = false;
    const observer = new IntersectionObserver(([seen]) => {
      if (!seen?.isIntersecting) return;
      observer.disconnect();
      void inTurn(async () => {
        if (cancelled) return undefined;
        const svg = /\.svg$/i.test(entry.path);
        const blob = await unzipEntry(read, entry, svg ? "image/svg+xml" : "");
        // A drawing stays itself, sharp at any size; a photo or video is drawn small, and only that is kept.
        if (svg) return blob;
        if (video) return videoFrame(blob);
        const bitmap = await createImageBitmap(blob);
        try {
          return await small(bitmap, bitmap.width, bitmap.height);
        } finally {
          bitmap.close();
        }
      })
        .then((picture) => {
          if (!picture) return;
          const shown = URL.createObjectURL(picture);
          keep(key, shown);
          if (!cancelled) setUrl(shown);
        })
        .catch(() => {});
    });
    observer.observe(box.current);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [read, entry, key, video]);
  return (
    <span ref={box} className="relative flex size-[46px] items-center justify-center overflow-hidden sq-13 bg-field text-muted">
      {/* eslint-disable-next-line @next/next/no-img-element -- made from the zip in the page */}
      {url ? <img src={url} alt="" decoding="async" className="size-full object-cover" /> : video ? <VideoIcon size={20} /> : <ImageIcon size={20} />}
      {url && video && (
        <span className="absolute flex size-[22px] items-center justify-center rounded-full bg-black/45 text-white">
          <PlayIcon size={11} />
        </span>
      )}
    </span>
  );
}

/** The foot of a long list: when it scrolls into view, the next page of rows is drawn. */
function More({ onSeen }: { onSeen: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(([seen]) => seen?.isIntersecting && onSeen());
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [onSeen]);
  return <div ref={ref} className="h-10" />;
}
