"use client";

import { AvatarArt, defaultAvatar } from "./avatars";
import { Add, ArrowDown2, ArrowRight2, ArrowSwapVertical, Edit2, User, ArrowLeft, Back, Camera, ClipboardText, Clock, Copy, Danger, Devices, DocumentDownload, Driver, Element3, DocumentText, Export, Eye, Folder2, Forward, Gallery, Import, InfoCircle, Link1, Link2, Refresh2, Lock1, Microphone2, Music, MagicStar, Maximize4, MessageAdd1, Backward10Seconds, Forward10Seconds, VolumeHigh, VolumeSlash, Messages1, Mobile, Monitor, More, Notification, Pause, People, Play, Refresh, RowVertical, Scan, SearchNormal1, Send2, Setting2, Setting4, Sun1, TickSquare, Trash, Video, Wifi } from "iconsax-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MAX_DEVICE_NAME_LENGTH } from "@landrop/protocol";
import { findMentions } from "@landrop/protocol/mentions";
import type { Progress } from "./progress";
import type { MentionsHere } from "./mentions";

/** Open dialogs, oldest first: Escape closes only the newest, the one on top. */
const escapeStack: { current: () => void }[] = [];
let escapeListening = false;

/** Closes a dialog with Escape, unless another opened over it since. */
export function useEscape(onClose: () => void) {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => {
    escapeStack.push(latest);
    if (!escapeListening) {
      escapeListening = true;
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") escapeStack.at(-1)?.current();
      });
    }
    return () => void escapeStack.splice(escapeStack.indexOf(latest), 1);
  }, []);
}

/** Closes the newest open dialog, as Escape does: the phone's back gesture uses it. */
export function closeNewestDialog() {
  escapeStack.at(-1)?.current();
}

/**
 * Everything that pops up is a bottom sheet: it slides up from the bottom edge (centred and
 * width-capped on computers). A click on the dimmed backdrop, or Escape, closes it. Rendered on
 * <body> so no panel's stacking context can put it behind other parts of the page.
 */
