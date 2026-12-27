"use client";

import { useEffect, useRef, useState } from "react";
import { formatClock } from "./voice";
import { Ahead10Icon, Back10Icon, CloseIcon, FullScreenIcon, InfoIcon, MutedIcon, ShrinkIcon, PauseIcon, PlayIcon, SoundIcon, Spinner, formatBytes, useEscape } from "./ui";

/** How long the controls stay up once the video plays and the pointer rests. */
const HIDE_AFTER_MS = 2500;
const SKIP_SECONDS = 10;

/**
 * A video full screen with LANDrop's own controls instead of the browser's: a seek bar in the app's
 * accent showing what has loaded, ten-second skips, time, sound and full screen. Space plays or
 * pauses, J and L skip, M mutes and F goes full screen; arrow keys stay with the viewer, for the next photo.
 * The controls are marked `data-video-controls` so the viewer doesn't take a press on them for a swipe.
 * The info button (or I) opens its details under it, as on the phones: who sent it and when, length, picture and file size.
 */
export function VideoPlayer({ src, name, about, fullScreen, onFullScreen, playPauseRef }: {
  src: string;
  name: string;
  /** What the details say besides what the video itself tells: who sent it, when, its size and whether it streams. */
  about?: { from?: string; when?: string; size?: number; streamed?: string };
  /** The viewer shows only this video, filling the window (and the screen, where allowed). */
  fullScreen: boolean;
  onFullScreen: () => void;
  /** Set to this player's play/pause, for the viewer to call when the video is tapped anywhere. */
  playPauseRef: React.RefObject<(() => void) | undefined>;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  // Only once it's actually waiting for more, as on the phones: a video that starts at once never flashes a spinner.
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [loaded, setLoaded] = useState(0);
  const [muted, setMuted] = useState(false);
  /** Where the seek bar is being dragged to, as a fraction; the video follows when it's let go. */
  const [scrub, setScrub] = useState<number>();
  const [shown, setShown] = useState(true);
  const [details, setDetails] = useState(false);
  const [picture, setPicture] = useState<[number, number]>();
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  /** Shows the controls, and hides them again after a while if the video is playing. */
  const wake = () => {
    setShown(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!video.current?.paused) setShown(false);
    }, HIDE_AFTER_MS);
  };
  useEffect(() => () => clearTimeout(hideTimer.current), []);

  const toggle = () => {
    const v = video.current!;
    if (v.paused || v.ended) void v.play().catch(() => {});
    else v.pause();
    wake();
  };
  useEffect(() => {
    playPauseRef.current = toggle;
  });
  const skip = (by: number) => {
    const v = video.current!;
    v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + by));
    wake();
  };
  const toggleMute = () => {
    video.current!.muted = !video.current!.muted;
    wake();
  };
  const toggleFullScreen = () => {
    const v = video.current as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
    // iPhones only let the video itself go full screen, with their own controls.
    if (!document.documentElement.requestFullscreen && v.webkitEnterFullscreen) return v.webkitEnterFullscreen();
    onFullScreen();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element | null)?.closest?.("input, textarea")) return;
      const key = e.key.toLowerCase();
      if (key === " " || key === "k") toggle();
      else if (key === "j") skip(-SKIP_SECONDS);
      else if (key === "l") skip(SKIP_SECONDS);
      else if (key === "m") toggleMute();
      else if (key === "f") toggleFullScreen();
      else if (key === "i") setDetails((on) => !on);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const fraction = scrub ?? (length > 0 ? time / length : 0);
  const showControls = shown || !playing || scrub !== undefined;

  return (
    // Scrolled like a page, as on the phones: up brings its details in under it, down takes them away.
    <div
      className="flex size-full flex-col"
      onWheel={(e) => {
        if (Math.abs(e.deltaY) < WHEEL_TURN || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
        if (e.deltaY > 0 && !details) setDetails(true);
        else if (e.deltaY < 0 && details) setDetails(false);
      }}
    >
    <div onPointerMove={wake} onPointerDown={wake} className="relative flex min-h-0 w-full flex-1 items-center justify-center">
      <video
        ref={video}
        src={src}
        autoPlay
        playsInline
        aria-label={name}
        className="max-h-full max-w-full"
        onPlay={() => {
          setPlaying(true);
          wake();
        }}
        onPause={() => setPlaying(false)}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onCanPlay={() => setWaiting(false)}
        onError={() => {
          setFailed(true);
          setWaiting(false);
        }}
        onLoadedMetadata={(e) => {
          setLength(e.currentTarget.duration);
          if (e.currentTarget.videoWidth) setPicture([e.currentTarget.videoWidth, e.currentTarget.videoHeight]);
        }}
        onDurationChange={(e) => Number.isFinite(e.currentTarget.duration) && setLength(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onProgress={(e) => {
          const b = e.currentTarget.buffered;
          if (b.length) setLoaded(b.end(b.length - 1));
        }}
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
      />

      {failed ? (
        <p className="absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-[14px] text-white/80">
          Couldn&rsquo;t play this video here. The sender may be offline, or it&rsquo;s a format this browser can&rsquo;t play. Save it to try another app.
        </p>
      ) : waiting && playing ? (
        <span className="pointer-events-none absolute text-white">
          <Spinner size={44} />
        </span>
      ) : (
        <button
          data-video-controls
          onClick={toggle}
          aria-label={playing ? "Pause" : "Play"}
          className={`absolute flex size-16 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-opacity duration-200 ${
            showControls ? "opacity-100" : "pointer-events-none opacity-0"
          } ${playing ? "" : "pl-1"}`}
        >
          {playing ? <PauseIcon size={32} /> : <PlayIcon size={32} />}
        </button>
      )}

      <div
        data-video-controls
        className={`absolute inset-x-0 bottom-0 bg-linear-to-b from-transparent to-black/70 px-3 pb-2 pt-10 text-white transition-opacity duration-200 md:px-5 ${
          showControls && !failed ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <SeekBar
          fraction={fraction}
          loaded={length > 0 ? loaded / length : 0}
          length={length}
          onScrub={(f) => {
            setScrub(f);
            wake();
          }}
          onSeek={(f) => {
            video.current!.currentTime = f * length;
            setTime(f * length);
            setScrub(undefined);
          }}
          onStep={skip}
        />
        <div className="mt-1 flex items-center gap-1">
          <button onClick={toggle} className={BUTTON} aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause (space)" : "Play (space)"}>
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button onClick={() => skip(-SKIP_SECONDS)} className={BUTTON} aria-label="Back 10 seconds" title="Back 10 seconds (J)">
            <Back10Icon size={22} />
          </button>
          <button onClick={() => skip(SKIP_SECONDS)} className={BUTTON} aria-label="Ahead 10 seconds" title="Ahead 10 seconds (L)">
            <Ahead10Icon size={22} />
          </button>
          <span className="shrink-0 whitespace-nowrap px-2 text-[13px] tabular-nums text-white/90">
            {formatClock(fraction * length)} / {formatClock(length)}
          </span>
          <span className="flex-1" />
          <button
            onClick={() => setDetails(!details)}
            className={`${BUTTON} ${details ? "bg-white/15" : ""}`}
            aria-label={details ? "Hide details" : "Details"}
            aria-pressed={details}
            title="Details (I)"
          >
            <InfoIcon size={22} />
          </button>
          <button onClick={toggleMute} className={BUTTON} aria-label={muted ? "Sound on" : "Mute"} title={muted ? "Sound on (M)" : "Mute (M)"}>
            {muted ? <MutedIcon size={22} /> : <SoundIcon size={22} />}
          </button>
          <button
            onClick={toggleFullScreen}
            className={BUTTON}
            aria-label={fullScreen ? "Leave full screen" : "Full screen"}
            title={fullScreen ? "Leave full screen (F)" : "Full screen (F)"}
          >
            {fullScreen ? <ShrinkIcon /> : <FullScreenIcon />}
          </button>
        </div>
      </div>
    </div>
      {details && <Details name={name} about={about} length={length} picture={picture} onClose={() => setDetails(false)} />}
    </div>
  );
}


/** A wheel or trackpad scroll this far up or down shows or hides a video's details. */
const WHEEL_TURN = 8;
/** A video's details under it, as on the phones: who sent it and when, its length, picture size, file size and where it is. */
function Details({ name, about, length, picture, onClose }: {
  name: string;
  about?: { from?: string; when?: string; size?: number; streamed?: string };
  length: number;
  picture?: [number, number];
  onClose: () => void;
}) {
  useEscape(onClose);
  const facts: [string, string][] = [];
  if (about?.from) facts.push(["Sent by", about.from]);
  if (about?.when) facts.push(["Sent", about.when.replace(/ · streamed$/, "")]);
  if (length > 0 && Number.isFinite(length)) facts.push(["Length", formatClock(length)]);
  if (picture) {
    const [w, h] = picture;
    facts.push(["Picture", `${w} × ${h}${Math.min(w, h) >= 2160 ? " · 4K" : Math.min(w, h) >= 1080 ? " · HD" : ""}`]);
  }
  if (about?.size) facts.push(["Size", formatBytes(about.size)]);
  if (about?.from) facts.push(["Where", about.streamed ?? "Kept on the host"]);
  return (
    <section data-video-controls aria-label="Details" className="page-in max-h-[45%] w-full shrink-0 overflow-y-auto bg-[#111b21] px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 text-white md:px-8">
      <div className="mx-auto max-w-2xl">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 py-1.5 text-[18px] font-semibold break-words [overflow-wrap:anywhere]">{name}</h2>
          <button onClick={onClose} className={BUTTON} aria-label="Hide details" title="Hide details">
            <CloseIcon size={20} />
          </button>
        </div>
        <dl className="mt-1">
          {facts.map(([label, value]) => (
            <div key={label} className="flex items-center gap-4 py-2.5 text-[14px]">
              <dt className="flex-1 text-white/60">{label}</dt>
              <dd className="min-w-0 truncate font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

const BUTTON = "flex size-10 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/15";

/** The played part in the accent, what has loaded behind it, and a handle to drag. Arrow keys step 10 seconds. */
function SeekBar({
  fraction,
  loaded,
  length,
  onScrub,
  onSeek,
  onStep,
}: {
  fraction: number;
  loaded: number;
  length: number;
  onScrub: (fraction: number) => void;
  onSeek: (fraction: number) => void;
  onStep: (seconds: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  };
  const percent = `${fraction * 100}%`;
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(length)}
      aria-valuenow={Math.round(fraction * length)}
      aria-valuetext={`${formatClock(fraction * length)} of ${formatClock(length)}`}
      className="group relative flex h-6 cursor-pointer touch-none items-center outline-none"
      onPointerDown={(e) => {
        if (!length) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        onScrub(at(e.clientX));
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && onScrub(at(e.clientX))}
      onPointerUp={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        onSeek(at(e.clientX));
      }}
      onKeyDown={(e) => {
        // Kept from the viewer, which moves to the next photo on these keys.
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          onStep(e.key === "ArrowLeft" ? -SKIP_SECONDS : SKIP_SECONDS);
        }
      }}
    >
      <div ref={track} className="relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-[height] group-hover:h-1.5">
        <div className="absolute inset-y-0 left-0 bg-white/40" style={{ width: `${Math.min(1, loaded) * 100}%` }} />
        <div className="absolute inset-y-0 left-0 bg-accent" style={{ width: percent }} />
      </div>
      <span
        aria-hidden
        className="absolute size-3.5 -translate-x-1/2 rounded-full bg-accent transition-transform group-hover:scale-125 group-focus-visible:scale-125"
        style={{ left: percent }}
      />
    </div>
  );
}
