"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Sheet } from "./ui";

/**
 * The performance monitor card, as the Android app's (DevMonitor.kt), over every screen while its switch is on
 * (Settings → Developer mode): frames, input, long tasks, memory and the open chat's pages, measured only while it's
 * shown. A browser can't tell CPU or garbage collections, so in their place it shows what a laptop's window can:
 * how long a key press or click took to show, and the long tasks that held it up.
 */

const SHOWN_KEY = "landrop.perfMonitor";
const listeners = new Set<() => void>();

function readShown(): boolean {
  try {
    return localStorage.getItem(SHOWN_KEY) === "1";
  } catch {
    return false;
  }
}

export function setPerfMonitor(on: boolean) {
  try {
    if (on) localStorage.setItem(SHOWN_KEY, "1");
    else localStorage.removeItem(SHOWN_KEY);
  } catch {
    // No storage: it shows until the window is closed.
  }
  shownNow = on;
  for (const l of listeners) l();
}

let shownNow: boolean | undefined;
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const usePerfMonitor = () => useSyncExternalStore(subscribe, () => (shownNow ??= readShown()), () => false);

/** What the app tells the card: the open chat's loaded rows, and its last page read. Plain values, read once a second. */
export const perfNotes: { rows?: number; pageMs?: number; worstPageMs?: number } = {};
export function notePage(ms: number) {
  perfNotes.pageMs = Math.round(ms);
  perfNotes.worstPageMs = Math.max(perfNotes.worstPageMs ?? 0, perfNotes.pageMs);
}

interface Snapshot {
  fps: number;
  frameMs: number;
  worstFrameMs: number;
  janky: number;
  /** The slowest input in the last second, and since the card was shown; undefined when there was none. */
  inputMs?: number;
  worstInputMs?: number;
  longTasks: number;
  worstTaskMs: number;
  memoryMb?: number;
  rows?: number;
  pageMs?: number;
  worstPageMs?: number;
}

