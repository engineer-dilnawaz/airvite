"use client";

import { InstallBanner, useInstallApp } from "./install-app";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { WindowMode } from "./host-update";
import type { Receipt } from "./receipts";
import { LONG_PRESS_MS } from "./bubble";
import { EmptyState } from "./empty-state";
import { GroupIconArt } from "./group-icons";
import { DEFAULT_LOUNGE_NAME } from "./lounge";
import {
  Avatar,
  CloseIcon,
  DropdownMenu,
  ICON_BUTTON,
  ComputerIcon,
  NewChatIcon,
  PhoneIcon,
  PinIcon,
  QrIcon,
  SearchIcon,
  TickIcon,
  ClockIcon,
  DoubleTickIcon,
  PeopleIcon,
  UserIcon,
  formatTime,
} from "./ui";

/** The LANDrop group everyone is in, a private chat with one device, or a group of chosen devices. */
export type ChatKind = "everyone" | "private" | "group" | "mine";

export interface ChatSummary {
  id: string;
  title: string;
  kind: ChatKind;
  /** A group's drawn icon, by id. */
  icon?: string;
  online: boolean;
  /** A paired device that's offline: a grey dot where the green one goes; orange while it's being connected to. */
  offline?: boolean;
  connecting?: boolean;
  /** Last message line, already prefixed with "You: " or the sender's name in the group. */
  preview?: string;
  /** Your own last message in a one-to-one chat: how far it got, for its ticks (waiting: a clock). None elsewhere. */
  receipt?: Receipt | "waiting";
  lastAt?: number;
  unread: number;
  /** Pinned to the top of the list on this device. */
  pinned?: boolean;
  /** "typing…" or "Sam is typing…", shown in place of the last message. */
  typing?: string;
  /** Picked or typed here and not sent ("2 photos · see you"): shown as "Draft: …" in place of the last message. */
  draft?: string;
  /** With a draft: when it was last changed (0 when unknown), for the list's order (chatOrder). */
  draftAt?: number;
  /** For a private chat: what the other device is, a laptop or a phone. */
  device?: "computer" | "phone";
  /** A paired device's chat, rather than one with a phone or browser on this computer's LANDrop. */
  paired?: boolean;
  /** For a paired device: "Online", "Connecting…" or "Offline", shown beside its name. */
  status?: string;
  /** A browser guest this computer hosts (`guest:<id>`): marked, so they're not taken for a paired device. */
  guest?: boolean;
  /** A guest this computer's user removed: their chat stays until it's cleared. */
  removed?: boolean;
}

/**
 * The chat list's order: pinned chats first; then, as WhatsApp, chats with a draft, newest draft first; then the most
 * recent conversation, an empty one just opened at the end. As the phone's draftsFirst.
 */
export function chatOrder(a: Pick<ChatSummary, "pinned" | "draft" | "draftAt" | "lastAt">, b: Pick<ChatSummary, "pinned" | "draft" | "draftAt" | "lastAt">): number {
  const drafted = (c: typeof a) => (c.pinned || !c.draft ? -1 : (c.draftAt ?? 0));
  return Number(!!b.pinned) - Number(!!a.pinned) || drafted(b) - drafted(a) || (b.lastAt ?? -1) - (a.lastAt ?? -1);
}

/**
 * A browser guest waits to be let in while its question ("chatted before?") is unanswered: it stays here until it is,
 * and Answer opens the question again. As the phone's GuestAskCard.
 */
function GuestAskCard({ onAnswer }: { onAnswer: () => void }) {
  return (
    <div className="mx-2 my-1.5 bg-chip-on p-4 sq-24">
      <p className="text-[15px] font-semibold text-foreground">A guest is joining</p>
      <p className="text-[13px] text-chip-on-ink">Is this someone you've chatted with before? They wait until you answer.</p>
      <button onClick={onAnswer} className="mt-3 h-11 w-full pill bg-accent-fill text-[14px] font-semibold text-white transition-[filter] hover:brightness-95">
        Answer
      </button>
    </div>
  );
}

