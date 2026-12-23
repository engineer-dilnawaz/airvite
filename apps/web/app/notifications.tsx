"use client";

import { describeNotification, pairChatId, type AppNotification } from "@landrop/protocol";
import { useState, type ReactNode } from "react";
import { Avatar, BellIcon, ClipboardIcon, ChevronIcon, PeopleIcon, formatDay, formatTime } from "./ui";

type Kind = AppNotification["kind"];

/**
 * New ones: a touch of the accent mixed into the panel colour (not laid over the page), so the grey line under each
 * stays above 4.5:1 in light and dark, on the grey desktop background too.
 */
const FRESH =
  "bg-[color-mix(in_srgb,var(--color-accent)_7%,var(--color-panel))] hover:bg-[color-mix(in_srgb,var(--color-accent)_12%,var(--color-panel))]";

/** Pairing and history are about another laptop: its face is the one its chat shows. */
const aboutLaptop = (kind: Kind) => kind.startsWith("pair") || kind.startsWith("history");

/** Waits for this person to answer: shown first in its row's look, with an Answer pill. */
const needsAnswer = (kind: Kind) => kind === "pair-request" || kind === "history-request";

const svg = (path: ReactNode) => (
  <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {path}
  </svg>
);
const LinkIcon = () => svg(<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />);
const HistoryIcon = () => svg(<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2" />);
const StorageIcon = () => svg(<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v6M14 10v6" />);
const JoinedIcon = () => svg(<path d="M15 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19 8v6M22 11h-6" />);

/** What kind of thing happened, for the line under it, and the badge on the face. */
function category(kind: Kind): { label: string; icon: ReactNode } {
  if (kind === "joined") return { label: "New device", icon: <JoinedIcon /> };
  if (kind === "files-removed") return { label: "Storage", icon: <StorageIcon /> };
  if (kind.startsWith("clip")) return { label: "Clipboard", icon: <ClipboardIcon size={12} /> };
  if (kind.startsWith("pair")) return { label: "Pairing", icon: <LinkIcon /> };
  if (kind === "group-added") return { label: "Groups", icon: <PeopleIcon size={12} /> };
  return { label: "Chat history", icon: <HistoryIcon /> };
}

/**
 * The Notifications tab: what happened outside a chat, like a laptop asking to pair, a chat history coming back,
 * a new device joining, or someone copying your shared clipboard. The host keeps them per device, so a phone that
 * was away sees what it missed. They're grouped by day, newest first; tapping one opens it.
 */
export function NotificationsPanel({
  notifications,
  nameOf,
  onOpen,
  open,
  onAnswerHistory,
}: {
  notifications: AppNotification[];
  nameOf: (deviceId: string) => string;
  onOpen: (link: string) => void;
  /** Whether what a request links to still waits for an answer here (a pairing ends when answered or stopped). */
  open: (link: string) => boolean;
  /** Allow or Decline a chat-history request straight from its row, as its banner in the chat does. */
  onAnswerHistory: (link: string, allowed: boolean) => void;
}) {
  // Opening this tab marks everything read at once; what was new when it opened stays marked while it's open.
  const [newWhenOpened] = useState(() => new Set(notifications.filter((n) => !n.read).map((n) => n.id)));
  const isNew = (n: AppNotification) => !n.read || newWhenOpened.has(n.id);
  const unread = notifications.filter(isNew).length;
  const days: { day: string; items: AppNotification[] }[] = [];
  for (const n of notifications) {
    const day = formatDay(n.at);
    if (days.at(-1)?.day === day) days.at(-1)!.items.push(n);
    else days.push({ day, items: [n] });
  }
  return (
    <section aria-labelledby="notifications-title" className="flex min-h-0 flex-1 flex-col bg-panel md:bg-app">
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col md:pt-4">
        <header className="flex h-16 shrink-0 items-center gap-3 px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:pt-0">
          <div className="min-w-0 flex-1 pl-3">
            <h1 id="notifications-title" className="flex items-center gap-2 text-[20px] font-semibold leading-tight tracking-tight">
              Notifications
              {/* How many are new, as a count beside the title like an unread chat's, not a pill that looks tappable. */}
              {unread > 0 && (
                <span aria-label={`${unread.toLocaleString()} new`} className="flex h-5 min-w-5 items-center justify-center rounded-lg bg-accent-fill px-1.5 text-[12px] font-semibold tracking-normal tabular-nums text-white">
                  {unread.toLocaleString()}
                </span>
              )}
            </h1>
            <p className="truncate text-[13px] text-muted">Pairing, chat history, new devices and your clipboard</p>
          </div>
        </header>
        {notifications.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 pb-16 text-center text-muted">
            <BellIcon size={40} />
            <p className="text-[15px] font-medium text-foreground">You’re all caught up</p>
            <p className="max-w-xs text-[14px]">When a laptop asks to pair, a chat history comes back, or someone copies what you shared, it shows here.</p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto pb-4">
            {days.map(({ day, items }) => (
              <section key={day} aria-label={day}>
                <h2 className="sticky top-0 z-10 bg-panel px-5 pb-1.5 pt-4 text-[12px] font-semibold uppercase tracking-wider text-muted md:bg-app">{day}</h2>
                <ul className="flex flex-col gap-0.5 px-2">
                  {items.map((n) => (
                    <li key={n.id}>
                      <NotificationRow
                        n={n}
                        fresh={isNew(n)}
                        answer={needsAnswer(n.kind) && open(n.link)}
                        nameOf={nameOf}
                        onOpen={onOpen}
                        onAnswer={n.kind === "history-request" ? (allowed) => onAnswerHistory(n.link, allowed) : undefined}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function NotificationRow({
  n,
  fresh,
  answer,
  nameOf,
  onOpen,
  onAnswer,
}: {
  n: AppNotification;
  /** New since this tab was last looked at. */
  fresh: boolean;
  /** Still waiting for this person's answer. */
  answer: boolean;
  nameOf: (deviceId: string) => string;
  onOpen: (link: string) => void;
  /** Answered right on the row (a history request), in place of the Answer pill that opens it. */
  onAnswer?: (allowed: boolean) => void;
}) {
  const { label, icon } = category(n.kind);
  const laptop = aboutLaptop(n.kind);
  const name = (laptop && n.excerpt) || nameOf(n.deviceId);
  const inline = answer && onAnswer;
  return (
    <div className={`flex w-full items-center rounded-2xl transition-colors ${fresh ? FRESH : "hover:bg-hover/50"}`}>
      <button onClick={() => onOpen(n.link)} className="flex min-w-0 flex-1 items-center gap-3.5 px-3 py-3 text-left">
        <span className="relative shrink-0">
          <Avatar name={name} seed={laptop ? pairChatId(n.deviceId) : n.deviceId} size="list" />
          {/* A disc in the panel's colour around the badge, so it reads against any face without a border. */}
          <span className="absolute -bottom-1 -right-1 flex size-6 items-center justify-center rounded-full bg-panel md:bg-app">
            <span className={`flex size-5 items-center justify-center rounded-full ${answer ? "bg-accent-fill text-white" : "bg-field text-foreground"}`}>{icon}</span>
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block text-[15px] leading-snug ${fresh ? "font-semibold" : ""}`}>{describeNotification(n, nameOf)}</span>
          <span className="mt-0.5 block text-[13px] text-muted">
            {label} · {formatTime(n.at)}
          </span>
        </span>
        {/* The new dot's place is kept on every row, so a row doesn't shift when it comes or goes. */}
        <span
          aria-label={fresh && !answer ? "New" : undefined}
          className={`size-2.5 shrink-0 rounded-full ${fresh && !answer ? "bg-accent-fill" : ""}`}
        />
        {inline ? null : answer ? (
          <span className="shrink-0 rounded-full bg-accent-fill px-3 py-1 text-[13px] font-medium text-white">Answer</span>
        ) : (
          <span className="shrink-0 -rotate-90 text-muted">
            <ChevronIcon size={16} />
          </span>
        )}
      </button>
      {inline && (
        <span className="flex shrink-0 items-center gap-1 pr-3">
          <button type="button" onClick={() => inline(false)} className="rounded-full px-3 py-1 text-[13px] font-medium text-chip-on-ink transition-colors hover:bg-hover">
            Decline
          </button>
          <button type="button" onClick={() => inline(true)} className="rounded-full bg-accent-fill px-3 py-1 text-[13px] font-medium text-white transition-all hover:brightness-90">
            Allow
          </button>
        </span>
      )}
    </div>
  );
}
