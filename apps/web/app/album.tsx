"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { isAvailable, previewKind, type Message } from "@landrop/protocol";
import type { TileKind } from "./albums";
import { LONG_PRESS_MS, ZipIcon, extension, movingName, stoppedTileBlur, streamBlur } from "./bubble";
import { AlbumAudioTile, NowPlayingStrip } from "./audio-card";
import { extColour } from "./chat-files";
import { stopNow, useNowPlaying, useNowPlayingId } from "./voice";
import { Reveal, ToNewest } from "./chat-view";
import { readFromSender } from "./lounge";
import { Img, isHeic } from "./heic";
import { useProgressOf, type Progress } from "./progress";
import { BackIcon, formatBytes, ImageIcon, MenuIcon, PlayIcon, PickMark, SHEET_ITEM, SaveIcon, SelectIcon, Sheet, SlidersIcon, StreamIcon, VideoIcon, useEscape } from "./ui";
import { VideoStill } from "./video-still";

/** The album grid's gap between tiles, and the narrowest a tile gets before a column goes. */
const GRID_GAP = 8;
const GRID_MIN_TILE = 180;

/** One photo, video or file in an album, with what it needs to be drawn. */
export interface AlbumTileData {
  message: Message;
  /** Its preview: from the host, or from this device while your own uploads. */
  src: string;
  kind: TileKind;
  /** Your own, still uploading: how far it has got. */
  progress?: Progress;
  /** Shown from this device while it uploads. */
  local: boolean;
  /** Its thumbnail from the host, made by the computer from the file there: a few KB instead of the whole file. */
  thumb?: string;
  own: boolean;
  senderName: string;
}

/**
 * Photos and videos first, each kind in the order sent, then files: an album leads with its pictures, like
 * WhatsApp, and a PDF sent first doesn't take their place.
 */
export const picturesFirst = (tiles: AlbumTileData[]) => [...tiles.filter((t) => t.kind !== "file"), ...tiles.filter((t) => t.kind === "file")];

/** Tiles drawn in the chat: the rest of a big album shows as "+N" on the last. */
const SHOWN = 4;

/**
 * An album as its sender laid it out, where it said so (Message.albumCount, albumIndex): every place, those not here yet
 * empty, so it's drawn whole from the first of it to arrive and nothing moves as the rest come. Otherwise what's here,
 * pictures first.
 */
export function albumSlots(tiles: AlbumTileData[]): (AlbumTileData | undefined)[] {
  const count = tiles[0]?.message.albumCount;
  if (!count || !tiles.every((t) => t.message.albumCount === count && t.message.albumIndex !== undefined && t.message.albumIndex < count)) return picturesFirst(tiles);
  const slots = new Array<AlbumTileData | undefined>(count).fill(undefined);
  for (const t of tiles) slots[t.message.albumIndex!] = t;
  return slots;
}

/**
 * A place in an album whose file hasn't arrived yet: the light sweeping across it, as over a picture on its way. `still`
 * once it won't come for now (its sender gone, or the album stopped): its place, still, as the phones.
 */
function TileToCome({ className, overlay, still }: { className: string; overlay?: ReactNode; still?: boolean }) {
  return (
    <div aria-hidden className={`relative min-h-0 overflow-hidden ${className}`}>
      {still ? <PictureAway /> : <span className="picture-loading absolute inset-0" />}
      {overlay}
    </div>
  );
}

/**
 * A photo or video with nothing of it here and nothing to read (stopped, or its sender gone, with no preview), as the
 * phones' PictureAway: its place on the field colour, still, with the picture icon; a video's play mark says it instead.
 */
export function PictureAway({ video = false }: { video?: boolean }) {
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center bg-field text-muted/50">
      {video ? (
        <span className="flex size-10 items-center justify-center rounded-full bg-black/45 text-white">
          <PlayIcon size={20} />
        </span>
      ) : (
        <ImageIcon size={28} />
      )}
    </span>
  );
}

/**
 * Someone else's album whose sender is away or stopped some of it: what's still to come won't while that lasts.
 * `senderAway`: its sender isn't here now, as the chat knows it (they sent copies and left partway).
 */
function toComeStill(tiles: AlbumTileData[], senderAway = false): boolean {
  if (senderAway && tiles.some((t) => !t.own)) return true;
  return tiles.some((t) => {
    const a = t.message.attachment!;
    return !t.own && ((!!a.streamed && !!a.stopped) || a.status === "offline" || !!a.away);
  });
}

