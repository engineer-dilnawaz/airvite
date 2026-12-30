"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { ChatAvatar, SearchField, formatListTime, nameMatches, type ChatSummary } from "./chat-list";
import { EmptyState } from "./empty-state";
import { forwardedTo } from "./selection";
import { BackIcon, LinkIcon, useEscape } from "./ui";

/**
 * Where files sent to AirVite from Finder or Windows go, full screen, as the phones' share sheet: a search that filters
 * as you type, and one list of chats, the Wi-Fi Lounge and groups together, where you last sent to first, then whoever
 * you talked with most recently, then everyone else by name. Picking one sends them there.
 */
export function SendToScreen({
  count,
  chats,
  onPick,
  onShareLink,
  onClose,
}: {
  count: number;
  chats: ChatSummary[];
  onPick: (chat: ChatSummary) => void;
  /** Makes a share link of them instead (this computer's own window, files it can place): New link opens with them. */
  onShareLink?: () => void;
  onClose: () => void;
}) {
  useEscape(onClose);
  const [query, setQuery] = useState("");
  const before = forwardedTo();
  const rank = (chat: ChatSummary) => (before.includes(chat.id) ? before.indexOf(chat.id) : Infinity);
  const q = query.trim();
  const shown = chats
    .filter((c) => !q || nameMatches(c.title, q))
    .sort((a, b) => rank(a) - rank(b) || (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.title.toLowerCase().localeCompare(b.title.toLowerCase()));
  const title = count === 1 ? "Send to" : `Send ${count.toLocaleString()} files to`;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex flex-col bg-panel pt-[env(safe-area-inset-top)]">
      {/* The same width as the list under it: the window's middle, as other full-screen views on computers. */}
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center pl-1 pr-2">
          <button onClick={onClose} aria-label="Back" className="flex size-12 shrink-0 items-center justify-center rounded-full text-foreground">
            <BackIcon />
          </button>
          <h2 className="m3 min-w-0 flex-1 truncate text-[22px] font-bold">{title}</h2>
        </header>
        <div className="pb-1">
          <SearchField value={query} onChange={setQuery} placeholder="Search by name" label="Search chats" className="mx-4" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-2">
          {onShareLink && !q && (
            <button onClick={onShareLink} className="flex w-full items-center px-4 py-2.5 text-left">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-accent-fill text-white">
                <LinkIcon size={22} />
              </span>
              <span className="ml-3.5 min-w-0 flex-1">
                <span className="block truncate text-[16px] font-semibold text-foreground">Make a share link</span>
                <span className="block truncate text-[14px] text-muted">Anyone on this Wi-Fi opens them from a link or QR</span>
              </span>
            </button>
          )}
          {chats.length === 0 ? (
            <EmptyState kind="private" title="No other chats yet">
              Pair another device and it shows up here.
            </EmptyState>
          ) : shown.length === 0 ? (
            <EmptyState kind="search" title={`No one called "${q}"`}>
              Try another name.
            </EmptyState>
          ) : (
            shown.map((chat) => (
              <button key={chat.id} onClick={() => onPick(chat)} className="flex w-full items-center px-4 py-2.5 text-left">
                <ChatAvatar chat={chat} />
                <span className="ml-3.5 min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold text-foreground">{chat.title}</span>
                  <span className="block truncate text-[14px] text-muted">{chat.preview || "No messages yet"}</span>
                </span>
                {chat.lastAt !== undefined && <span className="ml-3 shrink-0 text-[12px] text-muted">{formatListTime(chat.lastAt)}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
