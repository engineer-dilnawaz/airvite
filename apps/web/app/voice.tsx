"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CloseIcon, PauseIcon, PlayIcon } from "./ui";

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  // From an hour, with hours (1:52:35), as the phones show it.
  if (s >= 3600) return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}


/**
 * The chat's one player, as on the phones: one audio element for every bubble, so starting one stops whichever was
 * playing, and one scrolled out of the drawn messages keeps playing. What's playing (or paused mid-way) stays
 * "current" until it ends, is stopped from the small player, or the chat is left.
 */
export type NowPlaying = { id: string; audio: HTMLAudioElement; playing: boolean; time: number; duration?: number; progress: number; inView: boolean; onError?: () => void };
let now: NowPlaying | undefined;
const listeners = new Set<() => void>();
function setNow(next: NowPlaying | undefined) {
  now = next;
  listeners.forEach((l) => l());
}
function update(id: string, change: Partial<NowPlaying>) {
  if (now?.id === id) setNow({ ...now, ...change });
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useNowPlaying = () => useSyncExternalStore(subscribe, () => now, () => undefined);
/** Where each audio was left, kept while the app is open: played again, it goes on from there. */
const positions = new Map<string, number>();
/** Stops the one playing, as the small player's ✕ does: it keeps how far it got. */
export function stopNow() {
  if (!now) return;
  positions.set(now.id, now.audio.currentTime);
  now.audio.pause();
  setNow(undefined);
}
/** Which one plays now, read when it's needed rather than followed. */
export const nowPlayingId = () => now?.id;
/** Which one is current, changing only when another starts or it ends: not with every tick of its time. */
export const useNowPlayingId = () => useSyncExternalStore(subscribe, () => now?.id, () => undefined);

let element: HTMLAudioElement | undefined;
/** The one element, made the first time anything plays, outside any bubble so none takes it with it. */
function player(): HTMLAudioElement {
  if (element) return element;
  const el = new Audio();
  const length = () => (Number.isFinite(el.duration) ? el.duration : now?.duration);
  el.addEventListener("timeupdate", () => {
    if (!now) return;
    const duration = length();
    update(now.id, { time: el.currentTime, duration, progress: duration ? Math.min(1, el.currentTime / duration) : 0 });
  });
  el.addEventListener("play", () => now && update(now.id, { playing: true }));
  el.addEventListener("pause", () => now && update(now.id, { playing: false }));
  el.addEventListener("ended", () => {
    if (!now) return;
    positions.delete(now.id);
    setNow(undefined);
  });
  el.addEventListener("error", () => {
    // Emptied on purpose (another starting) isn't one that failed.
    if (!now || !el.getAttribute("src")) return;
    const failed = now.onError;
    setNow(undefined);
    failed?.();
  });
  element = el;
  return el;
}

const BARS = 36;
/** Bigger audio files aren't fetched a second time just to draw them; they get a stand-in shape. */
const MAX_WAVEFORM_BYTES = 10 * 1024 * 1024;

/** A steady pseudo-random shape from the message id, shown until (or instead of) the real waveform. */
function placeholderBars(seed: string): number[] {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return Array.from({ length: BARS }, () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    return 0.25 + ((h >>> 0) % 1000) / 1600;
  });
}

/** The loudness of each slice of the recording, from 0.12 to 1, and its exact length. */
function useWaveform(src: string, seed: string, size: number) {
  const [wave, setWave] = useState<{ bars: number[]; duration?: number }>(() => ({ bars: placeholderBars(seed) }));
  useEffect(() => {
    if (size > MAX_WAVEFORM_BYTES || typeof AudioContext === "undefined") return;
    let cancelled = false;
    const context = new AudioContext();
    fetch(src)
      .then((r) => r.arrayBuffer())
      .then((data) => context.decodeAudioData(data))
      .then((audio) => {
        const samples = audio.getChannelData(0);
        const step = Math.floor(samples.length / BARS) || 1;
        const levels = Array.from({ length: BARS }, (_, i) => {
          let sum = 0;
          for (let j = i * step; j < Math.min((i + 1) * step, samples.length); j++) sum += samples[j] * samples[j];
          return Math.sqrt(sum / step);
        });
        const loudest = Math.max(...levels) || 1;
        if (!cancelled) setWave({ bars: levels.map((l) => Math.max(0.12, l / loudest)), duration: audio.duration });
      })
      // Formats this browser can't decode keep the stand-in shape; playback doesn't depend on it.
      .catch(() => {})
      .finally(() => void context.close());
    return () => {
      cancelled = true;
    };
  }, [src, size]);
  return wave;
}