/** Frames, inputs and long tasks counted while the card shows; a snapshot each second. */
function useMetrics(): Snapshot | undefined {
  const [now, setNow] = useState<Snapshot>();
  useEffect(() => {
    let frames = 0;
    let frameSum = 0;
    let worstFrame = 0;
    let janky = 0;
    // The screen's own refresh, learnt from the gaps that weren't late: 16.7 ms at 60 Hz, 8.3 at 120.
    let refresh = 1000 / 60;
    let last = 0;
    let raf = 0;
    const frame = (t: number) => {
      const d = t - last;
      last = t;
      // A hidden window draws nothing: the gap back isn't a slow frame.
      if (d > 0 && d < 1000) {
        frames++;
        frameSum += d;
        worstFrame = Math.max(worstFrame, d);
        // Late by more than half a refresh: a frame the screen showed twice.
        if (d > refresh * 1.5) janky++;
        else refresh = refresh * 0.9 + d * 0.1;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame((t) => {
      last = t;
      raf = requestAnimationFrame(frame);
    });

    let input = 0;
    let worstInput = 0;
    let longTasks = 0;
    let worstTask = 0;
    const observers: PerformanceObserver[] = [];
    const observe = (type: string, onEntry: (e: PerformanceEntry) => void, extra?: object) => {
      try {
        const o = new PerformanceObserver((list) => list.getEntries().forEach(onEntry));
        o.observe({ type, ...extra } as PerformanceObserverInit);
        observers.push(o);
      } catch {
        // Not in this browser: that line stays empty.
      }
    };
    observe(
      "event",
      (e) => {
        input = Math.max(input, e.duration);
        worstInput = Math.max(worstInput, e.duration);
      },
      { durationThreshold: 16 },
    );
    observe("longtask", (e) => {
      longTasks++;
      worstTask = Math.max(worstTask, e.duration);
    });

    const tick = setInterval(() => {
      const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      setNow({
        fps: frames,
        frameMs: frames ? frameSum / frames : 0,
        worstFrameMs: worstFrame,
        janky,
        inputMs: input || undefined,
        worstInputMs: worstInput || undefined,
        longTasks,
        worstTaskMs: worstTask,
        memoryMb: memory && Math.round(memory.usedJSHeapSize / 1048576),
        ...perfNotes,
      });
      frames = 0;
      frameSum = 0;
      worstFrame = 0;
      input = 0;
    }, 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(tick);
      for (const o of observers) o.disconnect();
    };
  }, []);
  return now;
}

/** How a number is doing. */
type Level = "good" | "watch" | "bad" | "plain";
const lowIsGood = (v: number, good: number, watch: number): Level => (v <= good ? "good" : v <= watch ? "watch" : "bad");

/**
 * Where each number is good, worth watching, or bad, in one place for the card's colours and the sheet's words. Frames
 * are judged by the gap between them: 16.7 ms at 60 Hz.
 */
const health = {
  fps: (n: Snapshot): Level => (n.fps >= 55 ? "good" : n.fps >= 40 ? "watch" : "bad"),
  frame: (n: Snapshot) => lowIsGood(n.frameMs, 17.5, 25),
  worstFrame: (n: Snapshot) => lowIsGood(n.worstFrameMs, 20, 34),
  janky: (n: Snapshot) => lowIsGood(n.janky, 0, 5),
  input: (ms: number) => lowIsGood(ms, 32, 64),
  longTasks: (n: Snapshot) => lowIsGood(n.longTasks, 0, 5),
  memory: (mb: number) => lowIsGood(mb, 150, 300),
  page: (ms: number) => lowIsGood(ms, 8, 16),
  slowestPage: (ms: number) => lowIsGood(ms, 16, 50),
};

const GAUGES: { name: string; about: string; good?: string; watch?: string; bad?: string }[] = [
  { name: "FPS", about: "Frames the window could draw in the last second. A browser keeps drawing on a still screen, so it stays up there.", good: "55 or more", watch: "40–54", bad: "under 40" },
  { name: "Frame", about: "The time between frames, on average over the last second: 16.7 ms keeps 60 fps.", good: "17.5 ms or less", watch: "17.5–25 ms", bad: "over 25 ms" },
  { name: "Worst frame", about: "The longest gap between two frames in the last second: one over 34 ms is a stutter you can see.", good: "20 ms or less", watch: "20–34 ms", bad: "over 34 ms" },
  { name: "Janky", about: "Frames that came late since the card was shown.", good: "0", watch: "1–5", bad: "more than 5" },
  { name: "Input", about: "From a key press or click until the window showed it, the slowest in the last second, then the slowest since the card was shown.", good: "32 ms or less", watch: "32–64 ms", bad: "over 64 ms" },
  { name: "Long tasks", about: "Times the window was busy for over 50 ms since the card was shown: nothing else could happen meanwhile.", good: "0", watch: "1–5", bad: "more than 5" },
  { name: "Memory", about: "The memory the window's code holds now. It should settle, not keep climbing.", good: "150 MB or less", watch: "150–300 MB", bad: "over 300 MB" },
  { name: "Loaded", about: "The open chat's messages held in memory. Capped, so it stays put however far you scroll." },
  { name: "Page", about: "How long the last page of messages took to come from the host.", good: "8 ms or less", watch: "8–16 ms", bad: "over 16 ms" },
  { name: "Slowest page", about: "The slowest page since the window opened: a long one is a stall.", good: "16 ms or less", watch: "16–50 ms", bad: "over 50 ms" },
];

/**
 * Inks 4.5:1 or more in both themes, as Android's. `card`: on the card, which is the theme's inverse (dark on a light
 * app, light on a dark one); otherwise on the sheet, in the theme's own colours.
 */
function ink(level: Level, card: boolean): string {
  const onDarkFirst = {
    good: ["text-[#4ADE80] dark:text-[#166534]", "text-[#166534] dark:text-[#4ADE80]"],
    watch: ["text-[#FB923C] dark:text-[#9A3412]", "text-[#9A3412] dark:text-[#FB923C]"],
    bad: ["text-[#F87171] dark:text-[#B91C1C]", "text-[#B91C1C] dark:text-[#F87171]"],
    plain: ["text-panel", "text-foreground"],
  };
  return onDarkFirst[level][card ? 0 : 1];
}

const Part = ({ level = "plain", children }: { level?: Level; children: ReactNode }) => <span className={ink(level, true)}>{children}</span>;
const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

/** The card, over every screen while its switch is on. It alone reads the numbers, so their changing redraws only it. */
export function PerfMonitor() {
  if (!usePerfMonitor()) return null;
  return <Card />;
}

const MARGIN = 8;

function Card() {
  const n = useMetrics();
  const [full, setFull] = useState(true);
  const [explaining, setExplaining] = useState(false);
  // It starts at the right edge, two fifths down, clear of the headers above and the message box below.
  const [at, setAt] = useState(() => ({ x: Infinity, y: window.innerHeight * 0.4 }));
  const [size, setSize] = useState({ w: 0, h: 0, vw: window.innerWidth, vh: window.innerHeight });
  const card = useRef<HTMLDivElement>(null);
  const press = useRef<{ px: number; py: number; x: number; y: number; moved: boolean; held: boolean; timer: number }>(undefined);
  // Its size and the window's, so it's kept wholly in view as either changes.
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const measure = () => setSize({ w: el.offsetWidth, h: el.offsetHeight, vw: window.innerWidth, vh: window.innerHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  /** `p`, moved where need be so all of the card shows. */
  const inView = (p: { x: number; y: number }) => {
    const clamp = (v: number, max: number) => Math.min(Math.max(v, MARGIN), Math.max(MARGIN, max));
    return { x: clamp(p.x, size.vw - MARGIN - size.w), y: clamp(p.y, size.vh - MARGIN - size.h) };
  };
  const shown = inView(at);

  return (
    <>
      <div
        ref={card}
        role="button"
        tabIndex={0}
        aria-label="Performance monitor: click for what the numbers mean, hold to fold"
        style={{ left: shown.x, top: shown.y }}
        className="fixed z-[100] cursor-grab touch-none select-none rounded-xl bg-foreground px-2.5 py-1.5 text-[12px] leading-[1.45] tabular-nums"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const s = { px: e.clientX, py: e.clientY, ...shown, moved: false, held: false, timer: 0 };
          // Held still: fold it to the frame rate, or back.
          s.timer = window.setTimeout(() => {
            s.held = true;
            setFull((f) => !f);
          }, 500);
          press.current = s;
        }}
        onPointerMove={(e) => {
          const s = press.current;
          if (!s) return;
          const dx = e.clientX - s.px;
          const dy = e.clientY - s.py;
          if (!s.moved && Math.hypot(dx, dy) < 5) return;
          s.moved = true;
          clearTimeout(s.timer);
          setAt(inView({ x: s.x + dx, y: s.y + dy }));
        }}
        onPointerUp={() => {
          const s = press.current;
          press.current = undefined;
          if (!s) return;
          clearTimeout(s.timer);
          if (!s.moved && !s.held) setExplaining(true);
        }}
        onKeyDown={(e) => e.key === "Enter" && setExplaining(true)}
      >
        {!n ? (
          <p className="text-[13px] font-semibold text-panel">– fps</p>
        ) : (
          <>
            <p className="text-[13px] font-semibold">
              <Part level={health.fps(n)}>{n.fps} fps</Part>
            </p>
            {full && (
              <>
                <p>
                  <Part>Frame </Part>
                  <Part level={health.frame(n)}>{n.frameMs.toFixed(1)} ms</Part>
                  <Part> · worst </Part>
                  <Part level={health.worstFrame(n)}>{n.worstFrameMs.toFixed(1)}</Part>
                </p>
                <p>
                  <Part>Janky </Part>
                  <Part level={health.janky(n)}>{compact(n.janky)}</Part>
                  <Part> · Long tasks </Part>
                  <Part level={health.longTasks(n)}>{compact(n.longTasks)}</Part>
                  {n.longTasks > 0 && <Part> · worst {Math.round(n.worstTaskMs)}</Part>}
                </p>
                <p>
                  <Part>Input </Part>
                  {n.inputMs ? <Part level={health.input(n.inputMs)}>{Math.round(n.inputMs)} ms</Part> : <Part>–</Part>}
                  {n.worstInputMs && (
                    <>
                      <Part> · worst </Part>
                      <Part level={health.input(n.worstInputMs)}>{Math.round(n.worstInputMs)}</Part>
                    </>
                  )}
                </p>
                {n.memoryMb !== undefined && (
                  <p>
                    <Part>Memory </Part>
                    <Part level={health.memory(n.memoryMb)}>{n.memoryMb} MB</Part>
                  </p>
                )}
                {n.rows !== undefined && (
                  <p>
                    <Part>Loaded {compact(n.rows)} rows</Part>
                  </p>
                )}
                {n.pageMs !== undefined && (
                  <p>
                    <Part>Page </Part>
                    <Part level={health.page(n.pageMs)}>{n.pageMs} ms</Part>
                    <Part> · slowest </Part>
                    <Part level={health.slowestPage(n.worstPageMs ?? 0)}>{n.worstPageMs}</Part>
                  </p>
                )}
              </>
            )}
          </>
        )}
      </div>
      {explaining && (
        <Sheet label="Performance monitor" onClose={() => setExplaining(false)}>
          <div className="px-6 pb-4 pt-3">
            <h2 className="text-[17px] font-semibold">Performance monitor</h2>
            <p className="text-[13px] text-muted">Hold the card to fold it</p>
            {GAUGES.map((g) => (
              <div key={g.name} className="py-2.5">
                <p className="text-[15px] font-semibold">{g.name}</p>
                <p className="text-[13px] text-muted">{g.about}</p>
                {g.good && (
                  <p className="text-[13px]">
                    <span className={ink("good", false)}>Good {g.good}</span>
                    <span className={ink("plain", false)}> · </span>
                    <span className={ink("watch", false)}>Watch {g.watch}</span>
                    <span className={ink("plain", false)}> · </span>
                    <span className={ink("bad", false)}>Bad {g.bad}</span>
                  </p>
                )}
              </div>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}
