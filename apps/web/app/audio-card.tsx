"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Ahead10Icon, BackIcon, Back10Icon, CloseIcon, PauseIcon, PlayIcon, formatBytes, useEscape } from "./ui";
import { formatClock, speedLabel, useAudio } from "./voice";
import { extension } from "./bubble";
import { extColour } from "./chat-files";
import { fastOutSlowIn } from "./chat-view";

/** A voice message, as the phones tell one from an audio file: recorded in AirVite, or an iPhone's voice memo. */
export const isVoiceName = (name: string) => name.startsWith("Voice message") || /^Voice \d{4}-\d{2}-\d{2} at \d{2}\.\d{2}\.\d{2}\.m4a$/.test(name);

/** The covers' two colours, as on the phones, one picked by the file's name. */
const ART_COLOURS: [string, string][] = [
  ["#7C4DFF", "#2F80ED"],
  ["#E76F51", "#DB2777"],
  ["#2A9D8F", "#04855D"],
  ["#6D28D9", "#DB2777"],
  ["#0090FF", "#12A594"],
];

function hashOf(text: string) {
  let h = 0;
  for (const c of text) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/** "03:07": where it is and how long it is, full screen. */
const longClock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** The waveform at another number of bars, each the loudest of those it stands for. */
function resample(bars: number[], count: number) {
  return Array.from({ length: count }, (_, i) => {
    const from = Math.floor((i * bars.length) / count);
    const to = Math.max(from + 1, Math.floor(((i + 1) * bars.length) / count));
    return Math.max(...bars.slice(from, to));
  });
}

/**
 * The phones' Wave: bars up to `progress` in `on`, the rest in `off`. While playing they sway gently, a wave rolling
 * through them, so it's plain it's live.
 */
function Wave({ bars, count, progress, playing, on, off, className = "" }: { bars: number[]; count: number; progress: number; playing: boolean; on: string; off: string; className?: string }) {
  const shown = resample(bars, count);
  return (
    <div aria-hidden className={`flex items-center ${className}`}>
      {shown.map((level, i) => (
        <span key={i} className="flex h-full flex-1 items-center justify-center">
          <span
            className={`w-[60%] rounded-full transition-colors duration-150 ${playing ? "audio-sway" : ""}`}
            style={{ height: `${Math.max(15, level * 100)}%`, background: (i + 0.5) / count <= progress ? on : off, animationDelay: `${-i * 0.1}s` }}
          />
        </span>
      ))}
    </div>
  );
}

/**
 * An audio file in a bubble, as the phones' AudioCard: play (it plays right here), its name, a waveform that fills as
 * it plays and sways while it does, its time and size, and the speed. Anywhere else on the card opens it full screen.
 */
export function AudioCard({
  id,
  name,
  src,
  seconds,
  size,
  own,
  from,
  when,
  allow,
  onError,
}: {
  id: string;
  name: string;
  src: string;
  /** Its length from the message, when known. */
  seconds?: number;
  size: number;
  own: boolean;
  /** Who sent it and when, for the top of the full-screen player. */
  from: string;
  when: string;
  /** False right after a swipe or hold on the bubble, whose click isn't a tap. */
  allow: () => boolean;
  onError: () => void;
}) {
  const player = useAudio({ id, src, seconds, onError });
  const { row, playing, time, duration, progress, bars, speed } = player;
  const [full, setFull] = useState(false);
  // Yours: the bubble's ink, its mark in the bubble's colour; theirs: the accent, its mark white.
  const button = own ? "var(--bubble-out-ink)" : "var(--accent-fill)";
  return (
    <div
      ref={row}
      role="button"
      tabIndex={0}
      onClick={() => allow() && setFull(true)}
      onKeyDown={(e) => e.key === "Enter" && setFull(true)}
      aria-label={`${name}: open the player`}
      className={`flex w-72 max-w-full cursor-pointer items-center p-2.5 sq-14 md:w-80 ${own ? "bg-black/8" : "bg-field dark:bg-black/8"}`}
    >
      <button
        onClick={(e) => {
          e.stopPropagation();
          if (allow()) player.toggle();
        }}
        aria-label={playing ? "Pause" : `Play ${name}`}
        className="flex size-11 shrink-0 items-center justify-center pill"
        style={{ background: button, color: own ? "var(--bubble-out)" : "#fff" }}
      >
        {playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
      </button>
      <span className="ml-3 min-w-0 flex-1">
        <span className="block truncate text-[14.5px] leading-[19px]">{name}</span>
        <Wave bars={bars} count={40} progress={progress} playing={playing} on={button} off="color-mix(in srgb, currentColor 25%, transparent)" className="h-6 py-0.5" />
        <span className="flex items-center">
          <span className="min-w-0 flex-1 truncate text-[12px] tabular-nums opacity-65">
            {progress > 0 && `${formatClock(time)} / `}
            {formatClock(duration ?? 0)} · {formatBytes(size)}
          </span>
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (allow()) player.nextSpeed();
            }}
            aria-label={`Speed ${speedLabel(speed)}`}
            className="shrink-0 pill bg-current/10 px-2 py-0.5 text-[11.5px] font-semibold"
          >
            {speedLabel(speed)}
          </button>
        </span>
      </span>
      {full && <AudioScreen name={name} size={size} from={from} when={when} player={player} onClose={() => setFull(false)} />}
    </div>
  );
}

