"use client";

// The emoji picker, as every composer and the reaction bar's ➕ open it: categories, search, recents and skin tones,
// fully offline (emoji-panel.tsx). Loaded only when first wanted (or pointed at), so a chat opens as fast as before.
// Props only, no app state: the guest page can render the same pieces.

import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SmileyIcon, Spinner, useEscape } from "./ui";

const loadPanel = () => import("./emoji-panel");
const Panel = lazy(loadPanel);
/** Starts loading the picker before it's opened (on hover or focus), so it opens at once. */
export const preloadEmojiPicker = () => void loadPanel().catch(() => {});

export const PICKER_WIDTH = 320;
export const PICKER_HEIGHT = 380;

/** The picker in place: flat, on the panel, with a spinner while it loads the first time. */
export function EmojiPicker({ onPick, width = PICKER_WIDTH, height = PICKER_HEIGHT }: { onPick: (emoji: string) => void; width?: number; height?: number }) {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center bg-panel sq-20" style={{ width, height }}>
          <Spinner size={20} />
        </div>
      }
    >
      <Panel onPick={onPick} width={width} height={height} />
    </Suspense>
  );
}

/**
 * The picker floating by `anchor` (above it, or below where there's no room above; `align` to its start or end), kept
 * on screen. A press outside it, or Escape, closes it. Rendered on <body>, so no panel's stacking context hides it.
 */
export function EmojiPopover({
  anchor,
  align = "start",
  onPick,
  onClose,
  trigger,
  label = "Emoji",
  fill = false,
}: {
  anchor: DOMRect;
  /** As wide as `anchor` (the message box), taller on a taller window: the composer's sheet, as in WhatsApp. */
  fill?: boolean;
  /** What opened it: a press there is its own to handle (it closes it), not one outside. */
  trigger?: HTMLElement | null;
  align?: "start" | "end";
  onPick: (emoji: string) => void;
  onClose: () => void;
  label?: string;
}) {
  useEscape(onClose);
  const box = useRef<HTMLDivElement>(null);
  const closing = useRef(onClose);
  useEffect(() => {
    closing.current = onClose;
  });
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      // The message box under a composer's sheet stays its own: typing and moving the caret leave the sheet open.
      const composer = fill ? trigger?.closest("[data-composer]") : null;
      if (!box.current?.contains(target) && !trigger?.contains(target) && !composer?.contains(target)) closing.current();
    };
    // After the press that opened it has finished, so it doesn't close itself straight away.
    const timer = setTimeout(() => document.addEventListener("pointerdown", outside, true));
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, []);
  const gap = 8;
  const width = fill ? anchor.width : Math.min(PICKER_WIDTH, window.innerWidth - 2 * gap);
  const height = Math.min(fill ? Math.max(PICKER_HEIGHT, Math.min(480, window.innerHeight * 0.5)) : PICKER_HEIGHT, window.innerHeight - 2 * gap);
  const above = anchor.top - gap - height >= gap;
  const top = above ? anchor.top - gap - height : Math.min(anchor.bottom + gap, window.innerHeight - gap - height);
  const left = Math.max(gap, Math.min(align === "start" ? anchor.left : anchor.right - width, window.innerWidth - gap - width));
  const origin = `${anchor.left + anchor.width / 2 - left}px ${above ? height : 0}px`;
  // The composer's sheet dims what's behind it as the app's other sheets do, all but the message box (cut out, its
  // corners rounded as it is), so what's typed stays in view and in reach. A press on the dimmed part closes it.
  const r = 28;
  const hole = `M${anchor.left + r} ${anchor.top}H${anchor.right - r}A${r} ${r} 0 0 1 ${anchor.right} ${anchor.top + r}V${anchor.bottom - r}A${r} ${r} 0 0 1 ${anchor.right - r} ${anchor.bottom}H${anchor.left + r}A${r} ${r} 0 0 1 ${anchor.left} ${anchor.bottom - r}V${anchor.top + r}A${r} ${r} 0 0 1 ${anchor.left + r} ${anchor.top}Z`;
  return createPortal(
    <>
      {fill && (
        <div
          aria-hidden
          className="sheet-backdrop fixed inset-0 z-50 bg-[#0b141a]/50 dark:bg-black/60"
          style={{ clipPath: `path(evenodd, "M0 0H${window.innerWidth}V${window.innerHeight}H0Z${hole}")` }}
        />
      )}
      <div ref={box} role="dialog" aria-label={label} className="emoji-popover fixed z-50 overflow-hidden bg-panel sq-20" style={{ top, left, width, height, transformOrigin: origin }}>
        <EmojiPicker onPick={onPick} width={width} height={height} />
      </div>
    </>,
    document.body,
  );
}

/**
 * The composer's 😊: opens the picker over the box (as wide as the nearest `data-composer`), following it as the box or
 * the window changes size; each emoji picked goes in at the caret, and it stays open for more.
 */
export function ComposerEmojiButton({ onPick, closeOn }: { onPick: (emoji: string) => void; /** It closes whenever this changes (a send). */ closeOn?: unknown }) {
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<DOMRect>();
  const [closedFor, setClosedFor] = useState(closeOn);
  if (closedFor !== closeOn) {
    setClosedFor(closeOn);
    setAt(undefined);
  }
  const box = () => (button.current!.closest("[data-composer]") ?? button.current!).getBoundingClientRect();
  const same = (a: DOMRect, b: DOMRect) => a.top === b.top && a.left === b.left && a.width === b.width;
  // Kept on the box if it grows while open, or the window is resized.
  useLayoutEffect(() => {
    if (!at || !button.current) return;
    const now = box();
    if (!same(now, at)) setAt(now);
  });
  useEffect(() => {
    if (!at) return;
    const resized = () => setAt((open) => (open ? box() : open));
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, [!!at]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <button
        ref={button}
        onPointerEnter={preloadEmojiPicker}
        onFocus={preloadEmojiPicker}
        // Pressed, not clicked: the field keeps its caret, and a press while open closes it rather than opening it again.
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => setAt((open) => (open ? undefined : box()))}
        aria-label="Emoji"
        aria-haspopup="dialog"
        aria-expanded={!!at}
        title="Emoji"
        className={`flex size-11 shrink-0 items-center justify-center rounded-full transition-colors hover:text-foreground ${at ? "text-foreground" : "text-muted"}`}
      >
        <SmileyIcon />
      </button>
      {at && (
        <EmojiPopover
          anchor={at}
          fill
          onPick={onPick}
          onClose={() => setAt(undefined)}
          trigger={button.current}
        />
      )}
    </>
  );
}