/** Each audio's speed, kept while the app is open, as on the phones. */
const speeds = new Map<string, number>();
/** 1x, 1.5x, 2x, then 1x again. */
export const nextSpeed = (speed: number) => (speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1);
export const speedLabel = (speed: number) => `${speed}x`;

/** Its length from the file's header, read once without playing it, for one whose waveform doesn't give it. */
function useMetaDuration(src: string, known: boolean) {
  const [duration, setDuration] = useState<number>();
  useEffect(() => {
    if (known) return;
    const probe = new Audio();
    probe.preload = "metadata";
    // Recordings made with MediaRecorder carry no duration in their header: seeking to the end makes the browser work it out.
    const read = () => {
      if (Number.isFinite(probe.duration)) return void setDuration(probe.duration);
      probe.currentTime = Number.MAX_SAFE_INTEGER;
    };
    const changed = () => Number.isFinite(probe.duration) && setDuration(probe.duration);
    probe.addEventListener("loadedmetadata", read, { once: true });
    probe.addEventListener("durationchange", changed);
    probe.src = src;
    return () => {
      probe.removeEventListener("durationchange", changed);
      probe.removeAttribute("src");
      probe.load();
    };
  }, [src, known]);
  return duration;
}

/**
 * One audio's playback, for the players drawn over it: whether it plays, where it is, how long it is, its waveform,
 * and play/pause, seeking and the speed. It plays on the chat's one player.
 */
export function useAudio({ id, src, size, onError }: { id: string; src: string; size: number; onError: () => void }) {
  const current = useSyncExternalStore(subscribe, () => (now?.id === id ? now : undefined), () => undefined);
  const [speed, setSpeed] = useState(() => speeds.get(id) ?? 1);
  // Moved while not playing: kept with the others' places, and drawn from here.
  const [, moved] = useState(0);
  const wave = useWaveform(src, id, size);
  const metaDuration = useMetaDuration(src, wave.duration !== undefined);
  const duration = wave.duration ?? current?.duration ?? metaDuration;
  const playing = current?.playing ?? false;
  const time = current ? current.time : (positions.get(id) ?? 0);
  const progress = duration ? Math.min(1, time / duration) : 0;
  const errored = useRef(onError);
  useEffect(() => {
    errored.current = onError;
  });

  const row = useRef<HTMLDivElement>(null);
  // Scrolled out of sight while it's the one playing: the small player floats over the messages.
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => update(id, { inView: entry.isIntersecting }));
    // Played full screen with no bubble of its own (from an album's grid): always in sight.
    const el = row.current;
    if (el) observer.observe(el);
    return () => {
      observer.disconnect();
      // Its bubble no longer drawn: it plays on, from the small player.
      if (el) update(id, { inView: false });
    };
  }, [id]);

  const play = () => {
    const el = player();
    if (now?.id === id) return void el.play().catch(() => {});
    // Another, or the same one played elsewhere (its album tile and full screen): one sound at a time.
    if (now) positions.set(now.id, el.currentTime);
    el.pause();
    el.src = src;
    el.playbackRate = speed;
    const at = positions.get(id) ?? 0;
    if (at) el.currentTime = at;
    setNow({ id, audio: el, playing: true, time: at, duration, progress, inView: true, onError: () => errored.current() });
    el.play().catch(() => {});
  };
  return {
    row,
    playing,
    time,
    duration,
    progress,
    bars: wave.bars,
    speed,
    toggle: () => (playing ? player().pause() : play()),
    /** To this many seconds in. */
    seek: (t: number) => {
      const at = Math.max(0, Math.min(duration ?? 0, t));
      if (now?.id === id) {
        now.audio.currentTime = at;
        update(id, { time: at, progress: duration ? at / duration : 0 });
      } else {
        positions.set(id, at);
        moved((n) => n + 1);
      }
    },
    nextSpeed: () => {
      const next = nextSpeed(speed);
      speeds.set(id, next);
      setSpeed(next);
      if (now?.id === id) now.audio.playbackRate = next;
    },
  };
}

