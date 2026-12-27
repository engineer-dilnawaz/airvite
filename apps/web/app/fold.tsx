"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ChevronIcon } from "./ui";

/** How long a bar stays out untouched before it folds itself away. */
const AUTO_FOLD_MS = 10_000;
/** How long the dome takes to form, before it can stir. */
const DRIP_MS = 700;
/** Folded with something that needs seeing, how long between the dome's stirs until it's opened. */
const STIR_AGAIN_MS = 20_000;
/** How much longer the dome draws out of its edge as it stirs, as a share of its 24px. */
const STIR = 0.45;
/** A release faster than this (px/s) decides the way it goes; slower, it goes to whichever end is nearer. */
const FLUNG = 125;
/** How far a press moves before it's a drag rather than a click. */
const SLOP = 8;
/** On a message box, how far its foot reaches behind the box: the box's 4 of padding and its rounded top. */
const UNDER = 34;
const EASE = "cubic-bezier(0.4, 0, 0.2, 1)";

/** The dome: one smooth swell out of an edge, in its bar's colour, as if the bar swelled there (the phones' humpPath). */
const HUMP = {
  top: "M0 0C23.04 0 23.04 24 48 24C72.96 24 72.96 0 96 0Z",
  bottom: "M0 24C23.04 24 23.04 0 48 0C72.96 0 72.96 24 96 24Z",
};

const away = "clamp(0, var(--fold-away), 1)";

/**
 * A bar a swipe folds away into a small dome on its edge and brings back, as the phones' Foldable: the one way every bar
 * in a chat folds. "top" hangs under the header, taking room as it shows; "bottom" sits on the message box, its width and
 * fill, its foot behind the box's rounded top so the two read as one, floating over the messages and taking no room.
 *
 * - It opens folded, only the dome showing. A click on the dome folds or unfolds it; dragged toward its edge it folds,
 *   back the other way it comes out, following the pointer, and let go a fling decides, else whichever end is nearer.
 *   Both settle with the phones' fold spring.
 * - Left untouched for 10 s it folds itself; any touch on it starts that over, and so does a new `foldKey`.
 * - The dome forms like a drop. A new `foldKey` never brings it out: folded, the dome stirs, out and back twice; while
 *   `attention`, again every 20 s until it's opened. The first key stirs it only with `attention`.
 * - How far it's folded is one eased CSS value the bar, its room and the dome's arrow all read as they're drawn: folding
 *   runs no script per frame, and a still bar runs nothing at all.
 */
