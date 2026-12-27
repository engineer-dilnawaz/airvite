"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AttachSheet } from "./attach-sheet";
import { FileViewer, canOpenFile } from "./file-viewer";
import { MediaViewer, type MediaItem } from "./media-viewer";
import { MAX_ATTACHMENT_BYTES } from "@landrop/protocol";
import { DocPage, ZipIcon, extension, typeColour } from "./bubble";
import { Img, isHeic } from "./heic";
import { BackIcon, CloseIcon, RoundPickMark, PlayIcon, PlusIcon, SoundIcon, StreamIcon, TrashIcon, UploadIcon, formatBytes } from "./ui";
import { VideoStill } from "./video-still";

/** Photos this big aren't drawn as thumbnails: decoding them would stall the page. */
const MAX_THUMB_BYTES = 30 * 1024 * 1024;

/** A photo or video that can be looked at full screen before it's sent. */
const viewable = (f: File) => f.type.startsWith("image/") || f.type.startsWith("video/");
/** A PDF, a zip or a text file: read in AirVite's own viewer before it's sent, as the phones do. */
const readable = (f: File) => canOpenFile(f.name, f.type, true);

/** A picked file in the viewer it opens in once sent, read straight from this computer; nothing to save, it's here. */
function PickedFileViewer({ file, onClose }: { file: File; onClose: () => void }) {
  const src = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(src), [src]);
  return <FileViewer name={file.name} mimeType={file.type} title={`Picked · ${formatBytes(file.size)}`} size={file.size} src={src} onClose={onClose} />;
}

/** Copy or Stream for everything picked: whether they stream, and the choice changing it. */
/** `copyOff`: everything picked is too big to copy, so it streams and Copy can't be chosen. */
type Way = { stream: boolean; choose: (stream: boolean) => void; copyOff?: boolean };

/** "3 items · 12 MB". */
const countLine = (files: File[]) => `${files.length} ${files.length === 1 ? "item" : "items"} · ${formatBytes(files.reduce((sum, f) => sum + f.size, 0))}`;

/**
 * What's picked to send, inside the composer above the words, as the phones' PickedTray: how many and how big, Clear
 * all, Copy or Stream where files can stream, then one small framed card each with its own ✕: as many as fit across,
 * the last one "+N View all" when there are more, which opens them all in a grid. A photo or video shows itself; any
 * other file its type, with its name under it. A sideways drag across the tray picks Copy (left) or Stream (right).
 */
