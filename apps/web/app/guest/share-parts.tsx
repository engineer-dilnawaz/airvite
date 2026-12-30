"use client";

// The share page's quiet pieces (share-view.tsx): the sender's header with Save all, the filter and view toolbar, the
// app line at the end, and what keeps a long share light (tiles drawn only once they come near the screen). Flat:
// surfaces in their own shade, no borders or shadows. Each section rises into place once as the share first shows
// (.share-rise in globals.css; still for less motion).
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Avatar, FILLED_BUTTON, GridViewIcon, ListViewIcon, LockIcon, Logo, SaveIcon } from "../ui";
import { linkTarget, type InstallTarget } from "./guest-app";

/** The page behind everything, and the cards on it: a step apart in both themes. */
export const PAGE = "bg-bar dark:bg-app";
export const SURFACE = "bg-panel dark:bg-bar";

/** A section rising into place, `step` after the first. */
export const rise = (step: number): { className: string; style: CSSProperties } => ({ className: "share-rise", style: { animationDelay: `${step * 70}ms` } });

/** Who it's from, what it is and the page's one main action: Save all on the right, under it on a phone. */
export function ShareHeader({ hostName, seed, title, facts, action }: { hostName: string; seed: string; title: string; facts: string[]; action?: ReactNode }) {
  const r = rise(0);
  return (
    <header className={`${r.className} flex flex-wrap items-center gap-x-4 gap-y-3`} style={r.style}>
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center sm:gap-4">
        <Avatar name={hostName} seed={seed} size="list" />
        <div className="min-w-0 flex-1">
          <h1 className="line-clamp-2 text-[19px] font-semibold leading-[1.25] tracking-[-0.01em] text-foreground select-text [-webkit-user-select:text] [overflow-wrap:anywhere] sm:text-[26px] sm:leading-[1.2]">
            {title}
          </h1>
          {/* Each fact brings its dot; the one starting a line is clipped, so a wrapped line never starts with "·". */}
          <div className="mt-1 overflow-hidden">
            <ul className="-ml-4 flex flex-wrap items-center gap-y-1 text-[13.5px] leading-5 text-muted sm:text-[14px]">
              {facts.map((fact, i) => (
                <li key={i} className="flex min-w-0 items-center">
                  <span aria-hidden className="w-4 shrink-0 text-center">·</span>
                  <span className="[overflow-wrap:anywhere]">{fact}</span>
                </li>
              ))}
              <li className="flex items-center">
                <span aria-hidden className="w-4 shrink-0 text-center">·</span>
                <span className="flex items-center gap-1 font-medium text-chip-on-ink">
                  <LockIcon size={14} />
                  Encrypted
                </span>
              </li>
            </ul>
          </div>
        </div>
      </div>
      {action}
    </header>
  );
}

/** Save all (or Save, for one file) as a pill: how far it's got darkens it from the left, in place. */
export function SaveAllButton({ label, progress, onSave }: { label: string; progress?: { i: number; n: number; pct: number }; onSave: () => void }) {
  const pct = progress ? (progress.i - 1 + progress.pct / 100) / progress.n : 0;
  return (
    <button
      onClick={() => !progress && onSave()}
      aria-disabled={!!progress}
      className={`${FILLED_BUTTON} relative flex w-full items-center justify-center gap-2 overflow-hidden !rounded-full !py-3 !text-[15px] font-semibold sm:w-auto sm:shrink-0 ${progress ? "cursor-default active:!scale-100" : ""}`}
    >
      {/* How far, darkening the fill from the left: white on it stays above 4.5:1. */}
      <span aria-hidden className="absolute inset-0 origin-left bg-black/20 transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${pct})` }} />
      <span className="relative flex items-center gap-2 whitespace-nowrap" aria-live="polite">
        <SaveIcon size={20} />
        {progress ? (progress.n > 1 ? `Saving ${progress.i} of ${progress.n} · ${progress.pct}%` : `Saving… ${progress.pct}%`) : label}
      </span>
    </button>
  );
}

export type ShareFilter = "all" | "media" | "files";
export type ShareLayout = "grid" | "list";

