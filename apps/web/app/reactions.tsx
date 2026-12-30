"use client";

// Reactions on a message: the bar of quick reactions that springs up over a pressed bubble, the chips under a bubble,
// and the Reactions sheet. Props only, no app state, so the guest page can render the same pieces.
// Motion is transform and opacity only, drawn by CSS and the Web Animations API on elements outside the chat's list
// (the bubble itself is only lifted through its own element), so opening the bar redraws no message.

import { QUICK_REACTIONS, type Reaction } from "@landrop/protocol";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PlusIcon, Sheet, useEscape } from "./ui";

/** The spring the bar and its items come in on (a slight overshoot), and the quicker ease they leave on. */
const SPRING = "cubic-bezier(0.34, 1.56, 0.64, 1)";
const LEAVE_MS = 140;
const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface ReactionGroup {
  emoji: string;
  count: number;
  /** This person's own reaction is this one. */
  mine: boolean;
}

/** A message's reactions as its chips show them: one per emoji, in the order each was first used, with how many. */
export function groupReactions(reactions: readonly Reaction[] | undefined, selfId: string | undefined): ReactionGroup[] {
  const groups = new Map<string, ReactionGroup>();
  for (const r of reactions ?? []) {
    const g = groups.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false };
    g.count++;
    if (r.by === selfId) g.mine = true;
    groups.set(r.emoji, g);
  }
  return [...groups.values()];
}

/** This person's own reaction to a message, if any. */
export const myReaction = (reactions: readonly Reaction[] | undefined, selfId: string | undefined) => reactions?.find((r) => r.by === selfId)?.emoji;

/**
 * The chips under a bubble: each emoji, with how many when more than one; yours on the accent's soft chip. A press opens
 * the Reactions sheet. A chip that comes or becomes yours after it was first drawn pops in (a picked emoji landing).
 */
export function ReactionChips({ reactions, selfId, onOpen, className = "" }: { reactions: readonly Reaction[]; selfId: string | undefined; onOpen: () => void; className?: string }) {
  const groups = groupReactions(reactions, selfId);
  const drawn = useRef(false);
  useEffect(() => void (drawn.current = true), []);
  if (!groups.length) return null;
  const total = reactions.length;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      // Not a press on the bubble: no long press, no swipe.
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      aria-label={`Reactions: ${groups.map((g) => `${g.emoji} ${g.count}`).join(", ")}`}
      className={`flex max-w-full items-center gap-1 ${className}`}
    >
      {groups.map((g) => (
        <span
          // Becoming yours draws it afresh, so it pops.
          key={`${g.emoji}${g.mine ? ":mine" : ""}`}
          className={`pill flex h-6 shrink-0 items-center gap-0.5 px-1.5 text-[13px] leading-none tabular-nums ${g.mine ? "bg-chip-on font-semibold text-chip-on-ink" : "bg-panel text-muted"} ${
            drawn.current ? "reaction-chip-pop" : ""
          }`}
        >
          <span className="text-[15px] leading-none">{g.emoji}</span>
          {g.count > 1 && <span>{g.count.toLocaleString()}</span>}
        </span>
      ))}
      {groups.length > 1 && total > groups.length && <span className="sr-only">{total} reactions</span>}
    </button>
  );
}

/** A rectangle with round corners as an SVG path, for the scrim's hole around the pressed bubble. */
function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  const k = Math.min(r, w / 2, h / 2);
  return `M${x + k} ${y}H${x + w - k}A${k} ${k} 0 0 1 ${x + w} ${y + k}V${y + h - k}A${k} ${k} 0 0 1 ${x + w - k} ${y + h}H${x + k}A${k} ${k} 0 0 1 ${x} ${y + h - k}V${y + k}A${k} ${k} 0 0 1 ${x + k} ${y}Z`;
}

const BAR_HEIGHT = 48;
const ITEM = 40;

/**
 * The quick reactions over a pressed bubble: 👍 ❤️ 😂 😮 😢 and ➕ for the full picker. It springs up from where the bubble
 * was pressed (or its near corner), its items popping in one after another, while the bubble lifts a little and the rest
 * dims; it leaves quicker, in reverse, on a pick, a press outside, a scroll or Escape. With reduced motion, it fades.
 * Picking your current reaction takes it back (onPick(null)).
 */