export function PickedTray({
  files,
  streams,
  canStream,
  mustStream,
  setStreams,
  removeFile,
  way,
  onAdd,
}: {
  files: File[];
  streams: (file: File) => boolean;
  /** Whether picked files may stream from here instead of uploading; not in the Wi-Fi Lounge. */
  canStream: boolean;
  mustStream: (file: File) => boolean;
  setStreams: (file: File, on: boolean) => void;
  removeFile: (index: number) => void;
  /** To paired phones that play streams: Copy (each one gets a copy) or Stream (it stays on this laptop), remembered. */
  way?: Way;
  /** More picked from the grid's Add more. */
  onAdd: (files: File[]) => void;
}) {
  /** The picked file open full screen, by its place in `files`. */
  const [viewing, setViewing] = useState<number>();
  const [reading, setReading] = useState<File>();
  const [all, setAll] = useState(false);
  // Elsewhere, as the phones have it: one Copy or Stream for everything picked; what's too big to copy streams anyway.
  const only = files.length > 0 && files.every(mustStream);
  const picked: Way | undefined =
    way ??
    (canStream
      ? {
          stream: files.some((f) => !mustStream(f) && streams(f)),
          choose: (on) => files.forEach((f) => !mustStream(f) && setStreams(f, on)),
        }
      : undefined);
  const choice: Way | undefined = picked && (only ? { stream: true, choose: () => {}, copyOff: true } : picked);
  const note =
    choice &&
    (only
      ? "Too big to copy"
      : choice.stream
        ? "Plays from this laptop"
        : files.some(mustStream)
          ? `Over ${formatBytes(MAX_ATTACHMENT_BYTES)} streams`
          : "Theirs to keep");
  // As many cards as fit across (76 wide, 8 apart), the last one View all when there are more.
  const rowRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = rowRef.current!;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);
  const fit = Math.max(2, Math.floor((width + 8) / 84));
  const shown = files.length > fit ? files.slice(0, fit - 1) : files;
  const swipe = useSwipeToChoose(choice?.choose);
  // From the end, so each index still points at the file it meant.
  const clear = () => files.forEach((_, i) => removeFile(files.length - 1 - i));
  return (
    <section aria-label="Picked to send" className="pb-0.5 pt-3" {...swipe}>
      <div className="m3 flex items-center px-4 text-[13px]">
        <span className="min-w-0 flex-1 truncate text-muted">{countLine(files)}</span>
        {files.length > 1 && (
          <button onClick={clear} className="pill px-2 py-1 font-semibold text-chip-on-ink transition-colors hover:bg-hover">
            Clear all
          </button>
        )}
      </div>
      {choice && note && <SendWayRow way={choice} note={note} className="mt-2.5" ground="bg-field dark:bg-panel" />}
      <div ref={rowRef} className="mt-2 flex gap-2 px-3">
        {shown.map((f, i) => (
          <div key={`${f.name}-${f.size}-${i}`} className="w-[76px] shrink-0">
            <Frame round={14} className="size-[76px]">
              {viewable(f) || readable(f) ? (
                <button onClick={() => (viewable(f) ? setViewing(i) : setReading(f))} aria-label={`Look at ${f.name}`} className="block size-full cursor-zoom-in">
                  <Face file={f} />
                </button>
              ) : (
                <Face file={f} />
              )}
              <button
                aria-label={`Remove ${f.name}`}
                title="Remove"
                onClick={() => removeFile(i)}
                className="absolute right-1 top-1 flex size-[22px] items-center justify-center rounded-full bg-black/55 text-white"
              >
                <CloseIcon size={13} />
              </button>
            </Frame>
            {/* A photo or video shows itself; only other files need their name. */}
            {!viewable(f) && (
              <span className="m3 mt-1 block truncate text-[11.5px] text-muted" title={f.name}>
                {f.name}
              </span>
            )}
          </div>
        ))}
        {/* The next one shows through, darkened under how many more there are and View all, all inside the card. */}
        {shown.length < files.length && (
          <button onClick={() => setAll(true)} aria-label={`View all ${files.length}`} className="block size-[76px] shrink-0 text-left">
            <Frame round={14} className="size-full">
              <Face file={files[shown.length]!} />
              <span className="absolute inset-0 flex flex-col items-center justify-center bg-black/70 text-white">
                <span className="m3 text-[18px] font-semibold">+{(files.length - shown.length).toLocaleString()}</span>
                <span className="m3 text-[11px] font-medium text-white/85">View all</span>
              </span>
            </Frame>
          </button>
        )}
      </div>
      {reading && <PickedFileViewer file={reading} onClose={() => setReading(undefined)} />}
      {viewing !== undefined && files[viewing] && (
        <PickedViewer
          files={files}
          start={viewing}
          onRemove={(i) => {
            // The last photo or video gone: nothing left to look at.
            if (files.filter(viewable).length === 1) setViewing(undefined);
            removeFile(i);
          }}
          onClose={() => setViewing(undefined)}
        />
      )}
      {all && (
        <PickedGrid
          files={files}
          way={choice}
          note={note}
          onRemove={(gone) => [...gone].sort((a, b) => b - a).forEach(removeFile)}
          onAdd={onAdd}
          onClose={() => setAll(false)}
        />
      )}
    </section>
  );
}

/** A picked item's shape, as the phones' pickedFrame: rounded, flat, with nothing drawn round it. */
function Frame({ round, className = "", children }: { round: number; className?: string; children: ReactNode }) {
  return (
    <div className={`relative overflow-hidden ${className}`} style={{ borderRadius: `calc(${round}px * var(--sq))` }}>
      {children}
    </div>
  );
}