// Every light sweeping across a picture on its way moves as one, wherever and whenever it was drawn: a place whose file
// arrives, or a row scrolled into view, carries on the sweep rather than starting it over.
if (typeof document !== "undefined") {
  document.addEventListener("animationstart", (e) => {
    if (e.animationName !== "picture-sweep") return;
    for (const sweep of (e.target as Element).getAnimations({ subtree: true })) if (sweep instanceof CSSAnimation && sweep.animationName === "picture-sweep") sweep.startTime = 0;
  });
}

/** Your own items still uploading from this device: how many of how many are sent, and how far the batch has got. */
export function batchProgress(tiles: AlbumTileData[]): { sent: number; total: number; fraction: number } | undefined {
  // Sent from this device: a photo shown from its file here, or anything with upload progress.
  // Not someone's Lounge file being downloaded here: that isn't sending.
  // Streamed here and a copy being saved: its ring is the batch's too, as it comes in.
  const sending = tiles.filter((t) => ((t.local || t.progress) && t.message.attachment!.status === "uploading" && !readFromSender(t.message)) || (!t.own && t.progress && t.message.attachment!.status === "live"));
  if (!sending.length) return undefined;
  const size = sending.reduce((sum, t) => sum + t.message.attachment!.size, 0);
  const done = sending.reduce((sum, t) => sum + Math.min(t.progress?.bytesReceived ?? 0, t.message.attachment!.size), 0);
  return { sent: tiles.length - sending.length, total: tiles.length, fraction: size ? done / size : 0 };
}

/**
 * An album's tiles inside its bubble, like WhatsApp: two side by side, three as one large and two small,
 * four or more as a 2×2 grid with "+N" over the fourth. While your batch uploads, one ring on the last tile
 * shows it all. Pressing any tile opens the album at it.
 */
/** `onOpen(id, true)`: a photo or video opens full screen, as on the phones; `+N`, a file, or a batch still sending opens the album. */
export function AlbumTiles({ tiles: sent, onOpen, senderAway }: { tiles: AlbumTileData[]; onOpen: (id: string, item?: boolean) => void; senderAway?: boolean }) {
  const slots = albumSlots(sent);
  const tiles = slots.filter((t): t is AlbumTileData => t !== undefined);
  const shown = slots.slice(0, SHOWN);
  const more = slots.length - SHOWN;
  const batch = batchProgress(tiles);
  const still = toComeStill(tiles, senderAway);
  // As on the phones: two side by side at 4:5, three as one down the left beside two, four as a square of squares; each
  // tile its own 14-round squircle, 3 apart.
  const shape = (i: number) => `overflow-hidden sq-14 ${slots.length === 3 && i === 0 ? "row-span-2 aspect-[1/2]" : slots.length === 2 ? "aspect-[4/5]" : "aspect-square"}`;
  const plus = <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/50 text-[26px] font-semibold text-white">+{more.toLocaleString()}</span>;
  return (
    <div className="relative grid w-[min(330px,70vw)] max-w-full grid-cols-2 gap-[3px]">
      {shown.map((tile, i) => {
        const last = i === shown.length - 1;
        if (!tile) return <TileToCome key={`to-come-${i}`} className={shape(i)} still={still} overlay={last && more > 0 ? plus : undefined} />;
        return (
          <Tile
            // Shown from the file here: by that file, so the tile drawn while the pick was sending stays once it's sent.
            key={tile.local ? tile.src : tile.message.id}
            tile={tile}
            className={shape(i)}
            onOpen={() => onOpen(tile.message.id, !batch && tile.kind !== "file" && !(last && more > 0))}
            // The first one sent is where the bubble itself is.
            anchor={tile !== sent[0]}
            overlay={
              last && batch ? (
                <BatchRing fraction={batch.fraction} label={more > 0 ? `+${more.toLocaleString()}` : `${Math.floor(batch.fraction * 100)}%`} />
              ) : last && more > 0 ? (
                plus
              ) : undefined
            }
          />
        );
      })}
      {/* Those not drawn still have a place to scroll to, for search and quotes. */}
      {slots.slice(SHOWN).filter((t): t is AlbumTileData => t !== undefined && t !== sent[0]).map((t) => (
        <span key={t.message.id} id={`message-${t.message.id}`} aria-hidden className="pointer-events-none absolute bottom-0 right-0 size-px" />
      ))}
    </div>
  );
}

