"use client";

import { ChatAvatar, type ChatSummary } from "./chat-list";
import { BottomSheet, CloseIcon, CopyIcon, DropdownMenu, ICON_BUTTON, PinIcon, RoundPickMark, SHEET_ITEM, SaveIcon, Sheet, TEXT_BUTTON, FILLED_BUTTON, useEscape } from "./ui";

/** What can be done with the picked messages: everything under ⋮, with Pin beside it, like WhatsApp. */
export interface SelectionActions {
  /** One message (or one album) picked: pin it, or unpin it if it's the pinned one. */
  pin?: { pinned: boolean; onToggle: () => void };
  /** Every action, in the order the ⋮ sheet lists them. */
  menu: MenuItem[];
}

export interface MenuItem {
  label: string;
  onSelect: () => void;
  icon?: React.ReactNode;
  danger?: boolean;
  /** Up in the bar as an icon, as on Android, instead of in the ⋮ list. Needs an icon. */
  inBar?: boolean;
}

/** Replaces the header while messages are picked: how many, Pin, Info and Forward, and ⋮ for everything else. */
/** `selectAll`: picking in an album's grid, as the phones' SelectingHeader: everything shown, or (all picked) none. */
export function SelectionBar({ count, pin, menu, selectAll, onCancel }: SelectionActions & { count: number; selectAll?: { all: boolean; onAll: (all: boolean) => void }; onCancel: () => void }) {
  useEscape(onCancel);
  const inBar = menu.filter((item) => item.inBar && item.icon);
  const rest = menu.filter((item) => !inBar.includes(item));
  return (
    // As the phones' PickingBar: ✕, how many, then pin, copy, forward and the rest under ⋮, on the panel.
    <header className="relative z-10 flex h-16 shrink-0 items-center bg-panel px-1 pt-[env(safe-area-inset-top)] box-content md:box-border md:pt-0">
      <button onClick={onCancel} className={`${ICON_BUTTON} !size-12 text-foreground`} aria-label="Cancel selection">
        <CloseIcon />
      </button>
      <p className="m3 min-w-0 flex-1 truncate pl-2 text-[17px] font-medium" aria-live="polite">
        {/* Nothing picked yet in an album's grid, as the phones say it there; a chat's bar always counts. */}
        {selectAll && count === 0 ? "Select items" : `${count.toLocaleString()} selected`}
      </p>
      {selectAll && (
        <button
          onClick={() => selectAll.onAll(!selectAll.all)}
          aria-pressed={selectAll.all}
          className="flex shrink-0 items-center gap-2 pill px-2.5 py-1.5 text-[14px] font-semibold text-foreground transition-colors hover:bg-hover"
        >
          <RoundPickMark on={selectAll.all} />
          Select all
        </button>
      )}
      {pin && (
        <button
          onClick={pin.onToggle}
          aria-label={pin.pinned ? "Unpin" : "Pin"}
          aria-pressed={pin.pinned}
          title={pin.pinned ? "Unpin" : "Pin"}
          className={`${ICON_BUTTON} !size-12 ${pin.pinned ? "text-accent" : "text-foreground"}`}
        >
          <PinIcon size={24} />
        </button>
      )}
      {inBar.map((item) => (
        <button key={item.label} onClick={item.onSelect} aria-label={item.label} title={item.label} className={`${ICON_BUTTON} !size-12 text-foreground`}>
          {item.icon}
        </button>
      ))}
      {rest.length > 0 && <DropdownMenu label="More actions" buttonClass="!size-12 !text-foreground" items={rest} />}
    </header>
  );
}

const FORWARDED_KEY = "landrop.forwardedTo";