/** An audio file opened from an album's grid: straight to its full-screen player. */
export function AudioPage({ id, name, src, seconds, size, from, when, onClose, onError }: { id: string; name: string; src: string; seconds?: number; size: number; from: string; when: string; onClose: () => void; onError: () => void }) {
  const player = useAudio({ id, src, seconds, onError });
  return <AudioScreen name={name} size={size} from={from} when={when} player={player} onClose={onClose} />;
}

/**
 * An audio file full screen, as the phones' AudioScreen: its cover (the type on a gradient that breathes while playing),
 * name and size, a big waveform to click or drag through, its times, and back 10 s, play/pause, ahead 10 s and the
 * speed. It drives the same playback as its card, so it carries on where it was.
 */
function AudioScreen({ name, size, from, when, player, onClose }: { name: string; size: number; from: string; when: string; player: ReturnType<typeof useAudio>; onClose: () => void }) {
  useEscape(onClose);
  const { playing, time, duration, progress, bars, speed, toggle, seek } = player;
  const ext = (name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "").toUpperCase().slice(0, 4) || "AUDIO";
  const [top, bottom] = ART_COLOURS[hashOf(name) % ART_COLOURS.length];
  const seekAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - box.left) / box.width) * (duration ?? 0));
  };

  return createPortal(
    // A click inside isn't the card's: React passes portal events up to it.
    <div role="dialog" aria-modal="true" aria-label={name} onClick={(e) => e.stopPropagation()} className="fixed inset-0 z-50 flex cursor-default flex-col bg-panel text-foreground">
      {/* The top, from the bar to the name, sits on the cover's colours drifting slowly, livelier while it plays. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <Aura top={top} bottom={bottom} playing={playing} />
        <div className="relative mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
          <header className="flex h-16 shrink-0 items-center px-1 pt-[env(safe-area-inset-top)] box-content md:box-border md:pt-0">
            <button onClick={onClose} aria-label="Close" title="Close" className="flex size-12 shrink-0 items-center justify-center rounded-full">
              <BackIcon />
            </button>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px] font-semibold">{from}</span>
              {/* Over the glow, plain grey can fall below 4.5:1; the text colour softened stays well above it. */}
              <span className="block truncate text-[13px] text-foreground/75">{when}</span>
            </span>
          </header>
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 text-center">
            <div
              className={`relative flex aspect-square w-[min(78%,340px,38vh)] shrink-0 items-center justify-center sq-40 ${playing ? "audio-breath" : ""}`}
              style={{ background: `linear-gradient(135deg, ${top}, ${bottom})` }}
            >
              <Wave bars={bars} count={18} progress={1} playing={playing} on="rgba(255,255,255,0.9)" off="#fff" className="h-[72px] w-[60%]" />
              <span className="absolute bottom-5 left-5 text-[14px] font-bold text-white/85">{ext}</span>
            </div>
            <h2 className="mt-9 line-clamp-2 text-[20px] font-semibold leading-[26px]">{name}</h2>
            <p className="mt-1.5 text-[14px] text-foreground/75">
              {formatBytes(size)} · {ext}
            </p>
          </div>
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl px-6 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {/* Click or drag along the waveform to move through it. */}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Position"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration ?? 0)}
          aria-valuenow={Math.round(time)}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            seekAt(e);
          }}
          onPointerMove={(e) => e.buttons === 1 && seekAt(e)}
          onKeyDown={(e) => (e.key === "ArrowLeft" ? seek(time - 5) : e.key === "ArrowRight" ? seek(time + 5) : undefined)}
          className="cursor-pointer"
        >
          <Wave bars={bars} count={56} progress={progress} playing={playing} on="var(--accent-fill)" off="color-mix(in srgb, var(--foreground) 18%, transparent)" className="h-14" />
        </div>
        <div className="mt-2 flex text-[13px] tabular-nums text-muted">
          <span>{longClock(time)}</span>
          <span className="flex-1" />
          {!!duration && <span>{longClock(duration)}</span>}
        </div>
        <div className="mt-5 flex items-center">
          <span className="w-16">
            <button onClick={player.nextSpeed} aria-label={`Speed ${speedLabel(speed)}`} className="pill bg-foreground/10 px-3.5 py-2 text-[15px] font-semibold">
              {speedLabel(speed)}
            </button>
          </span>
          <span className="flex-1" />
          <button onClick={() => seek(time - 10)} aria-label="Back 10 seconds" title="Back 10 seconds" className="flex size-13 items-center justify-center rounded-full hover:bg-hover">
            <Back10Icon size={30} />
          </button>
          <button
            onClick={toggle}
            aria-label={playing ? "Pause" : "Play"}
            className="mx-4 flex size-18 items-center justify-center pill bg-accent-fill text-white transition-[filter] hover:brightness-110"
          >
            {playing ? <PauseIcon size={30} /> : <PlayIcon size={30} />}
          </button>
          <button onClick={() => seek(time + 10)} aria-label="Ahead 10 seconds" title="Ahead 10 seconds" className="flex size-13 items-center justify-center rounded-full hover:bg-hover">
            <Ahead10Icon size={30} />
          </button>
          <span className="flex-1" />
          <span className="w-16" />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Soft blots of the cover's two colours drifting on their own paths and swelling a little, fading into the page at
 * the bottom. Playing, they drift and glow brighter; paused, they drift on at a fifth of the speed, dimmer, as on the
 * phones, each change eased over 900 ms.
 */
