"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ClipCopy, SharedClip } from "@landrop/protocol";
import { EmptyState } from "./empty-state";
import type { CopiedHistory } from "./host-update";
import { ClipboardSettingsSheet } from "./clipboard-settings";
import {
  Avatar,
  BackIcon,
  ChatsIcon,
  CloseIcon,
  CopyIcon,
  EyeIcon,
  FILLED_BUTTON,
  FullScreenIcon,
  GridViewIcon,
  ICON_BUTTON,
  ListViewIcon,
  LockIcon,
  SearchIcon,
  SettingsIcon,
  ShareIcon,
  Sheet,
  TEXT_BUTTON,
  TrashIcon,
  TickIcon,
  copyText,
  useEscape,
  formatDay,
  formatTime,
} from "./ui";

/** "Just now", "30 min ago", "3 h ago", then the day and time. */
function ago(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return `${formatDay(at)}, ${formatTime(at)}`;
}

/**
 * Re-renders every half minute so "5 min ago" stays true while the tab is shown. Hidden, it waits, and catches up
 * the moment it's shown again: nobody reads a time on a window that isn't there.
 */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const follow = () => {
      clearInterval(timer);
      timer = undefined;
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), 30_000);
    };
    follow();
    document.addEventListener("visibilitychange", follow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", follow);
    };
  }, []);
  return now;
}

/** The host app's private history, live. Undefined in a browser, where there is none. */
function useCopiedHere(): [CopiedHistory | undefined, NonNullable<Window["landrop"]>["clipboard"]] {
  const bridge = typeof window === "undefined" ? undefined : window.landrop?.clipboard;
  const [history, setHistory] = useState<CopiedHistory>();
  useEffect(() => {
    if (!bridge) return;
    void bridge.get().then((state) => state && setHistory(state));
    return bridge.onState(setHistory);
  }, [bridge]);
  return [history, bridge];
}

/**
 * Shares, as soon as they're copied, entries that matched one of the user's "share automatically" rules. Runs in
 * the host's window whatever tab is open, and only while connected, so nothing is marked shared that wasn't sent;
 * entries copied while offline are shared on reconnecting. Your own entry with the same text isn't shared twice.
 */
export function useAutoShare(connected: boolean, clips: SharedClip[], selfId: string | undefined, share: (text: string) => void) {
  const bridge = typeof window === "undefined" ? undefined : window.landrop?.clipboard;
  const latest = useRef({ clips, selfId, share });
  useEffect(() => {
    latest.current = { clips, selfId, share };
  });
  useEffect(() => {
    if (!bridge || !connected) return;
    const run = (state: CopiedHistory) => {
      for (const entry of state.items.filter((c) => c.autoShare)) {
        const { clips, selfId, share } = latest.current;
        if (!clips.some((c) => c.deviceId === selfId && c.text === entry.text)) share(entry.text);
        void bridge.shared(entry.id);
      }
    };
    void bridge.get().then((state) => state && run(state));
    return bridge.onState(run);
  }, [bridge, connected]);
}

type Tab = "here" | "shared";
type View = "list" | "grid";

const VIEW_KEY = "landrop.clipboard.view";

/** List or grid, remembered on this device. */
function useView(): [View, (view: View) => void] {
  const [view, setView] = useState<View>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });
  return [
    view,
    (next) => {
      setView(next);
      try {
        localStorage.setItem(VIEW_KEY, next);
      } catch {
        // Private browsing: the choice lasts until reload.
      }
    },
  ];
}

/**
 * What was copied, and when. On the host computer: everything copied there, kept private to it, and each entry
 * can be shared with every device, one at a time. Everywhere: the entries people chose to share.
 */
