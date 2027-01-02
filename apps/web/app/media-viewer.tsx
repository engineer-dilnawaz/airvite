"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { VideoPlayer } from "./video-player";
import { StreamInfo } from "./stream-info";
import { BackIcon, CloseIcon, CopyIcon, Marquee, PlayIcon, SaveIcon, TickIcon, TrashIcon, useEscape } from "./ui";
import { canCopyPictures, copyPicture } from "./copy-picture";
import { Img, isHeic } from "./heic";
import { VideoStill } from "./video-still";
import { useSeen } from "./album";

const MAX_ZOOM = 4;
const DOUBLE_TAP_ZOOM = 2.5;
/** How far a swipe has to travel before it moves to the next photo. */
const SWIPE_PX = 60;

interface Zoom {
  scale: number;
  x: number;
  y: number;
}
const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 };

/** One photo or video to show: from a chat, or from inside a shared folder. */
export interface MediaItem {
  id: string;
  name: string;
  kind: "image" | "video";
  src: string;
  /** Its thumbnail from the host, for the strip: a few KB, and a video's without reading the video. */
  thumb?: string;
  /** Where Save gets the original; none for a file not sent yet. */
  download?: string;
  /** Saved some other way than from `download`: someone's Lounge file, fetched to this computer first. */
  save?: () => void;
  /** The header line: who sent it, or where it is in a folder. */
  title: string;
  /** Under it, when it was sent ("Today, 7:36 PM"), in place of the file name: often a number that says nothing. */
  when?: string;
  /** Under it in place of the file name, when the title is the name already. */
  note?: string;
  /** The file's size, for a video's details. */
  size?: number;
  /** Streamed from its sender's device rather than uploaded: the header marks it. */
  live?: { own: boolean; senderName: string };
  /** Your own streamed one: whether you've stopped sharing it, for Stop sharing or Share again in the header. */
  stopped?: boolean;
}

/**
 * A chat's photos and videos full screen, like WhatsApp: swipe, arrow keys or the side buttons move
 * between them, double-tap, pinch or scroll to zoom a photo and drag to look around it.
 */