export function ReactionBar({
  anchor,
  point,
  own,
  current,
  onPick,
  onMore,
  onClose,
}: {
  /** The pressed bubble's element. */
  anchor: HTMLElement;
  /** Where it was pressed, if it was. */
  point?: { x: number; y: number };
  /** Your own message: the bar lines up with its right edge. */
  own: boolean;
  /** Your reaction to it now. */
  current?: string;
  onPick: (emoji: string | null) => void;
  /** ➕: the full picker, by the bubble's place. */
  onMore: (at: DOMRect) => void;
  onClose: () => void;
}) {
  const [rect] = useState(() => anchor.getBoundingClientRect());
  const [leaving, setLeaving] = useState(false);
  const left = useRef(false);
  const bar = useRef<HTMLDivElement>(null);
  const lift = useRef<Animation | undefined>(undefined);
  const latest = useRef({ onPick, onMore, onClose });
  useEffect(() => {
    latest.current = { onPick, onMore, onClose };
  });
  /** Leaves, in reverse and quicker, then does what it left for. */
  const leave = (then: () => void) => {
    if (left.current) return;
    left.current = true;
    setLeaving(true);
    const settle = lift.current;
    if (settle) {
      settle.reverse();
      settle.updatePlaybackRate(320 / LEAVE_MS);
    }
    setTimeout(() => {
      lift.current?.cancel();
      then();
    }, reduced() ? 0 : LEAVE_MS);
  };
  useEscape(() => leave(() => latest.current.onClose()));
  // The pressed bubble lifts a little, through its own element only: the list around it isn't drawn again.
  useLayoutEffect(() => {
    if (reduced()) return;
    lift.current = anchor.animate([{ transform: "none" }, { transform: "translateY(-2px) scale(1.02)" }], { duration: 300, easing: SPRING, fill: "forwards" });
    return () => lift.current?.cancel();
  }, [anchor]);
  // Gone on a scroll, a wheel, or the window changing size, as a press outside does.
  useEffect(() => {
    const away = () => leave(() => latest.current.onClose());
    document.addEventListener("scroll", away, true);
    window.addEventListener("wheel", away, { passive: true });
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("scroll", away, true);
      window.removeEventListener("wheel", away);
      window.removeEventListener("resize", away);
    };
    // leave reads only refs and its state setter: it's the same for the bar's whole life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const gap = 8;
  const items = [...QUICK_REACTIONS, "+"] as const;
  const width = items.length * ITEM + 2 * 4;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const above = rect.top - gap - BAR_HEIGHT >= gap;
  const top = above ? rect.top - gap - BAR_HEIGHT : Math.min(rect.bottom + gap, vh - gap - BAR_HEIGHT);
  const x = Math.max(gap, Math.min(own ? rect.right - width : rect.left, vw - gap - width));
  // Grows from the pressed point, or from the bubble's near top (or bottom) corner.
  const from = point ?? { x: own ? rect.right : rect.left, y: above ? rect.top : rect.bottom };
  const origin = `${Math.max(0, Math.min(width, from.x - x))}px ${above ? BAR_HEIGHT : 0}px`;
  const hole = roundRect(rect.left - 4, rect.top - 6, rect.width + 8, rect.height + 10, 22);

  return createPortal(
    <div className="fixed inset-0 z-40" data-leaving={leaving || undefined}>
      {/* The rest of the app dims; the pressed bubble stays clear, in its hole. */}
      <div
        aria-hidden
        className="reaction-scrim absolute inset-0 bg-[#0b141a]/30 dark:bg-black/45"
        style={{ clipPath: `path(evenodd, "M0 0H${vw}V${vh}H0Z ${hole}")` }}
        onPointerDown={(e) => {
          e.preventDefault();
          leave(() => latest.current.onClose());
        }}
        onContextMenu={(e) => e.preventDefault()}
      />
      <div
        ref={bar}
        role="toolbar"
        aria-label="React"
        className="reaction-bar pill absolute flex items-center bg-panel p-1"
        style={{ top, left: x, width, height: BAR_HEIGHT, transformOrigin: origin }}
      >
        {items.map((emoji, i) =>
          emoji === "+" ? (
            <button
              key="more"
              onClick={() => {
                const at = bar.current!.getBoundingClientRect();
                leave(() => latest.current.onMore(at));
              }}
              aria-label="More reactions"
              title="More reactions"
              className="reaction-item flex shrink-0 items-center justify-center rounded-full bg-field text-muted transition-colors hover:text-foreground"
              style={{ width: ITEM - 6, height: ITEM - 6, margin: 3, ["--i" as string]: i }}
            >
              <PlusIcon size={20} />
            </button>
          ) : (
            <button
              key={emoji}
              onClick={() => leave(() => latest.current.onPick(emoji === current ? null : emoji))}
              aria-label={emoji === current ? `Remove ${emoji}` : `React ${emoji}`}
              aria-pressed={emoji === current}
              className={`reaction-item flex shrink-0 items-center justify-center rounded-full text-[26px] leading-none transition-transform hover:scale-[1.18] active:scale-95 ${emoji === current ? "bg-chip-on" : ""}`}
              style={{ width: ITEM, height: ITEM, ["--i" as string]: i }}
            >
              {emoji}
            </button>
          ),
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Who reacted with what, as a chip opens it: All, then each emoji with its count, to narrow it; each person's row with
 * their emoji. Your own row says "Tap to remove" and takes yours back.
 */
export function ReactionsSheet({
  reactions,
  selfId,
  nameOf,
  onRemove,
  onClose,
}: {
  reactions: readonly Reaction[];
  selfId: string | undefined;
  /** Who a reaction's `by` is, by name; `fallback` is the name it came with, if any. */
  nameOf: (id: string, fallback: string) => string;
  /** Takes your own reaction back; absent where you can't (only to read). */
  onRemove?: () => void;
  onClose: () => void;
}) {
  const groups = groupReactions(reactions, selfId);
  const [only, setOnly] = useState<string>();
  const shown = (only ? reactions.filter((r) => r.emoji === only) : reactions).slice().sort((a, b) => Number(b.by === selfId) - Number(a.by === selfId));
  const tab = (on: boolean) => `pill flex h-8 shrink-0 items-center gap-1 px-3 text-[14px] transition-colors ${on ? "bg-chip-on font-semibold text-chip-on-ink" : "bg-field text-foreground hover:bg-hover"}`;
  return (
    <Sheet label="Reactions" onClose={onClose}>
      <h2 className="m3 px-6 pb-2 pt-3 text-[18px] font-semibold text-foreground">Reactions</h2>
      <div className="flex gap-2 overflow-x-auto px-6 pb-3" role="tablist" aria-label="Filter reactions">
        <button role="tab" aria-selected={!only} onClick={() => setOnly(undefined)} className={tab(!only)}>
          All {reactions.length.toLocaleString()}
        </button>
        {groups.map((g) => (
          <button key={g.emoji} role="tab" aria-selected={only === g.emoji} onClick={() => setOnly(g.emoji)} className={tab(only === g.emoji)}>
            <span className="text-[16px] leading-none">{g.emoji}</span>
            {g.count.toLocaleString()}
          </button>
        ))}
      </div>
      <ul>
        {shown.map((r) => {
          const mine = r.by === selfId;
          const row = (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] text-foreground">{mine ? "You" : nameOf(r.by, r.name ?? "Someone")}</span>
                {mine && onRemove && <span className="block text-[13px] text-muted">Tap to remove</span>}
              </span>
              <span className="ml-3 text-[22px] leading-none">{r.emoji}</span>
            </>
          );
          return (
            <li key={r.by}>
              {mine && onRemove ? (
                <button
                  onClick={() => {
                    onRemove();
                    onClose();
                  }}
                  className="flex w-full items-center px-6 py-3 text-left transition-colors hover:bg-hover"
                >
                  {row}
                </button>
              ) : (
                <div className="flex items-center px-6 py-3">{row}</div>
              )}
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