/** Chat ids forwarded to before, the latest first, so Forward lists them on top next time. */
export function forwardedTo(): string[] {
  try {
    const kept = JSON.parse(localStorage.getItem(FORWARDED_KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function rememberForwardedTo(chatId: string) {
  try {
    localStorage.setItem(FORWARDED_KEY, JSON.stringify([chatId, ...forwardedTo().filter((id) => id !== chatId)].slice(0, 20)));
  } catch {
    // Only an ordering hint.
  }
}

/**
 * Pick the chat to forward the selected messages to: chats, the Wi-Fi Lounge and groups in one list, where you last
 * forwarded to first, then whoever you talked with most recently, then everyone else by name.
 */
export function ForwardSheet({ chats, count, onPick, onClose }: { chats: ChatSummary[]; count: number; onPick: (chat: ChatSummary) => void; onClose: () => void }) {
  const before = forwardedTo();
  const rank = (chat: ChatSummary) => (before.includes(chat.id) ? before.indexOf(chat.id) : Infinity);
  const shown = [...chats].sort((a, b) => rank(a) - rank(b) || (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.title.localeCompare(b.title));
  return (
    <Sheet label="Forward to" onClose={onClose}>
      <h2 className="px-6 pb-2 pt-1 text-[17px] font-medium">{count === 1 ? "Forward to" : `Forward ${count.toLocaleString()} messages to`}</h2>
      {chats.length === 0 && <p className="px-6 py-4 text-[14px] text-muted">There are no other chats yet.</p>}
      {shown.map((chat) => (
        <button key={chat.id} onClick={() => onPick(chat)} className={SHEET_ITEM}>
          <ChatAvatar chat={chat} size="header" />
          <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        </button>
      ))}
    </Sheet>
  );
}

/**
 * Stopping sharing your own Wi-Fi Lounge file: it stops being shared, and the other LANDrops' cards say Removed.
 * A copy someone already fetched stays theirs, so the sheet says so.
 */
export function ConfirmUnshareSheet({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet label="Stop sharing" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 className="text-[17px] font-medium">Stop sharing?</h2>
        <p className="mt-1 text-[14px] text-muted">It shows as Removed on every AirVite on this Wi-Fi. Anyone who already downloaded it keeps their copy.</p>
      </div>
      <div className="flex justify-end gap-2 px-4 pt-2">
        <button onClick={onClose} className={TEXT_BUTTON} autoFocus>
          Cancel
        </button>
        <button onClick={onConfirm} className={`${FILLED_BUTTON} !bg-danger !text-panel`}>
          Stop sharing
        </button>
      </div>
    </Sheet>
  );
}

const SOFT_DANGER = "rounded-lg bg-danger/12 px-5 py-2.5 text-[14px] font-medium text-danger transition-all active:scale-[0.97]";

/**
 * Deleting picked messages, as WhatsApp asks: for everyone (your own, sent within DELETE_FOR_EVERYONE_MS) or for you
 * alone. The chat with yourself (`self`) is on this device only, so there it's a plain delete.
 */
export function ConfirmRemoveSheet({
  count,
  self,
  onForEveryone,
  onForMe,
  onClose,
  trash = true,
}: {
  count: number;
  self?: boolean;
  /** False where there's no Deleted for me to put it back from (the guest page): it's just gone from here. */
  trash?: boolean;
  /** Offered only when every picked message may still be deleted for everyone. */
  onForEveryone?: () => void;
  onForMe: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet label="Delete messages" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 className="text-[17px] font-medium">{count === 1 ? "Delete message?" : `Delete ${count.toLocaleString()} messages?`}</h2>
        <p className="mt-1 text-[14px] text-muted">
          {self
            ? "It's gone from this device. This can't be undone."
            : onForEveryone
              ? `For everyone, it disappears from every device in this chat. For you, only from this device${trash ? ", and it waits 30 days under ⋮ → Deleted for me" : ""}.`
              : `It's gone from this device; the others keep their copy.${trash ? " It waits 30 days under ⋮ → Deleted for me." : ""}`}
        </p>
      </div>
      {/* No Cancel: Esc or a click outside closes it. A soft red, not a solid one; 12% keeps the words over 4.5:1. */}
      <div className="flex flex-wrap justify-end gap-2 px-4 pt-2">
        <button onClick={onForMe} className={SOFT_DANGER}>
          {self ? "Delete" : "Delete for me"}
        </button>
        {onForEveryone && (
          <button onClick={onForEveryone} className={SOFT_DANGER}>
            Delete for everyone
          </button>
        )}
      </div>
    </Sheet>
  );
}

/** Copy or Save as .txt for picked messages' words, as the phones': a bottom sheet, as a picture's Save or copy is. */
export function CopyChoiceSheet({ count, onCopy, onSaveText, onClose }: { count: number; onCopy: () => void; onSaveText: () => void; onClose: () => void }) {
  return (
    <BottomSheet label={count === 1 ? "Copy message" : `Copy ${count.toLocaleString()} messages`} onClose={onClose}>
      <h2 className="px-6 pb-2 text-[17px] font-medium">{count === 1 ? "1 message" : `${count.toLocaleString()} messages`}</h2>
      <button onClick={onCopy} className="flex w-full items-center px-6 py-3.5 text-left transition-colors hover:bg-hover">
        <CopyIcon size={22} />
        <span className="m3 ml-4 text-[15px]">Copy text</span>
      </button>
      <button onClick={onSaveText} className="flex w-full items-center px-6 py-3.5 text-left transition-colors hover:bg-hover">
        <SaveIcon size={22} />
        <span className="ml-4">
          <span className="m3 block text-[15px]">Save as .txt</span>
          <span className="block text-[13px] text-muted">To Downloads, to attach where pasting this much isn&apos;t allowed</span>
        </span>
      </button>
    </BottomSheet>
  );
}

/** Saves words as "AirVite message 2026-12-17 21.05.txt" (`at`'s time), or as `name`, to attach where pasting that much isn't allowed. */
export function saveWordsAsText(words: string, at: number, name?: string) {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, "0");
  const url = URL.createObjectURL(new Blob([words], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name ?? `AirVite message ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