/** The search box over a list: a magnifier, the words, and a cross to clear them. */
export function SearchField({ value, onChange, placeholder, label, className = "mx-3" }: { value: string; onChange: (value: string) => void; placeholder: string; label: string; className?: string }) {
  // The phones' SearchField: 40 high on a Squircle(16).
  return (
    <label className={`${className} flex h-10 shrink-0 items-center gap-2.5 sq-16 bg-field px-3 text-muted transition-colors focus-within:bg-hover`}>
      <SearchIcon size={18} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted select-text [-webkit-user-select:text]"
      />
      {value && (
        <button
          onClick={() => onChange("")}
          aria-label="Clear search"
          title="Clear"
          className="flex size-6 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-panel hover:text-foreground"
        >
          <CloseIcon size={14} />
        </button>
      )}
    </label>
  );
}

/** A name found by its letters and digits alone too, as on the Android app, so "wifi" finds the Wi-Fi Lounge. */
export function nameMatches(name: string, q: string): boolean {
  const bare = q.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
  return name.toLowerCase().includes(q.toLowerCase()) || (!!bare && name.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase().includes(bare));
}

/** WhatsApp's filter chips. */
const FILTERS = [
  { id: "all", label: "All", keep: () => true },
  { id: "unread", label: "Unread", keep: (c: ChatSummary) => c.unread > 0 },
  { id: "private", label: "Private", keep: (c: ChatSummary) => c.kind === "private" },
  { id: "groups", label: "Groups", keep: (c: ChatSummary) => c.kind === "group" },
] as const;