export function Sheet({
  label,
  labelledBy,
  onClose,
  className = "",
  children,
}: {
  label?: string;
  labelledBy?: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  useEscape(onClose);
  return createPortal(
    // Phones keep the bottom sheet, sized to the part of the screen the keyboard leaves free so a field in it stays in view.
    // From tablet width up it's a centred modal. Both dim the app behind with a plain overlay, like a phone app; no blur.
    <div className="sheet-backdrop fixed inset-x-0 top-[var(--vvt,0px)] z-50 flex h-[var(--vvh,100svh)] items-end justify-center bg-[#0b141a]/50 md:items-center md:p-6 dark:bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        className={`sheet max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-panel pb-[max(1rem,env(safe-area-inset-bottom))] md:max-h-[85dvh] md:max-w-md md:rounded-3xl md:pb-4 md:pt-2 ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        <span aria-hidden className="mx-auto mb-1 mt-2.5 block h-1 w-9 rounded-full bg-divider md:hidden" />
        {children}
      </div>
    </div>,
    document.body,
  );
}

/**
 * The phones' bottom sheet (Material's): up from the bottom over a dimmed scrim, 640 wide at most, its top corners 28
 * round, with a grab handle. A click outside or Escape closes it.
 */
export function BottomSheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div className="sheet-backdrop fixed inset-0 z-50 flex items-end justify-center bg-[#0b141a]/50 dark:bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        className="bottom-sheet w-full max-w-[640px] bg-panel pb-[calc(8px+env(safe-area-inset-bottom))] [border-radius:calc(28px*var(--sq))_calc(28px*var(--sq))_0_0]"
      >
        <span aria-hidden className="mx-auto my-[22px] block h-1 w-9 rounded-full bg-divider" />
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** A row in a sheet's list of actions. */
export const SHEET_ITEM = "flex w-full items-center gap-4 px-6 py-3.5 text-left text-[15px] transition-colors hover:bg-hover active:bg-field";

export const TEXT_BUTTON =
  "rounded-lg px-4 py-2.5 text-[14px] font-medium text-chip-on-ink transition-all hover:bg-hover active:scale-[0.97] disabled:opacity-40 disabled:hover:bg-transparent";
export const FILLED_BUTTON =
  "rounded-lg bg-accent-fill px-5 py-2.5 text-[14px] font-medium text-white transition-all hover:brightness-90 active:scale-[0.97] disabled:opacity-40";

/**
 * Brings a row a notification points at into view and flashes it, as a message gone to in a chat does: the accent at
 * 18% behind it, fading to its own colour over 1.4 s.
 */
export function flashRow(row: HTMLElement) {
  row.scrollIntoView({ block: "center" });
  row.animate([{ offset: 0, backgroundColor: "color-mix(in srgb, var(--accent) 18%, transparent)" }], { duration: 1400, easing: "cubic-bezier(0.4, 0, 0.2, 1)" });
}

/** WhatsApp-style dialog with a text field for choosing your name in the chat. */
export function RenameDialog({
  current,
  welcome = false,
  onSave,
  onCancel,
}: {
  current: string;
  /** First join: confirm or change the guessed name, so keeping the guess is allowed too. */
  welcome?: boolean;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(current);
  const trimmed = name.trim();
  const canSave = trimmed.length > 0 && (welcome || trimmed !== current);
  useEscape(onCancel);
  return (
    <Sheet labelledBy="rename-title" onClose={onCancel}>
      <form
        className="px-6 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) onSave(trimmed);
        }}
      >
        <h2 id="rename-title" className="text-[20px] font-medium">
          {welcome ? "Name this device" : "Your name"}
        </h2>
        <p className="mt-2 text-[14px] text-muted">
          {welcome
            ? "Everyone in the chat sees this name. Make it easy to recognise, like “Alex’s Galaxy S24”."
            : "This is how everyone in the chat sees you."}
        </p>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.target.select()}
          maxLength={MAX_DEVICE_NAME_LENGTH}
          autoFocus
          enterKeyHint="done"
          aria-label="Your name"
          className="mt-5 w-full rounded-lg bg-field px-3 py-2 text-[16px] outline-none select-text [-webkit-user-select:text]"
        />
        <p className="mt-1 text-right text-[12px] text-muted tabular-nums">
          {MAX_DEVICE_NAME_LENGTH - name.length}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={TEXT_BUTTON}>
            {welcome ? "Skip" : "Cancel"}
          </button>
          <button type="submit" disabled={!canSave} className={FILLED_BUTTON}>
            {welcome ? "Join" : "Save"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

/** What a held chat in the list can do: pin it to the top, or clear or delete it. */
export function ChatActionsSheet({
  title,
  pinned,
  deleteLabel,
  onPin,
  onDelete,
  onClose,
}: {
  title: string;
  pinned: boolean;
  /** "Clear chat" or "Delete chat". */
  deleteLabel: string;
  onPin: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet label={`${title} actions`} onClose={onClose}>
      <h2 className="truncate px-6 pb-1 pt-1 text-[17px] font-medium">{title}</h2>
      <button onClick={onPin} className={SHEET_ITEM} autoFocus>
        <PinIcon size={20} />
        {pinned ? "Unpin from top" : "Pin to top"}
      </button>
      <button onClick={onDelete} className={`${SHEET_ITEM} text-danger`}>
        <TrashIcon />
        {deleteLabel}
      </button>
      <button onClick={onClose} className={`${SHEET_ITEM} text-muted`}>
        <CloseIcon size={20} />
        Cancel
      </button>
    </Sheet>
  );
}

/** Clear or delete a chat, or leave a group. Clearing and deleting only affect this device, like WhatsApp. */
export function ChatSheet({
  title,
  action,
  onConfirm,
  onClose,
}: {
  title: string;
  /**
   * "clear" the LANDrop group or a group, "delete" a private chat, "leave" a group; a browser guest's chat is cleared
   * ("clearGuest"), and the guest removed ("removeGuest"); a group's creator removes a member ("removeMember"), as the
   * Android app words them.
   */
  action: "clear" | "delete" | "leave" | "clearGuest" | "removeGuest" | "removeMember";
  onConfirm: () => void;
  onClose: () => void;
}) {
  const text = {
    clear: [`Clear ${title}?`, "All messages so far are removed from this device. Everyone else keeps theirs.", "Clear chat"],
    delete: [`Delete chat with ${title}?`, `All messages are removed from this device. ${title} keeps their copy.`, "Delete chat"],
    leave: [`Leave ${title}?`, "You'll stop getting its messages and files. The others can add you back.", "Leave group"],
    clearGuest: [`Clear ${title}?`, `All messages so far are removed from this device. ${title} keeps theirs.`, "Clear chat"],
    removeMember: [`Remove ${title}?`, "They stop getting this group's messages and files. What was said stays on their device until they delete it.", "Remove"],
    removeGuest: [`Remove ${title}?`, "Their page ends and their saved link stops working. To chat again they scan a new QR code. This chat stays here until you clear it.", "Remove"],
  }[action];
  return (
    <Sheet labelledBy="chat-sheet-title" onClose={onClose}>
      <div className="px-6 pt-3">
        <h2 id="chat-sheet-title" className="text-[20px] font-medium">
          {text[0]}
        </h2>
        <p className="mt-3 text-[14px] text-muted">{text[1]}</p>
        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onClose} className={TEXT_BUTTON} autoFocus>
            Cancel
          </button>
          <button onClick={onConfirm} className={`${FILLED_BUTTON} bg-danger !text-panel`}>
            {text[2]}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

const iconProps = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/**
 * The app's icons are Iconsax's: thin, even strokes that turn solid with `bold`, used for the
 * active tab. Each keeps the name and default size the app already used.
 */
type IconProps = { size?: number; bold?: boolean };
type Glyph = typeof Copy;
const icon = (Glyph: Glyph, defaultSize: number, variant: "Linear" | "Bold" = "Linear") =>
  function AppIcon({ size = defaultSize, bold }: IconProps) {
    return <Glyph size={size} color="currentColor" variant={bold ? "Bold" : variant} aria-hidden />;
  };

export const CopyIcon = icon(Copy, 24);
export const SaveIcon = icon(DocumentDownload, 24);
export const ReplyIcon = icon(Back, 24);
export const ForwardIcon = icon(Forward, 24);
export const BellIcon = icon(Notification, 24);
export const SunIcon = icon(Sun1, 24);
export const TrashIcon = icon(Trash, 20);
export const ShareIcon = icon(Export, 24);
export const InstallIcon = icon(Import, 24);
export const RestartIcon = icon(Refresh, 24);
/** A round face with a wide grin, as WhatsApp's emoji button (Iconsax's is a rounded square). Same drawing as Android's ic_emoji. */
export const SmileyIcon = ({ size = 24 }: IconProps) => (
  <svg {...iconProps} width={size} height={size} strokeWidth={1.6}>
    <circle cx="12" cy="12" r="9.2" />
    <path d="M7.6 13.6h8.8a4.4 4.4 0 0 1-8.8 0Z" />
    <ellipse cx="9" cy="9.6" rx="1.05" ry="1.35" fill="currentColor" stroke="none" />
    <ellipse cx="15" cy="9.6" rx="1.05" ry="1.35" fill="currentColor" stroke="none" />
  </svg>
);
export const PlayIcon = icon(Play, 22, "Bold");
export const PauseIcon = icon(Pause, 22, "Bold");
export const Back10Icon = icon(Backward10Seconds, 24);
export const Ahead10Icon = icon(Forward10Seconds, 24);
export const SoundIcon = icon(VolumeHigh, 24);
export const MutedIcon = icon(VolumeSlash, 24);
export const FullScreenIcon = icon(Maximize4, 22);
/** Four corners pointing in: leave full screen. Iconsax has no such icon. */
export const ShrinkIcon = ({ size = 22 }: IconProps) => (
  <svg {...iconProps} width={size} height={size} strokeWidth={1.6}>
    <path d="M9 3v4a2 2 0 0 1-2 2H3M15 3v4a2 2 0 0 0 2 2h4M9 21v-4a2 2 0 0 0-2-2H3M15 21v-4a2 2 0 0 1 2-2h4" />
  </svg>
);
export const PeopleIcon = icon(People, 24);
export const WifiIcon = icon(Wifi, 24);
export const BackIcon = icon(ArrowLeft, 24);
export const QrIcon = icon(Scan, 24);
export const PlusIcon = icon(Add, 24);
export const SendIcon = icon(Send2, 22, "Bold");
export const FileIcon = icon(DocumentText, 24);
export const ImageIcon = icon(Gallery, 24);
export const VideoIcon = icon(Video, 24);
export const SlidersIcon = icon(Setting4, 24);
export const CameraIcon = icon(Camera, 24);
export const FolderIcon = icon(Folder2, 24);
export const ChatsIcon = icon(Messages1, 24);
export const DevicesIcon = icon(Devices, 24);
export const StorageIcon = icon(Driver, 24);
export const SettingsIcon = icon(Setting2, 24);
export const ClipboardIcon = icon(ClipboardText, 24);
export const ListViewIcon = icon(RowVertical, 18);
export const GridViewIcon = icon(Element3, 18);
export const NewChatIcon = icon(MessageAdd1, 24);
export const EyeIcon = icon(Eye, 24);
export const SearchIcon = icon(SearchNormal1, 20);
export const ChevronIcon = icon(ArrowDown2, 20);
export const LockIcon = icon(Lock1, 16);
export const ComputerIcon = icon(Monitor, 14);
export const PhoneIcon = icon(Mobile, 14);
/** A file streamed from its sender's device rather than uploaded: a dot sending out waves, as the phones draw it. */
export const StreamIcon = ({ size = 16 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
    <path d="M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0Z" fill="currentColor" />
    <path d="M8.6 8.6a4.8 4.8 0 0 0 0 6.8M15.4 8.6a4.8 4.8 0 0 1 0 6.8M6 6a8.5 8.5 0 0 0 0 12M18 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
  </svg>
);
/** Copy, as the phones draw it: a file going up to the other device. */
export const UploadIcon = ({ size = 15 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4 14v3a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-3" />
  </svg>
);
/** No longer paired: a broken link. */
export const LinkOffIcon = icon(Link2, 16);
/** History asked for or on its way. */
export const HistoryIcon = icon(Refresh2, 20);
export const MusicIcon = icon(Music, 24);
export const SortIcon = icon(ArrowSwapVertical, 20);
export const ArrowRightIcon = icon(ArrowRight2, 18);
export const MicIcon = icon(Microphone2, 24);
export const InfoIcon = icon(InfoCircle, 20);
export const LinkIcon = icon(Link1, 20);
export const SelectIcon = icon(TickSquare, 20);
export const ClockIcon = icon(Clock, 14);
/** The clock on your own message while a send is under way for it: its hand turns round (globals.css .clock-turning). */
export const TurningClockIcon = ({ size = 14 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" className="clock-turning" aria-hidden>
    <circle cx="12" cy="12" r="10" />
    <path className="clock-hand" d="M12 12V6.5" />
  </svg>
);
export const AlertIcon = icon(Danger, 14);
/** Iconsax has no pin, so this one is drawn to match: the same thin rounded stroke. */
export const EditIcon = icon(Edit2, 20);
export const UserIcon = icon(User, 20);

export const PinIcon = ({ size = 20 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 16.5V22" />
    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z" />
  </svg>
);

/** Three dots, standing up: the menu button. */
export const MenuIcon = ({ size = 24 }: IconProps) => <More size={size} color="currentColor" variant="Linear" aria-hidden style={{ transform: "rotate(90deg)" }} />;

const sized = (size = 24) => ({ ...iconProps, width: size, height: size, strokeWidth: 1.8 });

/**
 * The async Clipboard API only exists on secure origins, and LAN pages are plain
 * HTTP, so copy through a temporary selection, which works there too (incl. iOS Safari).
 */
export function copyText(text: string): boolean {
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  field.setSelectionRange(0, text.length);
  const ok = document.execCommand("copy");
  field.remove();
  return ok;
}

export function UploadProgress({ size, progress }: { size: number; progress?: Progress }) {
  const done = progress?.bytesReceived ?? 0;
  const fraction = size > 0 ? done / size : 0;
  const remaining = progress && progress.bytesPerSecond > 0 ? (size - done) / progress.bytesPerSecond : undefined;
  return (
    <div className="flex flex-col gap-1">
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fraction * 100)}
        className="h-1 overflow-hidden rounded-full bg-current/15"
      >
        <div className="h-full bg-accent transition-[width]" style={{ width: `${fraction * 100}%` }} />
      </div>
      <p className="text-[12px] tabular-nums opacity-65">
        {done >= size && size > 0
          ? "Verifying…"
          : `${Math.floor(fraction * 100)}%${progress ? ` · ${formatBytes(progress.bytesPerSecond)}/s` : ""}${
 remaining !== undefined ? ` · ${formatDuration(remaining)} left` : ""
 }`}
      </p>
    </div>
  );
}

/** WhatsApp-like avatar colours; each device keeps its own, also used for its name in the group. */
const AVATAR_COLOURS = [
  "#e5484d", "#f76b15", "#d6409f", "#8e4ec6", "#6e56cf", "#3e63dd",
  "#0090ff", "#00a2c7", "#12a594", "#29a383", "#46a758", "#a18072",
];

export function colourFor(seed: string): string {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  // The same one of twelve as the phones pick, in the shade that reads in this theme.
  return `var(--name-${Math.abs(hash) % AVATAR_COLOURS.length})`;
}

const AVATAR_SIZES = {
  xl: "size-28 text-[40px]",
  /** Your own picture over everything (Settings → Profile). */
  full: "size-full text-[96px]",
  profile: "size-20 text-[30px]",
  list: "size-[49px] text-[18px]",
  header: "size-10 text-[15px]",
  /** Rows in Settings → Storage, as the phones' 44. */
  row: "size-11 text-[16px]",
  /** The @mention list's faces, as on the phones. */
  mention: "size-7 text-[11px]",
  small: "size-8 text-[13px]",
};

/**
 * Finds the face for an avatar's seed (a device or private chat id): its profile photo, and the seed its default
 * art is drawn from when that differs (another laptop draws itself from its own id). Provided by the app.
 */
export const AvatarPhotos = createContext<(seed: string) => { photo?: string; art?: string } | undefined>(() => undefined);

export function Avatar({
  name,
  seed,
  size = "small",
}: {
  name: string;
  /** What picks the default avatar: a device or chat id, so it survives renames. Defaults to the name. */
  seed?: string;
  size?: keyof typeof AVATAR_SIZES;
}) {
  const face = useContext(AvatarPhotos)(seed ?? "");
  const photo = face?.photo;
  const [failed, setFailed] = useState<string>();
  if (photo && failed !== photo)
    return (
      // eslint-disable-next-line @next/next/no-img-element -- served by the LAN host
      <img
        src={photo}
        alt=""
        draggable={false}
        onError={() => setFailed(photo)}
        className={`shrink-0 rounded-full bg-field object-cover ${AVATAR_SIZES[size]}`}
      />
    );
  // No picture chosen: one of the preset avatars, picked from the id so a device always looks the same.
  return <AvatarArt id={defaultAvatar(face?.art ?? seed ?? name)} className={`shrink-0 rounded-full ${AVATAR_SIZES[size]}`} />;
}

export const CloseIcon = ({ size = 24 }: IconProps) => (
  <svg {...sized(size)}>
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
);

/** A spinning three-quarter circle, drawn as an icon (the app uses no borders). */
export const Spinner = ({ size = 12, className = "" }: { size?: number; className?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className={`shrink-0 animate-spin motion-reduce:animate-none ${className}`}>
    <path d="M12 3a9 9 0 1 0 9 9" stroke="currentColor" strokeWidth={3.5} strokeLinecap="round" />
  </svg>
);

/** Two chevrons opening apart: unfold everything. */
export const ExpandAllIcon = ({ size = 24 }: IconProps) => (
  <svg {...sized(size)}>
    <path d="m7 9 5-5 5 5M7 15l5 5 5-5" />
  </svg>
);

/** Two chevrons closing together: fold everything. */
/** A magic star: the offer to repair JSON that doesn't parse. */
export const WandIcon = icon(MagicStar, 24);

export const CollapseAllIcon = ({ size = 24 }: IconProps) => (
  <svg {...sized(size)}>
    <path d="m7 4 5 5 5-5M7 20l5-5 5 5" />
  </svg>
);

/** A solid padlock, like WhatsApp's: readable even at small sizes. */
/** Message status after the time on your own messages. */
export const TickIcon = () => (
  <svg width={16} height={11} viewBox="0 0 16 11" aria-hidden>
    <path d="m1.5 5.5 3.5 3.5 7-7.5" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * Whether a message or photo is picked: an empty rounded square, or the accent tick-square popping in.
 * The icon's tick is cut out of it, so a white square behind it makes the tick white on any background.
 */
export function PickMark({ on, size = 24, off = "bg-muted/35" }: { on: boolean; size?: number; off?: string }) {
  return (
    <span aria-hidden className="relative flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      {on ? (
        <span key="on" className="pop-in relative flex text-accent-fill">
          <span className="absolute inset-[25%] bg-white" />
          <TickSquare size={size} color="currentColor" variant="Bold" className="relative" />
        </span>
      ) : (
        // The same square the icon draws: 20 of its 24 units across, its corners 5.8 units round.
        <span className={off} style={{ width: (size * 20) / 24, height: (size * 20) / 24, borderRadius: (size * 5.8) / 24 }} />
      )}
    </span>
  );
}

/** The phones' PickMark: a round accent mark with a white tick, or a faint empty disc. */
export function RoundPickMark({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={`flex size-6 shrink-0 items-center justify-center rounded-full transition-colors ${on ? "bg-accent-fill" : "bg-muted/35"}`}>
      {on && (
        <svg width={16} height={11} viewBox="0 0 16 11" className="pop-in text-white">
          <path d="m1.5 5.5 3.5 3.5 7-7.5" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}

/** Two ticks: delivered, or (in blue) read. */
export const DoubleTickIcon = () => (
  <svg width={18} height={11} viewBox="0 0 18 11" aria-hidden>
    <path
      d="m1.5 5.5 3.5 3.5 7-7.5M7.8 8.2l.8.8 7-7.5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * AirVite's mark, in the accent colour: an A (send) and a V (receive) crossing, the A's bar a Wi-Fi arc. `animated`
 * pulses the arc, as if it's broadcasting (still for people who ask for less motion).
 */
export const Logo = ({ size = 72, animated = false }: IconProps & { animated?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={animated ? "logo-animated" : undefined}>
    <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4.5 17.4L8.5 6.6L12.5 17.4" strokeWidth={2.1} />
      <path d="M11.5 6.6L15.5 17.4L19.5 6.6" strokeWidth={2.1} />
      <path className="logo-arc logo-arc-inner" d="M6.4 13.9Q8.5 12 10.6 13.9" strokeWidth={1.4} />
    </g>
  </svg>
);

/**
 * A Wi-Fi mark whose arcs light up from the dot outwards, like the logo's: shown where something is stopping
 * this device being heard on the Wi-Fi. Still for people who ask for less motion.
 */
export const WifiSignal = ({ size = 22 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="wifi-animated">
    <g fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round">
      <path className="logo-arc logo-arc-outer" d="M2.6 8.6a14 14 0 0 1 18.8 0" opacity={0.35} />
      <path className="logo-arc logo-arc-inner" d="M6 12.1a9.2 9.2 0 0 1 12 0" opacity={0.55} />
      <path className="logo-arc logo-arc-near" d="M9.3 15.6a4.4 4.4 0 0 1 5.4 0" />
    </g>
    <circle cx="12" cy="19" r="1.4" fill="currentColor" />
  </svg>
);

const LONG_TEXT_CHARS = 600;
const LONG_TEXT_LINES = 12;

const EMOJI = /^(\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Component}|\u200d|\ufe0f)+$/u;

/** How many emoji a message is made of, when it's nothing but emoji (spaces allowed); otherwise 0. */
export function emojiOnlyCount(text: string): number {
  let count = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    if (/^\s+$/.test(segment)) continue;
    // Digits and # are emoji components too; on their own they're just text.
    if (!EMOJI.test(segment) || /^[\d#*]$/.test(segment)) return 0;
    count++;
  }
  return count;
}

/** Returns the shortened text when a message is long enough to collapse, else undefined. */
export function truncateLongText(text: string): string | undefined {
  const lines = text.split("\n");
  if (text.length <= LONG_TEXT_CHARS && lines.length <= LONG_TEXT_LINES) return undefined;
  const head = lines.slice(0, LONG_TEXT_LINES).join("\n").slice(0, LONG_TEXT_CHARS);
  // Cut at a word boundary so the preview doesn't end mid-word.
  const lastSpace = head.search(/\s\S*$/);
  return (lastSpace > LONG_TEXT_CHARS / 2 ? head.slice(0, lastSpace) : head).trimEnd();
}

/** Day separator label, like WhatsApp: Today, Yesterday, a weekday this week, else the date. */
const TIME_FORMAT = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit", hourCycle: "h12" });

/** "5:20 PM": always 12-hour with AM/PM, whatever the device's region uses ("17:20", "5:20 pm", "5:20 p.m."). */
export function formatTime(at: number): string {
  return TIME_FORMAT.formatToParts(at)
    .map((part) => (part.type === "dayPeriod" ? part.value.replace(/\./g, "").toUpperCase() : part.value))
    .join("");
}

export function formatDay(at: number): string {
  const date = new Date(at);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  if (today.getTime() - at < 7 * 86_400_000) return date.toLocaleDateString([], { weekday: "long" });
  return date.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

/** A run of emoji, with skin tones, flags and joined sequences kept whole. */
const EMOJI_RUN = /((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\ufe0f|\u20e3)*)/u;

/**
 * Turns links into links, and sets emoji a little bigger than the text around them, like WhatsApp. In a group or the
 * Lounge, a known name after "@" is bold in the mention colour and opens that person; a mention of you sits on a soft wash.
 */
export function linkify(text: string, own: boolean, biggerEmoji = true, mentions?: MentionsHere, query = "") {
  // What's searched for, marked wherever it's said (not in links or @names), as the phones: a soft wash behind it.
  const plain = (part: string, key: string): ReactNode => {
    if (!query.trim()) return emoji(part, key);
    const out: ReactNode[] = [];
    const lower = part.toLowerCase();
    const q = query.toLowerCase();
    let at = 0;
    for (let i = lower.indexOf(q); i >= 0; i = lower.indexOf(q, at)) {
      out.push(emoji(part.slice(at, i), `${key}-q${at}`));
      out.push(
        <span key={`${key}-f${i}`} className={own ? "bg-white/35" : "bg-accent/30"}>
          {emoji(part.slice(i, i + q.length), `${key}-f${i}`)}
        </span>,
      );
      at = i + q.length;
    }
    out.push(emoji(part.slice(at), `${key}-q${at}`));
    return out;
  };
  const emoji = (part: string, key: string) =>
    biggerEmoji
      ? part.split(EMOJI_RUN).map((piece, j) =>
          j % 2 === 1 ? (
            <span key={`${key}-${j}`} className="align-[-0.08em] text-[1.3em] leading-none">
              {piece}
            </span>
          ) : (
            piece
          ),
        )
      : part;
  const words = (part: string, key: string) => {
    const found = mentions ? findMentions(part, mentions.people, mentions.selfName) : [];
    if (!found.length) return plain(part, key);
    const out: ReactNode[] = [];
    let from = 0;
    for (const f of found) {
      out.push(plain(part.slice(from, f.start), `${key}-${from}`));
      const said = part.slice(f.start, f.end);
      const who = f.who;
      out.push(
        f.self ? (
          <span key={`${key}-m${f.start}`} className={`font-semibold ${own ? "bg-white/25" : "bg-chip-on text-chip-on-ink"}`}>
            {said}
          </span>
        ) : who ? (
          <button
            key={`${key}-m${f.start}`}
            onClick={() => mentions!.onTap(who)}
            title={who.name}
            // On your own solid bubble in light the violet would vanish: a pale violet there, as on the phones.
            className={`font-semibold hover:underline ${own ? "text-[#ede7ff] dark:text-mention" : "text-mention"}`}
          >
            {said}
          </button>
        ) : (
          said
        ),
      );
      from = f.end;
    }
    out.push(plain(part.slice(from), `${key}-${from}`));
    return out;
  };
  return text.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
    i % 2 === 1 ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className={`underline ${own ? "" : "text-[#027eb5] dark:text-[#53bdeb]"}`}
      >
        {part}
      </a>
    ) : (
      words(part, `${i}`)
    ),
  );
}

/**
 * Words too long to be a message, as a file to send instead: named for what they are, with no stamp in it —
 * a stamp only makes a bubble unreadable, and the chat already shows the time.
 */
export function textAsFile(text: string, json: boolean): File {
  return new File([text], `Pasted text.${json ? "json" : "txt"}`, { type: json ? "application/json" : "text/plain" });
}

export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 || value >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const m = Math.floor(seconds / 60);
  return `${m}m ${Math.ceil(seconds % 60)}s`;
}

/** The ⋮ button: its actions open in a bottom sheet. */
export function DropdownMenu({
  label,
  buttonClass = "",
  items,
}: {
  label: string;
  /** More classes for its button. */
  buttonClass?: string;
  /** `shortcut` shows at the item's right end, as a menu shows its key. */
  items: { label: string; onSelect: () => void; danger?: boolean; icon?: ReactNode; shortcut?: string }[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label}
        className={`${ICON_BUTTON} ${buttonClass} ${open ? "bg-field" : ""}`}
      >
        <MenuIcon />
      </button>
      {open && (
        <Sheet label={label} onClose={() => setOpen(false)}>
          {items.map((item) => (
            <button
              key={item.label}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={`${SHEET_ITEM} ${item.danger ? "text-danger" : ""}`}
            >
              {item.icon && <span className={`flex size-6 shrink-0 items-center justify-center ${item.danger ? "" : "text-muted"}`}>{item.icon}</span>}
              {item.label}
              {item.shortcut && <kbd className="ml-auto pl-4 font-sans text-[14px] text-muted">{item.shortcut}</kbd>}
            </button>
          ))}
        </Sheet>
      )}
    </>
  );
}

export const ICON_BUTTON = "flex size-10 shrink-0 items-center justify-center rounded-full text-muted transition-all hover:bg-hover active:scale-90";
/** Header bars of the list and the chat share one height so their borders meet, like WhatsApp Web. */
export const BAR = "flex h-16 shrink-0 items-center gap-2 bg-bar px-4 pt-[env(safe-area-inset-top)] box-content md:box-border md:pt-0";

/** A row of options with a highlight that slides to the chosen one. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  className = "mt-3",
}: {
  /** Id of the heading that names the choice. */
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const index = Math.max(0, options.findIndex(([id]) => id === value));
  // Round ends (pill), as the phones' CircleShape: the app's squircle corners would soften them.
  // As the phones' Segmented: the accent's soft pill slides under the picked option, on a round track 4 in from its edge.
  return (
    <div
      className={`relative grid pill bg-panel p-1 ${className}`}
      style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}
      role="radiogroup"
      aria-labelledby={label}
    >
      <span
        aria-hidden
        className="absolute left-1 top-1 h-[38px] pill bg-chip-on transition-transform duration-[var(--spring-08-400-ms)] ease-[var(--spring-08-400)] motion-reduce:transition-none"
        style={{ width: `calc((100% - 0.5rem) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {options.map(([id, text]) => (
        <button
          key={id}
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={`relative h-[38px] truncate pill px-2 text-[14px] transition-colors duration-200 ${
            value === id ? "font-bold text-chip-on-ink" : "font-medium text-muted hover:text-foreground"
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/**
 * How long a toast stays from when it rises until it drops away: long enough to rise, read it and see its icon
 * draw, and longer for longer text, up to six seconds.
 */
export const toastMs = (text: string) => Math.min(6000, Math.max(1600, 1000 + text.length * 45));
/** Match .toast-fade and .toast-out in globals.css. */
const TOAST_FADE_MS = 200;
const TOAST_OUT_MS = 320;

/**
 * One toast at a time, moving the same way everywhere: it rises from the bottom ("in"), drops back down when it goes
 * ("out"), and a different one never cuts in: the one showing fades ("fade"), then the newest rises. The same toast
 * again (same id) changes nothing, so spam-clicking doesn't restart it. Returns what to draw, or undefined once gone.
 */
export function useToast<T>(item: T | undefined, id: (item: T) => string | number, onGone?: () => void) {
  const [shown, setShown] = useState(item);
  const [phase, setPhase] = useState<"in" | "fade" | "out">("in");
  // Following the item while rendering (as React suggests for state that tracks a prop), not in an effect.
  if (item !== undefined && shown === undefined) setShown(item);
  else if (shown !== undefined && phase === "in" && (item === undefined || id(item) !== id(shown))) setPhase(item === undefined ? "out" : "fade");
  const latest = useRef(item);
  const gone = useRef(onGone);
  useEffect(() => {
    latest.current = item;
    gone.current = onGone;
  });
  // Timers, not the animation's end: a hidden or throttled tab may never finish the animation.
  useEffect(() => {
    if (phase === "in") return;
    const timer = setTimeout(
      () => {
        // Whatever came while this one left rises next; toasts in between are skipped over.
        setShown(latest.current);
        setPhase("in");
        if (latest.current === undefined) gone.current?.();
      },
      phase === "fade" ? TOAST_FADE_MS : TOAST_OUT_MS
    );
    return () => clearTimeout(timer);
  }, [phase]);
  // While it's in, the live item, so a change to the same toast shows at once.
  const content = phase === "in" && item !== undefined ? item : shown;
  return content === undefined ? undefined : { content, key: id(content), className: `toast-${phase}` };
}

/** What a toast says. The app has one kind of toast, used for everything. */
export interface ToastNotice {
  text: string;
  /** Tells a new toast apart from the one showing; the same id again changes nothing. */
  n: number | string;
  /** A tick for something done (copied, saved, forwarded); otherwise an "!" for something to know. */
  done?: boolean;
  /** One button, such as Show, that opens what the toast is about. */
  action?: { label: string; onPress: () => void };
  /** Shows ✕: the toast stays until it's pressed, for errors and anything worth reading in full. */
  onClose?: () => void;
}

/**
 * The app's toast: a dark pill on light themes, a light one on dark, so it stands apart from anything behind it.
 * It rises from the bottom, its icon pops and draws, and it drops back down. Long text wraps.
 * `notice` undefined sends it away; `onGone` runs once it's fully off screen.
 */
export function Toast({ notice, onGone }: { notice?: ToastNotice; onGone?: () => void }) {
  const toast = useToast(notice, (n) => n.n, onGone);
  if (!toast) return null;
  const { text, done, action, onClose } = toast.content;
  // On the page itself, not inside a pane: a moving or animated parent would shift what "the middle" means.
  return createPortal(
    <div
      key={toast.key}
      role={done ? "status" : "alert"}
      className={`${toast.className} fixed bottom-24 left-1/2 z-[70] flex w-max max-w-[min(92vw,30rem)] items-center gap-2.5 rounded-[22px] bg-foreground py-2.5 pl-2.5 ${action || onClose ? "pr-1.5" : "pr-5"} text-[14px] font-medium text-panel md:bottom-8`}
    >
      <svg viewBox="0 0 20 20" className="size-6 shrink-0 self-start overflow-visible" aria-hidden>
        <circle cx="10" cy="10" r="10" className={`copied-ring ${done ? "fill-accent-fill" : "fill-danger"}`} />
        <circle cx="10" cy="10" r="10" className={`copied-dot ${done ? "fill-accent-fill" : "fill-danger"}`} />
        {done ? (
          <path d="m6 10.5 2.6 2.6L14 7.6" pathLength={1} className="copied-tick" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d="M10 5.5v5.5M10 14.4v.1" pathLength={1} className="copied-tick" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" />
        )}
      </svg>
      {/* A long file name with no spaces wraps inside the pill rather than running out of it. */}
      <span className="min-w-0 py-0.5 leading-5 [overflow-wrap:anywhere]">{text}</span>
      {action && (
        <button onClick={action.onPress} className="shrink-0 rounded-full px-3 py-1 font-semibold underline underline-offset-2 hover:bg-panel/15">
          {action.label}
        </button>
      )}
      {onClose && (
        <button onClick={onClose} aria-label="Dismiss" title="Dismiss" className="flex size-8 shrink-0 items-center justify-center self-start rounded-full -my-1 hover:bg-panel/15">
          <CloseIcon size={18} />
        </button>
      )}
    </div>,
    document.body
  );
}

/**
 * One line that, too long to fit, scrolls by slowly instead of being cut short, as the phones' ticker: after 1.5 s, at
 * 28 a second, with 32 between the end and the start again, resting 1.2 s each time round; three times, as the phones,
 * then it rests at its start, so the window isn't kept drawing while nothing happens. New words scroll by afresh.
 */
export function Marquee({ className, children }: { className: string; children: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const measure = () => setOver(line.current!.offsetWidth > box.current!.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box.current!);
    observer.observe(line.current!);
    return () => observer.disconnect();
  }, [children]);
  useEffect(() => {
    if (!over || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const distance = line.current!.offsetWidth + 32;
    const rest = 1200;
    const total = rest + (distance / 28) * 1000;
    const run = line.current!.parentElement!.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(0)", offset: rest / total }, { transform: `translateX(-${distance}px)` }],
      { duration: total, delay: 1500 - rest, iterations: 3, easing: "linear" },
    );
    return () => run.cancel();
  }, [over, children]);
  return (
    <span ref={box} className={`block overflow-hidden whitespace-nowrap ${className}`}>
      <span className="inline-flex">
        <span ref={line} className="shrink-0">{children}</span>
        {over && <span aria-hidden className="shrink-0 pl-8">{children}</span>}
      </span>
    </span>
  );
}