export function Foldable({ edge, show, foldKey, attention = false, children }: { edge: "top" | "bottom"; show: string; foldKey?: unknown; attention?: boolean; children: ReactNode }) {
  const up = edge === "top";
  const [folded, setFolded] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const dome = useRef<HTMLSpanElement>(null);
  const arrow = useRef<HTMLSpanElement>(null);
  // The bar's own height: how far it moves to fold.
  const [tall, setTall] = useState(0);
  useLayoutEffect(() => {
    const el = content.current!;
    const observer = new ResizeObserver(() => setTall(el.offsetHeight));
    observer.observe(el);
    setTall(el.offsetHeight);
    return () => observer.disconnect();
  }, []);

  const isFolded = useRef(folded);
  const needed = useRef(attention);
  useEffect(() => {
    isFolded.current = folded;
    needed.current = attention;
  });
  function foldTo(to: boolean) {
    const el = root.current;
    if (el) {
      el.style.transition = "";
      el.style.setProperty("--fold-away", to ? "1" : "0");
    }
    isFolded.current = to;
    setFolded(to);
  }

  // Out, it folds itself after 10 s untouched; a touch, or something new in it, starts that over.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (folded) return;
    timer.current = setTimeout(() => foldTo(true), AUTO_FOLD_MS);
    return () => clearTimeout(timer.current);
  }, [folded, foldKey]);
  function touched() {
    if (isFolded.current) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => foldTo(true), AUTO_FOLD_MS);
  }

  // Something new while folded: the dome stirs, once it has formed; with attention, every 20 s until it's opened.
  const born = useRef(0);
  const firstKey = useRef(foldKey);
  const stirring = useRef<{ runs: Animation[]; wait?: ReturnType<typeof setTimeout> }>({ runs: [] });
  useEffect(() => {
    born.current = performance.now();
  }, []);
  useEffect(() => {
    if (foldKey === firstKey.current && !needed.current) return;
    firstKey.current = foldKey;
    if (!isFolded.current) return;
    const s = stirring.current;
    let stopped = false;
    const stir = () => {
      if (stopped || !isFolded.current) return;
      const dir = up ? 1 : -1;
      const timing = { duration: 1200, easing: "linear" };
      const at = [0, 280 / 1200, 600 / 1200, 880 / 1200, 1];
      const far = [0, 1, 0, 0.7, 0];
      s.runs = [
        dome.current?.animate(far.map((f, i) => ({ scale: `1 ${1 + STIR * f}`, offset: at[i], easing: EASE })), timing),
        arrow.current?.animate(far.map((f, i) => ({ translate: `0 ${(dir * f * STIR * 24) / 2}px`, offset: at[i], easing: EASE })), timing),
      ].filter((a): a is Animation => !!a);
      s.runs[0]?.finished.then(
        () => {
          if (!stopped && needed.current) s.wait = setTimeout(stir, STIR_AGAIN_MS);
        },
        () => undefined,
      );
    };
    s.wait = setTimeout(stir, Math.max(0, born.current + DRIP_MS - performance.now()));
    return () => {
      stopped = true;
      clearTimeout(s.wait);
      s.runs.forEach((a) => a.cancel());
    };
  }, [foldKey, up]);
  // Opened, it's been seen: no more stirring.
  useEffect(() => {
    if (folded) return;
    clearTimeout(stirring.current.wait);
    stirring.current.runs.forEach((a) => a.cancel());
  }, [folded]);

  // Dragged, it follows the pointer; let go, a fling decides which way, else whichever end it's nearer.
  const drag = useRef<{ id: number; y: number; base: number; at: number; moving: boolean; v: number; lastY: number; lastT: number }>(undefined);
  const dragged = useRef(false);
  const handlers = {
    onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
      // Clicks from a sheet it opened (a portal) pass through here too, and are their own.
      if (!e.currentTarget.contains(e.target as Node)) return;
      touched();
      if (e.button !== 0) return;
      drag.current = { id: e.pointerId, y: e.clientY, base: 0, at: 0, moving: false, v: 0, lastY: e.clientY, lastT: e.timeStamp };
    },
    onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
      if (!e.currentTarget.contains(e.target as Node)) return;
      touched();
      const d = drag.current;
      const el = root.current;
      if (!d || d.id !== e.pointerId || !el) return;
      const dy = e.clientY - d.y;
      if (!d.moving) {
        if (Math.abs(dy) < SLOP) return;
        d.moving = true;
        // From wherever it is, even midway through settling.
        d.base = parseFloat(getComputedStyle(el).getPropertyValue("--fold-away")) || (isFolded.current ? 1 : 0);
        (e.target as Element).setPointerCapture?.(e.pointerId);
        el.style.transition = "none";
      }
      d.at = Math.min(1, Math.max(0, d.base + (up ? -dy : dy) / Math.max(1, tall)));
      el.style.setProperty("--fold-away", String(d.at));
      const dt = e.timeStamp - d.lastT;
      if (dt > 0) d.v = 0.6 * (((e.clientY - d.lastY) / dt) * 1000) + 0.4 * d.v;
      d.lastY = e.clientY;
      d.lastT = e.timeStamp;
    },
    onPointerUp() {
      const d = drag.current;
      drag.current = undefined;
      if (!d?.moving) return;
      // The click that ends a drag isn't one.
      dragged.current = true;
      setTimeout(() => (dragged.current = false));
      const toAway = up ? d.v < -FLUNG : d.v > FLUNG;
      const toOut = up ? d.v > FLUNG : d.v < -FLUNG;
      foldTo(toAway ? true : toOut ? false : d.at > 0.5);
    },
    onPointerCancel() {
      const d = drag.current;
      drag.current = undefined;
      if (d?.moving) foldTo(d.at > 0.5);
    },
    onClickCapture(e: React.MouseEvent) {
      if (!dragged.current) return;
      dragged.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    onWheel: touched,
    onKeyDown: touched,
  };

  const origin = up ? "origin-top" : "origin-bottom";
  // Always there, on the bar's outer edge: out, the clear place to fold it; folded, to bring it back.
  const tab = (
    <button
      type="button"
      onClick={() => foldTo(!folded)}
      aria-label={folded ? show : "Minimise"}
      aria-expanded={!folded}
      className={`absolute left-1/2 z-10 flex h-12 w-24 -translate-x-1/2 touch-none justify-center ${up ? "top-full items-start" : "bottom-[calc(100%-4px)] items-end"}`}
    >
      <span className={`dome-drop pointer-events-none relative block h-6 w-24 ${origin}`}>
        <span className={`block size-full ${origin}`}>
          <span ref={dome} className={`block size-full ${origin}`}>
            <svg aria-hidden viewBox="0 0 96 24" className={`block size-full ${up ? "fill-panel" : "fill-panel dark:fill-field"}`}>
              <path d={HUMP[edge]} />
            </svg>
          </span>
          {/* Pointing the way the bar goes next, turning with the fold; kept in the middle of the dome as it stirs. */}
          <span ref={arrow} className="absolute inset-0 flex items-center justify-center text-foreground">
            <span className="flex" style={{ rotate: up ? `calc((1 - ${away}) * 180deg)` : `calc(${away} * 180deg)` }}>
              <ChevronIcon size={16} />
            </span>
          </span>
        </span>
      </span>
    </button>
  );
  const at = { ["--fold-away" as string]: folded ? 1 : 0 } as CSSProperties;

  if (up)
    return (
      <div ref={root} className="fold relative z-10 shrink-0 touch-none" style={at} {...handlers}>
        {/* Cut at its own edge: it slides up behind the header, and what's below follows its height. */}
        <div className="overflow-hidden" style={{ height: `calc(${tall}px * (1 - ${away}))` }}>
          <div ref={content} inert={folded} style={{ translate: `0 calc(${tall}px * ${away} * -1)` }}>
            {children}
          </div>
        </div>
        {tab}
      </div>
    );
  return (
    // Cut only along the line its foot reaches behind the box: it slides down behind the box, the dome free above it.
    <div
      ref={root}
      className="fold pointer-events-none absolute inset-x-3 bottom-[calc(100%-34px)] [clip-path:polygon(-100%_-100px,200%_-100px,200%_100%,-100%_100%)]"
      style={at}
      {...handlers}
    >
      <div className="pointer-events-auto relative touch-none bg-panel [border-radius:calc(30px*var(--sq))_calc(30px*var(--sq))_0_0] dark:bg-field" style={{ translate: `0 calc((${tall}px + 4px) * ${away})` }}>
        <div ref={content} inert={folded}>
          {children}
        </div>
        <div aria-hidden style={{ height: UNDER }} />
        {/* Folded, the bar goes the box's 4 of padding further, all of it behind the box; the dome stays on the box's edge. */}
        <div className="absolute inset-x-0 top-0" style={{ translate: `0 calc(-4px * ${away})` }}>
          {tab}
        </div>
      </div>
    </div>
  );
}