export function ChatList({
  chats,
  activeId,
  onOpen,
  onHold,
  onInvite,
  onNewChat,
  onNewGroup,
  onSettings,
  onShareLinks,
  guestAsks = [],
}: {
  chats: ChatSummary[];
  activeId?: string;
  onOpen: (id: string) => void;
  /** Press and hold, or right-click: the chat's menu. */
  onHold: (chat: ChatSummary) => void;
  /** Shows the QR code other devices scan to join. */
  onInvite: () => void;
  /** Opens the list of devices to start a private chat with. */
  onNewChat: () => void;
  /** Starts a group of chosen devices. */
  onNewGroup: () => void;
  onSettings: () => void;
  /** Opens Share links (this computer's own window only): in the menu here, on the left strip on computers. */
  onShareLinks?: () => void;
  /** Browser guests waiting to be let in, their question unanswered: each stays atop the list until it's answered. */
  guestAsks?: { id: string; onAnswer: () => void }[];
}) {
  const pressable = usePressAndHold(onOpen, onHold);
  const app = useInstallApp();
  const [query, setQuery] = useState("");
  const windowMode = useWindowMode();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const q = query.trim().toLowerCase();
  const unreadChats = chats.filter((c) => c.unread > 0).length;
  const shown = chats
    // As on the phone: a one-to-one chat shows once something's been said or drafted in it (or it's open, or searched
    // for by name); the Lounge, your own chat and groups always do.
    .filter((c) => c.kind !== "private" || !!q || !!c.preview || !!c.draft || c.unread > 0 || c.id === activeId)
    .filter(FILTERS.find((f) => f.id === filter)!.keep)
    // The Lounge is found as the Wi-Fi Lounge ("wifi") even once it's been given the Wi-Fi's own name.
    .filter((c) => !q || nameMatches(c.title, q) || (c.kind === "everyone" && nameMatches(DEFAULT_LOUNGE_NAME, q)) || c.preview?.toLowerCase().includes(q));

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <header className="flex h-16 shrink-0 items-center gap-1 px-4 pt-[env(safe-area-inset-top)] box-content md:box-border md:pl-5 md:pt-0">
        <h1 className="flex-1 text-[22px] font-semibold tracking-tight text-accent md:text-foreground">
          <span className="md:hidden">AirVite</span>
          <span className="hidden md:inline">Chats</span>
        </h1>
        {/* The QR code's one place on phones; computers have it on the left strip. */}
        <button onClick={onInvite} className={`${ICON_BUTTON} md:hidden`} aria-label="Invite a guest: show QR code" title="Invite a guest">
          <QrIcon />
        </button>
        <button onClick={onNewChat} className={`${ICON_BUTTON} hidden bg-field text-foreground hover:bg-hover md:flex`} aria-label="New chat" title="New chat">
          <NewChatIcon size={20} />
        </button>
        <DropdownMenu
          label="Menu"
          items={[
            { label: "New chat", onSelect: onNewChat },
            { label: "New group", onSelect: onNewGroup },
            ...(onShareLinks ? [{ label: "Share links", onSelect: onShareLinks }] : []),
            ...(windowMode
              ? [
                  {
                    label: windowMode.phone ? "Full size" : "Phone mode",
                    onSelect: () => void window.landrop?.window?.set({ phone: !windowMode.phone }),
                    // The desktop app's key for it, from any app.
                    shortcut: /Windows/.test(navigator.userAgent) ? "Ctrl+Alt+A" : "⌥⌘A",
                  },
                  { label: windowMode.onTop ? "Stop keeping on top" : "Keep on top", onSelect: () => void window.landrop?.window?.set({ onTop: !windowMode.onTop }) },
                ]
              : []),
            { label: "Settings", onSelect: onSettings },
          ]}
        />
      </header>

      {app.banner && <InstallBanner install={app.install} onDismiss={app.dismiss} app={app.kind === "android-app"} />}
      {app.sheet}

      <SearchField value={query} onChange={setQuery} placeholder="Search chats and messages" label="Search chats" />
      {/* Scrolls sideways when the column is too narrow for every chip, like WhatsApp. */}
      <div
        className="flex shrink-0 gap-2 overflow-x-auto px-4 pb-1 pt-3 [scrollbar-width:none]"
        role="group"
        aria-label="Filter chats"
      >
        {FILTERS.map((f) => {
          const on = filter === f.id;
          // The phones' FilterChip: picked is the accent's soft tint with its ink and a tick sliding in; otherwise a quiet field.
          return (
            <button
              key={f.id}
              onClick={(e) => {
                setFilter(f.id);
                e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
              }}
              aria-pressed={on}
              className={`flex h-[34px] shrink-0 items-center pill px-3.5 text-[13.5px] transition-colors ${
                on ? "bg-chip-on font-semibold text-chip-on-ink" : "bg-field font-medium text-muted hover:bg-hover"
              }`}
            >
              <span className={`flex overflow-hidden transition-all duration-200 ${on ? "mr-1.5 w-[15px] opacity-100" : "w-0 opacity-0"}`}>
                <TickIcon />
              </span>
              {f.label}
              {f.id === "unread" && unreadChats > 0 && <CountBadge count={unreadChats} className="ml-1.5" />}
            </button>
          );
        })}
      </div>

      <ul className="flex flex-1 flex-col overflow-y-auto px-2 pb-20 md:pb-2" aria-label="Chats">
        {guestAsks.map((ask) => (
          <li key={"ask" + ask.id}>
            <GuestAskCard onAnswer={ask.onAnswer} />
          </li>
        ))}
        {shown.map((chat, i) => (
          <Fragment key={chat.id}>
            {/* With pinned chats, the list reads in two groups. */}
            {chat.pinned && !shown[i - 1]?.pinned && <GroupLabel>Pinned</GroupLabel>}
            {!chat.pinned && shown[i - 1]?.pinned && <GroupLabel>All chats</GroupLabel>}
          <li>
            <button
              {...pressable(chat)}
              aria-current={chat.id === activeId ? "page" : undefined}
              className={`flex h-[68px] w-full items-center gap-3.5 rounded-2xl px-3 text-left transition-colors ${
                // Hover is a lighter tint than the open chat, so the two never read as one block.
                chat.id === activeId ? "bg-field" : "hover:bg-hover/50 active:bg-field"
              }`}
            >
              <ChatAvatar chat={chat} />
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="flex min-w-0 items-center gap-1.5 text-[15.5px] font-medium">
                    {chat.guest && (
                      <span className="shrink-0 text-muted" title="A guest in a browser">
                        <UserIcon size={15} />
                      </span>
                    )}
                    {chat.device && (
                      <span className="shrink-0 text-muted" title={!chat.paired ? "On this computer's AirVite" : chat.device === "phone" ? "A paired phone" : "A paired laptop"}>
                        {chat.device === "computer" ? <ComputerIcon /> : <PhoneIcon />}
                      </span>
                    )}
                    <span className="truncate">{chat.title}</span>
                    {chat.status && <span className="shrink-0 text-[12px] font-normal text-muted">· {chat.status}</span>}
                  </p>
                  {chat.lastAt !== undefined && (
                    <span className={`shrink-0 text-[12px] tabular-nums ${chat.unread ? "font-medium text-accent" : "text-muted"}`}>
                      {formatListTime(chat.lastAt)}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <p className="flex min-w-0 items-center gap-1 text-[13.5px] text-muted">
                    {chat.typing ? (
                      <span className="truncate font-medium text-foreground">{chat.typing}</span>
                    ) : chat.draft ? (
                      // A draft is said first, without the last message's tick; the accent's ink is 4.5:1 or more on every row.
                      <>
                        <span className="shrink-0 font-medium text-chip-on-ink">Draft:</span>
                        <span className="truncate">{chat.draft}</span>
                      </>
                    ) : (
                      <Preview text={chat.preview} receipt={chat.receipt} />
                    )}
                  </p>
                  {(chat.pinned || chat.unread > 0) && (
                    <span className="flex shrink-0 items-center gap-1.5">
                      {chat.pinned && (
                        <span className="text-muted" title="Pinned" aria-label="Pinned">
                          <PinIcon size={16} />
                        </span>
                      )}
                      {chat.unread > 0 && <CountBadge count={chat.unread} label={`${chat.unread.toLocaleString()} unread`} />}
                    </span>
                  )}
                </div>
              </div>
            </button>
            {/* Between rows, a hairline from under the name to the edge, as on the phone. */}
            {!!shown[i + 1] && shown[i + 1].pinned === chat.pinned && <div aria-hidden className="ml-[74px] mr-3 h-px bg-divider" />}
          </li>
          </Fragment>
        ))}
        {shown.length === 0 && (q || filter !== "all") && (
          <li>
            {q ? (
              <EmptyState kind="search" title="No chats found">
                Nothing matches “{query.trim()}”. Try a different name or word.
              </EmptyState>
            ) : filter === "unread" ? (
              <EmptyState kind="unread" title="You’re all caught up">
                There are no unread chats right now.
              </EmptyState>
            ) : filter === "groups" ? (
              <EmptyState kind="groups" title="No groups yet" action={<EmptyAction onClick={onNewGroup}>New group</EmptyAction>}>
                Put a few devices together and chat with just them.
              </EmptyState>
            ) : (
              <EmptyState kind="private" title="No private chats yet" action={<EmptyAction onClick={onNewChat}>Start a chat</EmptyAction>}>
                Pick a device to message it directly. Only the two of you see it.
              </EmptyState>
            )}
          </li>
        )}
      </ul>

      {/* WhatsApp's floating "new chat" button, on phones. */}
      <button
        onClick={onNewChat}
        aria-label="New chat"
        className="absolute bottom-4 right-4 flex size-14 items-center justify-center rounded-2xl bg-accent-fill text-white transition-transform active:scale-95 md:hidden"
      >
        <NewChatIcon />
      </button>
    </div>
  );
}

/** The laptop app's own window: phone mode and Keep on top, kept current as the menu bar changes them. Elsewhere, nothing. */
function useWindowMode(): WindowMode | undefined {
  const [mode, setMode] = useState<WindowMode>();
  useEffect(() => {
    const bridge = window.landrop?.window;
    if (!bridge) return;
    void bridge.get().then(setMode);
    return bridge.onMode(setMode);
  }, []);
  return mode;
}

/**
 * Your own last message in a one-to-one chat gets its ticks instead of a "You:" label, as on the phone: blue two when
 * read, grey two when delivered, one when sent, a clock while it waits. In groups and the Lounge it keeps "You:".
 */
function Preview({ text, receipt }: { text?: string; receipt?: Receipt | "waiting" }) {
  if (!text) return <span className="truncate">No messages yet</span>;
  if (!text.startsWith("You: ") || !receipt) return <span className="truncate">{text}</span>;
  const label = { waiting: "Waiting to send", sent: "Sent", delivered: "Delivered", read: "Read" }[receipt];
  return (
    <>
      <span aria-label={label} title={label} className={`flex shrink-0 ${receipt === "read" ? "text-[#53bdeb]" : "text-muted"}`}>
        {receipt === "waiting" ? <ClockIcon size={15} /> : receipt === "sent" ? <TickIcon /> : <DoubleTickIcon />}
      </span>
      <span className="truncate">{text.slice(5)}</span>
    </>
  );
}

function EmptyAction({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} className="rounded-xl bg-accent-fill px-5 py-2.5 text-[14px] font-medium text-white transition-transform active:scale-95">
      {children}
    </button>
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return (
    <li aria-hidden className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted">
      {children}
    </li>
  );
}

/**
 * The phones' CountBadge: a bright accent pill, round for one digit and growing for more, capped at 99+. Dark ink on the
 * pale accent in dark mode so it glows on the dark list; white on the accent fill in light. Both 4.5:1 or more.
 */
function CountBadge({ count, label, className = "" }: { count: number; label?: string; className?: string }) {
  return (
    <span
      className={`flex h-5 min-w-5 shrink-0 items-center justify-center pill bg-accent-fill px-1.5 text-[11.5px] font-bold leading-none tabular-nums text-white dark:bg-chip-on-ink dark:text-app ${className}`}
      aria-label={label}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

export function ChatAvatar({
  chat,
  size = "list",
}: {
  chat: Pick<ChatSummary, "id" | "title" | "kind" | "online" | "offline" | "connecting" | "icon">;
  size?: "list" | "header" | "row";
}) {
  const box = size === "list" ? "size-[49px]" : size === "row" ? "size-11" : "size-10";
  const icon = size === "list" ? 26 : 22;
  return (
    <span className="relative shrink-0">
      {chat.kind === "everyone" ? (
        // The phones' LoungeMark: people on the soft accent, half the circle's size.
        <span aria-hidden className={`flex items-center justify-center pill bg-chip-on text-chip-on-ink ${box}`}>
          <PeopleIcon size={size === "list" ? 24 : size === "row" ? 22 : 20} />
        </span>
      ) : chat.kind === "group" ? (
        <GroupIconArt id={chat.icon} className={`block rounded-full ${box}`} />
      ) : (
        <Avatar name={chat.title} seed={chat.id} size={size} />
      )}
      {(chat.online || chat.offline) && chat.kind === "private" && (
        // A dot set into a panel-coloured disc, so it reads against any avatar without a border: green online, orange
        // connecting, grey offline.
        <span aria-label={chat.online ? "online" : chat.connecting ? "connecting" : "offline"} className="absolute -bottom-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-panel">
          <span className={`size-2.5 rounded-full ${chat.online ? "bg-online" : chat.connecting ? "bg-connecting" : "bg-muted"}`} />
        </span>
      )}
    </span>
  );
}

/** Today: the time; yesterday: "Yesterday"; this week: the weekday; otherwise a short date. */
export function formatListTime(at: number): string {
  const date = new Date(at);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return formatTime(at);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  if (today.getTime() - at < 7 * 86_400_000) return date.toLocaleDateString([], { weekday: "long" });
  return date.toLocaleDateString([], { day: "numeric", month: "numeric", year: "2-digit" });
}

/** A tap opens the chat; holding it (or right-clicking) opens its menu instead. */
function usePressAndHold(onOpen: (id: string) => void, onHold: (chat: ChatSummary) => void) {
  const press = useRef<{ x: number; y: number; held: boolean; timer?: ReturnType<typeof setTimeout> }>(undefined);
  return (chat: ChatSummary) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      const p: NonNullable<typeof press.current> = { x: e.clientX, y: e.clientY, held: false };
      p.timer = setTimeout(() => {
        p.held = true;
        navigator.vibrate?.(10);
        onHold(chat);
      }, LONG_PRESS_MS);
      press.current = p;
    },
    // Scrolling the list isn't holding.
    onPointerMove: (e: React.PointerEvent) => {
      const p = press.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) clearTimeout(p.timer);
    },
    onPointerUp: () => clearTimeout(press.current?.timer),
    onPointerCancel: () => clearTimeout(press.current?.timer),
    // Right-click on computers; on Android a long press also fires this, which the timer has already handled.
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      if (!press.current?.held) onHold(chat);
    },
    onClick: () => {
      const held = press.current?.held;
      press.current = undefined;
      if (!held) onOpen(chat.id);
    },
  });
}
