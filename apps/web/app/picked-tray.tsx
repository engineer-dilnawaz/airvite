"use client";

import { useEffect, useMemo, useState } from "react";
import { MediaViewer, type MediaItem } from "./media-viewer";
import { FolderArchive } from "./folder";
import { formatUntil } from "./bubble";
import { LOUNGE_FILE_MAX_MS } from "@landrop/protocol";
import { ClockIcon, CloseIcon, FILLED_BUTTON, FileIcon, FolderIcon, PlayIcon, SHEET_ITEM, Sheet, StreamIcon, TEXT_BUTTON, formatBytes } from "./ui";

/** Photos this big aren't drawn as thumbnails: decoding them would stall the page. */
const MAX_THUMB_BYTES = 30 * 1024 * 1024;

/** A photo or video that can be looked at full screen before it's sent. */
const viewable = (f: File) => !(f instanceof FolderArchive) && (f.type.startsWith("image/") || f.type.startsWith("video/"));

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
  expiry,
}: {
  files: File[];
  streams: (file: File) => boolean;
  /** Whether each file may switch between uploading and streaming; not in the Wi-Fi Lounge. */
  canStream: boolean;
  mustStream: (file: File) => boolean;
  setStreams: (file: File, on: boolean) => void;
  removeFile: (index: number) => void;
  /** In the Wi-Fi Lounge: until when they're offered to the other LANDrops. */
  expiry?: { at: number; set: (at: number) => void };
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
          {streaming > 0 && ` · ${streaming} streaming`}
        </span>
        {expiry && <ExpiryPicker {...expiry} />}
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
          const folder = f instanceof FolderArchive;
          const name = folder ? f.name.replace(/\.zip$/, "") : f.name;
          const on = streams(f);
          return (
            <li key={`${f.name}-${f.size}-${i}`} className="flex min-w-0 snap-start flex-col gap-0.5">
              <div className="relative aspect-square overflow-hidden rounded-lg bg-field">
                {viewable(f) ? (
                  <button onClick={() => setViewing(i)} aria-label={`Look at ${name}`} className="block size-full cursor-zoom-in">
                    <Thumb file={f} folder={folder} />
                  </button>
                ) : (
                  <Thumb file={f} folder={folder} />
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
                {canStream && <button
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
                {f instanceof FolderArchive ? `${f.files.length.toLocaleString()} files` : formatBytes(f.size)}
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

/** A photo's own picture; for anything else, what kind of file it is. */
function Thumb({ file, folder }: { file: File; folder: boolean }) {
  const image = !folder && file.type.startsWith("image/") && file.size <= MAX_THUMB_BYTES;
  const url = useMemo(() => (image ? URL.createObjectURL(file) : undefined), [file, image]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  if (image && url) {
    // eslint-disable-next-line @next/next/no-img-element -- a local file, not optimisable by Next
    return <img src={url} alt="" decoding="async" loading="lazy" draggable={false} className="size-full object-cover" />;
  }
  const ext = folder ? "Folder" : (file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "File").toUpperCase();
  return (
    <span className="flex size-full flex-col items-center justify-center gap-1 text-muted">
      {folder ? (
        <span className="text-[#ffbc38]">
          <FolderIcon size={26} />
        </span>
      ) : file.type.startsWith("video/") ? (
        <PlayIcon size={24} />
      ) : (
        <FileIcon size={24} />
      )}
      <span className="text-[10px] font-medium tracking-wide">{ext}</span>
    </span>
  );
}

const HOUR = 3_600_000;

/**
 * Until when files shared in the Wi-Fi Lounge are offered to the other LANDrops: an hour, tonight, a day, a week or a
 * month, or a date and time of your own. After that nobody can fetch them, and their cards say so.
 */
function ExpiryPicker({ at, set }: { at: number; set: (at: number) => void }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const close = () => {
    setOpen(false);
    setCustom(false);
  };
  const now = Date.now();
  const tonight = new Date().setHours(23, 59, 0, 0);
  const choices: [string, number][] = [
    ["1 hour", now + HOUR],
    ...(tonight - now > 2 * HOUR ? ([["Tonight", tonight]] as [string, number][]) : []),
    ["1 day", now + 24 * HOUR],
    ["7 days", now + 7 * 24 * HOUR],
    ["30 days", now + LOUNGE_FILE_MAX_MS - 60_000],
  ];
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`Available until ${formatUntil(at)}. Change`}
        className="flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-medium text-foreground transition-colors hover:bg-hover"
      >
        <span className="text-muted">
          <ClockIcon size={15} />
        </span>
        Until {formatUntil(at)}
      </button>
      {open && (
        <Sheet label="Available until" onClose={close}>
          <div className="px-6 pb-2 pt-3">
            <h2 className="text-[20px] font-medium text-foreground">Available until</h2>
            <p className="mt-0.5 text-[13px] text-muted">After this, nobody can download it from you.</p>
          </div>
          {custom ? (
            <DateTimePicker
              at={at}
              onDone={(t) => {
                set(t);
                close();
              }}
            />
          ) : (
            <>
              {choices.map(([label, t]) => (
                <button
                  key={label}
                  onClick={() => {
                    set(t);
                    close();
                  }}
                  className={SHEET_ITEM}
                >
                  <span className="flex-1">{label}</span>
                  <span className="text-[13px] text-muted">{formatUntil(t)}</span>
                </button>
              ))}
              <button onClick={() => setCustom(true)} className={SHEET_ITEM}>
                <span className="text-muted">
                  <ClockIcon size={22} />
                </span>
                Pick a date and time…
              </button>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}

/**
 * The app's own date and time picker: the next 30 days as a calendar grid, then the times of that day every half hour
 * (only those still ahead, today). Nothing from the browser's own pickers, so it looks like the rest of LANDrop.
 */
function DateTimePicker({ at, onDone }: { at: number; onDone: (at: number) => void }) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 31 }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + i));
  const [day, setDay] = useState(() => {
    const d = new Date(at);
    d.setHours(0, 0, 0, 0);
    return Math.max(0, Math.min(30, days.findIndex((x) => x.getTime() === d.getTime())));
  });
  const [time, setTime] = useState(() => {
    const d = new Date(at);
    return d.getHours() * 60 + (d.getMinutes() >= 30 ? 30 : 0);
  });
  const latest = Date.now() + LOUNGE_FILE_MAX_MS - 60_000;
  const when = (d: number, minutes: number) => days[d]!.getTime() + minutes * 60_000;
  const times = Array.from({ length: 48 }, (_, i) => i * 30).filter((m) => {
    const t = when(day, m);
    return t > Date.now() + 60_000 && t <= latest;
  });
  const chosen = times.includes(time) ? time : times[0];
  const dayName = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
  const timeName = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  const weekdays = Array.from({ length: 7 }, (_, i) => dayName.format(new Date(2024, 0, 7 + i)));
  return (
    <div className="px-5 pb-2">
      <div className="grid grid-cols-7 gap-x-1 gap-y-2 text-center">
        {weekdays.map((w, i) => (
          <span key={i} className="py-1 text-[12px] text-muted">
            {w}
          </span>
        ))}
        {Array.from({ length: today.getDay() }, (_, i) => (
          <span key={`pad${i}`} />
        ))}
        {days.map((d, i) => (
          <button
            key={i}
            onClick={() => setDay(i)}
            aria-pressed={i === day}
            aria-label={d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
            className={`relative mx-auto flex size-9 items-center justify-center rounded-full text-[14px] transition-colors ${
              i === day ? "bg-accent-fill font-medium text-white" : "text-foreground hover:bg-hover"
            }`}
          >
            {d.getDate()}
            {d.getDate() === 1 && i > 0 && (
              <span className={`absolute -top-2.5 text-[9px] ${i === day ? "text-white/80" : "text-muted"}`}>
                {d.toLocaleDateString(undefined, { month: "short" })}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="-mx-5 mt-4 flex gap-2 overflow-x-auto px-5 pb-1">
        {times.map((m) => (
          <button
            key={m}
            ref={m === chosen ? (el) => el?.scrollIntoView({ block: "nearest", inline: "center" }) : undefined}
            onClick={() => setTime(m)}
            aria-pressed={m === chosen}
            className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] transition-colors ${
              m === chosen ? "bg-chip-on font-medium text-chip-on-ink" : "bg-field text-foreground hover:bg-hover"
            }`}
          >
            {timeName.format(when(day, m))}
          </button>
        ))}
        {times.length === 0 && <span className="py-1.5 text-[13px] text-muted">No times left that day</span>}
      </div>
      <div className="mt-4 flex justify-end">
        <button disabled={chosen === undefined} onClick={() => chosen !== undefined && onDone(when(day, chosen))} className={FILLED_BUTTON}>
          Until {chosen === undefined ? "…" : formatUntil(when(day, chosen))}
        </button>
      </div>
    </div>
  );
}