/** Which card of how many: a segment each down the left edge, the current one in the accent (the phones' Track). */
function Track({ count, at }: { count: number; at: number }) {
  return (
    <span aria-hidden className="ml-3 flex h-10 w-[3px] shrink-0 flex-col gap-[3px]">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={`pill min-h-0 flex-1 transition-colors duration-[178ms] ease-(--spring-1-1500) ${i === at ? "bg-accent-fill" : "bg-muted/25"}`} />
      ))}
    </span>
  );
}

/**
 * Cards one at a time, scrolled up or down a whole card at a time (the phones' VerticalPager), with the Track beside them
 * (`track`: always, or only when there's more than one). A new first card scrolls back to it.
 */
export function Stack({ cards, height, track }: { cards: { key: string; node: ReactNode }[]; height: number; track: "always" | "many" }) {
  const [page, setPage] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const first = cards[0]?.key;
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [first]);
  const at = Math.min(page, cards.length - 1);
  return (
    <div className="flex w-full items-center" style={{ height }}>
      {(track === "always" || cards.length > 1) && <Track count={cards.length} at={at} />}
      <div
        ref={scroller}
        onScroll={(e) => setPage(Math.round(e.currentTarget.scrollTop / height))}
        className={`h-full min-w-0 flex-1 snap-y snap-mandatory overflow-y-auto overscroll-contain [scrollbar-width:none] ${cards.length > 1 ? "touch-pan-y" : ""}`}
      >
        {cards.map((c) => (
          <div key={c.key} className="h-full snap-start snap-always">
            {c.node}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Shown and hidden as a whole, as the phones' AnimatedVisibility does a folding bar: fading in (160ms) and out (120ms),
 * kept on screen while it goes so it doesn't empty first. Already showing when it's first drawn, it doesn't fade.
 */
export function Appear({ show, className = "", children }: { show: boolean; className?: string; children: ReactNode }) {
  const [mounted, setMounted] = useState(show);
  if (show && !mounted) setMounted(true);
  const [kept, setKept] = useState(children);
  if (show && children !== kept) setKept(children);
  const box = useRef<HTMLDivElement>(null);
  // Showing from the start: drawn as it is, without fading in.
  const still = useRef(show);
  useLayoutEffect(() => {
    const el = box.current;
    const first = still.current;
    still.current = false;
    if (!el) return;
    if (show) {
      if (!first) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: EASE });
      return;
    }
    const fade = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: EASE, fill: "forwards" });
    fade.finished.then(
      () => setMounted(false),
      () => undefined,
    );
    return () => fade.cancel();
  }, [show, mounted]);
  if (!mounted) return null;
  return (
    <div ref={box} className={className}>
      {show ? children : kept}
    </div>
  );
}
