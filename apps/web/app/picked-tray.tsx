"use client";

import { useEffect, useMemo, useState } from "react";
import { MediaViewer, type MediaItem } from "./media-viewer";
import { MAX_ATTACHMENT_BYTES } from "@landrop/protocol";
import { extension, typeColour } from "./bubble";
import { CloseIcon, PlayIcon, SoundIcon, StreamIcon, formatBytes } from "./ui";

/** Photos this big aren't drawn as thumbnails: decoding them would stall the page. */
const MAX_THUMB_BYTES = 30 * 1024 * 1024;

/** A photo or video that can be looked at full screen before it's sent. */
const viewable = (f: File) => (f.type.startsWith("image/") || f.type.startsWith("video/"));

/**
 * What's picked to send, inside the composer above the words, as on the phones: how many and how big, Clear all,
 * Copy or Stream where that's offered, then one small framed card each with its own ✕. A photo or video shows
 * itself; any other file its type, with its name under it. The row scrolls sideways when there are more than fit.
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
    <section aria-label="Picked to send" className="pb-0.5 pt-3">
      <div className="flex items-center gap-2 px-4 text-[13px]">
        <span className="min-w-0 flex-1 truncate text-muted">
          {files.length} {files.length === 1 ? "item" : "items"} · {formatBytes(total)}
          {!way && streaming > 0 && ` · ${streaming} streaming`}
        </span>
        {files.length > 1 && (
          // From the end, so each index still points at the file it meant.
          <button
            onClick={() => files.forEach((_, i) => removeFile(files.length - 1 - i))}
            className="rounded-full px-2 py-1 font-semibold text-chip-on-ink transition-colors hover:bg-hover"
          >
            Clear all
          </button>
        )}
      </div>
      {way && (
        <div className="mt-2.5 flex items-center gap-2.5 px-4">
          <SendWay stream={way.stream} choose={way.choose} />
          {/* One line either way, so the composer never jumps. */}
          <span key={String(way.stream)} className="message-in min-w-0 flex-1 truncate text-[12.5px] text-muted">
            {way.stream ? "Plays from this laptop" : files.some(mustStream) ? `Over ${formatBytes(MAX_ATTACHMENT_BYTES)} streams` : "Theirs to keep"}
          </span>
        </div>
      )}
      <ul className="mt-2 flex snap-x gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:thin]">
        {files.map((f, i) => {
          const name = f.name;
          const on = streams(f);
          return (
            <li key={`${f.name}-${f.size}-${i}`} className="group w-[76px] shrink-0 snap-start">
              {/* Framed in the colour of your own sent bubbles, so each one stands clear of what's behind. */}
              <div className="size-[76px] rounded-[14px] bg-bubble-out p-[3px]">
                <div className="relative size-full overflow-hidden rounded-[11px] bg-field dark:bg-panel">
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
                    className="absolute right-1 top-1 flex size-[22px] items-center justify-center rounded-full bg-black/55 text-white hover:bg-black/70"
                  >
                    <CloseIcon size={13} />
                  </button>
                  {/* Stream this one from here instead of uploading it, or the other way round. The phones have no such
                      switch, so it stays out of sight until the card is pointed at, unless it's on. */}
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
                    className={`absolute left-1 top-1 flex size-[22px] items-center justify-center rounded-full text-white transition-opacity ${
                      on ? "bg-accent-fill" : "bg-black/55 opacity-0 hover:bg-black/70 focus-visible:opacity-100 group-hover:opacity-100"
                    } disabled:opacity-80`}
                  >
                    <StreamIcon size={13} />
                  </button>}
                </div>
              </div>
              {/* A photo or video shows itself; only other files need their name. */}
              {!viewable(f) && (
                <span className="mt-1 block truncate text-[11.5px] leading-4 text-muted" title={name}>
                  {name}
                </span>
              )}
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
          <span className="flex size-8 items-center justify-center rounded-full bg-black/45 pl-0.5 text-white">
            <PlayIcon size={14} />
          </span>
        </span>
      </>
    );
  }
  // Its type in its colour, as on the phones: a sound for audio, else the extension.
  const ext = extension(file.name).toUpperCase().slice(0, 4);
  const [page, ink] = typeColour(ext);
  return (
    <span className="flex size-full items-center justify-center">
      <span className="flex size-10 items-center justify-center rounded-[11px] text-[10px] font-bold" style={{ background: page, color: ink }}>
        {file.type.startsWith("audio/") ? <SoundIcon size={20} /> : ext}
      </span>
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
    `relative flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold transition-colors duration-200 ${on ? "text-white" : "text-muted hover:text-foreground"}`;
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
      className="relative grid shrink-0 grid-cols-2 rounded-full bg-field p-[3px] dark:bg-panel"
    >
      <span
        aria-hidden
        className={`absolute inset-y-[3px] left-[3px] w-[calc(50%-3px)] rounded-full bg-accent-fill transition-transform duration-300 ease-[cubic-bezier(.3,1.3,.5,1)] ${stream ? "translate-x-full" : ""}`}
      />
      <button role="radio" aria-checked={!stream} tabIndex={stream ? -1 : 0} title="Each one gets a copy to keep" onClick={() => choose(false)} className={half(!stream)}>
        <UploadIcon />
        Copy
      </button>
      <button role="radio" aria-checked={stream} tabIndex={stream ? 0 : -1} title="Stays on this laptop; they play or save it from here" onClick={() => choose(true)} className={half(stream)}>
        <StreamIcon size={15} />
        Stream
      </button>
    </div>
  );
}

/** The phones' Copy mark: an arrow up out of a tray. */
function UploadIcon() {
  return (
    <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4 14v3a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-3" />
    </svg>
  );
}