export function MediaViewer({
  items,
  startId,
  onRemove,
  onCopied,
  onSharing,
  canCopy = true,
  onShow,
  onClose,
}: {
  /** The photos and videos to move between, in order. */
  items: MediaItem[];
  startId: string;
  /** Takes the one on screen out of `items`, such as a picked file before it's sent. */
  onRemove?: (id: string) => void;
  /** The one on screen was copied. */
  onCopied?: (id: string) => void;
  /** Stop sharing (true) or share again (false) your own streamed one on screen, as the phones do. */
  onSharing?: (id: string, stop: boolean) => void;
  /** False to only look (Deleted for me): no Copy; with no `download`, no Save either. */
  canCopy?: boolean;
  /** The one on screen changed (and when it opens): the guest page streams only that video. */
  onShow?: (id: string) => void;
  onClose: () => void;
}) {
  const [shown, setIndex] = useState(() => Math.max(0, items.findIndex((m) => m.id === startId)));
  // After the last one is removed, the one before it shows.
  const index = Math.min(shown, items.length - 1);
  const shownId = items[index]?.id;
  useEffect(() => {
    if (shownId) onShow?.(shownId);
  }, [shownId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [dx, setDx] = useState(0);
  const [zoom, setZoom] = useState<Zoom>(NO_ZOOM);
  const [dragging, setDragging] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; zoom: Zoom; distance?: number; moved: boolean }>(undefined);
  const lastTap = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  /**
   * A video filling the window, with nothing else of the viewer showing. The screen itself goes full
   * screen too where that's allowed; where it isn't (some embedded browsers), the window is still all video.
   */
  const [fullScreen, setFullScreen] = useState(false);
  /** Plays or pauses the video on screen: a tap anywhere on it does, like a phone's video player. */
  const playPauseRef = useRef<() => void>(undefined);
  useEscape(onClose);

  const current = items[index];
  const go = (next: number) => {
    if (next < 0 || next >= items.length) return;
    setIndex(next);
    setZoom(NO_ZOOM);
    leaveFullScreen();
  };

  function leaveFullScreen() {
    setFullScreen(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }
  const toggleFullScreen = () => {
    if (fullScreen) return leaveFullScreen();
    setFullScreen(true);
    void root.current?.requestFullscreen?.().catch(() => {});
  };
  // Leaving the screen's full screen (Escape, or the system's own button) leaves the viewer's too.
  useEffect(() => {
    const onChange = () => !document.fullscreenElement && setFullScreen(false);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") go(index - 1);
      if (e.key === "ArrowRight") go(index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Opened at one of hundreds: the strip starts there, not sliding past all those before it, each loading as it went.
  // From then on it glides to the one shown.
  const stripPlaced = useRef(false);
  useEffect(() => {
    strip.current?.children[index]?.scrollIntoView({ block: "nearest", inline: "center", behavior: stripPlaced.current ? "smooth" : "instant" });
    stripPlaced.current = true;
  }, [index]);

  // A message deleted while it's open closes the viewer.
  useEffect(() => {
    if (!current) onClose();
  }, [current, onClose]);
  if (!current) return null;
  const isVideo = current.kind === "video";

  /** Keeps a zoomed photo from being dragged off the screen. */
  const clamp = (z: Zoom): Zoom => {
    const scale = Math.min(MAX_ZOOM, Math.max(1, z.scale));
    // The photo's own size before zooming: it can be dragged until its edge meets the screen's edge.
    const photo = stage.current?.querySelector<HTMLElement>("[data-current] img");
    const box = stage.current?.getBoundingClientRect();
    const maxX = photo && box ? Math.max(0, (photo.offsetWidth * scale - box.width) / 2) : 0;
    const maxY = photo && box ? Math.max(0, (photo.offsetHeight * scale - box.height) / 2) : 0;
    return { scale, x: Math.max(-maxX, Math.min(maxX, z.x)), y: Math.max(-maxY, Math.min(maxY, z.y)) };
  };

  /** Zooms in on the point tapped, or back out. */
  const toggleZoom = (clientX: number, clientY: number) => {
    if (isVideo) return;
    if (zoom.scale > 1) return setZoom(NO_ZOOM);
    const box = stage.current!.getBoundingClientRect();
    const px = clientX - box.left - box.width / 2;
    const py = clientY - box.top - box.height / 2;
    setZoom(clamp({ scale: DOUBLE_TAP_ZOOM, x: -px * (DOUBLE_TAP_ZOOM - 1), y: -py * (DOUBLE_TAP_ZOOM - 1) }));
  };

  const distance = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  const handlers = {
    onPointerDown: (e: React.PointerEvent) => {
      // Buttons keep their clicks, and the video's controls stay with the video.
      if ((e.target as Element).closest("button, [data-video-controls]")) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
      drag.current = {
        x: e.clientX,
        y: e.clientY,
        zoom,
        distance: pointers.current.size === 2 && !isVideo ? distance() : undefined,
        moved: false,
      };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d || !pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const mx = e.clientX - d.x;
      const my = e.clientY - d.y;
      if (Math.abs(mx) > 6 || Math.abs(my) > 6) d.moved = true;
      if (d.distance && pointers.current.size === 2) {
        setZoom(clamp({ ...d.zoom, scale: (d.zoom.scale * distance()) / d.distance }));
      } else if (d.zoom.scale > 1) {
        setZoom(clamp({ ...d.zoom, x: d.zoom.x + mx, y: d.zoom.y + my }));
      } else if (!d.distance) {
        // Resist at either end, like a phone's photo viewer.
        const atEnd = (mx > 0 && index === 0) || (mx < 0 && index === items.length - 1);
        setDx(atEnd ? mx / 3 : mx);
      }
    },
    onPointerUp: (e: React.PointerEvent) => {
      pointers.current.delete(e.pointerId);
      const d = drag.current;
      if (!d || pointers.current.size > 0) return;
      drag.current = undefined;
      setDragging(false);
      if (d.zoom.scale === 1 && !d.distance) {
        if (dx <= -SWIPE_PX) go(index + 1);
        else if (dx >= SWIPE_PX) go(index - 1);
      }
      setDx(0);
      if (!d.moved && isVideo) return playPauseRef.current?.();
      if (!d.moved && e.pointerType !== "mouse") {
        // Double-tap on touch screens; mice use the dblclick event below.
        const now = Date.now();
        if (now - lastTap.current < 300) toggleZoom(e.clientX, e.clientY);
        lastTap.current = now;
      }
    },
    onPointerCancel: (e: React.PointerEvent) => {
      pointers.current.delete(e.pointerId);
      drag.current = undefined;
      setDragging(false);
      setDx(0);
    },
    onDoubleClick: (e: React.MouseEvent) => toggleZoom(e.clientX, e.clientY),
    onWheel: (e: React.WheelEvent) => {
      if (isVideo) return;
      setZoom((z) => {
        const next = clamp({ ...z, scale: z.scale * Math.exp(-e.deltaY * 0.002) });
        return next.scale === 1 ? NO_ZOOM : next;
      });
    },
  };

  const a = current;
  const { download, save } = current;
  // Over the full-screen pages it opens from (a chat's info, an album), whichever of them was put on the page last.
  return createPortal(
    <div ref={root} role="dialog" aria-modal="true" aria-label={a.name} className={`media-viewer fixed inset-0 z-[55] flex flex-col overflow-hidden text-[#e7ecef] ${fullScreen ? "bg-black" : "bg-[#0b1013]"}`}>
      {/* On top of the viewer's own Escape: in full screen, Escape only leaves full screen. */}
      {fullScreen && <OnEscape run={leaveFullScreen} />}
      {/* The picture's own colours, very soft, behind it: faint enough that words over the brightest still read at 4.5:1. */}
      {!fullScreen && current.thumb && (
        // eslint-disable-next-line @next/next/no-img-element -- the host's thumbnail, already small
        <img key={current.id} src={current.thumb} alt="" aria-hidden draggable={false} className="viewer-glow pointer-events-none absolute inset-0 size-full object-cover" />
      )}
      <div className={`relative flex items-center gap-3 px-3 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] md:px-5 md:pt-5 ${fullScreen ? "hidden" : ""}`}>
        <button onClick={onClose} className={`${CHIP} ${BUTTON}`} autoFocus aria-label="Close" title="Close">
          <span className="md:hidden">
            <BackIcon />
          </span>
          <span className="hidden md:block">
            <CloseIcon />
          </span>
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-medium leading-6">{current.title}</p>
          {/* Too long to fit: it scrolls, so all of it can be read, as on the phones. */}
          <Marquee className="text-[14px] leading-5 text-[#c3cdd0]">{`${items.length > 1 ? `${(index + 1).toLocaleString()} of ${items.length.toLocaleString()} · ` : ""}${current.when ?? current.note ?? a.name}`}</Marquee>
        </div>
        {current.live && <StreamInfo key={`live:${current.id}`} name={a.name} own={current.live.own} senderName={current.live.senderName} look="header" stopped={current.stopped} />}
        {/* Your own streamed one: Stop sharing, or Share again, for just this one. */}
        {current.stopped !== undefined && onSharing && (
          <button onClick={() => onSharing(current.id, !current.stopped)} className={`${CHIP} h-12 shrink-0 px-4 text-[14px] font-medium`}>
            {current.stopped ? "Share again" : "Stop sharing"}
          </button>
        )}
        <div className={`${CHIP} flex shrink-0 empty:hidden`}>
          {!isVideo && canCopy && <CopyPictureButton key={current.id} url={download ?? current.src} onCopied={() => onCopied?.(current.id)} />}
          {onRemove && (
            <button onClick={() => onRemove(current.id)} className={BUTTON} aria-label={`Remove ${a.name}`} title="Remove">
              <TrashIcon />
            </button>
          )}
          {download && (
            <a href={download} download={a.name} className={BUTTON} aria-label={`Save ${a.name}`} title="Save">
              <SaveIcon size={22} />
            </a>
          )}
          {!download && save && (
            <button onClick={save} className={BUTTON} aria-label={`Save ${a.name}`} title="Save">
              <SaveIcon size={22} />
            </button>
          )}
        </div>
      </div>

      <div ref={stage} className="relative min-h-0 flex-1 touch-none overflow-hidden select-none" {...handlers}>
        <div
          className={`relative h-full ${dx === 0 ? "transition-transform duration-300 ease-out motion-reduce:transition-none" : ""}`}
          style={{ transform: `translateX(calc(${-index * 100}% + ${dx}px))` }}
        >
          {/* Only this photo and those either side are on the page, each in its place: the same for five hundred as for five. */}
          {items.slice(Math.max(0, index - 1), index + 2).map((m) => {
            const i = m === current ? index : items.indexOf(m);
            return (
              <div key={m.id} data-current={i === index || undefined} style={{ left: `${i * 100}%` }} className={`absolute inset-y-0 flex w-full items-center justify-center ${fullScreen ? "" : "px-3 py-2 md:px-20 md:py-4"}`}>
                <Slide
                  item={m}
                  src={m.src}
                  active={i === index}
                  zoom={i === index ? zoom : NO_ZOOM}
                  dragging={dragging}
                  fullScreen={fullScreen}
                  onFullScreen={toggleFullScreen}
                  playPauseRef={playPauseRef}
                />
              </div>
            );
          })}
        </div>
        {index > 0 && !fullScreen && (
          <button onClick={() => go(index - 1)} className={`${SIDE_BUTTON} left-5`} aria-label="Previous">
            <span className="rotate-180">
              <Arrow />
            </span>
          </button>
        )}
        {index < items.length - 1 && !fullScreen && (
          <button onClick={() => go(index + 1)} className={`${SIDE_BUTTON} right-5`} aria-label="Next">
            <Arrow />
          </button>
        )}
      </div>

      {/* Hidden rather than taken away in full screen, as on the phones: it comes back where it was, not at the start. */}
      {items.length > 1 && (
        <div className={`relative flex justify-center px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:pb-5 ${fullScreen ? "hidden" : ""}`}>
          <div ref={strip} role="group" className={`${CHIP} flex max-w-[min(100%,820px)] gap-1.5 overflow-x-auto p-1.5 [scrollbar-width:none]`} aria-label="All photos and videos">
            {items.map((m, i) => (
              <StripTile key={m.id} item={m} label={`${(i + 1).toLocaleString()} of ${items.length.toLocaleString()}`} current={i === index} onPick={() => go(i)} />
            ))}
          </div>
        </div>
      )}
      {items.length <= 1 && !fullScreen && <div className="pb-[max(0.75rem,env(safe-area-inset-bottom))]" />}
    </div>,
    document.body,
  );
}

/** One of the strip: its picture is asked for only once it's near the strip's view. The one shown is wider. */
function StripTile({ item, label, current, onPick }: { item: MediaItem; label: string; current: boolean; onPick: () => void }) {
  const [ref, seen] = useSeen<HTMLButtonElement>(true);
  return (
    <button ref={ref} onClick={onPick} aria-label={label} aria-current={current} className={`relative h-14 shrink-0 overflow-hidden sq-12 bg-[#26333a] transition-opacity ${current ? "w-20" : "w-12 opacity-50 hover:opacity-100"}`}>
      {(seen || current) && <StripPicture item={item} />}
      {item.kind === "video" && (
        <span className="absolute inset-0 flex items-center justify-center text-white">
          <span className="flex rounded-full bg-black/45 p-1">
            <PlayIcon size={12} />
          </span>
        </span>
      )}
    </button>
  );
}

/** A strip tile's picture: the host's thumbnail, loaded as it scrolls into view; where there's none, as before. */
function StripPicture({ item }: { item: MediaItem }) {
  const [thumbGone, setThumbGone] = useState(false);
  // eslint-disable-next-line @next/next/no-img-element -- the host's thumbnail, already small
  if (item.thumb && !thumbGone) return <img src={item.thumb} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setThumbGone(true)} className="size-full object-cover" />;
  if (item.kind === "video") return <VideoStill src={item.src} className="size-full object-cover" />;
  return <Img heic={isHeic(undefined, item.name)} src={item.src} alt="" loading="lazy" draggable={false} className="size-full object-cover" />;
}

/** Runs `run` on Escape while it's shown, before anything shown earlier. */
/** Copies the photo on screen, where the browser allows it (only over localhost or https), as the chat's own button does. */
function CopyPictureButton({ url, onCopied }: { url: string; onCopied?: () => void }) {
  const [copies, setCopies] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    canCopyPictures().then(setCopies);
  }, []);
  if (!copies) return null;
  return (
    <button
      onClick={() => {
        // The fetch and re-encode stay inside the click: a browser only accepts a copy the person just asked for.
        copyPicture(url).then((ok) => {
          if (!ok) return;
          onCopied?.();
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className={BUTTON}
      aria-label={copied ? "Copied" : "Copy picture"}
      title={copied ? "Copied" : "Copy picture"}
    >
      {copied ? <TickIcon /> : <CopyIcon size={22} />}
    </button>
  );
}

function OnEscape({ run }: { run: () => void }) {
  useEscape(run);
  return null;
}

function Slide({
  item,
  src,
  active,
  zoom,
  dragging,
  fullScreen,
  onFullScreen,
  playPauseRef,
}: {
  item: MediaItem;
  src: string;
  active: boolean;
  zoom: Zoom;
  dragging: boolean;
  fullScreen: boolean;
  onFullScreen: () => void;
  playPauseRef: React.RefObject<(() => void) | undefined>;
}) {
  const a = item;
  if (a.kind === "video") {
    // Plays only while it's the one on screen; swiping away pauses it.
    return active ? (
      <VideoPlayer
        src={src}
        name={a.name}
        about={{ from: a.when ? a.title : undefined, when: a.when, size: a.size, streamed: a.live && (a.live.own ? "On this device, streamed" : `On ${a.live.senderName}'s device, streamed`) }}
        fullScreen={fullScreen}
        onFullScreen={onFullScreen}
        playPauseRef={playPauseRef}
      />
    ) : (
      <video src={`${src}#t=0.1`} preload="metadata" muted playsInline className="max-h-full max-w-full" />
    );
  }
  return (
    <Img
      heic={isHeic(undefined, a.name)}
      src={src}
      alt={a.name}
      draggable={false}
      // A drawing (SVG) has no size of its own worth keeping: it's drawn as large as fits, as the phones show it.
      className={`${/\.svg$/i.test(a.name) ? "size-full" : "max-h-full max-w-full"} object-contain ${zoom.scale > 1 || fullScreen ? "" : "sq-16"} ${zoom.scale > 1 ? "cursor-grab" : "cursor-zoom-in"} ${
        dragging ? "" : "transition-transform duration-200 ease-out"
      }`}
      style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})` }}
    />
  );
}

/** What the viewer's controls sit on: their own shade, so they read over any picture. */
const CHIP = "sq-16 bg-[#1e2a30]";
const BUTTON = "flex size-12 shrink-0 items-center justify-center sq-16 text-[#e7ecef] transition-colors hover:bg-[#2b3a42]";
const SIDE_BUTTON = `absolute top-1/2 hidden size-12 -translate-y-1/2 items-center justify-center md:flex ${CHIP} text-[#e7ecef] transition-colors hover:bg-[#2b3a42]`;

const Arrow = () => (
  <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="m9 5 7 7-7 7" />
  </svg>
);