/**
 * A sideways drag anywhere on it picks Copy or Stream, as the phones' swipeToChoose: right to Stream, left to Copy,
 * once it's gone 32px across and twice as far across as down. The click it ends with then does nothing.
 */
function useSwipeToChoose(choose?: (stream: boolean) => void) {
  const from = useRef<{ x: number; y: number; done: boolean }>(undefined);
  const swallow = useRef(false);
  if (!choose) return {};
  return {
    onPointerDownCapture: (e: React.PointerEvent) => {
      from.current = { x: e.clientX, y: e.clientY, done: false };
      swallow.current = false;
    },
    onPointerMoveCapture: (e: React.PointerEvent) => {
      const f = from.current;
      if (!f || f.done || !e.buttons) return;
      const dx = e.clientX - f.x;
      const dy = e.clientY - f.y;
      if (Math.abs(dy) > 32) return void (from.current = undefined);
      if (Math.abs(dx) > 32 && Math.abs(dx) > 2 * Math.abs(dy)) {
        f.done = true;
        swallow.current = true;
        choose(dx > 0);
      }
    },
    onPointerUpCapture: () => void (from.current = undefined),
    onClickCapture: (e: React.MouseEvent) => {
      if (!swallow.current) return;
      swallow.current = false;
      e.stopPropagation();
      e.preventDefault();
    },
  };
}

/** Copy or Stream for everything picked, with one line saying what that means: the same height either way. */
function SendWayRow({ way, note, className = "", ground }: { way: Way; note: string; className?: string; ground: string }) {
  return (
    <div className={`flex items-center px-4 ${className}`}>
      <SendWay stream={way.stream} choose={way.choose} ground={ground} copyOff={way.copyOff} />
      <span key={note} className="note-in m3 ml-2.5 min-w-0 flex-1 truncate text-[12.5px] text-muted">
        {note}
      </span>
    </div>
  );
}

/**
 * Copy or Stream, as the phones' SendWay: a small pill whose lit half slides (springing, 0.8 damping) under whichever
 * way is chosen, each half as wide as its own label. Copy sends each one a copy they keep; Stream keeps it on this
 * laptop and they play or save it from here while it's here. A click or the arrow keys switch it.
 */
function SendWay({ stream, choose, ground, copyOff = false }: { stream: boolean; choose: (stream: boolean) => void; ground: string; copyOff?: boolean }) {
  const copyRef = useRef<HTMLButtonElement>(null);
  const streamRef = useRef<HTMLButtonElement>(null);
  const [widths, setWidths] = useState<[number, number]>([0, 0]);
  // Where it first shows it's already in place; it slides only when the choice changes.
  const [placed, setPlaced] = useState(false);
  useLayoutEffect(() => {
    const measure = () => setWidths([copyRef.current!.offsetWidth, streamRef.current!.offsetWidth]);
    const observer = new ResizeObserver(measure);
    observer.observe(copyRef.current!);
    observer.observe(streamRef.current!);
    measure();
    const frame = requestAnimationFrame(() => setPlaced(true));
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  const motion = placed ? "var(--spring-08-400-ms) var(--spring-08-400)" : "0ms";
  const half = (on: boolean) =>
    `pill relative flex items-center px-3 py-1.5 transition-colors duration-180 ease-(--spring-1-1500) ${on ? "text-white" : "text-muted hover:text-foreground"}`;
  return (
    <div
      role="radiogroup"
      aria-label="Send as"
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          choose(e.key === "ArrowRight");
        }
      }}
      className={`pill relative flex shrink-0 p-[3px] ${ground}`}
    >
      {widths[0] > 0 && (
        <span
          aria-hidden
          className="pill absolute inset-y-[3px] left-[3px] bg-accent-fill"
          style={{ width: widths[stream ? 1 : 0], translate: `${stream ? widths[0] : 0}px 0`, transition: `translate ${motion}, width ${motion}` }}
        />
      )}
      <button
        ref={copyRef}
        role="radio"
        aria-checked={!stream}
        disabled={copyOff}
        tabIndex={stream ? -1 : 0}
        title={copyOff ? `Over ${formatBytes(MAX_ATTACHMENT_BYTES)}: too big to copy` : "Each one gets a copy to keep"}
        onClick={() => choose(false)}
        className={`${half(!stream)} disabled:text-muted/40 disabled:hover:text-muted/40`}
      >
        <UploadIcon size={15} />
        <span className="m3 ml-1.5 text-[13px] font-semibold">Copy</span>
      </button>
      <button ref={streamRef} role="radio" aria-checked={stream} tabIndex={stream ? 0 : -1} title="Stays on this laptop; they play or save it from here" onClick={() => choose(true)} className={half(stream)}>
        <StreamIcon size={15} />
        <span className="m3 ml-1.5 text-[13px] font-semibold">Stream</span>
      </button>
    </div>
  );
}

