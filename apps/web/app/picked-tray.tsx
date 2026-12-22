"use client";

import { useEffect, useMemo, useState } from "react";
import { MediaViewer, type MediaItem } from "./media-viewer";
import { CloseIcon, FILLED_BUTTON, FileIcon, PlayIcon, StreamIcon, TEXT_BUTTON, formatBytes } from "./ui";

/** Photos this big aren't drawn as thumbnails: decoding them would stall the page. */
const MAX_THUMB_BYTES = 30 * 1024 * 1024;

/** A photo or video that can be looked at full screen before it's sent. */
const viewable = (f: File) => (f.type.startsWith("image/") || f.type.startsWith("video/"));

/**
 * What's picked to send, as one row of small cards that scrolls sideways, like WhatsApp's tray: however
 * many there are, the composer stays one card tall. Each card can be removed, or switched between uploading
 * and streaming from this device.
 */
export function PickedTray({
  files,
  streams,
  canStream,
  mustStream,
  setStreams,
  removeFile,
  way,
}: {
  files: File[];
  streams: (file: File) => boolean;
  /** Whether each file may switch between uploading and streaming; not in the Wi-Fi Lounge. */
  canStream: boolean;
  mustStream: (file: File) => boolean;
  setStreams: (file: File, on: boolean) => void;
  removeFile: (index: number) => void;
  /** To paired phones that play streams, as on the phones: Copy (each one gets a copy) or Stream (it stays on this laptop). */
  way?: { stream: boolean; choose: (stream: boolean) => void };
}) {
  /** The picked file open full screen, by its place in `files`. */
  const [viewing, setViewing] = useState<number>();
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const streaming = files.filter(streams).length;
  return (
    <section aria-label="Picked to send" className="@container rounded-xl bg-panel px-2 pb-2 pt-1">
      <div className="flex items-center gap-2 pl-1 text-[13px]">
        <span className="min-w-0 flex-1 truncate text-muted">
          {files.length} {files.length === 1 ? "item" : "items"} · {formatBytes(total)}
          {!way && streaming > 0 && ` · ${streaming} streaming`}
        </span>
        {way && <SendWay stream={way.stream} choose={way.choose} />}
        {files.length > 1 && (
          // From the end, so each index still points at the file it meant.
          <button onClick={() => files.forEach((_, i) => removeFile(files.length - 1 - i))} className={TEXT_BUTTON}>
            Clear all
          </button>
        )}
      </div>
      {/* As many equal cards as the tray's width holds; it scrolls a card at a time and always stops on whole ones. */}
      <ul className="grid snap-x snap-mandatory auto-cols-[calc((100%-(var(--n)-1)*0.5rem)/var(--n))] grid-flow-col gap-2 overflow-x-auto pt-1 [--n:4] [scrollbar-width:thin] @sm:[--n:5] @lg:[--n:6] @2xl:[--n:8] @4xl:[--n:10]">
        {files.map((f, i) => {
          const name = f.name;
          const on = streams(f);
          return (
            <li key={`${f.name}-${f.size}-${i}`} className="flex min-w-0 snap-start flex-col gap-0.5">
              <div className="relative aspect-square overflow-hidden rounded-lg bg-field">
                {viewable(f) ? (
                  <button onClick={() => setViewing(i)} aria-label={`Look at ${name}`} className="block size-full cursor-zoom-in">
                    <Thumb file={f} />
                  </button>
                ) : (
                  <Thumb file={f} />
                )}
                <button
                  aria-label={`Remove ${name}`}
                  title="Remove"
                  onClick={() => removeFile(i)}
                  className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/75"
                >
                  <CloseIcon size={14} />
                </button>
                {/* Stream this one from here instead of uploading it, or the other way round. */}
                {canStream && !way && <button
                  role="switch"
                  aria-checked={on}
                  aria-label={`Stream ${name} instead of uploading it`}
                  title={
                    mustStream(f)
                      ? "Too big to upload, so it streams from this device"
                      : on
                        ? "Streams from this device. Press to upload it instead"
                        : "Uploads. Press to stream it from this device instead"
                  }
                  disabled={mustStream(f)}
                  onClick={() => setStreams(f, !on)}
                  className={`absolute left-1 top-1 flex size-6 items-center justify-center rounded-full text-white ${
                    on ? "bg-accent-fill" : "bg-black/60 hover:bg-black/75"
                  } disabled:opacity-80`}
                >
                  <StreamIcon size={14} />
                </button>}
              </div>
              <span className="truncate text-[11px] leading-4" title={name}>
                {name}
              </span>
              <span className="truncate text-[11px] leading-4 text-muted">
                {formatBytes(f.size)}
              </span>
            </li>
          );
        })}
      </ul>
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
    </section>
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

/** A photo's own picture, a video's first frame; for anything else, or a video that can't be read, what kind of file it is. */
function Thumb({ file }: { file: File }) {
  const image = file.type.startsWith("image/") && file.size <= MAX_THUMB_BYTES;
  const video = file.type.startsWith("video/");
  const url = useMemo(() => (image || video ? URL.createObjectURL(file) : undefined), [file, image, video]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  const [unreadable, setUnreadable] = useState(false);

  if (image && url) {
    // eslint-disable-next-line @next/next/no-img-element -- a local file, not optimisable by Next
    return <img src={url} alt="" decoding="async" loading="lazy" draggable={false} className="size-full object-cover" />;
  }
  if (video && url && !unreadable) {
    // Only its header and one frame are read, never the whole file.
    return (
      <>
        <video src={`${url}#t=0.1`} muted playsInline preload="metadata" onError={() => setUnreadable(true)} className="pointer-events-none size-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex size-9 items-center justify-center rounded-full bg-black/45 pl-0.5 text-white">
            <PlayIcon size={20} />
          </span>
        </span>
      </>
    );
  }
  const ext = (file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "File").toUpperCase();
  return (
    <span className="flex size-full flex-col items-center justify-center gap-1 text-muted">
      {file.type.startsWith("video/") ? (
        <PlayIcon size={24} />
      ) : (
        <FileIcon size={24} />
      )}
      <span className="text-[10px] font-medium tracking-wide">{ext}</span>
    </span>
  );
}

/**
 * Copy or Stream, as the phones' tray has it: a pill of two halves, the chosen one filled. Copy sends each one a copy
 * they keep; Stream keeps it on this laptop and they play or save it from here while it's here. A click or the arrow
 * keys switch it; it's remembered for next time.
 */
function SendWay({ stream, choose }: { stream: boolean; choose: (stream: boolean) => void }) {
  const half = (on: boolean) =>
    `rounded-full px-3 py-1 text-[13px] font-medium transition-colors ${on ? "bg-accent-fill text-white" : "text-muted hover:text-foreground"}`;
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
      className="flex shrink-0 rounded-full bg-field p-0.5"
    >
      <button role="radio" aria-checked={!stream} tabIndex={stream ? -1 : 0} title="Each one gets a copy to keep" onClick={() => choose(false)} className={half(!stream)}>
        Copy
      </button>
      <button role="radio" aria-checked={stream} tabIndex={stream ? 0 : -1} title="Stays on this laptop; they play or save it from here" onClick={() => choose(true)} className={half(stream)}>
        Stream
      </button>
    </div>
  );
}