/** A voice message in a bubble: play/pause, its waveform (tap or drag to seek), and the time. */
export function VoicePlayer({
  id,
  src,
  size,
  own,
  onError,
}: {
  id: string;
  src: string;
  size: number;
  own: boolean;
  onError: () => void;
}) {
  const { row, playing, time, duration, progress, bars, toggle, seek } = useAudio({ id, src, size, onError });
  const playhead = Math.floor(progress * BARS);
  return (
    <div ref={row} className="flex w-64 max-w-full items-center gap-3 py-1 md:w-72">
      <button
        onClick={toggle}
        aria-label={playing ? "Pause" : "Play voice message"}
        className={`flex size-10 shrink-0 items-center justify-center rounded-full ${own ? "bg-black/10 dark:bg-white/15" : "bg-accent-fill text-white"}`}
      >
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="relative h-8">
          <div aria-hidden className="flex h-full items-center justify-between">
            {bars.map((level, i) => (
              <span
                key={i}
                className={`voice-bar w-[3px] rounded-full transition-colors duration-150 ${
                  i < playhead || (progress > 0 && i === playhead) ? (own ? "bg-current" : "bg-accent") : "bg-current opacity-30"
                } ${playing && i === playhead ? "voice-bar-live" : ""}`}
                style={{ height: `${level * 100}%`, animationDelay: `${i * 12}ms` }}
              />
            ))}
          </div>
          {/* Invisible over the waveform: tap or drag anywhere on it to seek, and arrow keys work too. */}
          <input
            type="range"
            min={0}
            max={duration ?? 0}
            step={0.1}
            value={time}
            disabled={!duration}
            aria-label="Position"
            onChange={(e) => seek(Number(e.target.value))}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </div>
        <span className={`text-[12px] tabular-nums ${own ? "" : "opacity-65"}`}>{formatClock(playing || time ? time : (duration ?? 0))}</span>
      </div>
    </div>
  );
}

/**
 * The playing audio, floating small over the messages once its bubble is out of sight, as on the phones: pause or play
 * (a ring shows how far it's got), and close to stop.
 */
export function MiniPlayer({ playing: p }: { playing: NowPlaying }) {
  const length = 2 * Math.PI * 16;
  return (
    <span className="pill pointer-events-auto flex items-center bg-panel p-1">
      <button
        onClick={() => (p.audio.paused ? void p.audio.play() : p.audio.pause())}
        aria-label={p.playing ? "Pause" : "Play"}
        title={p.playing ? "Pause" : "Play"}
        className="relative flex size-9 items-center justify-center rounded-full text-accent-fill"
      >
        <svg aria-hidden width={32} height={32} viewBox="0 0 32 32" overflow="visible" className="absolute left-0.5 top-0.5 -rotate-90">
          <circle cx={16} cy={16} r={16} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth={2.5} />
          {p.progress > 0 && (
            <circle cx={16} cy={16} r={16} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeDasharray={`${p.progress * length} ${length}`} />
          )}
        </svg>
        {p.playing ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
      </button>
      <button
        onClick={stopNow}
        aria-label="Stop"
        title="Stop"
        className="flex size-9 items-center justify-center rounded-full text-muted"
      >
        <CloseIcon size={18} />
      </button>
    </span>
  );
}
