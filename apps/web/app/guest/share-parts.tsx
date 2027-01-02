"use client";

// The share page's quiet pieces (share-view.tsx): the sender's header with Save all, the filter and view toolbar, the
// app line at the end, and what keeps a long share light (tiles drawn only once they come near the screen). Flat:
// surfaces in their own shade, no borders or shadows. Each section rises into place once as the share first shows
// (.share-rise in globals.css; still for less motion).
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Avatar, CloseIcon, FILLED_BUTTON, LockIcon, Logo, SaveIcon, SearchIcon, Segmented } from "../ui";
import { Cover, inTwo, linkTarget, type InstallTarget } from "./guest-app";
import type { ShareFilter } from "./share-folders";

/** The page behind everything (share.css), and the cards on it. */
export const PAGE = "share-page";
export const SURFACE = "bg-[#161f24]";

/** A section rising into place, `step` after the first. */
export const rise = (step: number): { className: string; style: CSSProperties } => ({ className: "share-rise", style: { animationDelay: `${step * 70}ms` } });

/** Who it's from, what it is and the page's one main action: Save all on the right, under it on a phone. */
export function ShareHeader({ hostName, seed, title, facts, action }: { hostName: string; seed: string; title: string; facts: string[]; action?: ReactNode }) {
  const r = rise(0);
  return (
    <header className={`${r.className} sq-28 flex flex-wrap items-center gap-x-6 gap-y-5 bg-[#102a25] p-5 sm:p-7`} style={r.style}>
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-4 sm:items-center sm:gap-5">
        <Avatar name={hostName} seed={seed} size="list" />
        <div className="min-w-0 flex-1">
          <h1 className="line-clamp-2 text-[26px] font-medium leading-[1.12] tracking-[-0.03em] text-foreground select-text [-webkit-user-select:text] [overflow-wrap:anywhere] sm:text-[38px]">{title}</h1>
          <ul className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[15px] leading-6 text-[#a5b3b6]">
            {facts.map((fact) => (
              <li key={fact} className="[overflow-wrap:anywhere]">{fact}</li>
            ))}
            <li className="flex items-center gap-1.5 font-medium text-chip-on-ink">
              <LockIcon size={16} />
              Encrypted
            </li>
          </ul>
        </div>
      </div>
      {action}
    </header>
  );
}

/** Save all (or Save, for one file): how far it's got darkens it from the left, in place. */
export function SaveAllButton({ label, progress, onSave }: { label: string; progress?: { i: number; n: number; pct: number }; onSave: () => void }) {
  const pct = progress ? (progress.i - 1 + progress.pct / 100) / progress.n : 0;
  return (
    <button
      onClick={() => !progress && onSave()}
      aria-disabled={!!progress}
      className={`${FILLED_BUTTON} relative flex w-full items-center justify-center gap-2 overflow-hidden !sq-16 !bg-[#04785a] !px-6 !py-4 !text-[16px] !font-medium sm:w-auto sm:shrink-0 ${progress ? "cursor-default active:!scale-100" : ""}`}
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

export type ShareLayout = "grid" | "list";

/** With more files than this, they can be searched by name. */
const SEARCH_FROM = 24;

/** Pinned as the files scroll: a search (when there are many), which kind to show (when there are both) and grid or list. */
export function ShareToolbar({
  counts,
  filter,
  onFilter,
  layout,
  onLayout,
  words,
  onWords,
}: {
  counts: Record<ShareFilter, number>;
  filter: ShareFilter;
  onFilter: (f: ShareFilter) => void;
  layout: ShareLayout;
  onLayout: (l: ShareLayout) => void;
  words: string;
  onWords: (words: string) => void;
}) {
  const count = (key: ShareFilter, label: string) => [key, `${label} ${counts[key].toLocaleString()}`] as const;
  const search = counts.all > SEARCH_FROM || !!words;
  const kinds = counts.media > 0 && counts.files > 0;
  return (
    <div className={`sticky top-2 z-10 flex flex-wrap ${search || kinds ? "" : "self-end"} items-center gap-1 sq-18 bg-[#1e2a30] p-1`}>
      <span id="share-show" className="sr-only">Show</span>
      <span id="share-view" className="sr-only">View</span>
      {search && (
        <label className="flex h-[46px] min-w-0 flex-1 basis-32 items-center gap-2.5 pl-4 pr-1.5 text-[#a5b3b6] focus-within:text-foreground">
          <SearchIcon size={18} />
          {/* Not type="search": its own clear button would show beside ours. 16px: an iPhone zooms in on anything smaller. */}
          <input value={words} onChange={(e) => onWords(e.target.value)} placeholder="Search by name" aria-label="Search by name" enterKeyHint="search" autoComplete="off" className="min-w-0 flex-1 bg-transparent text-[16px] text-foreground outline-none select-text placeholder:text-[#a5b3b6] [-webkit-user-select:text]" />
          {words && (
            <button onClick={() => onWords("")} aria-label="Clear the search" className="flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-hover">
              <CloseIcon size={18} />
            </button>
          )}
        </label>
      )}
      <Segmented label="share-view" options={[["grid", "Grid"], ["list", "List"]]} value={layout} onChange={onLayout} className="share-seg ml-auto w-[150px] sm:order-last" />
      {kinds && (
        <Segmented label="share-show" options={[count("all", "All"), count("media", "Media"), count("files", "Files")]} value={filter} onChange={onFilter} className="share-seg w-full sm:w-[330px]" />
      )}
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
  const action = "flex min-h-11 shrink-0 items-center sq-12 bg-chip-on px-4 text-[15px] font-medium text-chip-on-ink transition-all hover:brightness-110 active:scale-[0.97]";
  return (
    <aside className={`mx-auto flex w-full max-w-md items-center gap-3 sq-20 p-2.5 ${SURFACE}`}>
      <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-chip-on text-accent">
        <Logo size={26} />
      </span>
      <span className="min-w-0 flex-1 leading-5">
        <span className="block truncate text-[15px] font-medium text-foreground">{onJoin ? `Chat with ${hostName}` : "Get AirVite"}</span>
        <span className="block truncate text-[14px] text-[#a5b3b6]">{onJoin ? "In this browser" : "For faster files"}</span>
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

/** Opening takes this long before the page says what may be wrong. */
const SLOW_MS = 8000;
/** Connecting; taking long, what to check and Try again. */
export function Opening({ onRetry }: { onRetry: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!slow) return <Cover title="Opening the link…" detail="It opens only on the same Wi-Fi as the sender." />;
  return <Cover title="Still trying to reach the sender" detail="Check that you're both on the same Wi-Fi, and that AirVite is open on their device." onAction={{ label: "Try again", run: onRetry }} />;
}

/** Why it can't be opened, from the sender's device's words (`why`): what it means and what to do next. */
export function TurnedAway({ why }: { why?: string }) {
  const saved = "Anything you already saved is still yours.";
  const again = (label: string) => ({ label, run: () => location.reload() });
  if (!why || /isn't valid/i.test(why)) return <Cover title="This link isn't valid" detail="Part of it may be missing. Open the whole link again, or ask for a new one." />;
  if (/expired/i.test(why)) return <Cover title="This link has expired" detail={`Ask for a new one. ${saved}`} />;
  if (/stopped/i.test(why)) return <Cover title="This link was stopped" detail={`The sender turned it off. ${saved}`} />;
  if (/out of date/i.test(why)) return <Cover title="This page is out of date" detail="Reload it to open the link." onAction={again("Reload")} />;
  if (/too many/i.test(why)) return <Cover title="Too many people are waiting" detail="Try again in a few minutes." onAction={again("Try again")} />;
  return <Cover {...inTwo(why, "Ask the person who shared it if you think that's a mistake.")} />;
}

/** The sender's offline: what that means and Try again, in the page's calm shape. */
export function OfflineCard({ hostName, onRetry }: { hostName: string; onRetry: () => void }) {
  return (
    <div role="status" className={`share-rise flex items-center gap-3 sq-20 py-3 pl-5 pr-3 ${SURFACE}`}>
      <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-connecting" />
      <p className="min-w-0 flex-1 text-[15px] leading-6 text-foreground">
        {hostName} is offline. This link works while {hostName} has AirVite open on this Wi-Fi.
      </p>
      <button onClick={onRetry} className="shrink-0 rounded-lg px-3 py-2 text-[14px] font-medium text-chip-on-ink transition-all hover:bg-hover active:scale-[0.97]">
        Try again
      </button>
    </div>
  );
}