function Aura({ top, bottom, playing }: { top: string; bottom: string; playing: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const blots = useRef<(HTMLSpanElement | null)[]>([]);
  const live = useRef(playing);
  useEffect(() => {
    live.current = playing;
  }, [playing]);
  useEffect(() => {
    let t = 0;
    let speed = live.current ? 1 : 0.2;
    let glow = live.current ? 1 : 0.65;
    // Each change eased from where it was, as the phones' tween(900).
    let aim = live.current;
    let from = { speed, glow, at: performance.now() };
    let last = performance.now();
    let frame = 0;
    const draw = (nowAt: number) => {
      const dt = (nowAt - last) / 1000;
      last = nowAt;
      if (live.current !== aim) {
        aim = live.current;
        from = { speed, glow, at: nowAt };
      }
      const k = fastOutSlowIn(Math.min(1, (nowAt - from.at) / 900));
      speed = from.speed + ((aim ? 1 : 0.2) - from.speed) * k;
      glow = from.glow + ((aim ? 1 : 0.65) - from.glow) * k;
      t += dt * speed;
      const el = box.current;
      if (el) {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        const r = Math.max(w, h) * 0.5;
        const strength = document.documentElement.classList.contains("dark") ? 0.42 : 0.32;
        const spots: [number, number, number][] = [
          [w * (0.3 + 0.22 * Math.sin(t * 0.7)), h * (0.3 + 0.14 * Math.cos(t * 0.5)), 1 + 0.1 * Math.sin(t * 1.6)],
          [w * (0.72 + 0.2 * Math.cos(t * 0.6)), h * (0.55 + 0.15 * Math.sin(t * 0.8)), 0.95 + 0.1 * Math.cos(t * 1.3)],
          [w * (0.5 + 0.26 * Math.sin(t * 0.45 + 2)), h * (0.15 + 0.1 * Math.cos(t * 0.9)), 0.75],
        ];
        spots.forEach(([x, y, scale], i) => {
          const blot = blots.current[i];
          if (!blot) return;
          const d = r * scale * 2;
          blot.style.width = blot.style.height = `${d}px`;
          blot.style.transform = `translate(${x - d / 2}px, ${y - d / 2}px)`;
          blot.style.opacity = String(strength * glow);
        });
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  const colours = [top, bottom, `color-mix(in srgb, ${top}, ${bottom})`];
  return (
    <div ref={box} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {colours.map((c, i) => (
        <span
          key={i}
          ref={(el) => {
            blots.current[i] = el;
          }}
          className="absolute left-0 top-0 rounded-full"
          style={{ background: `radial-gradient(circle closest-side, ${c}, transparent)` }}
        />
      ))}
      <span className="absolute inset-0" style={{ background: "linear-gradient(to bottom, transparent 65%, var(--panel))" }} />
    </div>
  );
}

/**
 * A song in an album's grid, as on the phones: its type, with a play button that plays it right there. The one playing
 * shows a wave swaying in place of its type; the strip above the filter has its controls. Anywhere else opens it full
 * screen. Its player is made only once it's played: an album of thousands doesn't load thousands.
 */
export function AlbumAudioTile({ id, name, src, seconds, size, current, onOpen, stopped }: { id: string; name: string; src: string; seconds?: number; size: number; current: boolean; onOpen?: () => void; stopped?: boolean }) {
  const [armed, setArmed] = useState(false);
  const [failed, setFailed] = useState(false);
  // Stopped by its sender: nothing of it plays or opens, as on the phones.
  if (stopped) return <AudioTileFace name={name} />;
  if (armed && !failed) return <PlayingAudioTile id={id} name={name} src={src} seconds={seconds} size={size} current={current} onOpen={onOpen} onError={() => setFailed(true)} />;
  return <AudioTileFace name={name} onOpen={onOpen} onPlay={failed ? undefined : () => setArmed(true)} />;
}

function PlayingAudioTile({ id, name, src, seconds, size, current, onOpen, onError }: { id: string; name: string; src: string; seconds?: number; size: number; current: boolean; onOpen?: () => void; onError: () => void }) {
  const player = useAudio({ id, src, seconds, onError });
  // Pressed play to get here: it starts at once.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    player.toggle();
  });
  return (
    <AudioTileFace name={name} onOpen={onOpen} onPlay={player.toggle} row={player.row} playing={player.playing} bars={current ? player.bars : undefined} />
  );
}

function AudioTileFace({
  name,
  onOpen,
  onPlay,
  row,
  playing = false,
  bars,
}: {
  name: string;
  onOpen?: () => void;
  onPlay?: () => void;
  row?: React.RefObject<HTMLDivElement | null>;
  playing?: boolean;
  /** The one playing: its wave sways where its type was. */
  bars?: number[];
}) {
  const ext = /^[a-z0-9]{1,4}$/i.test(extension(name)) ? extension(name).toUpperCase() : "FILE";
  const colour = extColour(ext);
  return (
    <div
      ref={row}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen?.()}
      aria-label={`Open ${name}`}
      title={name}
      // The one playing on its cover's colours, as the strip above the filter.
      style={{ background: bars ? `linear-gradient(90deg, ${art(name)[0]}, ${art(name)[1]})` : `color-mix(in srgb, ${colour} 16%, transparent)` }}
      className={`relative flex size-full items-center justify-center transition-[background] duration-300 ${onOpen ? "cursor-pointer" : ""}`}
    >
      <span className="flex size-14 items-center justify-center text-[13px] font-bold text-white sq-16" style={{ background: bars ? "rgb(255 255 255 / 0.18)" : colour }}>
        {bars ? <Wave bars={bars} count={5} progress={1} playing={playing} on="#fff" off="#fff" className="audio-tile-in h-[26px] w-8" /> : ext}
      </span>
      {onPlay && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onPlay();
          }}
          aria-label={playing ? `Pause ${name}` : `Play ${name}`}
          className="absolute bottom-2 right-2 flex size-[34px] items-center justify-center rounded-full bg-accent-fill text-white"
        >
          {playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
        </button>
      )}
    </div>
  );
}