/** Pinned as the files scroll: which kind to show (only when there are both) and grid or list. */
export function ShareToolbar({
  counts,
  filter,
  onFilter,
  layout,
  onLayout,
}: {
  counts: Record<ShareFilter, number>;
  filter: ShareFilter;
  onFilter: (f: ShareFilter) => void;
  layout: ShareLayout;
  onLayout: (l: ShareLayout) => void;
}) {
  const both = counts.media > 0 && counts.files > 0;
  const chips: Array<[ShareFilter, string]> = [
    ["all", "All"],
    ["media", "Photos & videos"],
    ["files", "Files"],
  ];
  const seg = (on: boolean) => `flex h-8 w-8 items-center sm:w-9 justify-center rounded-full transition-colors ${on ? "bg-chip-on text-chip-on-ink" : "text-muted hover:text-foreground"}`;
  return (
    <div className={`sticky top-0 z-10 -mx-4 flex items-center gap-2 px-4 py-2.5 sm:-mx-7 sm:px-7 ${PAGE}`}>
      <div role={both ? "tablist" : undefined} aria-label="Show" className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none] sm:gap-2">
        {both &&
          chips.map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={filter === key}
              onClick={() => onFilter(key)}
              className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-2 text-[13px] leading-4 sm:px-3.5 sm:text-[14px] transition-colors ${filter === key ? "bg-chip-on font-semibold text-chip-on-ink" : `${SURFACE} text-foreground hover:bg-hover`}`}
            >
              {label}
              <span className={`ml-1 sm:ml-1.5 ${filter === key ? "" : "text-muted"}`}>{counts[key].toLocaleString()}</span>
            </button>
          ))}
      </div>
      <div role="group" aria-label="View" className={`flex shrink-0 rounded-full p-[3px] ${SURFACE}`}>
        <button onClick={() => onLayout("grid")} aria-pressed={layout === "grid"} aria-label="Grid" title="Grid" className={seg(layout === "grid")}>
          <GridViewIcon size={18} />
        </button>
        <button onClick={() => onLayout("list")} aria-pressed={layout === "list"} aria-label="List" title="List" className={seg(layout === "list")}>
          <ListViewIcon size={18} />
        </button>
      </div>
    </div>
  );
}

// ---- Near the screen: one watcher for every tile, so hundreds of files cost nothing until they're scrolled to ----
let watcher: IntersectionObserver | undefined;
const onNear = new Map<Element, () => void>();
function watch(el: Element, near: () => void) {
  watcher ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        onNear.get(entry.target)?.();
        onNear.delete(entry.target);
        watcher!.unobserve(entry.target);
      }
    },
    { rootMargin: "400px 0px" },
  );
  onNear.set(el, near);
  watcher.observe(el);
  return () => {
    onNear.delete(el);
    watcher?.unobserve(el);
  };
}
/** Its element, and whether it has come near the screen yet (then it stays drawn). */
export function useNear<T extends Element>() {
  const ref = useRef<T>(null);
  // No watcher in this browser: everything is drawn at once, as before.
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    return watch(el, () => setNear(true));
  }, [near]);
  return [ref, near] as const;
}

/** The app where it installs, or, on an iPhone or iPad, joining as a guest: one quiet line at the end. */
export function AppCard({ hostName, target, onInstall, onJoin }: { hostName: string; target?: InstallTarget; onInstall: () => void; onJoin?: () => void }) {
  if (!onJoin && !target) return null;
  const action = "shrink-0 rounded-full bg-chip-on px-3.5 py-1.5 text-[13px] font-semibold text-chip-on-ink transition-all hover:brightness-95 active:scale-[0.97]";
  return (
    <aside className={`mx-auto flex w-full max-w-md items-center gap-3 rounded-full py-2 pl-2.5 pr-2 ${SURFACE}`}>
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-chip-on text-accent">
        <Logo size={20} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px] text-muted">
        <span className="font-semibold text-foreground">{onJoin ? `Chat with ${hostName}` : "Get AirVite"}</span>
        {" · "}
        {onJoin ? "in this browser" : "faster files"}
      </span>
      {onJoin ? (
        <button onClick={onJoin} className={action}>
          Join as guest
        </button>
      ) : (
        target && (
          <a href={target.href} {...linkTarget(target.href)} onClick={onInstall} className={action}>
            Install
          </a>
        )
      )}
    </aside>
  );
}

/** The sender's offline: what that means and Try again, in the page's calm shape. */
export function OfflineCard({ hostName, onRetry }: { hostName: string; onRetry: () => void }) {
  return (
    <div role="status" className={`share-rise flex items-center gap-3 rounded-[18px] py-3 pl-4 pr-2 ${SURFACE}`}>
      <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-connecting" />
      <p className="min-w-0 flex-1 text-[14px] leading-5 text-foreground">
        {hostName} is offline. This link works while {hostName} has AirVite open on this Wi-Fi.
      </p>
      <button onClick={onRetry} className="shrink-0 rounded-lg px-3 py-2 text-[14px] font-medium text-chip-on-ink transition-all hover:bg-hover active:scale-[0.97]">
        Try again
      </button>
    </div>
  );
}