export function ClipboardPanel({
  clips,
  selfId,
  isHost,
  nameOf,
  onShare,
  onUnshare,
  copying,
  onCopied,
  onCopiedShared,
  onMessage,
}: {
  clips: SharedClip[];
  selfId?: string;
  isHost: boolean;
  nameOf: (deviceId: string) => string;
  onShare: (text: string) => void;
  onUnshare: (id: string) => void;
  /** The entry whose "Copied" toast is showing; copying it again waits until the toast is gone. */
  copying?: string;
  onCopied: (text: string) => void;
  /** Someone else's shared entry was copied here; its sharer gets told who. */
  onCopiedShared: (id: string) => void;
  /** Opens a private chat with this device. */
  onMessage: (deviceId: string) => void;
}) {
  const [history, bridge] = useCopiedHere();
  const [tab, setTab] = useState<Tab>("here");
  const [query, setQuery] = useState("");
  const [view, setView] = useView();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const now = useNow();
  const showing: Tab = bridge ? tab : "shared";
  const q = query.trim().toLowerCase();
  const matches = (text: string) => !q || text.toLowerCase().includes(q);
  const copy = (text: string) => {
    if (text === copying || !copyText(text)) return false;
    onCopied(text);
    return true;
  };
  /** The entry waiting for "Delete it?" to be answered. */
  const [deleting, setDeleting] = useState<{ id: string; text: string }>();
  /** Your shared entry whose "who copied it" sheet is open, by id so it stays live as copies come in. */
  const [watching, setWatching] = useState<string>();
  const watched = clips.find((c) => c.id === watching);
  /** Your own shares, by text, so an entry copied here shows it's already shared. */
  const sharedByMe = new Map(clips.filter((c) => c.deviceId === selfId).map((c) => [c.text, c.id]));

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel">
      {watched && (
        <CopiedBySheet
          clip={watched}
          nameOf={nameOf}
          now={now}
          onMessage={(deviceId) => {
            setWatching(undefined);
            onMessage(deviceId);
          }}
          onClose={() => setWatching(undefined)}
        />
      )}
      {deleting && (
        <DeleteSheet
          text={deleting.text}
          shared={sharedByMe.has(deleting.text)}
          onDelete={() => {
            void bridge?.remove(deleting.id);
            setDeleting(undefined);
          }}
          onClose={() => setDeleting(undefined)}
        />
      )}
      {settingsOpen && bridge && history && <ClipboardSettingsSheet history={history} bridge={bridge} onClose={() => setSettingsOpen(false)} />}
      {/* Full width on computers, like the QR screen; the list keeps a readable width in the middle. */}
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col md:pt-4">
        <header className="flex h-16 shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:pt-0">
          <div className="min-w-0 flex-1 pl-3">
            <h1 id="clipboard-title" className="text-[20px] font-semibold leading-tight tracking-tight">
              Clipboard
            </h1>
            <p className="truncate text-[13px] text-muted">{bridge ? "What you copied, and what's shared" : "Shared by devices on this Wi-Fi"}</p>
          </div>
          <div className="flex shrink-0 rounded-xl bg-field p-0.5" role="group" aria-label="Show as">
            {(
              [
                ["list", "List view", <ListViewIcon key="l" />],
                ["grid", "Grid view", <GridViewIcon key="g" />],
              ] as const
            ).map(([id, label, glyph]) => (
              <button
                key={id}
                onClick={() => setView(id)}
                aria-pressed={view === id}
                aria-label={label}
                title={label}
                className={`flex size-8 items-center justify-center rounded-lg transition-colors active:scale-95 ${
                  view === id ? "bg-panel text-foreground" : "text-muted hover:text-foreground"
                }`}
              >
                {glyph}
              </button>
            ))}
          </div>
          {bridge && history && (
            <button
              onClick={() => setSettingsOpen(true)}
              className={`${ICON_BUTTON} text-foreground`}
              aria-label="Clipboard settings"
              title="Clipboard settings"
            >
              <SettingsIcon size={22} />
            </button>
          )}
        </header>

        <label className="mx-3 flex h-10 shrink-0 items-center gap-2.5 rounded-xl bg-field px-3 text-muted transition-colors focus-within:bg-hover">
          <SearchIcon size={18} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search copied text"
            aria-label="Search clipboard"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted select-text [-webkit-user-select:text]"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="flex size-6 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-panel hover:text-foreground"
            >
              <CloseIcon size={14} />
            </button>
          )}
        </label>

        {bridge && (
          <div className="flex shrink-0 gap-1.5 px-3 pb-2 pt-3" role="group" aria-label="Which clipboard">
            {(
              [
                ["here", "Copied here", history?.items.length ?? 0],
                ["shared", "Shared", clips.length],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                aria-pressed={tab === id}
                className={`flex h-8 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-[13px] font-medium transition-colors active:scale-95 ${
                  tab === id ? "bg-foreground text-panel" : "bg-field text-muted hover:bg-hover hover:text-foreground"
                }`}
              >
                {label}
                <span className={`rounded-md px-1.5 text-[11px] font-semibold tabular-nums ${tab === id ? "bg-panel/20" : "bg-panel"}`}>{count}</span>
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-y-auto pb-4">
          {showing === "here" && history ? (
            <>
              <p className="flex items-start gap-1.5 px-5 pb-2 pt-1 text-[12.5px] leading-[18px] text-muted">
                <span className="mt-px shrink-0">
                  <LockIcon size={14} />
                </span>
                Only on this computer. Passwords are skipped. Share an entry to send it to other devices.
              </p>
              {!history.on ? (
                <EmptyState
                  kind="paused"
                  title="History is paused"
                  action={
                    <button onClick={() => void bridge?.configure({ on: true })} className={TEXT_BUTTON}>
                      Resume history
                    </button>
                  }
                />
              ) : !history.items.length ? (
                <EmptyState kind="clipboard" title="Nothing copied yet">
                  Copy some text on this computer and it shows up here.
                </EmptyState>
              ) : null}
              <ul className={LIST[view]}>
                {history.items
                  .filter((c) => matches(c.text))
                  .map((c) => {
                    const sharedId = sharedByMe.get(c.text);
                    return (
                      <ClipRow
                        view={view}
                        key={c.id}
                        text={c.text}
                        meta={ago(c.at, now)}
                        title="Copied"
                        onCopy={() => copy(c.text)}
                        copyOff={c.text === copying}
                        actions={
                          <>
                            {sharedId ? (
                              <button
                                onClick={() => onUnshare(sharedId)}
                                className={SMALL_BUTTON_ON}
                                title="Shared with every device. Press to stop sharing"
                              >
                                Shared
                              </button>
                            ) : (
                              <button onClick={() => onShare(c.text)} className={SMALL_BUTTON} title="Share with every device on this Wi-Fi">
                                <ShareIcon size={15} />
                                Share
                              </button>
                            )}
                            <button onClick={() => setDeleting(c)} className={ROW_ICON} aria-label="Delete from history" title="Delete">
                              <TrashIcon size={17} />
                            </button>
                          </>
                        }
                      />
                    );
                  })}
              </ul>
            </>
          ) : (
            <>
              {!clips.length ? (
                <EmptyState kind="shared" title="Nothing shared yet">
                  {bridge
                    ? "Share an entry from Copied here and every device can copy it."
                    : "When someone shares from the computer's clipboard, it shows up here."}
                </EmptyState>
              ) : (
                <ul className={LIST[view]}>
                  {clips
                    .filter((c) => matches(c.text))
                    .map((c) => (
                      <ClipRow
                        view={view}
                        key={c.id}
                        text={c.text}
                        meta={`${c.deviceId === selfId ? "You" : nameOf(c.deviceId)} · ${ago(c.at, now)}`}
                        title={c.deviceId === selfId ? "You shared" : `${nameOf(c.deviceId)} shared`}
                        onCopy={() => copy(c.text) && c.deviceId !== selfId && onCopiedShared(c.id)}
                        below={c.deviceId === selfId && <CopiedBy copies={c.copies ?? []} nameOf={nameOf} />}
                        copyOff={c.text === copying}
                        actions={
                          <>
                            {c.deviceId === selfId && (
                              <button onClick={() => setWatching(c.id)} className={ROW_ICON} aria-label="See who copied it" title="See who copied it">
                                <EyeIcon size={17} />
                              </button>
                            )}
                            {(c.deviceId === selfId || isHost) && (
                              // A grid card is too narrow for the words beside the icons: there it's an icon too.
                              view === "grid" ? (
                                <button onClick={() => onUnshare(c.id)} className={ROW_ICON} aria-label="Stop sharing" title="Stop sharing: remove it from every device">
                                  <CloseIcon size={17} />
                                </button>
                              ) : (
                                <button onClick={() => onUnshare(c.id)} className={`${SMALL_BUTTON} whitespace-nowrap`} title="Remove it from every device">
                                  Stop sharing
                                </button>
                              )
                            )}
                          </>
                        }
                      />
                    ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** `chip` lets a grid card lift its buttons off the card's own fill. */
const SMALL_BUTTON =
  "chip flex h-8 items-center gap-1.5 rounded-lg bg-field px-2.5 text-[12.5px] font-medium text-foreground transition-colors hover:bg-hover active:scale-95";
const SMALL_BUTTON_ON =
  "flex h-8 items-center gap-1.5 rounded-lg bg-chip-on px-2.5 text-[12.5px] font-medium text-chip-on-ink transition-[filter] hover:brightness-95 active:scale-95";
const ROW_ICON = `${ICON_BUTTON} size-8`;

const LIST: Record<View, string> = {
  // Clear of the search box above, so a row's hover doesn't run into it.
  list: "pt-1.5",
  grid: "grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2.5 px-4 pt-1",
};

/**
 * One entry: the text (press to copy), then its time with its actions, so the text gets the full width.
 * In a list, a hairline (a 1px fill, not a border) separates rows; in a grid, each entry is a card.
 */
function ClipRow({
  view,
  text,
  meta,
  title,
  onCopy,
  copyOff,
  actions,
  below,
}: {
  view: View;
  text: string;
  meta: string;
  /** What the full view is headed. */
  title: string;
  onCopy: () => void;
  /** Just copied: off until its toast is gone, so repeated presses don't stack toasts. */
  copyOff: boolean;
  actions?: React.ReactNode;
  /** Under the time and actions: who copied your shared entry. */
  below?: React.ReactNode;
}) {
  // Cut short to a few lines: then a button opens all of it. Measured, so it follows the view and the window's width.
  const textRef = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setClipped(el.scrollHeight > el.clientHeight + 1));
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, view]);
  return (
    <li
      className={
        view === "grid"
          ? "flex flex-col rounded-2xl bg-field px-3.5 py-3 transition-colors [&_.chip]:bg-panel [&_.chip:hover]:bg-hover"
          : "relative mx-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-hover/50 [&:not(:first-child)]:before:absolute [&:not(:first-child)]:before:inset-x-3 [&:not(:first-child)]:before:-top-px [&:not(:first-child)]:before:h-px [&:not(:first-child)]:before:bg-divider"
      }
    >
      <button
        onClick={onCopy}
        disabled={copyOff}
        title="Copy"
        className={`flex w-full items-start text-left active:opacity-70 disabled:active:opacity-100 ${view === "grid" ? "min-h-[100px] flex-1" : ""}`}
      >
        <span ref={textRef} className={`${view === "grid" ? "line-clamp-5" : "line-clamp-3"} whitespace-pre-wrap break-words text-[14.5px] leading-5`}>{text}</span>
      </button>
      {/* A grid card is narrow: the time gets its own line, so the buttons never squeeze it away. */}
      {view === "grid" && <p className="mt-1.5 truncate text-[12px] text-muted">{meta}</p>}
      <div className={`flex items-center gap-1 ${view === "grid" ? "mt-0.5 justify-end" : "mt-1.5"}`}>
        {view !== "grid" && <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{meta}</span>}
        {clipped && (
          <button onClick={() => setFull(true)} className={ROW_ICON} aria-label="View in full" title="View in full">
            <FullScreenIcon size={17} />
          </button>
        )}
        <button
          onClick={onCopy}
          disabled={copyOff}
          className={`${ROW_ICON} disabled:pointer-events-none disabled:opacity-40`}
          aria-label="Copy"
          title="Copy"
        >
          <CopyIcon size={17} />
        </button>
        {actions}
      </div>
      {below}
      {full && <ClipFull title={title} text={text} onCopy={onCopy} onClose={() => setFull(false)} />}
    </li>
  );
}

/** An entry full screen, all of it, to read and select, with Copy. Escape or back closes it. */
function ClipFull({ title, text, onCopy, onClose }: { title: string; text: string; onCopy: () => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEscape(onClose);
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      <header className="flex items-center gap-1 bg-bar px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6 md:pb-3 md:pt-3">
        <button onClick={onClose} className="flex size-10 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-hover" aria-label="Back to the clipboard" title="Back">
          <BackIcon />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate text-[17px] font-medium">{title}</p>
          <p className="truncate text-[13px] text-muted">{text.length.toLocaleString()} characters</p>
        </div>
        <button
          onClick={() => {
            onCopy();
            setCopied(true);
          }}
          className="flex size-10 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-hover"
          aria-label={copied ? "Copied" : "Copy"}
          title="Copy"
        >
          {copied ? <TickIcon /> : <CopyIcon size={20} />}
        </button>
      </header>
      <div className="flex-1 overflow-y-auto">
        <p className="mx-auto max-w-3xl whitespace-pre-wrap break-words px-5 py-5 text-[16px] leading-7 select-text [-webkit-user-select:text]">{text}</p>
      </div>
    </div>,
    document.body,
  );
}

/** Who copied your shared entry, at a glance; the eye button lists each device with when. */
function CopiedBy({ copies, nameOf }: { copies: ClipCopy[]; nameOf: (deviceId: string) => string }) {
  const names = copies.map((c) => nameOf(c.deviceId));
  return (
    <p className="mt-1 truncate text-[12px] text-muted">
      {!names.length
        ? "No one has copied it yet"
        : `Copied by ${names.length <= 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`}`}
    </p>
  );
}

/**
 * Your shared entry and every device that copied it, newest first, each with when and a way to message them.
 * Only the sharer is ever told who copied, so only they see this.
 */
function CopiedBySheet({
  clip,
  nameOf,
  now,
  onMessage,
  onClose,
}: {
  clip: SharedClip;
  nameOf: (deviceId: string) => string;
  now: number;
  onMessage: (deviceId: string) => void;
  onClose: () => void;
}) {
  const copies = clip.copies ?? [];
  return (
    <Sheet label="Who copied it" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 className="text-[17px] font-medium">Who copied it</h2>
        <p className="mt-3 line-clamp-3 whitespace-pre-wrap break-words rounded-xl bg-field px-3 py-2 text-[14px]">{clip.text}</p>
      </div>
      {!copies.length ? (
        <p className="px-6 pb-4 pt-2 text-[14px] text-muted">No one has copied it yet. Devices show up here as soon as they do.</p>
      ) : (
        <ul className="px-3 pb-2">
          {copies.map((c) => (
            <li key={c.deviceId} className="flex items-center gap-3 rounded-xl px-3 py-2">
              <Avatar name={nameOf(c.deviceId)} seed={c.deviceId} size="header" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px]">{nameOf(c.deviceId)}</span>
                <span className="block text-[12.5px] text-muted">Copied {ago(c.at, now).toLowerCase()}</span>
              </span>
              <button onClick={() => onMessage(c.deviceId)} className={SMALL_BUTTON} title={`Message ${nameOf(c.deviceId)}`}>
                <ChatsIcon size={15} />
                Message
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

/** Deleting an entry can't be undone, so it asks first, like clearing the whole history. */
function DeleteSheet({ text, shared, onDelete, onClose }: { text: string; shared: boolean; onDelete: () => void; onClose: () => void }) {
  return (
    <Sheet label="Delete entry" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 className="text-[17px] font-medium">Delete this entry?</h2>
        <p className="mt-3 line-clamp-3 whitespace-pre-wrap break-words rounded-xl bg-field px-3 py-2 text-[14px]">{text}</p>
        <p className="mt-3 text-[14px] text-muted">
          It&apos;s removed from this computer&apos;s history. {shared && "It stays shared until you stop sharing it. "}This can&apos;t be undone.
        </p>
      </div>
      <div className="flex justify-end gap-2 px-4 pt-2">
        <button onClick={onClose} className={TEXT_BUTTON} autoFocus>
          Cancel
        </button>
        <button onClick={onDelete} className={`${FILLED_BUTTON} !bg-danger !text-panel`}>
          Delete
        </button>
      </div>
    </Sheet>
  );
}