/**
 * The album's song playing, floating above its filter on its cover's colours, as on the phones: play or pause, its name
 * and time, a wave swaying while it plays, and ✕ to stop it; a line along its foot fills as it plays. A click on it
 * opens it full screen.
 */
/** A song's cover colours, as its full-screen player and strip draw it. */
const art = (name: string) => ART_COLOURS[hashOf(name) % ART_COLOURS.length];

export function NowPlayingStrip({ name, audio, playing, progress, onStop, onOpen }: { name: string; audio: HTMLAudioElement; playing: boolean; progress: number; onStop: () => void; onOpen: () => void }) {
  const [top, bottom] = ART_COLOURS[hashOf(name) % ART_COLOURS.length];
  const length = Number.isFinite(audio.duration) ? audio.duration : 0;
  const shape = [0.5, 0.9, 0.65, 1, 0.55, 0.8];
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      aria-label={`Open ${name}`}
      className="pointer-events-auto w-full max-w-[480px] cursor-pointer overflow-hidden text-white sq-20"
      style={{ background: `linear-gradient(90deg, ${top}, ${bottom})` }}
    >
      <div className="flex items-center pb-[9px] pl-2.5 pr-0.5 pt-2.5">
        <button
          onClick={(e) => {
            e.stopPropagation();
            void (audio.paused ? audio.play() : audio.pause());
          }}
          aria-label={playing ? "Pause" : "Play"}
          className="flex size-[42px] shrink-0 items-center justify-center rounded-full bg-white"
          style={{ color: bottom }}
        >
          {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
        </button>
        <span className="ml-3 min-w-0 flex-1">
          <span className="block truncate text-[14.5px] font-semibold">{name}</span>
          <span className="block text-[12.5px] tabular-nums text-white/85">{length ? `${formatClock(progress * length)} / ${formatClock(length)}` : playing ? "Playing" : "Paused"}</span>
        </span>
        <Wave bars={shape} count={6} progress={1} playing={playing} on="#fff" off="#fff" className="ml-2 h-[22px] w-9" />
        <button
          onClick={(e) => {
            e.stopPropagation();
            onStop();
          }}
          aria-label="Stop"
          title="Stop"
          className="flex size-12 shrink-0 items-center justify-center rounded-full"
        >
          <CloseIcon size={20} />
        </button>
      </div>
      <div className="h-[3px] bg-white/30">
        <div className="h-full bg-white" style={{ width: `${Math.min(1, progress) * 100}%` }} />
      </div>
    </div>
  );
}
