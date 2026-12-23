"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DocPage } from "./bubble";
import { CantShowSheet } from "./file-viewer";
import { MediaViewer } from "./media-viewer";
import { PdfViewer, isPdf } from "./pdf-viewer";
import { TextViewer, isTextName } from "./text-viewer";
import { VoicePlayer } from "./voice";
import { BackIcon, EyeIcon, FileIcon, FolderIcon, ImageIcon, SaveIcon, Sheet, SoundIcon, Toast, VideoIcon, formatBytes, useEscape, type ToastNotice } from "./ui";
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
const ICONS: Partial<Record<Kind, ReactNode>> = { Photo: <ImageIcon size={15} />, Video: <VideoIcon />, Audio: <SoundIcon size={15} />, Archive: <FolderIcon size={15} /> };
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
export function ZipViewer({ name, title, size, src, download, onClose }: {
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
    return {
      folders: [...folders].sort(([a], [b]) => a.localeCompare(b)),
      files: shown.sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase())),
    };
  }, [files, list, at]);
  const [rows, setRows] = useState({ at, count: ROWS_PER_PAGE });
  const count = rows.at === at ? rows.count : ROWS_PER_PAGE;

  const up = () => (at.length > root.length ? setPath(at.split("/").slice(0, -1).join("/")) : onClose());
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
      <header className="flex items-center gap-1 bg-bar px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6 md:pb-3 md:pt-3">
        <button onClick={up} className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-hover" aria-label={at === root ? "Back to the chat" : "Up one folder"} title="Back">
          <BackIcon />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate text-[17px] font-medium">{at === root ? name : leaf(at)}</p>
          {at === root ? (
            <p className="truncate text-[13px] text-muted">{`${title} · ${formatBytes(size)}`}</p>
          ) : (
            <nav ref={trailBar} aria-label="Folder path" className="flex min-w-0 items-center overflow-x-auto whitespace-nowrap text-[13px] text-muted [scrollbar-width:none]">
              {[name, ...inside.slice(0, -1)].map((part, i) => (
                <span key={i} className="flex shrink-0 items-center">
                  {i > 0 && (
                    <span aria-hidden className="px-1.5">
                      ›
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
          <a href={download} download={name} className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-hover" aria-label={`Save ${name}`} title="Save">
            <SaveIcon size={22} />
          </a>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        {!entries ? (
          <p className="px-6 py-12 text-center text-[14px] text-muted">Reading “{name}”…</p>
        ) : !list ? (
          <p className="px-6 py-12 text-center text-[14px] text-muted">
            Couldn’t open this zip. {"error" in entries && entries.error} Save it to try another app.
          </p>
        ) : (
          <div className="mx-auto max-w-4xl md:py-2">
            {at === root && <Summary files={files} />}
            {here.folders.length + here.files.length === 0 && <p className="px-6 py-16 text-center text-[15px] text-muted">Nothing in here</p>}
            <ul aria-label={`In ${at ? leaf(at) : name}`}>
              {here.folders.slice(0, count).map(([folder, inside]) => (
                <li key={folder}>
                  <button onClick={() => setPath(at ? `${at}/${folder}` : folder)} className="flex w-full items-center gap-3.5 px-4 py-2 text-left hover:bg-hover md:px-5">
                    <span className="flex size-[46px] shrink-0 items-center justify-center rounded-[13px] bg-[#f59e0b]/16 text-[#b45309] dark:text-[#fbbf24]">
                      <FolderIcon />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">{folder}</span>
                      <span className="block text-[12.5px] text-muted">
                        {inside.toLocaleString()} {inside === 1 ? "file" : "files"}
                      </span>
                    </span>
                    <span aria-hidden className="pr-1 text-muted">
                      ›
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
                      className="flex w-full items-center gap-3.5 px-4 py-2 text-left hover:bg-hover md:px-5"
                    >
                      <span className="flex size-12 shrink-0 items-center justify-center">
                        {kindOf(short) === "Photo" ? <Thumb read={read} entry={e} /> : <DocPage name={short} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium">{short}</span>
                        <span className="block text-[12.5px] text-muted">
                          {kindOf(short)} · {formatBytes(e.size)}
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

      {open && opened && (kindOf(opened) === "Photo" || kindOf(opened) === "Video") && (
        <MediaViewer
          items={[{ id: open.entry.path, name: opened, kind: kindOf(opened) === "Photo" ? "image" : "video", src: open.url, title: opened, when: where, size: open.entry.size }]}
          startId={open.entry.path}
          canCopy={false}
          onClose={() => setOpen(undefined)}
        />
      )}
      {open && opened && kindOf(opened) === "Audio" && (
        <Sheet label={opened} onClose={() => setOpen(undefined)}>
          <div className="px-6 pb-4 pt-3">
            <p className="truncate text-[16px] font-semibold">{opened}</p>
            <p className="mb-3 truncate text-[13px] text-muted">{where}</p>
            <VoicePlayer id={open.entry.path} src={open.url} size={open.entry.size} own={false} onError={() => say(`Couldn't play ${opened}`)} />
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

/** A zip's contents at a glance: how many files and folders, how big unpacked and zipped, and how many of each kind. */
function Summary({ files }: { files: ZipEntry[] }) {
  const folders = new Set(files.flatMap((f) => f.path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/")))).size;
  const counts = new Map<Kind, number>();
  for (const f of files) counts.set(kindOf(leaf(f.path)), (counts.get(kindOf(leaf(f.path))) ?? 0) + 1);
  const kinds = KINDS.filter(([kind]) => counts.has(kind));
  const sum = (key: "size" | "packed") => files.reduce((total, f) => total + f[key], 0);
  return (
    <section aria-label="What's in it" className="mx-4 my-2 rounded-[20px] bg-field py-4 md:mx-5">
      <div className="flex items-center gap-4 px-4">
        <DocPage name="a.zip" />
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
      {kinds.length > 0 && (
        <div className="mt-3.5 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
          {kinds.map(([kind, one, many]) => {
            const n = counts.get(kind)!;
            return (
              <span key={kind} className="flex shrink-0 items-center gap-1.5 rounded-full bg-panel px-3 py-1.5 text-[13px] font-medium">
                <span className="flex size-[15px] items-center justify-center text-muted [&_svg]:size-[15px]">{ICONS[kind] ?? <FileIcon size={15} />}</span>
                {n.toLocaleString()} {n === 1 ? one : many}
              </span>
            );
          })}
        </div>
      )}
    </section>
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
/** Bigger photos than this show their kind instead: a thumbnail isn't worth reading that much. */
const MAX_THUMB_BYTES = 15 * 1024 * 1024;

/** A photo inside the zip, drawn small from the zip itself once its row scrolls into view. */
function Thumb({ read, entry }: { read: ReturnType<typeof rangeReader>; entry: ZipEntry }) {
  const box = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (entry.size > MAX_THUMB_BYTES || !box.current) return;
    let made: string | undefined;
    let cancelled = false;
    const observer = new IntersectionObserver(([seen]) => {
      if (!seen?.isIntersecting) return;
      observer.disconnect();
      void inTurn(() => (cancelled ? Promise.resolve(undefined) : unzipEntry(read, entry, /\.svg$/i.test(entry.path) ? "image/svg+xml" : "")))
        .then((blob) => {
          if (!blob || cancelled) return;
          made = URL.createObjectURL(blob);
          setUrl(made);
        })
        .catch(() => {});
    });
    observer.observe(box.current);
    return () => {
      cancelled = true;
      observer.disconnect();
      if (made) URL.revokeObjectURL(made);
    };
  }, [read, entry]);
  return (
    <span ref={box} className="flex size-[46px] items-center justify-center overflow-hidden rounded-[13px] bg-field text-muted">
      {/* eslint-disable-next-line @next/next/no-img-element -- unpacked from the zip in the page */}
      {url ? <img src={url} alt="" decoding="async" className="size-full object-cover" /> : <ImageIcon size={20} />}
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