/** The whole batch's upload as one ring around "+N" (or the percentage), over the last tile. */
function BatchRing({ fraction, label }: { fraction: number; label: string }) {
  const r = 26;
  const around = 2 * Math.PI * r;
  const percent = Math.floor(fraction * 100);
  return (
    <span
      role="progressbar"
      aria-label="Sending"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/55 text-white"
    >
      <span className="relative flex size-16 items-center justify-center">
        <svg viewBox="0 0 64 64" className="absolute inset-0 -rotate-90" aria-hidden>
          <circle cx="32" cy="32" r={r} fill="none" strokeWidth="3.5" className="stroke-white/25" />
          <circle
            cx="32"
            cy="32"
            r={r}
            fill="none"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeDasharray={around}
            strokeDashoffset={around * (1 - fraction)}
            className="stroke-white transition-[stroke-dashoffset] duration-300"
          />
        </svg>
        <span className="text-[17px] font-medium tabular-nums">{label}</span>
      </span>
    </span>
  );
}

export function Tile({
  tile,
  className,
  onOpen,
  anchor = false,
  overlay,
}: {
  tile: AlbumTileData;
  className: string;
  onOpen: () => void;
  anchor?: boolean;
  overlay?: ReactNode;
}) {
  const a = tile.message.attachment!;
  // Someone's Lounge photo or video still on their device: read from there, once it comes near the screen.
  const fromSender = readFromSender(tile.message);
  // A stream stopped by its sender: its picture stays in its place, softly blurred, as on the phones.
  const stoppedStream = !!a.streamed && !!a.stopped;
  // A GIF or sticker stopped by its sender stays still under the blur, its preview, rather than playing on.
  const frozen = stoppedStream && !tile.own && movingName(a);
  const showable = isAvailable(a) || tile.local || fromSender || stoppedStream;
  const [near, seen] = useSeen(fromSender);
  // The host's thumbnail where it can make one; where it can't, the file itself, as before.
  const [thumbGone, setThumbGone] = useState(false);
  const thumb = tile.thumb && !thumbGone ? tile.thumb : undefined;
  // Which picture has arrived or failed, by the address actually drawn: a new one (the host's, after your own file's)
  // starts over. Not the file's address while its thumbnail is drawn: the file being read meanwhile (opened in the
  // viewer) changes that, and the thumbnail, unchanged, never loads again to say so; the tile stayed hidden.
  const drawn = thumb ?? (tile.kind !== "image" && a.thumb && !tile.local ? a.thumb : tile.src);
  const [settled, setSettled] = useState<{ src: string; failed: boolean }>();
  const loaded = settled?.src === drawn && !settled.failed;
  const failed = settled?.src === drawn && settled.failed;
  const onLoad = () => setSettled({ src: drawn, failed: false });
  // Stopped before it was read here, or still: nothing more can be read, so only its sender's small preview, or, with
  // none, its place, still. A video with a still of its own still shows it.
  const unread = frozen || (stoppedStream && !tile.own && !loaded && (tile.kind === "image" || (!a.thumb && !thumb)));
  const onError = () => setSettled({ src: drawn, failed: true });
  // Read from its sender and it failed: most likely they're out of reach for a moment. It's tried again a little later,
  // and again less often, so it comes back by itself once they're here; "Offline" stays until it does, never a flash.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!failed || !fromSender) return;
    const timer = setTimeout(() => {
      setThumbGone(false);
      setAttempt((n) => n + 1);
    }, Math.min(30_000, 3_000 * 2 ** Math.min(attempt, 4)));
    return () => clearTimeout(timer);
  }, [failed, fromSender, attempt]);
  // Hidden until it has all arrived, then faded in: a half-loaded photo isn't drawn line by line under the shimmer.
  // Over its sender's small preview it takes its place at once instead: fading in would show the tile's ground between them (streamBlur's
  // fade is for stopping a stream; here it keeps only its blur).
  // The host lets the preview go once the file is here, a moment before the picture is drawn: the last one is kept.
  const [preview, setPreview] = useState(a.thumb);
  if (a.thumb && a.thumb !== preview) setPreview(a.thumb);
  const under = !tile.local && !!preview;
  const fit = `relative size-full object-cover ${under ? "transition-[filter]!" : "transition-opacity duration-200 motion-reduce:transition-none"} ${loaded ? "" : "opacity-0"}`;
  const thumbImg = (
    // eslint-disable-next-line @next/next/no-img-element -- the host's thumbnail, already small
    <img key={attempt} src={thumb} alt="" loading="lazy" decoding={under ? "sync" : "async"} draggable={false} onLoad={onLoad} onError={() => setThumbGone(true)} className={fit} />
  );
  if (tile.kind === "file") {
    return (
      <div id={anchor ? `message-${tile.message.id}` : undefined} className={`relative min-h-0 overflow-hidden ${className}`}>
        {/* Stopped by its sender: nothing of it opens, the album's page neither, as on the phones. Your own still does. */}
        <FileTile tile={tile} onOpen={showable && !(stoppedStream && !tile.own) ? onOpen : undefined} counted={!!overlay} stopped={stoppedStream} />
        {overlay}
      </div>
    );
  }
  return (
    // In the chat, each tile is where search and quotes scroll to.
    <div ref={near} id={anchor ? `message-${tile.message.id}` : undefined} className={`relative min-h-0 overflow-hidden ${showable ? "bg-field" : "bg-black/20"} ${className}`}>
      {showable ? (
        <button
          onClick={stoppedStream && !tile.own ? undefined : onOpen}
          aria-label={`Open ${a.name}`}
          className={`relative block h-full w-full ${stoppedStream && !tile.own ? "cursor-default" : "cursor-zoom-in"} ${streamBlur(stoppedStream)}`}
        >
          {/* Its sender's small preview, until the sharp one is read from them, or if it can't be. */}
          {under && (!loaded || frozen) && (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL that came with the message
            <img src={preview} alt="" decoding="sync" draggable={false} className="absolute inset-0 size-full object-cover" />
          )}
          {/* Stopped before it was read here: nothing more can be read, so only its sender's small preview. */}
          {!seen || unread ? null : tile.kind === "image" ? (
            thumb ? thumbImg : <Img key={attempt} heic={isHeic(a.mimeType, a.name)} src={tile.src} alt="" loading="lazy" draggable={false} onLoad={onLoad} onError={onError} className={fit} />
          ) : (
            <>
              {thumb ? thumbImg : a.thumb && !tile.local ? (
                // The still its sender made, as on the phones: the video itself isn't read until it's played.
                // eslint-disable-next-line @next/next/no-img-element -- a data URL that came with the message
                <img src={a.thumb} alt="" draggable={false} onLoad={onLoad} onError={onError} className={fit} />
              ) : (
                // A still made from the video once, not a <video> kept for each tile.
                <VideoStill src={tile.src} onLoad={onLoad} onError={onError} className={`pointer-events-none ${fit}`} />
              )}
              {!overlay && loaded && <span className="absolute inset-0 flex items-center justify-center">
                <span className="flex size-10 items-center justify-center rounded-full bg-black/45 text-white">
                  <PlayIcon size={20} />
                </span>
              </span>}
            </>
          )}
          {/* On its way: a light sweeps across its place. If it can't come, say so instead of a broken picture. */}
          {unread ? (
            !a.thumb && <PictureAway video={tile.kind === "video" && !overlay} />
          ) : failed ? (
            fromSender ? (
              // Most likely its sender went away: what's shown stays, and Download waits for them.
              <>
                {!a.thumb && (
                  <span className="absolute inset-0 flex items-center justify-center text-white/70">
                    {tile.kind === "video" ? <VideoIcon size={28} /> : <ImageIcon size={28} />}
                  </span>
                )}
                <span className="absolute bottom-1 left-1 rounded-full bg-black/55 px-1.5 text-[11px] text-white">Offline</span>
              </>
            ) : (
              <span className="absolute inset-0 flex items-center justify-center text-[12px] text-white">Couldn&rsquo;t load</span>
            )
          ) : (
            !loaded &&
            !under && (
              // Which it is shows in the middle while it comes, so a grid still loading reads at a glance.
              <span aria-hidden className="picture-loading pointer-events-none absolute inset-0 flex items-center justify-center">
                {!overlay && (
                  <span className="relative">
                    <ImageIcon size={28} />
                  </span>
                )}
              </span>
            )
          )}
        </button>
      ) : a.thumb && a.status !== "failed" ? (
        // On its way from someone else: its sender's small preview until the picture is here.
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL that came with the message */}
          <img src={a.thumb} alt="" draggable={false} className="size-full object-cover" />
          {a.status === "offline" && <span className="absolute bottom-1 left-1 rounded-full bg-black/55 px-1.5 text-[11px] text-white">Offline</span>}
        </>
      ) : (
        <span className="flex h-full w-full items-center justify-center p-2 text-center text-[12px] leading-4 text-white">
          {a.status === "offline" ? "Offline" : a.status === "failed" ? "Didn't finish sending" : "Sending…"}
        </span>
      )}
      {overlay}
    </div>
  );
}

