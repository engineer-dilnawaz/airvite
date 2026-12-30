"use client";

// The share page's quiet pieces (share-view.tsx): the sender's hero, the picture mosaic's shape, the app card at the
// end, and the Save all bar pinned at the bottom. Flat: surfaces in their own shade, no borders or shadows. Each
// section rises into place once as the share first shows (.share-rise in globals.css; still for less motion).
import type { CSSProperties, ReactNode } from "react";
import { Avatar, ClockIcon, FILLED_BUTTON, LockIcon, Logo, SaveIcon } from "../ui";
import { linkTarget, type InstallTarget } from "./guest-app";

/** The page behind everything, and the cards on it: a step apart in both themes. */
export const PAGE = "bg-bar dark:bg-app";
export const SURFACE = "bg-panel dark:bg-bar";

/** A section rising into place, `step` after the first. */
export const rise = (step: number): { className: string; style: CSSProperties } => ({ className: "share-rise", style: { animationDelay: `${step * 70}ms` } });

/** The sender, large, with what they shared: how much, for how long, and that it's sealed. */
export function ShareHero({ hostName, seed, files, ends, centered }: { hostName: string; seed: string; files?: string; ends: string; centered: boolean }) {
  const r = rise(0);
  return (
    <header className={`${r.className} flex flex-col gap-4 ${centered ? "items-center text-center" : "items-center text-center lg:items-start lg:text-left"}`} style={r.style}>
      <span className="relative">
        <Avatar name={hostName} seed={seed} size="profile" />
        {/* The lock sits on the face in the page's own colour, so it reads apart from it without an outline. */}
        <span aria-hidden className={`absolute -bottom-1 -right-1 flex rounded-full p-[3px] ${PAGE}`}>
          <span className="flex size-7 items-center justify-center rounded-full bg-accent-fill text-white">
            <LockIcon size={14} bold />
          </span>
        </span>
      </span>
      <h1 className="max-w-[18ch] text-[26px] font-semibold leading-[1.2] tracking-[-0.02em] text-foreground [overflow-wrap:anywhere] lg:text-[32px]">
        {hostName} shared this with you
      </h1>
      <ul className={`flex flex-wrap gap-2 ${centered ? "justify-center" : "justify-center lg:justify-start"}`}>
        {files && <Chip>{files}</Chip>}
        <Chip icon={<ClockIcon size={14} />}>{ends}</Chip>
        <Chip icon={<LockIcon size={14} />} tone="accent">
          Sealed end to end
        </Chip>
      </ul>
    </header>
  );
}

function Chip({ icon, tone, children }: { icon?: ReactNode; tone?: "accent"; children: ReactNode }) {
  return (
    <li className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium leading-4 ${tone === "accent" ? "bg-chip-on text-chip-on-ink" : `${SURFACE} text-muted`}`}>
      {icon && <span aria-hidden className="flex">{icon}</span>}
      {children}
    </li>
  );
}

/**
 * How the photos and videos sit: one alone at its own shape, two side by side, then three across with a lead tile
 * sized so every row is full (2×2 when the count divides by three, two wide when one is left over, a whole row when
 * two are).
 */
export function mosaic(n: number, ratio?: number): { grid: string; lead: string; rest: string; style?: CSSProperties } {
  if (n === 1) {
    const r = Math.min(16 / 9, Math.max(4 / 5, ratio ?? 4 / 3));
    return { grid: `grid-cols-1 ${r < 1 ? "mx-auto w-full max-w-md" : ""}`, lead: "", rest: "", style: { aspectRatio: String(r) } };
  }
  if (n === 2) return { grid: "grid-cols-2", lead: "aspect-[4/5]", rest: "aspect-[4/5]" };
  const lead = n % 3 === 0 ? "col-span-2 row-span-2 aspect-square" : n % 3 === 2 ? "col-span-2" : "col-span-3 aspect-[16/9]";
  return { grid: "grid-cols-3", lead, rest: "aspect-square" };
}

/** Not a strip over the share: a card after it. The app where it installs; on an iPhone or iPad, joining as a guest. */
export function AppCard({ step, hostName, target, onInstall, onJoin }: { step: number; hostName: string; target?: InstallTarget; onInstall: () => void; onJoin?: () => void }) {
  if (!onJoin && !target) return null;
  const r = rise(step);
  const action = `${FILLED_BUTTON} shrink-0 !px-4 !py-2`;
  return (
    <aside className={`${r.className} flex items-center gap-4 rounded-[22px] p-4 ${SURFACE}`} style={r.style}>
      <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-chip-on text-accent">
        <Logo size={30} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-5 text-foreground [overflow-wrap:anywhere]">{onJoin ? `Chat with ${hostName}` : "Get AirVite"}</span>
        <span className="block pt-0.5 text-[13px] leading-[18px] text-muted">{onJoin ? "Messages and files, in this browser" : "Faster files, works in the background"}</span>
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
    <div role="status" className={`share-rise flex items-center gap-3 rounded-[22px] py-3 pl-4 pr-2 ${SURFACE}`}>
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

/** Pinned under the share once there are two files or more: Save all and its size, then how far it's got, in place. */
export function SaveAllBar({ total, progress, onSave }: { total: string; progress?: { i: number; n: number; pct: number }; onSave: () => void }) {
  const pct = progress ? (progress.i - 1 + progress.pct / 100) / progress.n : 0;
  return (
    <footer className={`share-rise shrink-0 px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] ${PAGE}`} style={{ animationDelay: "280ms" }}>
      <button
        onClick={() => !progress && onSave()}
        aria-disabled={!!progress}
        className={`${FILLED_BUTTON} relative mx-auto flex w-full max-w-[440px] items-center justify-center gap-2 overflow-hidden !py-3.5 !text-[16px] ${progress ? "cursor-default active:!scale-100" : ""}`}
      >
        {/* How far, darkening the fill from the left: white on it stays above 4.5:1. */}
        <span aria-hidden className="absolute inset-0 origin-left bg-black/20 transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${pct})` }} />
        <span className="relative flex items-center gap-2" aria-live="polite">
          <SaveIcon size={20} />
          {progress ? (progress.n > 1 ? `Saving ${progress.i} of ${progress.n} · ${progress.pct}%` : `Saving… ${progress.pct}%`) : `Save all · ${total}`}
        </span>
      </button>
    </footer>
  );
}