/** The picked photos and videos full screen, from the files on this device: swipe between them, or remove one. */
function PickedViewer({ files, start, onRemove, onClose }: { files: File[]; start: number; onRemove: (index: number) => void; onClose: () => void }) {
  // Each entry keeps its place in `files`, which is also its id, so removing one points at the right file.
  const urls = useMemo(() => files.map((f) => (viewable(f) ? URL.createObjectURL(f) : undefined)), [files]);
  useEffect(() => () => urls.forEach((u) => u && URL.revokeObjectURL(u)), [urls]);
  const items: MediaItem[] = files.flatMap((f, i) =>
    urls[i] ? [{ id: String(i), name: f.name, kind: f.type.startsWith("video/") ? "video" : "image", src: urls[i], title: `Picked · ${formatBytes(f.size)}` }] : [],
  );
  if (!items.length) return null;
  return <MediaViewer items={items} startId={String(start)} onRemove={(id) => onRemove(Number(id))} onClose={onClose} />;
}

/**
 * Everything picked, full screen over the wallpaper, three across or more to fill the window, as the phones' PickedGrid: a click opens a photo or
 * video, each tile's ✕ removes it, Add more picks more, and Select (or press and hold one) marks some to remove, Select
 * all marking them all and Cancel none. Copy or Stream sits above the items. Escape steps back.
 */