/**
 * A ref to put on an element, and whether it has come near the screen yet: what isn't needed until then (a photo or
 * video read from another device) isn't asked for. Always true when not `lazy`.
 */
export function useSeen<T extends HTMLElement = HTMLDivElement>(lazy: boolean) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(!lazy);
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setSeen(true), { rootMargin: "300px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen || !lazy] as const;
}

/** A PDF or other file in an album: its type, name and size, like its own bubble's card. Pressing it opens it. */
function FileTile({ tile, onOpen, counted, stopped = false }: { tile: AlbumTileData; onOpen?: () => void; counted?: boolean; stopped?: boolean }) {
  const a = tile.message.attachment!;
  const status = a.status === "offline" ? "Offline" : a.status === "failed" ? "Didn't finish sending" : a.status === "uploading" ? "Sending…" : formatBytes(a.size);
  // A name with no plain extension ("notes", "a.me(work)") says FILE, as on the phones.
  const ext = /^[a-z0-9]{1,4}$/i.test(extension(a.name)) ? extension(a.name).toUpperCase() : "FILE";
  const colour = extColour(ext);
  const Body = onOpen ? "button" : "div";
  // As on the phones: only its type, in its colour, on a wash of that colour; its name and size show when it's opened.
  return (
    <Body
      {...(onOpen ? { onClick: onOpen } : {})}
      aria-label={`${onOpen ? "Open " : ""}${a.name}, ${status}`}
      title={a.name}
      style={{ background: `color-mix(in srgb, ${colour} 16%, transparent)` }}
      className={`flex h-full w-full items-center justify-center ${onOpen ? "cursor-pointer" : ""} ${stoppedTileBlur(stopped)}`}
    >
      {ext === "ZIP" ? (
        <ZipIcon className="size-14" />
      ) : (
        <span className="flex size-14 items-center justify-center text-[13px] font-bold text-white sq-16" style={{ background: colour }}>
          {/* Under "+N" the count says it instead. */}
          {!counted && ext}
        </span>
      )}
    </Body>
  );
}

