"use client";

import { ChatAvatar, type ChatSummary } from "./chat-list";
import { CloseIcon, DropdownMenu, ICON_BUTTON, PinIcon, SHEET_ITEM, Sheet, TEXT_BUTTON, FILLED_BUTTON, useEscape } from "./ui";

/** What can be done with the picked messages: everything under ⋮, with Pin beside it, like WhatsApp. */
export interface SelectionActions {
  /** One message (or one album) picked: pin it, or unpin it if it's the pinned one. */
  pin?: { pinned: boolean; onToggle: () => void };
  /** Every action, in the order the ⋮ sheet lists them. */
  menu: MenuItem[];
  /** Quick picks under the bar: everything, or every photo, video or file. */
  filters?: FilterChip[];
}

export interface FilterChip {
  label: string;
  count: number;
  /** On: what's picked is this kind (with any other kinds that are on), or everything for All. */
  active: boolean;
  onPick: () => void;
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
export function SelectionBar({ count, pin, menu, filters, onCancel }: SelectionActions & { count: number; onCancel: () => void }) {
  useEscape(onCancel);
  const inBar = menu.filter((item) => item.inBar && item.icon);
  const rest = menu.filter((item) => !inBar.includes(item));
  return (
    <header className="relative z-10 flex h-16 shrink-0 items-center gap-1 bg-bar px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:gap-2 md:px-4 md:pt-0">
      <button onClick={onCancel} className={`${ICON_BUTTON} text-foreground`} aria-label="Cancel selection">
        <CloseIcon />
      </button>
      <p className="min-w-0 flex-1 truncate pl-1 text-[17px] font-medium" aria-live="polite">
        {count}
      </p>
      {pin && (
        <button
          onClick={pin.onToggle}
          aria-label={pin.pinned ? "Unpin" : "Pin"}
          aria-pressed={pin.pinned}
          title={pin.pinned ? "Unpin" : "Pin"}
          className={`${ICON_BUTTON} ${pin.pinned ? "text-accent" : "text-foreground"}`}
        >
          <PinIcon size={22} />
        </button>
      )}
      {inBar.map((item) => (
        <button key={item.label} onClick={item.onSelect} aria-label={item.label} title={item.label} className={`${ICON_BUTTON} text-foreground`}>
          {item.icon}
        </button>
      ))}
      {rest.length > 0 && <DropdownMenu label="More actions" items={rest} />}
      {filters && filters.length > 0 && (
        // Floats over the messages under the bar, so starting to pick doesn't move them.
        <div role="toolbar" aria-label="Pick by kind" className="absolute inset-x-0 top-full flex gap-2 overflow-x-auto px-3 py-2 [scrollbar-width:none]">
          {filters.map((f) => (
            <button
              key={f.label}
              onClick={f.onPick}
              aria-pressed={f.active}
              className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors ${
                f.active ? "bg-accent-fill text-white" : "bg-panel text-foreground hover:bg-hover"
              }`}
            >
              {f.label}
              <span className={f.active ? "" : "text-muted"}>{f.count.toLocaleString()}</span>
            </button>
          ))}
        </div>
      )}
    </header>
  );
}

/** Pick the chat to forward the selected messages to. */
export function ForwardSheet({ chats, count, onPick, onClose }: { chats: ChatSummary[]; count: number; onPick: (chat: ChatSummary) => void; onClose: () => void }) {
  return (
    <Sheet label="Forward to" onClose={onClose}>
      <h2 className="px-6 pb-2 pt-1 text-[17px] font-medium">Forward {count === 1 ? "message" : `${count} messages`} to</h2>
      {chats.length === 0 && <p className="px-6 py-4 text-[14px] text-muted">There are no other chats yet.</p>}
      {chats.map((chat) => (
        <button key={chat.id} onClick={() => onPick(chat)} className={SHEET_ITEM}>
          <ChatAvatar chat={chat} size="header" />
          <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        </button>
      ))}
    </Sheet>
  );
}

/** Removing messages is for everyone and can't be undone, so it asks first. */
/** Removing picked messages: for everyone in a chat, or (`forMe`, the Lounge) from this device's chat only. */
/**
 * Removing your own Wi-Fi Lounge file for everyone: it stops being shared, and the other LANDrops' cards say Removed.
 * A copy someone already fetched stays theirs, so the sheet says so.
 */
export function ConfirmUnshareSheet({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet label="Remove for everyone" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 className="text-[17px] font-medium">Remove for everyone?</h2>
        <p className="mt-1 text-[14px] text-muted">It shows as Removed on every LANDrop on this Wi-Fi. Anyone who already downloaded it keeps their copy.</p>
      </div>
      <div className="flex justify-end gap-2 px-4 pt-2">
        <button onClick={onClose} className={TEXT_BUTTON} autoFocus>
          Cancel
        </button>
        <button onClick={onConfirm} className={`${FILLED_BUTTON} !bg-danger !text-panel`}>
          Remove
        </button>
      </div>
    </Sheet>
  );
}

export function ConfirmRemoveSheet({
  count,
  forMe,
  self,
  onConfirm,
  onClose,
}: {
  count: number;
  forMe?: boolean;
  /** In the chat with yourself: kept on this device only, so a plain delete. */
  self?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const what = count === 1 ? "this message" : `${count} messages`;
  return (
    <Sheet label="Remove messages" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 className="text-[17px] font-medium">{self ? `Delete ${what}?` : forMe ? `Delete ${what} for you?` : `Remove ${what} for everyone?`}</h2>
        <p className="mt-1 text-[14px] text-muted">
          {self ? "It's gone from this device." : forMe ? "The Lounge belongs to everyone on the Wi-Fi: they keep their copy." : "They disappear from every device in this chat."} This can&apos;t be undone.
        </p>
      </div>
      <div className="flex justify-end gap-2 px-4 pt-2">
        <button onClick={onClose} className={TEXT_BUTTON} autoFocus>
          Cancel
        </button>
        <button onClick={onConfirm} className={`${FILLED_BUTTON} !bg-danger !text-panel`}>
          {self || forMe ? "Delete" : "Remove"}
        </button>
      </div>
    </Sheet>
  );
}