function PickedGrid({
  files,
  way,
  note,
  onRemove,
  onAdd,
  onClose,
}: {
  files: File[];
  way?: Way;
  note?: string;
  onRemove: (indexes: Set<number>) => void;
  onAdd: (files: File[]) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<Set<number>>();
  const [viewing, setViewing] = useState<number>();
  const selecting = picked !== undefined;
  const chosen = picked ?? new Set<number>();
  const [adding, setAdding] = useState(false);
  const [reading, setReading] = useState<File>();
  const toggle = (i: number) => setPicked((p) => (p?.has(i) ? new Set([...p].filter((x) => x !== i)) : new Set([...(p ?? []), i])));
  // Nothing left: nothing to show.
  useEffect(() => {
    if (!files.length) onClose();
  }, [files.length, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The Attach sheet over it, or a viewer, takes its own Escape first.
      if (e.key !== "Escape" || viewing !== undefined || adding || reading) return;
      e.stopPropagation();
      if (selecting) setPicked(undefined);
      else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selecting, viewing, adding, reading, onClose]);
  const swipe = useSwipeToChoose(way && !selecting && viewing === undefined ? way.choose : undefined);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const held = useRef(false);
  const fade = "note-in";
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Attached" className="fixed inset-0 z-50" {...swipe}>
      <div className="wallpaper flex size-full flex-col">
      {/* Selecting swaps the header and the button under a quick fade; nothing else moves. */}
      <header key={`head-${selecting}`} className={`${fade} flex h-16 shrink-0 items-center bg-panel pt-[env(safe-area-inset-top)] box-content ${selecting ? "pl-4 pr-2" : "pl-1 pr-2"}`}>
        {selecting ? (
          <>
            <h2 className="m3 min-w-0 flex-1 truncate text-[22px] font-bold">{chosen.size ? `${chosen.size.toLocaleString()} selected` : "Select items"}</h2>
            <button
              onClick={() => setPicked(chosen.size === files.length ? new Set() : new Set(files.map((_, i) => i)))}
              className="pill flex items-center px-2.5 py-1.5 transition-colors hover:bg-hover"
            >
              <RoundPickMark on={chosen.size === files.length} />
              <span className="m3 ml-2 text-[14px] font-semibold">Select all</span>
            </button>
            <button onClick={() => setPicked(undefined)} className="m3 pill px-3 py-2 text-[14px] font-semibold transition-colors hover:bg-hover">
              Cancel
            </button>
          </>
        ) : (
          <>
            <button onClick={onClose} aria-label="Back" className="flex size-12 shrink-0 items-center justify-center rounded-full text-foreground">
              <BackIcon />
            </button>
            <span className="min-w-0 flex-1">
              <h2 className="m3 truncate text-[22px] font-bold">Attached</h2>
              <p className="m3 truncate text-[13px] text-muted">{countLine(files)}</p>
            </span>
            <button onClick={() => setPicked(new Set())} className="m3 pill px-3 py-2 text-[14px] font-semibold transition-colors hover:bg-hover">
              Select
            </button>
          </>
        )}
      </header>
      {/* Filling the window as the phones' grid fills the phone: three across at the least, more as it widens. */}
      <div className="min-h-0 w-full flex-1 overflow-y-auto px-3 py-3">
        {way && note && (
          // Dimmed, not gone, while selecting.
          <div className="-mx-3 mb-3 transition-opacity duration-180" style={{ opacity: selecting ? 0.35 : 1 }}>
            <SendWayRow way={{ ...way, choose: (on) => !selecting && way.choose(on) }} note={note} ground="bg-panel" />
          </div>
        )}
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(180px,calc((100%_-_16px)/3)),1fr))] gap-2 pb-[76px]">
          {files.map((f, i) => (
            <li key={`${f.name}-${f.size}-${i}`}>
              <button
                onClick={() => {
                  if (held.current) return void (held.current = false);
                  if (selecting) toggle(i);
                  else if (viewable(f)) setViewing(i);
                  else if (readable(f)) setReading(f);
                }}
                onPointerDown={() => {
                  held.current = false;
                  hold.current = setTimeout(() => {
                    held.current = true;
                    if (selecting) toggle(i);
                    else setPicked(new Set([i]));
                  }, 450);
                }}
                onPointerUp={() => clearTimeout(hold.current)}
                onPointerLeave={() => clearTimeout(hold.current)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (selecting) toggle(i);
                  else setPicked(new Set([i]));
                }}
                aria-label={f.name}
                className="block aspect-square w-full text-left"
              >
                <Frame round={16} className="size-full">
                  {viewable(f) ? (
                    <Face file={f} />
                  ) : (
                    // Any other file: its page, large, on a wash of its type's colour, as on the phones. No name or size on
                    // the tile; the button reads its name aloud.
                    <span
                      className="flex size-full items-center justify-center bg-panel"
                      style={{ backgroundColor: `color-mix(in srgb, ${typeColour(extension(f.name).toUpperCase().slice(0, 4))[0]} var(--attach-tint), var(--panel))` }}
                    >
                      {f.type.startsWith("audio/") ? (
                        <span className="flex size-[60px] items-center justify-center text-white sq-18" style={{ background: typeColour(extension(f.name).toUpperCase().slice(0, 4))[0] }}>
                          <SoundIcon size={28} />
                        </span>
                      ) : (
                        <DocPage name={f.name} className="h-[70px] w-14" />
                      )}
                    </span>
                  )}
                  {/* ✕ and the select mark fade into each other. */}
                  <span key={String(selecting)} className="note-in absolute right-1.5 top-1.5">
                    {selecting ? (
                      <RoundPickMark on={chosen.has(i)} />
                    ) : (
                      <span
                        role="button"
                        aria-label={`Remove ${f.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemove(new Set([i]));
                        }}
                        className="flex size-[26px] items-center justify-center rounded-full bg-black/55 text-white"
                      >
                        <CloseIcon size={14} />
                      </span>
                    )}
                  </span>
                </Frame>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div key={`foot-${selecting}`} className={`${fade} absolute inset-x-0 bottom-0 mx-auto max-w-[452px] px-4 py-2.5 pb-[max(10px,env(safe-area-inset-bottom))]`}>
        {selecting ? (
          <GridButton
            icon={<TrashIcon size={20} />}
            label={chosen.size ? `Remove ${chosen.size.toLocaleString()}` : "Remove"}
            danger
            disabled={!chosen.size}
            onClick={() => {
              onRemove(chosen);
              setPicked(undefined);
            }}
          />
        ) : (
          <GridButton icon={<PlusIcon size={20} />} label="Add more" onClick={() => setAdding(true)} />
        )}
      </div>
      {/* Add more offers what the + does: photos and videos, files, and the camera where there is one. */}
      <AttachSheet open={adding} onClose={() => setAdding(false)} onFiles={onAdd} />
      {viewing !== undefined && files[viewing] && <PickedViewer files={files} start={viewing} onRemove={(i) => onRemove(new Set([i]))} onClose={() => setViewing(undefined)} />}
      {reading && <PickedFileViewer file={reading} onClose={() => setReading(undefined)} />}
      </div>
    </div>,
    document.body,
  );
}

/** The full-width button at a grid's foot, as on the phones: solid accent, or the panel with red words for one that removes. */
function GridButton({ icon, label, danger = false, disabled = false, onClick }: { icon: ReactNode; label: string; danger?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`pill flex w-full items-center justify-center py-[13px] transition-colors ${danger ? "bg-panel text-danger disabled:text-danger/40" : "bg-accent-fill text-white disabled:text-white/40"}`}
    >
      {icon}
      <span className="m3 ml-2 text-[15px] font-semibold">{label}</span>
    </button>
  );
}

/** A picked file's face, filling its box: a photo itself, a video's first frame with its play mark, or its kind. */
function Face({ file }: { file: File }) {
  const image = file.type.startsWith("image/") && file.size <= MAX_THUMB_BYTES;
  const video = file.type.startsWith("video/");
  const url = useMemo(() => (image || video ? URL.createObjectURL(file) : undefined), [file, image, video]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  const [unreadable, setUnreadable] = useState(false);

  if (image && url) {
    return <Img heic={isHeic(file.type, file.name)} src={url} alt="" decoding="async" loading="lazy" draggable={false} className="absolute inset-0 size-full bg-field object-cover dark:bg-panel" />;
  }
  if (video && url && !unreadable) {
    // Only its header and one frame are read, never the whole file. A video shows its play mark, not its length.
    return (
      <span className="absolute inset-0 bg-field dark:bg-panel">
        <VideoStill src={url} onError={() => setUnreadable(true)} className="pointer-events-none size-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex size-8 items-center justify-center rounded-full bg-black/45 text-white">
            <PlayIcon size={13} />
          </span>
        </span>
      </span>
    );
  }
  // Its type in its colour, as on the phones: a sound for audio, else the extension.
  const ext = extension(file.name).toUpperCase().slice(0, 4);
  const [page, ink] = typeColour(ext);
  return (
    <span className="absolute inset-0 flex items-center justify-center bg-field dark:bg-panel">
      {ext === "ZIP" && !file.type.startsWith("audio/") ? (
        <ZipIcon className="size-10" />
      ) : (
        <span className="flex size-10 items-center justify-center text-[10px] font-bold sq-11" style={{ background: page, color: ink }}>
          {file.type.startsWith("audio/") ? <SoundIcon size={20} /> : ext}
        </span>
      )}
    </span>
  );
}