/**
 * An album full screen, like WhatsApp: its photos and videos in a grid. Tapping
 * one opens it in the photo viewer; holding one picks it, and the header becomes the same action bar as the
 * chat's. While your batch is sending, the header says how many are sent.
 */
export function AlbumView({
  title,
  subtitle,
  tiles: given,
  startId,
  picked,
  bar,
  onPick,
  onToggle,
  onOpenItem,
  onSave,
  onClose,
  senderAway,
}: {
  title: string;
  subtitle: string;
  tiles: AlbumTileData[];
  /** Someone else's album whose sender isn't here now: what's still to come stays still, as on the phone. */
  senderAway?: boolean;
  /** Scrolled into view on opening: the tile pressed in the chat. */
  startId: string;
  /** Picked items, while picking. */
  picked?: ReadonlySet<string>;
  /** The action bar shown instead of the header while picking, with its Select all for what's shown. */
  bar?: (selectAll: { all: boolean; onAll: (all: boolean) => void }) => ReactNode;
  /** Starts picking, with these. */
  onPick: (ids: string[]) => void;
  onToggle: (message: Message) => void;
  onOpenItem: (id: string) => void;
  onSave: (messages: Message[]) => void;
  onClose: () => void;
}) {
  // Each tile's progress as it ticks, read here rather than passed in, so a tick doesn't redraw the whole app.
  const progress = useProgressOf(given.map((t) => t.message.id));
  const tiles = useMemo(() => given.map((t, i) => (progress[i] ? { ...t, progress: progress[i] } : t)), [given, progress]);
  const still = useMemo(() => toComeStill(given, senderAway), [given, senderAway]);
  const list = useRef<HTMLDivElement>(null);
  // A couple of rows down: the way back to the top shows, as the chat's back to the newest.
  const [down, setDown] = useState(false);
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; held: boolean; x: number; y: number }>(undefined);
  // While picking, the action bar's own Escape stops picking first.
  useEscape(onClose);

  // The filter, as the phones' AlbumGrid: only photos, videos or files, or, when some of it was stopped by its sender
  // and some copied here, only what's saved (what Download all still saves). Picking and Download all act on what's shown.
  const [picking, setPicking] = useState<AlbumShow>("all");
  const [filtering, setFiltering] = useState(false);
  const [more, setMore] = useState(false);
  const streamedStopped = (t: AlbumTileData) => !!t.message.attachment!.streamed && !!t.message.attachment!.stopped;
  const mixed = tiles.some((t) => !t.message.attachment!.streamed) && tiles.some(streamedStopped);
  // Saved goes back to All once nothing of it is stopped any more.
  const show = picking === "saved" && !mixed ? "all" : picking;
  // Its songs and recordings: Audio shows them apart from its other files.
  const audio = (t: AlbumTileData) => t.kind === "file" && previewKind(t.message.attachment!) === "audio";
  const shown = tiles.filter((t) =>
    show === "photos" ? t.kind === "image"
    : show === "videos" ? t.kind === "video"
    : show === "audio" ? audio(t)
    : show === "files" ? t.kind === "file" && !audio(t)
    : show === "saved" ? !t.message.attachment!.streamed
    : true,
  );
  // The song playing: its tile sways, and its strip floats above the filter.
  const playingId = useNowPlayingId();
  const playingTile = playingId ? tiles.find((t) => t.message.id === playingId && audio(t)) : undefined;
  const kinds: [AlbumShow, string][] = [
    ["all", "All"],
    ...(tiles.some((t) => t.kind === "image") ? [["photos", "Photos"] as [AlbumShow, string]] : []),
    ...(tiles.some((t) => t.kind === "video") ? [["videos", "Videos"] as [AlbumShow, string]] : []),
    ...(tiles.some(audio) ? [["audio", "Audio"] as [AlbumShow, string]] : []),
    ...(tiles.some((t) => t.kind === "file" && !audio(t)) ? [["files", "Files"] as [AlbumShow, string]] : []),
    ...(mixed ? [["saved", "Saved"] as [AlbumShow, string]] : []),
  ];
  // Someone's Lounge photos still on their device can be downloaded too.
  // As the phones' grid: at least three across, each at least 180 wide, every tile square. So each row's height is known
  // without drawing it, and only the rows on screen are drawn, however many thousands the album has.
  // All of it laid out as its sender did, those still to come in their places; a filter shows only what's here.
  const ordered = show === "all" ? albumSlots(shown) : picturesFirst(shown);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const sized = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    sized.observe(el);
    return () => sized.disconnect();
  }, []);
  const cols = Math.max(3, Math.floor((width + GRID_GAP) / (GRID_MIN_TILE + GRID_GAP)));
  const side = width > 0 ? (width - GRID_GAP * (cols - 1)) / cols : GRID_MIN_TILE;
  // React Compiler isn't on in this app; were it, it would leave this component as it is rather than memoize it wrongly.
  // eslint-disable-next-line react-hooks/incompatible-library
  const grid = useVirtualizer({
    count: Math.ceil(ordered.length / cols),
    getScrollElement: () => list.current,
    estimateSize: () => side + GRID_GAP,
    overscan: 4,
    paddingStart: picked ? 48 : 12,
  });
  // A new width changes every row's height.
  useEffect(() => grid.measure(), [grid, side]);
  // Opened from a tile in the chat: that tile's row, in the middle, once the grid knows its columns.
  const started = useRef(false);
  const startAt = ordered.findIndex((t) => t?.message.id === startId);
  useEffect(() => {
    if (started.current || !width || startAt < 0) return;
    started.current = true;
    grid.scrollToIndex(Math.floor(startAt / cols), { align: "center" });
  }, [grid, width, startAt, cols]);
  const savable = shown.filter((t) => isAvailable(t.message.attachment!) || readFromSender(t.message));
  const batch = batchProgress(tiles);

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Album: ${title}`} className="album-in fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      {picked && bar ? (
        // Everything shown picked (as the phones count it), Select all picks none again.
        bar({ all: shown.length > 0 && picked.size === shown.length, onAll: (all) => onPick(all ? shown.map((t) => t.message.id) : []) })
      ) : (
        <header className="flex items-center gap-1 bg-bar px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6 md:pb-3 md:pt-3">
          <button onClick={onClose} className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-hover" aria-label="Back to the chat" title="Back">
            <BackIcon />
          </button>
          <div className="min-w-0 flex-1 px-1">
            <p className="truncate text-[17px] font-medium">{title}</p>
            <p className="truncate text-[13px] text-muted">{batch ? `${batch.sent}/${batch.total} sent` : subtitle}</p>
          </div>
          {/* Select and Download all under ⋮, as on the phones, so the name has the room; the filter floats at the foot. */}
          <button onClick={() => setMore(true)} aria-label="More" title="More" className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-hover">
            <MenuIcon />
          </button>
        </header>
      )}
      {batch && (
        <div role="progressbar" aria-label="Sending" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(batch.fraction * 100)} className="h-1 shrink-0 bg-field">
          <span className="block h-full bg-accent transition-[width] duration-300" style={{ width: `${batch.fraction * 100}%` }} />
        </div>
      )}
      <div
        ref={list}
        onScroll={(e) => setDown(e.currentTarget.scrollTop > 240)}
        className={`wallpaper min-h-0 flex-1 overflow-y-auto px-3 ${playingTile && !picked ? "pb-[calc(10.5rem+env(safe-area-inset-bottom))]" : "pb-[calc(5.5rem+env(safe-area-inset-bottom))]"}`}
      >
        <div className="relative" style={{ height: grid.getTotalSize() }}>
          {grid.getVirtualItems().map((row) => (
            <ul
              key={row.key}
              className="absolute inset-x-0 top-0 grid gap-2"
              style={{ transform: `translateY(${row.start}px)`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
            >
              {ordered.slice(row.index * cols, (row.index + 1) * cols).map((tile, j) => {
              if (!tile) return (
                <li key={`to-come-${row.index * cols + j}`} className="relative overflow-hidden sq-16">
                  <TileToCome className="aspect-square" still={still} />
                </li>
              );
              const id = tile.message.id;
              const on = !!picked?.has(id);
              return (
                <li
                  key={id}
                  data-id={id}
                  // As on the phones: on the chat's wallpaper, each in your bubble's rounded frame.
                  className={`relative select-none overflow-hidden transition-colors sq-16 [-webkit-touch-callout:none] ${on ? "opacity-80" : ""}`}
                  // Press and hold, or right-click: pick this one, like WhatsApp.
                  onPointerDown={(e) => {
                    const p = {
                      held: false,
                      x: e.clientX,
                      y: e.clientY,
                      timer: setTimeout(() => {
                        p.held = true;
                        navigator.vibrate?.(10);
                        if (picked) onToggle(tile.message);
                        else onPick([id]);
                      }, LONG_PRESS_MS),
                    };
                    press.current = p;
                  }}
                  onPointerMove={(e) => {
                    const p = press.current;
                    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) clearTimeout(p.timer);
                  }}
                  onPointerUp={() => clearTimeout(press.current?.timer)}
                  onPointerLeave={() => clearTimeout(press.current?.timer)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (press.current?.held) return;
                    if (picked) onToggle(tile.message);
                    else onPick([id]);
                  }}
                  onClickCapture={(e) => {
                    // The end of a long press isn't also a tap.
                    if (press.current?.held) {
                      e.stopPropagation();
                      e.preventDefault();
                      press.current = undefined;
                      return;
                    }
                    if (picked) {
                      e.stopPropagation();
                      e.preventDefault();
                      onToggle(tile.message);
                    }
                  }}
                >
                  {audio(tile) ? (
                    // Stopped, yours or theirs: greyed as its photos and videos are; only theirs stops playing.
                    <div className={`aspect-square ${stoppedTileBlur(streamedStopped(tile))}`}>
                      <AlbumAudioTile id={id} name={tile.message.attachment!.name} src={tile.src} seconds={tile.message.attachment!.seconds} size={tile.message.attachment!.size} current={id === playingId} onOpen={() => onOpenItem(id)} stopped={!tile.own && streamedStopped(tile)} />
                    </div>
                  ) : (
                    <Tile tile={tile} className="aspect-square" onOpen={() => onOpenItem(id)} />
                  )}
                  {/* Streamed, whatever it is: kept on its sender's device, played and opened from there, as on the phones. */}
                  {(tile.message.attachment?.streamed || tile.message.attachment?.status === "live") && tile.message.attachment.mimeType !== "image/gif" && (
                    <span aria-label="Streamed" className="pointer-events-none absolute left-1.5 top-1.5 flex size-6 items-center justify-center rounded-full bg-accent-fill text-white">
                      <StreamIcon size={14} />
                    </span>
                  )}
                  {picked && (
                    <span className="pointer-events-none absolute right-1 top-1">
                      <PickMark on={on} size={28} off="bg-black/40" />
                    </span>
                  )}
                </li>
              );
              })}
            </ul>
          ))}
        </div>
      </div>
      {/* At the foot, floating over the grid: the way back to the top, the song playing, and the filter. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-10 flex flex-col items-center px-4">
        <Reveal show={down} kind="pop" className="self-end">
          <ToNewest
            count={0}
            up
            onClick={() => {
              const ul = list.current;
              if (!ul) return;
              // From far down, land near the top first, then glide the rest.
              if (ul.scrollTop > 4000) ul.scrollTop = 2000;
              ul.scrollTo({ top: 0, behavior: "smooth" });
            }}
          />
        </Reveal>
        <Reveal show={!picked && !!playingTile} kind="expand" className="w-full">
          <div className="flex justify-center pt-2.5">{playingTile && <AlbumNowPlaying tile={playingTile} onOpen={() => onOpenItem(playingTile.message.id)} />}</div>
        </Reveal>
        {!picked && (
          // The filter: its kind named while one is on, so a shorter grid is never a surprise.
          <button
            onClick={() => setFiltering(true)}
            className="pointer-events-auto mt-3 flex items-center gap-2 pill bg-accent-fill px-[22px] py-[13px] text-[15px] font-semibold text-white"
          >
            <SlidersIcon size={20} />
            {show === "all" ? "Filter" : `Filter · ${kinds.find(([id]) => id === show)?.[1]}`}
          </button>
        )}
      </div>
      {more && (
        <Sheet label="Album" onClose={() => setMore(false)}>
          <h2 className="px-6 pb-2 pt-2 text-[17px] font-medium">Album</h2>
          <button
            disabled={!shown.length}
            onClick={() => {
              setMore(false);
              onPick([]);
            }}
            className={`${SHEET_ITEM} disabled:text-muted`}
          >
            <SelectIcon size={22} />
            Select
          </button>
          {/* Every item goes to the popup, so it can say which aren't available yet; none its sender stopped sharing,
              which aren't yours to keep. With nothing to save, no row, as on the phones. */}
          {savable.length > 0 && (
            <button
              onClick={() => {
                setMore(false);
                onSave(shown.filter((t) => t.own || !streamedStopped(t)).map((t) => t.message));
              }}
              className={SHEET_ITEM}
            >
              <SaveIcon size={22} />
              Download all
            </button>
          )}
        </Sheet>
      )}
      {filtering && (
        // One under another; picking one shows it and closes, as the phones' sheet.
        <Sheet label="Show" onClose={() => setFiltering(false)}>
          <h2 className="px-6 pb-2 pt-2 text-[17px] font-medium">Show</h2>
          <div role="radiogroup" aria-label="Show">
            {kinds.map(([id, label]) => (
              <button
                key={id}
                role="radio"
                aria-checked={show === id}
                onClick={() => {
                  setPicking(id);
                  setFiltering(false);
                }}
                className={`${SHEET_ITEM} justify-between`}
              >
                {label}
                <span className={`flex size-5 items-center justify-center rounded-full ${show === id ? "bg-accent-fill" : "bg-field"}`}>
                  {show === id && <span className="size-2 rounded-full bg-white" />}
                </span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>,
    document.body,
  );
}

type AlbumShow = "all" | "photos" | "videos" | "audio" | "files" | "saved";

/** The strip of the album's song playing, kept current with its time; only it redraws as the song plays. */
function AlbumNowPlaying({ tile, onOpen }: { tile: AlbumTileData; onOpen: () => void }) {
  const p = useNowPlaying();
  if (!p) return null;
  return <NowPlayingStrip name={tile.message.attachment!.name} audio={p.audio} playing={p.playing} progress={p.progress} onStop={stopNow} onOpen={onOpen} />;
}
